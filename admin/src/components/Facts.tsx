/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Download, History, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { errorText, supabase } from '../lib/supabase'
import { isStatementPlaceholder, normalizeStatementRawValue, parseStatementNumber } from '../lib/bfo'
import type { Company, CurrentFact, FactRow, Period } from '../types'
import { formatDate, formatNumber, statementNames, unitNames } from '../types'
import { Empty, Field, Loading, Modal, ConfirmDialog, inputClass, primaryButtonClass, secondaryButtonClass } from './Ui'

const PAGE_SIZE = 50
const emptyFact = { period_id: '', statement: 'BS', line_code: '', line_name: '', canonical_code: '', raw_value: '', change_reason: '' }

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value)
  return `"${text.replaceAll('"', '""')}"`
}

export default function Facts({ readOnly = false }: { readOnly?: boolean }) {
  const [companies, setCompanies] = useState<Company[]>([])
  const [periods, setPeriods] = useState<Period[]>([])
  const [facts, setFacts] = useState<CurrentFact[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({ company: '', statement: '', year: '', search: '' })
  const [applied, setApplied] = useState(filters)
  const [modal, setModal] = useState<'new' | CurrentFact | null>(null)
  const [form, setForm] = useState(emptyFact)
  const [history, setHistory] = useState<CurrentFact | null>(null)
  const [historyRows, setHistoryRows] = useState<FactRow[]>([])
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<CurrentFact | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    void Promise.all([
      supabase.from('companies').select('*').order('name'),
      supabase.from('reporting_periods').select('*').order('period_end', { ascending: false }),
    ]).then(([companyResult, periodResult]) => {
      if (companyResult.error) toast.error(errorText(companyResult.error)); else setCompanies(companyResult.data ?? [])
      if (periodResult.error) toast.error(errorText(periodResult.error)); else setPeriods(periodResult.data ?? [])
    })
  }, [])

  function applyNow(next: typeof filters) {
    setFilters(next)
    setPage(0)
    setApplied(next)
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(0)
      setApplied(filters)
    }, 350)
    return () => clearTimeout(timer)
  }, [filters])

  const buildQuery = useCallback(() => {
    let query = supabase.from('current_report_facts').select('*', { count: 'exact' })
    if (applied.company) query = query.eq('company_id', applied.company)
    if (applied.statement) query = query.eq('statement', applied.statement)
    if (applied.year) query = query.gte('period_end', `${applied.year}-01-01`).lte('period_end', `${applied.year}-12-31`)
    if (applied.search) {
      const value = applied.search.replaceAll(',', ' ').trim()
      query = query.or(`line_name.ilike.%${value}%,line_code.ilike.%${value}%,canonical_code.ilike.%${value}%`)
    }
    return query
  }, [applied])

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error, count } = await buildQuery().order('line_code').range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
    setLoading(false)
    if (error) return toast.error('Не удалось загрузить показатели', { description: errorText(error) })
    setFacts(data ?? [])
    setTotal(count ?? 0)
  }, [buildQuery, page])

  useEffect(() => { void load() }, [load])

  function openFact(value: 'new' | CurrentFact) {
    setModal(value)
    setForm(value === 'new' ? emptyFact : {
      period_id: value.period_id, statement: value.statement, line_code: value.line_code, line_name: value.line_name,
      canonical_code: value.canonical_code ?? '', raw_value: value.raw_value, change_reason: '',
    })
  }

  async function saveFact(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    const rawValue = normalizeStatementRawValue(form.raw_value)
    const numericValue = parseStatementNumber(rawValue)
    if (numericValue === null && !isStatementPlaceholder(rawValue)) {
      setSaving(false)
      return toast.error('Некорректное число', { description: 'Используйте число, отрицательное значение в скобках или прочерк.' })
    }
    const user = (await supabase.auth.getUser()).data.user
    let error: unknown = null

    if (modal === 'new') {
      const result = await supabase.from('report_facts').insert({
        period_id: form.period_id, statement: form.statement, line_code: form.line_code, line_name: form.line_name,
        canonical_code: form.canonical_code || null, value: numericValue, raw_value: rawValue,
        version: 1, is_current: true, change_reason: form.change_reason || 'Ручное добавление через панель', created_by: user?.id,
      })
      error = result.error
    } else {
      const current = modal as CurrentFact
      if (current.value === numericValue && current.line_name === form.line_name && current.line_code === form.line_code && (current.canonical_code ?? '') === form.canonical_code && current.period_id === form.period_id && current.statement === form.statement) {
        setSaving(false)
        setModal(null)
        return toast.info('Изменений нет')
      }
      if (current.period_id !== form.period_id || current.statement !== form.statement || current.line_code !== form.line_code) {
        setSaving(false)
        return toast.error('Ключ показателя нельзя менять', { description: 'Удалите запись и создайте новый показатель с другим периодом, формой или кодом.' })
      }
      const oldUpdate = await supabase.from('report_facts').update({ is_current: false }).eq('id', current.id).eq('is_current', true)
      if (oldUpdate.error) error = oldUpdate.error
      else {
        const inserted = await supabase.from('report_facts').insert({
          period_id: current.period_id, statement: current.statement, line_code: current.line_code, line_name: form.line_name,
          canonical_code: form.canonical_code || null, value: numericValue, raw_value: rawValue,
          source_document_id: null, source_sheet: null, source_cell: null, version: current.version + 1, is_current: true,
          change_reason: form.change_reason || 'Ручное редактирование через панель', created_by: user?.id,
        })
        if (inserted.error) {
          await supabase.from('report_facts').update({ is_current: true }).eq('id', current.id)
          error = inserted.error
        }
      }
    }
    setSaving(false)
    if (error) return toast.error('Ошибка сохранения', { description: errorText(error) })
    toast.success(modal === 'new' ? 'Показатель добавлен' : 'Создана новая актуальная версия')
    setModal(null)
    await load()
  }

  function removeFact(fact: CurrentFact) {
    setDeleteTarget(fact)
  }

  async function confirmRemoveFact() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    const user = (await supabase.auth.getUser()).data.user
    const { error } = await supabase.from('report_facts').update({ is_current: false, deleted_at: new Date().toISOString(), change_reason: 'Мягкое удаление через панель', created_by: user?.id }).eq('id', deleteTarget.id)
    if (error) toast.error(errorText(error))
    else {
      toast.success('Запись исключена из актуальных данных')
      setDeleteTarget(null)
      await load()
    }
    setDeleting(false)
  }

  async function openHistory(fact: CurrentFact) {
    setHistory(fact)
    setHistoryRows([])
    const { data, error } = await supabase.from('report_facts').select('*').eq('period_id', fact.period_id).eq('statement', fact.statement).eq('line_code', fact.line_code).order('version', { ascending: false })
    if (error) toast.error(errorText(error)); else setHistoryRows(data ?? [])
  }

  async function exportCsv() {
    const { data, error } = await buildQuery().order('line_code').limit(10000)
    if (error) return toast.error(errorText(error))
    const columns = ['company_name', 'company_inn', 'period_end', 'statement', 'line_code', 'line_name', 'canonical_code', 'value', 'raw_value', 'unit', 'version', 'source_sheet', 'source_cell']
    const csv = '\ufeff' + [columns.join(';'), ...(data ?? []).map((row) => columns.map((column) => csvCell(row[column as keyof CurrentFact])).join(';'))].join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'finanalyst-facts.csv'; anchor.click(); URL.revokeObjectURL(url)
    toast.success(`Экспортировано записей: ${data?.length ?? 0}`)
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const periodLabel = useMemo(() => Object.fromEntries(periods.map((period) => {
    const company = companies.find((item) => item.id === period.company_id)
    return [period.id, `${company?.name ?? 'Компания'} · ${formatDate(period.period_end)} · ${unitNames[period.unit]}`]
  })), [periods, companies])

  return (
    <section className="min-w-0">
      <div className="border-b border-[#d0d0c8] px-5 py-5"><div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-semibold tracking-tight">Актуальные показатели</h2><p className="mt-1 text-sm text-[#6c6e64]">{readOnly ? 'Просмотр актуальных данных и истории версий.' : 'Конструктор запросов к current_report_facts. Изменение создаёт новую версию.'}</p></div><div className="flex flex-wrap gap-2"><button className={secondaryButtonClass} onClick={() => void exportCsv()}><Download size={16} />CSV</button>{!readOnly && <button className={primaryButtonClass} onClick={() => openFact('new')} disabled={!periods.length}><Plus size={16} />Добавить</button>}</div></div>
        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-[1.4fr_0.7fr_0.55fr_1.3fr_auto]">
          <select aria-label="Компания" className={inputClass} value={filters.company} onChange={(e) => applyNow({ ...filters, company: e.target.value })}>
            <option value="">Все компании</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
          <select aria-label="Форма" className={inputClass} value={filters.statement} onChange={(e) => applyNow({ ...filters, statement: e.target.value })}>
            <option value="">Все формы</option>
            <option value="BS">Баланс</option>
            <option value="IS">ОФР</option>
            <option value="CF">ОДДС</option>
          </select>
          <div className="relative">
            <input aria-label="Год" className={`${inputClass} pr-11`} type="number" min="1990" max="2100" placeholder="Год" value={filters.year} onChange={(e) => setFilters({ ...filters, year: e.target.value })} />
            {filters.year && <button type="button" aria-label="Очистить год" title="Очистить год" className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-md text-[#6c6e64] transition hover:bg-[#ecece5] hover:text-[#242421] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#626b4d]" onClick={() => applyNow({ ...filters, year: '' })}><X size={16} /></button>}
          </div>
          <div className="relative">
            <input aria-label="Поиск" className={`${inputClass} pr-11`} placeholder="Код или показатель" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') applyNow(filters) }} />
            {filters.search && <button type="button" aria-label="Очистить поиск" title="Очистить поиск" className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-md text-[#6c6e64] transition hover:bg-[#ecece5] hover:text-[#242421] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#626b4d]" onClick={() => applyNow({ ...filters, search: '' })}><X size={16} /></button>}
          </div>
          <button className={primaryButtonClass} onClick={() => applyNow(filters)}><Search size={16} />Найти</button>
        </div>
      </div>
      <div className="flex items-center justify-between border-b border-[#d0d0c8] px-5 py-3 text-xs text-[#686a60]"><span>Найдено: {total}</span><span>Страница {page + 1} из {pages}</span></div>
      {loading ? <Loading /> : facts.length === 0 ? <div className="p-5"><Empty title="Данные не найдены" text="Измените фильтры, добавьте показатель вручную или импортируйте XLSX." /></div> : <div className="overflow-x-auto"><table className="w-full min-w-[1100px] border-collapse text-left text-sm"><thead><tr className="border-b border-[#bcbdb4] bg-[#e9e9e1] text-xs text-[#5d5f56]"><th className="px-4 py-3 font-medium">Компания / период</th><th className="px-4 py-3 font-medium">Форма</th><th className="px-4 py-3 font-medium">Код</th><th className="px-4 py-3 font-medium">Показатель</th><th className="px-4 py-3 text-right font-medium">Значение</th><th className="px-4 py-3 font-medium">Версия</th><th className="px-4 py-3 font-medium">Источник</th><th aria-label="Действия" className="px-4 py-3 font-medium"></th></tr></thead><tbody>{facts.map((fact) => <tr key={fact.id} className="border-b border-[#d8d8d0] hover:bg-[#ecece5]"><td className="max-w-64 px-4 py-3"><span className="block truncate text-xs font-medium">{fact.company_name}</span><span className="mt-1 block text-xs text-[#74766d]">{formatDate(fact.period_end)} · {unitNames[fact.unit]}</span></td><td className="px-4 py-3 text-xs">{statementNames[fact.statement]}</td><td className="px-4 py-3 font-mono text-xs">{fact.line_code}</td><td className="max-w-sm px-4 py-3"><span className="block leading-5">{fact.line_name}</span>{fact.canonical_code && <span className="mt-1 block font-mono text-xs text-[#74766d]">{fact.canonical_code}</span>}</td><td className="px-4 py-3 text-right font-mono text-[13px] tabular-nums">{formatNumber(fact.value)}</td><td className="px-4 py-3 text-xs">v{fact.version}</td><td className="px-4 py-3 text-xs text-[#6d6f65]">{fact.source_cell ? `${fact.source_sheet} · ${fact.source_cell}` : fact.change_reason ?? 'Вручную'}</td><td className="px-4 py-2 text-right whitespace-nowrap"><button title="История" className="min-h-10 min-w-10 cursor-pointer rounded hover:bg-[#dcded2]" onClick={() => void openHistory(fact)}><History className="inline" size={16} /></button>{!readOnly && <><button title="Изменить" className="min-h-10 min-w-10 cursor-pointer rounded hover:bg-[#dcded2]" onClick={() => openFact(fact)}><Pencil className="inline" size={16} /></button><button title="Удалить" className="min-h-10 min-w-10 cursor-pointer rounded text-[#8c332e] hover:bg-[#f0dcd8]" onClick={() => void removeFact(fact)}><Trash2 className="inline" size={16} /></button></>}</td></tr>)}</tbody></table></div>}
      <div className="flex items-center justify-between border-t border-[#d0d0c8] px-5 py-4"><button className={secondaryButtonClass} disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={16} />Назад</button><button className={secondaryButtonClass} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Вперёд<ChevronRight size={16} /></button></div>

      {modal && <Modal title={modal === 'new' ? 'Новый показатель' : `Новая версия · ${modal.line_code}`} description={modal === 'new' ? 'Запись сразу станет актуальной.' : 'Текущая запись сохранится в истории.'} onClose={() => setModal(null)}><form onSubmit={saveFact} className="grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2"><Field label="Период" required><select required disabled={modal !== 'new'} className={inputClass} value={form.period_id} onChange={(e) => setForm({ ...form, period_id: e.target.value })}><option value="">Выберите период</option>{periods.map((period) => <option key={period.id} value={period.id}>{periodLabel[period.id]}</option>)}</select></Field></div><Field label="Форма" required><select disabled={modal !== 'new'} className={inputClass} value={form.statement} onChange={(e) => setForm({ ...form, statement: e.target.value })}><option value="BS">Баланс</option><option value="IS">ОФР</option><option value="CF">ОДДС</option></select></Field><Field label="Код строки" required><input required disabled={modal !== 'new'} pattern="\d{4}" className={inputClass} value={form.line_code} onChange={(e) => setForm({ ...form, line_code: e.target.value.replace(/\D/g, '') })} /></Field><div className="sm:col-span-2"><Field label="Наименование" required><input required className={inputClass} value={form.line_name} onChange={(e) => setForm({ ...form, line_name: e.target.value })} /></Field></div><Field label="Канонический код"><input className={inputClass} value={form.canonical_code} onChange={(e) => setForm({ ...form, canonical_code: e.target.value })} placeholder="Например, revenue" /></Field><Field label="Исходное значение" required><input required className={`${inputClass} font-mono`} value={form.raw_value} onChange={(e) => setForm({ ...form, raw_value: e.target.value })} placeholder="1 250 000 или (52 456)" /></Field><div className="sm:col-span-2"><Field label="Причина изменения"><input className={inputClass} value={form.change_reason} onChange={(e) => setForm({ ...form, change_reason: e.target.value })} placeholder="Необязательно" /></Field></div><div className="flex justify-end gap-3 border-t border-[#d0d0c8] pt-5 sm:col-span-2"><button type="button" className={secondaryButtonClass} onClick={() => setModal(null)}>Отмена</button><button className={primaryButtonClass} disabled={saving}>{saving ? 'Сохранение…' : modal === 'new' ? 'Добавить' : 'Создать версию'}</button></div></form></Modal>}

      {deleteTarget && <ConfirmDialog title="Удалить актуальный показатель?" description={`${deleteTarget.line_code} · ${deleteTarget.line_name}`} busy={deleting} onClose={() => setDeleteTarget(null)} onConfirm={() => void confirmRemoveFact()}>Запись будет исключена из актуальных данных, но останется в истории версий. Восстановить её можно будет через историю показателя.</ConfirmDialog>}

      {history && <Modal wide title={`История · ${history.line_code}`} description={history.line_name} onClose={() => setHistory(null)}>{historyRows.length === 0 ? <Loading label="Загрузка истории…" /> : <div className="overflow-x-auto"><table className="w-full min-w-[700px] border-collapse text-left text-sm"><thead><tr className="border-b border-[#bcbdb4] text-xs"><th className="py-3 font-medium">Версия</th><th className="py-3 font-medium">Значение</th><th className="py-3 font-medium">Статус</th><th className="py-3 font-medium">Причина</th><th className="py-3 font-medium">Создана</th></tr></thead><tbody>{historyRows.map((row) => <tr key={row.id} className="border-b border-[#d8d8d0]"><td className="py-3">v{row.version}</td><td className="py-3 font-mono">{formatNumber(row.value)}</td><td className="py-3 text-xs">{row.deleted_at ? 'Удалена' : row.is_current ? 'Актуальная' : 'История'}</td><td className="max-w-xs py-3 text-xs">{row.change_reason ?? (row.source_cell ? `${row.source_sheet} · ${row.source_cell}` : '—')}</td><td className="py-3 text-xs">{new Date(row.created_at).toLocaleString('ru-RU')}</td></tr>)}</tbody></table></div>}</Modal>}
    </section>
  )
}
