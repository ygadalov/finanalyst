import { useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, CheckCircle2, FileSpreadsheet, Files, RefreshCw, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { errorText, STORAGE_BUCKET, supabase } from '../lib/supabase'
import { extractXlsxFromZip, parseBfoFile, sha256, storageFileName, type ParsedFact, type ParsedImport } from '../lib/bfo'
import type { Company, CurrentFact, LineMapping, Period } from '../types'
import { formatDate, formatNumber, statementNames } from '../types'
import { Empty, Loading, primaryButtonClass, secondaryButtonClass } from './Ui'

type DiffStatus = 'new' | 'changed' | 'unchanged'
type QueueStatus = 'parsing' | 'ready' | 'analyzing' | 'analyzed' | 'importing' | 'done' | 'error'
type DiffRow = { fact: ParsedFact; status: DiffStatus; current?: CurrentFact }
type Analysis = { rows: DiffRow[]; newPeriods: string[]; counts: Record<DiffStatus, number> }
type QueueItem = {
  id: string
  file: File
  hash?: string
  parsed?: ParsedImport
  warnings: string[]
  analysis?: Analysis
  result?: Record<DiffStatus, number>
  status: QueueStatus
  error?: string
}

const MAX_FILE_SIZE = 50 * 1024 * 1024
const emptyCounts = (): Record<DiffStatus, number> => ({ new: 0, changed: 0, unchanged: 0 })
const fileIdentity = (file: File) => `${file.name}|${file.size}|${file.lastModified}`
function periodKey(start: string, end: string): string { return `${start}|${end}` }
function factKey(fact: { periodStart?: string; period_start?: string; periodEnd?: string; period_end?: string; statement: string; lineCode?: string; line_code?: string }): string {
  return `${periodKey(fact.periodStart ?? fact.period_start ?? '', fact.periodEnd ?? fact.period_end ?? '')}|${fact.statement}|${fact.lineCode ?? fact.line_code}`
}
function sameValue(a: number | null, b: number | null): boolean { return a === b || (a === null && b === null) }

async function currentFacts(companyId: string): Promise<CurrentFact[]> {
  const rows: CurrentFact[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('current_report_facts').select('*').eq('company_id', companyId).range(from, from + 999)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return rows
}

function balanceWarnings(data: ParsedImport): string[] {
  const messages: string[] = []
  const dates = [...new Set(data.facts.filter((fact) => fact.statement === 'BS').map((fact) => fact.periodEnd))]
  dates.forEach((date) => {
    const value = (code: string) => data.facts.find((fact) => fact.statement === 'BS' && fact.periodEnd === date && fact.lineCode === code)?.value ?? null
    const active = value('1600')
    const passive = value('1700')
    if (active !== null && passive !== null && active !== passive) messages.push(`${formatDate(date)}: актив ${formatNumber(active)} ≠ пассив ${formatNumber(passive)}.`)
  })
  return messages
}

type AnalysisBase = { company: Company | null; periods: Period[]; current: CurrentFact[] }
type AnalysisCache = Map<string, Promise<AnalysisBase>>

async function loadAnalysisBase(inn: string): Promise<AnalysisBase> {
  const { data: company, error: companyError } = await supabase.from('companies').select('*').eq('inn', inn).maybeSingle()
  if (companyError) throw companyError
  if (!company) return { company: null, periods: [], current: [] }
  const [periodResult, factsResult] = await Promise.all([
    supabase.from('reporting_periods').select('*').eq('company_id', company.id),
    currentFacts(company.id),
  ])
  if (periodResult.error) throw periodResult.error
  return { company, periods: periodResult.data ?? [], current: factsResult }
}

async function analyzeParsed(parsed: ParsedImport, hash: string, cache: AnalysisCache = new Map()): Promise<Analysis> {
  const inn = parsed.company.inn
  let basePromise = cache.get(inn)
  if (!basePromise) {
    basePromise = loadAnalysisBase(inn)
    cache.set(inn, basePromise)
  }
  let base: AnalysisBase
  try {
    base = await basePromise
  } catch (error) {
    cache.delete(inn)
    throw error
  }
  const { company, periods, current } = base
  if (company) {
    const duplicateResult = await supabase.from('source_documents').select('id,status').eq('company_id', company.id).eq('source_file_sha256', hash).maybeSingle()
    if (duplicateResult.error) throw duplicateResult.error
    if (duplicateResult.data && duplicateResult.data.status !== 'error') throw new Error('Этот файл уже зарегистрирован в документах. Повторная загрузка не требуется.')
  }
  const currentMap = new Map(current.map((fact) => [factKey(fact), fact]))
  const existingPeriods = new Set(periods.map((period) => periodKey(period.period_start, period.period_end)))
  const rows = parsed.facts.map((fact): DiffRow => {
    const old = currentMap.get(factKey(fact))
    if (!old) return { fact, status: 'new' }
    if (sameValue(old.value, fact.value) && old.line_name === fact.lineName) return { fact, status: 'unchanged', current: old }
    return { fact, status: 'changed', current: old }
  })
  const counts = rows.reduce<Record<DiffStatus, number>>((acc, row) => { acc[row.status] += 1; return acc }, emptyCounts())
  const newPeriods = [...new Set(parsed.facts.map((fact) => periodKey(fact.periodStart, fact.periodEnd)).filter((key) => !existingPeriods.has(key)))]
  return { rows, counts, newPeriods }
}

async function loadMappingMap(): Promise<Map<string, string>> {
  const { data, error } = await supabase.from('line_mappings').select('*')
  if (error) throw error
  return new Map((data ?? [] as LineMapping[]).map((row) => [`${row.statement}|${row.source_code}`, row.canonical_code]))
}

async function commitParsed(item: QueueItem, mappingMap: Map<string, string>, userId?: string): Promise<Record<DiffStatus, number>> {
  const parsed = item.parsed
  if (!parsed || !item.hash) throw new Error('Файл ещё не разобран.')
  if (item.warnings.length) throw new Error('Сначала проверьте расхождения баланса.')
  let documentId: string | null = null
  let filePath: string | null = null
  let documentPersisted = false
  let createdCompanyId: string | null = null
  const createdPeriodIds: string[] = []
  try {
    const companyResult = await supabase.from('companies').select('*').eq('inn', parsed.company.inn).maybeSingle()
    if (companyResult.error) throw companyResult.error
    let company = companyResult.data
    if (!company) {
      const inserted = await supabase.from('companies').insert({
        inn: parsed.company.inn, name: parsed.company.name, kpp: parsed.company.kpp, okpo: parsed.company.okpo,
        ogrn: parsed.company.ogrn, legal_form: parsed.company.legalForm, address: parsed.company.address,
      }).select().single()
      if (inserted.error) throw inserted.error
      company = inserted.data
      createdCompanyId = (company as Company).id
    }
    const companyId = (company as Company).id
    const duplicate = await supabase.from('source_documents').select('id,status,source_file_path').eq('company_id', companyId).eq('source_file_sha256', item.hash).maybeSingle()
    if (duplicate.error) throw duplicate.error
    const retry = duplicate.data?.status === 'error' ? duplicate.data : null
    if (duplicate.data && !retry) throw new Error('Этот файл уже зарегистрирован. Повторная загрузка остановлена по SHA-256.')

    const uniquePeriods = [...new Map(parsed.facts.map((fact) => [periodKey(fact.periodStart, fact.periodEnd), { start: fact.periodStart, end: fact.periodEnd }])).values()]
    const existingPeriods = await supabase.from('reporting_periods').select('*').eq('company_id', companyId)
    if (existingPeriods.error) throw existingPeriods.error
    const periods = [...(existingPeriods.data ?? [])] as Period[]
    for (const period of uniquePeriods) {
      if (periods.some((itemPeriod) => periodKey(itemPeriod.period_start, itemPeriod.period_end) === periodKey(period.start, period.end))) continue
      const inserted = await supabase.from('reporting_periods').insert({ company_id: companyId, period_start: period.start, period_end: period.end, report_kind: 'annual', standard: 'RAS', unit: parsed.unit }).select().single()
      if (inserted.error) throw inserted.error
      periods.push(inserted.data)
      createdPeriodIds.push((inserted.data as Period).id)
    }
    const periodMap = new Map(periods.map((period) => [periodKey(period.period_start, period.period_end), period]))
    const mainPeriod = periodMap.get(periodKey(`${parsed.mainYear}-01-01`, `${parsed.mainYear}-12-31`))
    if (!mainPeriod) throw new Error('Не найден основной отчётный период.')

    if (retry) {
      documentId = retry.id
      filePath = retry.source_file_path
      documentPersisted = true
      if (!filePath) throw new Error('У документа с ошибкой не указан путь к исходному файлу.')
      const resumed = await supabase.from('source_documents').update({ status: 'processing' }).eq('id', documentId)
      if (resumed.error) throw resumed.error
    } else {
      documentId = crypto.randomUUID()
      const safeName = storageFileName(item.file.name)
      filePath = `${parsed.company.inn}/${documentId}/${safeName}`
      const uploaded = await supabase.storage.from(STORAGE_BUCKET).upload(filePath, item.file, { contentType: item.file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      if (uploaded.error) throw uploaded.error
      const documentInsert = await supabase.from('source_documents').insert({
        id: documentId, company_id: companyId, main_period_id: mainPeriod.id, source_system: 'GIR_BFO',
        source_export_number: parsed.exportNumber, source_export_date: parsed.exportDate, source_metadata: parsed.metadata,
        source_file_name: item.file.name, source_file_path: filePath, source_file_sha256: item.hash, status: 'processing',
      })
      if (documentInsert.error) {
        await supabase.storage.from(STORAGE_BUCKET).remove([filePath])
        throw documentInsert.error
      }
      documentPersisted = true
    }

    const current = await currentFacts(companyId)
    const currentMap = new Map(current.map((fact) => [factKey(fact), fact]))
    const newRows: Record<string, unknown>[] = []
    const changedRows: { fact: ParsedFact; current: CurrentFact }[] = []
    const counts = emptyCounts()
    parsed.facts.forEach((fact) => {
      const old = currentMap.get(factKey(fact))
      if (!old) {
        counts.new += 1
        newRows.push({
          period_id: periodMap.get(periodKey(fact.periodStart, fact.periodEnd))?.id,
          statement: fact.statement, line_code: fact.lineCode, line_name: fact.lineName,
          canonical_code: mappingMap.get(`${fact.statement}|${fact.lineCode}`) ?? null,
          value: fact.value, raw_value: fact.rawValue, source_document_id: documentId,
          source_sheet: fact.sourceSheet, source_cell: fact.sourceCell, version: 1, is_current: true, created_by: userId,
        })
      } else if (sameValue(old.value, fact.value) && old.line_name === fact.lineName) counts.unchanged += 1
      else { counts.changed += 1; changedRows.push({ fact, current: old }) }
    })
    for (let index = 0; index < newRows.length; index += 50) {
      const inserted = await supabase.from('report_facts').insert(newRows.slice(index, index + 50))
      if (inserted.error) throw inserted.error
    }
    for (const { fact, current: old } of changedRows) {
      const retired = await supabase.from('report_facts').update({ is_current: false }).eq('id', old.id).eq('is_current', true)
      if (retired.error) throw retired.error
      const inserted = await supabase.from('report_facts').insert({
        period_id: old.period_id, statement: old.statement, line_code: old.line_code, line_name: fact.lineName,
        canonical_code: mappingMap.get(`${fact.statement}|${fact.lineCode}`) ?? old.canonical_code,
        value: fact.value, raw_value: fact.rawValue, source_document_id: documentId,
        source_sheet: fact.sourceSheet, source_cell: fact.sourceCell, version: old.version + 1,
        is_current: true, change_reason: 'Уточнение из новой выгрузки ГИР БФО', created_by: userId,
      })
      if (inserted.error) {
        await supabase.from('report_facts').update({ is_current: true }).eq('id', old.id)
        throw inserted.error
      }
    }
    const completed = await supabase.from('source_documents').update({ status: 'processed' }).eq('id', documentId)
    if (completed.error) throw completed.error
    return counts
  } catch (error) {
    if (documentPersisted && documentId) await supabase.from('source_documents').update({ status: 'error' }).eq('id', documentId)
    if (!documentPersisted) {
      const cleanup: PromiseLike<unknown>[] = []
      if (filePath) cleanup.push(supabase.storage.from(STORAGE_BUCKET).remove([filePath]))
      if (createdPeriodIds.length) cleanup.push(supabase.from('reporting_periods').delete().in('id', createdPeriodIds))
      await Promise.allSettled(cleanup)
      if (createdCompanyId) await Promise.allSettled([supabase.from('companies').delete().eq('id', createdCompanyId)])
    }
    throw error
  }
}

const statusMeta: Record<QueueStatus, { label: string; className: string }> = {
  parsing: { label: 'Читается', className: 'bg-[#e8e8e2] text-[#5f6258]' },
  ready: { label: 'Ожидает анализа', className: 'bg-[#ece4cf] text-[#6d6248]' },
  analyzing: { label: 'Сравнивается', className: 'bg-[#e8e8e2] text-[#5f6258]' },
  analyzed: { label: 'Готов к загрузке', className: 'bg-[#e1e7d8] text-[#4c5d3d]' },
  importing: { label: 'Загружается', className: 'bg-[#e8e8e2] text-[#5f6258]' },
  done: { label: 'Загружен', className: 'bg-[#dfe7d6] text-[#34472d]' },
  error: { label: 'Ошибка', className: 'bg-[#f4e2df] text-[#8c332e]' },
}

export default function ImportBfo() {
  const [items, setItems] = useState<QueueItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [addingFiles, setAddingFiles] = useState(false)
  const [runningBatch, setRunningBatch] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hashOwners = useRef(new Map<string, string>())
  const operationLock = useRef(false)

  const selected = items.find((item) => item.id === selectedId) ?? null
  const readyCount = items.filter((item) => item.status === 'ready').length
  const analyzedItems = items.filter((item) => item.status === 'analyzed' && item.warnings.length === 0)
  const blockedCount = items.filter((item) => item.status === 'analyzed' && item.warnings.length > 0).length
  const doneCount = items.filter((item) => item.status === 'done').length
  const errorCount = items.filter((item) => item.status === 'error').length
  const parsedFacts = items.reduce((sum, item) => sum + (item.parsed?.facts.length ?? 0), 0)

  function patchItem(id: string, patch: Partial<QueueItem>) {
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item))
  }

  function beginOperation(kind: 'adding' | 'running'): boolean {
    if (operationLock.current) return false
    operationLock.current = true
    if (kind === 'adding') setAddingFiles(true)
    else setRunningBatch(true)
    return true
  }

  function endOperation(kind: 'adding' | 'running') {
    operationLock.current = false
    if (kind === 'adding') setAddingFiles(false)
    else setRunningBatch(false)
  }

  async function addFiles(files: FileList | File[]) {
    const incoming = Array.from(files)
    if (!incoming.length) return
    if (!beginOperation('adding')) return
    const known = new Set(items.map((item) => fileIdentity(item.file)))
    const batchIdentities = new Set<string>()
    const accepted: File[] = []
    const candidates: File[] = []
    const rejectedReasons: string[] = []
    for (const file of incoming) {
      const isZip = file.name.toLowerCase().endsWith('.zip')
      if (!isZip || file.size > MAX_FILE_SIZE || file.size === 0) {
        candidates.push(file)
        continue
      }
      try {
        const extracted = await extractXlsxFromZip(file, MAX_FILE_SIZE)
        if (!extracted.length) rejectedReasons.push(`${file.name}: в архиве нет XLSX`)
        candidates.push(...extracted)
      } catch (error) {
        rejectedReasons.push(`${file.name}: ${errorText(error)}`)
      }
    }
    candidates.forEach((file) => {
      const identity = fileIdentity(file)
      if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > MAX_FILE_SIZE || file.size === 0 || known.has(identity) || batchIdentities.has(identity)) {
        rejectedReasons.push(`${file.name}: неподдерживаемый формат, размер или дубль`)
        return
      }
      batchIdentities.add(identity)
      accepted.push(file)
    })
    if (rejectedReasons.length) toast.error('Часть файлов пропущена', { description: rejectedReasons.slice(0, 3).join(' · ') })
    const queue = accepted.map((file): QueueItem => ({ id: crypto.randomUUID(), file, warnings: [], status: 'parsing' }))
    if (queue.length) {
      setItems((current) => [...current, ...queue])
      setSelectedId(queue[0].id)
    }
    const parseItem = async (item: QueueItem) => {
      try {
        const [parsed, hash] = await Promise.all([parseBfoFile(item.file), sha256(item.file)])
        const duplicateOwner = hashOwners.current.get(hash)
        if (duplicateOwner && duplicateOwner !== item.id) throw new Error('Такой же по содержанию файл уже есть в очереди.')
        hashOwners.current.set(hash, item.id)
        patchItem(item.id, { parsed, hash, warnings: balanceWarnings(parsed), status: 'ready' })
      } catch (error) {
        const message = errorText(error)
        patchItem(item.id, { status: 'error', error: `Не удалось разобрать XLSX: ${message}` })
      }
    }
    const workers = Array.from({ length: Math.min(2, queue.length) }, (_, worker) => (async () => {
      for (let index = worker; index < queue.length; index += 2) await parseItem(queue[index])
    })())
    await Promise.all(workers)
    endOperation('adding')
  }

  function removeItem(item: QueueItem) {
    if (addingFiles || runningBatch || ['parsing', 'analyzing', 'importing'].includes(item.status)) return
    if (item.hash) hashOwners.current.delete(item.hash)
    const remaining = items.filter((candidate) => candidate.id !== item.id)
    setItems(remaining)
    if (selectedId === item.id) setSelectedId(remaining[0]?.id ?? null)
  }

  function clearCompleted() {
    if (runningBatch || addingFiles) return
    const completed = items.filter((item) => item.status === 'done')
    completed.forEach((item) => { if (item.hash) hashOwners.current.delete(item.hash) })
    const remaining = items.filter((item) => item.status !== 'done')
    setItems(remaining)
    if (selected?.status === 'done') setSelectedId(remaining[0]?.id ?? null)
  }

  async function analyzeQueueItem(item: QueueItem, cache?: AnalysisCache): Promise<boolean> {
    if (!item.parsed || !item.hash) return false
    patchItem(item.id, { status: 'analyzing', error: undefined, analysis: undefined })
    try {
      const analysis = await analyzeParsed(item.parsed, item.hash, cache)
      patchItem(item.id, { analysis, status: 'analyzed' })
      return true
    } catch (error) {
      patchItem(item.id, { status: 'error', error: `Анализ не выполнен: ${errorText(error)}` })
      return false
    }
  }

  async function analyzeSelected() {
    if (!selected || !beginOperation('running')) return
    const ok = await analyzeQueueItem(selected)
    if (ok) toast.success('Сравнение завершено', { description: selected.file.name })
    else toast.error('Не удалось сравнить данные', { description: selected.file.name })
    endOperation('running')
  }

  async function analyzeAll() {
    const queue = items.filter((item) => item.status === 'ready' && item.parsed && item.hash)
    if (!queue.length || !beginOperation('running')) return
    let succeeded = 0
    const cache: AnalysisCache = new Map()
    for (const item of queue) if (await analyzeQueueItem(item, cache)) succeeded += 1
    endOperation('running')
    toast.success('Массовый анализ завершён', { description: `Подготовлено: ${succeeded} из ${queue.length}. Ошибки не остановили остальные файлы.` })
  }

  async function commitQueueItem(item: QueueItem, mappingMap: Map<string, string>, userId?: string): Promise<boolean> {
    patchItem(item.id, { status: 'importing', error: undefined })
    try {
      const result = await commitParsed(item, mappingMap, userId)
      patchItem(item.id, { result, status: 'done' })
      return true
    } catch (error) {
      patchItem(item.id, { status: 'error', error: `Загрузка прервана: ${errorText(error)}` })
      return false
    }
  }

  async function commitItems(queue: QueueItem[]) {
    if (!queue.length || !beginOperation('running')) return
    try {
      const [mappingMap, user] = await Promise.all([loadMappingMap(), supabase.auth.getUser()])
      let succeeded = 0
      for (const item of queue) if (await commitQueueItem(item, mappingMap, user.data.user?.id)) succeeded += 1
      toast.success('Загрузка очереди завершена', { description: `Успешно: ${succeeded} из ${queue.length}.${blockedCount ? ` С расхождением баланса оставлено: ${blockedCount}.` : ''}` })
    } catch (error) {
      toast.error('Не удалось начать загрузку', { description: errorText(error) })
    } finally {
      endOperation('running')
    }
  }

  const previewRows = selected?.analysis?.rows.filter((row) => row.status !== 'unchanged').slice(0, 40) ?? []
  const itemStatus = (item: QueueItem) => item.warnings.length > 0 && item.status !== 'done' && item.status !== 'importing'
    ? { label: 'Проверить баланс', className: 'bg-[#f4e2df] text-[#8c332e]' }
    : statusMeta[item.status]

  return <section className="min-w-0">
    <div className="border-b border-[#d0d0c8] px-5 py-5"><h2 className="text-xl font-semibold tracking-tight">Массовый импорт выгрузок ГИР БФО</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-[#6c6e64]">Добавьте XLSX или ZIP-архивы с ними: баланс, ОФР и ОДДС за несколько периодов. Архивы распаковываются в браузере, каждый XLSX проходит отдельное сравнение. Запись идёт последовательно — ошибка одного файла не останавливает очередь.</p></div>
    <div className="grid min-w-0 lg:grid-cols-[minmax(320px,0.75fr)_minmax(480px,1.25fr)]">
      <div className="flex min-w-0 flex-col border-b border-[#d0d0c8] p-5 lg:border-b-0 lg:border-r">
        <input ref={fileInputRef} type="file" multiple accept=".xlsx,.zip,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/zip" className="hidden" tabIndex={-1} disabled={addingFiles || runningBatch} onChange={(event) => { void addFiles(event.target.files ?? []); event.target.value = '' }} />
        <button
          type="button"
          disabled={addingFiles || runningBatch}
          onClick={() => fileInputRef.current?.click()}
          onDragEnter={(event) => { event.preventDefault(); setDragActive(true) }}
          onDragOver={(event) => { event.preventDefault() }}
          onDragLeave={(event) => { event.preventDefault(); setDragActive(false) }}
          onDrop={(event) => {
            event.preventDefault()
            setDragActive(false)
            void addFiles(event.dataTransfer.files)
          }}
          className={`group flex h-44 min-h-44 w-full cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-5 py-6 text-center transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#626b4d] focus-visible:ring-offset-2 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 ${dragActive ? 'border-[#626b4d] bg-[#e1e5d8]' : items.length ? 'border-[#a8ae97] bg-[#eef0e8] hover:bg-[#e8ecdf]' : 'border-[#b7b9ad] bg-[#efeee8] hover:border-[#7d8469] hover:bg-[#e9e9e0]'}`}
        >
          {items.length ? <Check className="mb-3 text-[#596647]" size={28} strokeWidth={1.6} /> : <Files className="mb-3 text-[#687158] transition group-hover:-translate-y-0.5" size={28} strokeWidth={1.6} />}
          <span className="text-[15px] font-medium text-[#34382e]">{addingFiles ? 'Читаем файлы и распаковываем архивы…' : dragActive ? 'Отпустите файлы здесь' : 'Перетащите XLSX или ZIP сюда'}</span>
          <span className="mt-1.5 text-sm leading-5 text-[#696d60]">или нажмите для выбора — можно несколько</span>
          <span className="mt-3 text-xs text-[#7a7d71]">.xlsx, .zip · до 50 МБ каждый · формат ГИР БФО</span>
        </button>

        {items.length > 0 && <>
          <dl className="mt-5 grid grid-cols-4 gap-px border border-[#d0d0c8] bg-[#d0d0c8] text-center">
            <div className="bg-[#f5f4ef] p-3"><dt className="text-[11px] text-[#73756b]">Файлов</dt><dd className="mt-1 font-mono text-lg">{items.length}</dd></div>
            <div className="bg-[#f5f4ef] p-3"><dt className="text-[11px] text-[#73756b]">Значений</dt><dd className="mt-1 font-mono text-lg">{parsedFacts}</dd></div>
            <div className="bg-[#f5f4ef] p-3"><dt className="text-[11px] text-[#73756b]">Загружено</dt><dd className="mt-1 font-mono text-lg">{doneCount}</dd></div>
            <div className="bg-[#f5f4ef] p-3"><dt className="text-[11px] text-[#73756b]">Ошибки</dt><dd className="mt-1 font-mono text-lg">{errorCount}</dd></div>
          </dl>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row lg:flex-col xl:flex-row">
            <button className={`${secondaryButtonClass} flex-1`} disabled={!readyCount || runningBatch || addingFiles} onClick={() => void analyzeAll()}><RefreshCw size={16} />Анализировать все{readyCount ? ` (${readyCount})` : ''}</button>
            <button className={`${primaryButtonClass} flex-1`} disabled={!analyzedItems.length || runningBatch || addingFiles} onClick={() => void commitItems(analyzedItems)}><Upload size={16} />Загрузить готовые{analyzedItems.length ? ` (${analyzedItems.length})` : ''}</button>
          </div>
          {blockedCount > 0 && <p className="mt-2 text-xs leading-5 text-[#8c332e]">С расхождением баланса: {blockedCount}. Они не будут записаны до проверки.</p>}

          <div className="mt-5 border-y border-[#c9cac1]">
            <div className="flex items-center justify-between gap-3 border-b border-[#d0d0c8] py-3"><h3 className="text-sm font-medium">Очередь файлов</h3>{doneCount > 0 && <button type="button" className="min-h-11 cursor-pointer text-xs text-[#626b4d] underline decoration-[#a8ae97] underline-offset-4 hover:text-[#34472d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#626b4d]" onClick={clearCompleted}>Очистить завершённые</button>}</div>
            <div className="max-h-[420px] overflow-y-auto">
              {items.map((item, index) => {
                const meta = itemStatus(item)
                return <div key={item.id} className={`flex items-start gap-2 border-b border-[#deded6] px-2 py-3 transition duration-150 last:border-b-0 ${selectedId === item.id ? 'bg-[#e1e5d8]' : 'hover:bg-[#efeee8]'}`}>
                  <button type="button" className="min-w-0 flex-1 cursor-pointer rounded-sm px-1 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#626b4d]" onClick={() => setSelectedId(item.id)} aria-label={`Открыть ${item.file.name}`}>
                    <div className="flex items-center gap-2"><span className="font-mono text-[11px] text-[#7a7d71]">{String(index + 1).padStart(2, '0')}</span><span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium ${meta.className}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{meta.label}</span></div>
                    <div className="mt-2 truncate text-sm font-medium" title={item.file.name}>{item.file.name}</div>
                    <div className="mt-1 truncate text-xs text-[#6c6e64]">{item.parsed ? `${item.parsed.company.name} · ${item.parsed.mainYear} · ${item.parsed.facts.length} значений` : `${(item.file.size / 1024).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} КБ`}</div>
                  </button>
                  <button type="button" className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#7a7d71] transition hover:bg-[#f4e2df] hover:text-[#8c332e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#626b4d] disabled:cursor-not-allowed disabled:opacity-40" disabled={addingFiles || runningBatch || ['parsing', 'analyzing', 'importing'].includes(item.status)} onClick={() => removeItem(item)} aria-label={`Удалить ${item.file.name} из очереди`}><X size={16} /></button>
                </div>
              })}
            </div>
          </div>
        </>}
      </div>

      <div className="flex min-w-0 flex-col">
        {!selected && <div className="flex-1 p-5"><Empty title="Очередь пустая" text="Выберите XLSX или ZIP-архивы с ними. Здесь появится сравнение выбранного файла с актуальными данными." /></div>}
        {selected?.status === 'parsing' && <Loading label="Читаем книгу, периоды и значения…" />}
        {selected?.status === 'error' && <div className="p-5">
          <div className="border border-[#b5564f] bg-[#f4e2df] p-4 text-sm text-[#74352f]"><div className="flex items-center gap-2 font-medium"><AlertTriangle size={17} />Файл не обработан</div><p className="mt-2 break-words leading-5">{selected.error}</p></div>
          {selected.parsed && <button className={`${secondaryButtonClass} mt-4`} disabled={runningBatch} onClick={() => selected.analysis ? void commitItems([selected]) : void analyzeSelected()}><RefreshCw size={16} />{selected.analysis ? 'Повторить загрузку' : 'Повторить анализ'}</button>}
        </div>}
        {selected?.status === 'done' && selected.result && <div className="p-8"><div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#dfe7d6] text-[#34472d]"><CheckCircle2 size={24} /></div><h3 className="mt-5 text-2xl font-semibold">Файл загружен</h3><p className="mt-2 break-words text-sm font-medium">{selected.file.name}</p><p className="mt-2 text-sm leading-6 text-[#686a61]">Исходный файл сохранён, актуальные данные обновлены. Прежние версии уточнённых показателей сохранены в истории.</p><div className="mt-6 grid grid-cols-3 gap-px bg-[#d0d0c8]"><div className="bg-[#f5f4ef] p-4"><span className="block text-xs text-[#6d6f65]">Новые</span><strong className="mt-1 block font-mono text-xl">{selected.result.new}</strong></div><div className="bg-[#f5f4ef] p-4"><span className="block text-xs text-[#6d6f65]">Уточнённые</span><strong className="mt-1 block font-mono text-xl">{selected.result.changed}</strong></div><div className="bg-[#f5f4ef] p-4"><span className="block text-xs text-[#6d6f65]">Без изменений</span><strong className="mt-1 block font-mono text-xl">{selected.result.unchanged}</strong></div></div><button className={`${secondaryButtonClass} mt-6`} onClick={() => fileInputRef.current?.click()}>Добавить файлы<ArrowRight size={16} /></button></div>}

        {selected && !['parsing', 'error', 'done'].includes(selected.status) && <>
          <div className="border-b border-[#c9cac1] px-5 py-5"><div className="flex items-start gap-3"><FileSpreadsheet className="mt-1 shrink-0 text-[#626b4d]" size={22} /><div className="min-w-0"><h3 className="break-words font-medium leading-6">{selected.parsed?.company.name ?? selected.file.name}</h3><p className="mt-1 text-sm text-[#6c6e64]">{selected.parsed ? `ИНН ${selected.parsed.company.inn} · ${selected.parsed.mainYear} · ${selected.parsed.facts.length} значений` : selected.file.name}</p></div></div></div>
          {selected.warnings.length > 0 && <div className="m-5 border border-[#b5564f] bg-[#f4e2df] p-4 text-sm text-[#74352f]"><div className="flex items-center gap-2 font-medium"><AlertTriangle size={17} />Расхождение баланса</div>{selected.warnings.map((warning) => <p key={warning} className="mt-2 leading-5">{warning}</p>)}<p className="mt-3 text-xs">Запись этого файла заблокирована до проверки. Остальные файлы можно загружать.</p></div>}
          {selected.status === 'analyzing' && <Loading label="Сравниваем с актуальными данными…" />}
          {selected.status === 'importing' && <Loading label="Сохраняем исходник и записываем показатели…" />}
          {selected.status === 'ready' && <div className="flex flex-1 flex-col p-5"><Empty title="Файл готов к анализу" text="Сравните его отдельно или запустите массовый анализ всей очереди. На этом этапе запись в базу не выполняется." /><button className={`${secondaryButtonClass} mt-5 self-start`} disabled={runningBatch} onClick={() => void analyzeSelected()}><RefreshCw size={16} />Рассчитать изменения</button></div>}
          {selected.status === 'analyzed' && selected.analysis && <>
            <div className="grid grid-cols-3 gap-px border-b border-[#d0d0c8] bg-[#d0d0c8]"><div className="bg-[#e1e7d8] p-5"><div className="text-xs text-[#5c6552]">Новые</div><div className="mt-2 font-mono text-3xl">{selected.analysis.counts.new}</div></div><div className="bg-[#ece4cf] p-5"><div className="text-xs text-[#6d6248]">Уточнённые</div><div className="mt-2 font-mono text-3xl">{selected.analysis.counts.changed}</div></div><div className="bg-[#e8e8e2] p-5"><div className="text-xs text-[#606159]">Без изменений</div><div className="mt-2 font-mono text-3xl">{selected.analysis.counts.unchanged}</div></div></div>
            {selected.analysis.newPeriods.length > 0 && <div className="border-b border-[#d0d0c8] px-5 py-3 text-xs text-[#63655c]">Будут созданы периоды: {selected.analysis.newPeriods.map((key) => formatDate(key.split('|')[1])).join(', ')}</div>}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d0d0c8] px-5 py-4"><p className="text-sm text-[#62645b]">Повторная запись неизменённых значений не выполняется.</p><button className={primaryButtonClass} disabled={runningBatch || selected.warnings.length > 0} onClick={() => void commitItems([selected])}>{runningBatch ? 'Записываем…' : <><Upload size={16} />Подтвердить загрузку</>}</button></div>
            {previewRows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[700px] border-collapse text-left text-xs"><thead><tr className="border-b border-[#bcbdb4] bg-[#e9e9e1]"><th className="px-4 py-3 font-medium">Статус</th><th className="px-4 py-3 font-medium">Период</th><th className="px-4 py-3 font-medium">Форма / код</th><th className="px-4 py-3 font-medium">Показатель</th><th className="px-4 py-3 text-right font-medium">Было → станет</th></tr></thead><tbody>{previewRows.map((row) => <tr key={factKey(row.fact)} className="border-b border-[#d8d8d0]"><td className="px-4 py-3">{row.status === 'new' ? 'Новая' : 'Уточнение'}</td><td className="px-4 py-3">{formatDate(row.fact.periodEnd)}</td><td className="px-4 py-3 font-mono">{statementNames[row.fact.statement]} · {row.fact.lineCode}</td><td className="max-w-xs px-4 py-3">{row.fact.lineName}</td><td className="px-4 py-3 text-right font-mono">{row.current ? `${formatNumber(row.current.value)} → ` : ''}{formatNumber(row.fact.value)}</td></tr>)}</tbody></table></div> : <div className="flex-1 p-5"><Empty title="Все значения совпадают" text="Новых или уточнённых значений нет. Исходный файл всё равно будет зарегистрирован, если вы подтвердите загрузку." /></div>}
          </>}
        </>}
      </div>
    </div>
  </section>
}
