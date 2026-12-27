import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertTriangle, Download, FileSpreadsheet, Pencil, Search, Trash2, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { errorText, STORAGE_BUCKET, supabase } from '../lib/supabase'
import { sha256, storageFileName } from '../lib/bfo'
import type { Company, Period, SourceDocument } from '../types'
import { formatDate } from '../types'
import { Empty, Field, Loading, Modal, StatusBadge, inputClass, primaryButtonClass, secondaryButtonClass } from './Ui'

const dangerButtonClass = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md bg-[#8c332e] px-4 py-2 text-sm font-medium text-[#fff8f4] transition duration-150 hover:bg-[#742923] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8c332e] focus-visible:ring-offset-2 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50'

export default function Documents({ readOnly = false }: { readOnly?: boolean }) {
  const [documents, setDocuments] = useState<SourceDocument[]>([])
  const [companies, setCompanies] = useState<Company[]>([])
  const [periods, setPeriods] = useState<Period[]>([])
  const [loading, setLoading] = useState(true)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadForm, setUploadForm] = useState({ company_id: '', main_period_id: '', file: null as File | null })
  const [editing, setEditing] = useState<SourceDocument | null>(null)
  const [editForm, setEditForm] = useState({ status: '', source_export_number: '', source_export_date: '' })
  const [deleteTarget, setDeleteTarget] = useState<SourceDocument | null>(null)
  const [deleteCount, setDeleteCount] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [bulkDeleteCount, setBulkDeleteCount] = useState<number | null>(null)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 })
  const [filters, setFilters] = useState({ search: '', company: '', year: '', status: '' })

  const years = useMemo(() => [...new Set(documents.map((document) => document.reporting_periods?.period_end.slice(0, 4)).filter((year): year is string => Boolean(year)))].sort().reverse(), [documents])
  const filteredDocuments = useMemo(() => {
    const query = filters.search.trim().toLowerCase()
    return documents.filter((document) => {
      if (filters.company && document.company_id !== filters.company) return false
      if (filters.year && !document.reporting_periods?.period_end.startsWith(filters.year)) return false
      if (filters.status && document.status !== filters.status) return false
      if (!query) return true
      return [document.source_file_name, document.companies?.name, document.companies?.inn, document.source_export_number, document.source_system]
        .some((value) => value?.toLowerCase().includes(query))
    })
  }, [documents, filters])
  const hasFilters = Boolean(filters.search || filters.company || filters.year || filters.status)
  const allFilteredSelected = filteredDocuments.length > 0 && filteredDocuments.every((document) => selectedIds.has(document.id))

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase.from('source_documents').select('*,companies(name,inn),reporting_periods(period_end)').order('created_at', { ascending: false })
    setLoading(false)
    if (error) return toast.error('Не удалось загрузить документы', { description: errorText(error) })
    const rows = (data ?? []) as SourceDocument[]
    setDocuments(rows)
    setSelectedIds((current) => new Set([...current].filter((id) => rows.some((row) => row.id === id))))
  }, [])

  useEffect(() => {
    void load()
    void Promise.all([supabase.from('companies').select('*').order('name'), supabase.from('reporting_periods').select('*').order('period_end', { ascending: false })]).then(([c, p]) => {
      if (c.error) toast.error(errorText(c.error)); else setCompanies(c.data ?? [])
      if (p.error) toast.error(errorText(p.error)); else setPeriods(p.data ?? [])
    })
  }, [load])

  async function upload(event: FormEvent) {
    event.preventDefault()
    const { company_id, main_period_id, file } = uploadForm
    if (!file) return
    setUploading(true)
    try {
      const hash = await sha256(file)
      const { data: duplicate, error: duplicateError } = await supabase.from('source_documents').select('id').eq('company_id', company_id).eq('source_file_sha256', hash).maybeSingle()
      if (duplicateError) throw duplicateError
      if (duplicate) throw new Error('Этот файл уже загружен для выбранной компании.')
      const company = companies.find((item) => item.id === company_id)
      const id = crypto.randomUUID()
      const safeName = storageFileName(file.name)
      const path = `${company?.inn ?? company_id}/${id}/${safeName}`
      const uploaded = await supabase.storage.from(STORAGE_BUCKET).upload(path, file, { contentType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      if (uploaded.error) throw uploaded.error
      const inserted = await supabase.from('source_documents').insert({ id, company_id, main_period_id, source_system: 'MANUAL', source_file_name: file.name, source_file_path: path, source_file_sha256: hash, status: 'uploaded' })
      if (inserted.error) {
        await supabase.storage.from(STORAGE_BUCKET).remove([path])
        throw inserted.error
      }
      toast.success('Файл сохранён в приватном Storage')
      setUploadOpen(false)
      setUploadForm({ company_id: '', main_period_id: '', file: null })
      await load()
    } catch (error) { toast.error('Ошибка загрузки', { description: errorText(error) }) }
    finally { setUploading(false) }
  }

  async function download(document: SourceDocument) {
    if (!document.source_file_path) return toast.error('Путь к файлу не указан')
    const { data, error } = await supabase.storage.from(STORAGE_BUCKET).createSignedUrl(document.source_file_path, 60)
    if (error) return toast.error('Не удалось получить файл', { description: errorText(error) })
    const anchor = window.document.createElement('a'); anchor.href = data.signedUrl; anchor.download = document.source_file_name ?? 'report.xlsx'; anchor.target = '_blank'; anchor.rel = 'noreferrer'; anchor.click()
  }

  async function openDelete(document: SourceDocument) {
    if (bulkDeleting || deleting) return
    setDeleteTarget(document)
    setDeleteCount(null)
    const { count, error } = await supabase.from('report_facts').select('id', { count: 'exact', head: true }).eq('source_document_id', document.id)
    if (error) {
      setDeleteTarget(null)
      return toast.error('Не удалось проверить связанные показатели', { description: errorText(error) })
    }
    setDeleteCount(count ?? 0)
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      const { data, error } = await supabase.rpc('delete_source_document', { document_uuid: deleteTarget.id })
      if (error) throw error
      const result = Array.isArray(data) ? data[0] : data
      if (deleteTarget.source_file_path) {
        const removed = await supabase.storage.from(STORAGE_BUCKET).remove([deleteTarget.source_file_path])
        if (removed.error) toast.warning('Данные удалены, исходный файл в Storage остался', { description: errorText(removed.error) })
      }
      toast.success('Импорт удалён', { description: `Удалено версий показателей: ${result?.deleted_facts ?? 0}. Восстановлено актуальных версий: ${result?.restored_facts ?? 0}.` })
      setDeleteTarget(null)
      await load()
    } catch (error) {
      toast.error('Не удалось удалить импорт', { description: errorText(error) })
    } finally {
      setDeleting(false)
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (allFilteredSelected) filteredDocuments.forEach((document) => next.delete(document.id))
      else filteredDocuments.forEach((document) => next.add(document.id))
      return next
    })
  }

  async function openBulkDelete() {
    if (!selectedIds.size || bulkDeleting || deleting) return
    setBulkDeleteOpen(true)
    setBulkDeleteCount(null)
    const { count, error } = await supabase.from('report_facts').select('id', { count: 'exact', head: true }).in('source_document_id', [...selectedIds])
    if (error) {
      setBulkDeleteOpen(false)
      return toast.error('Не удалось проверить связанные показатели', { description: errorText(error) })
    }
    setBulkDeleteCount(count ?? 0)
  }

  async function confirmBulkDelete() {
    if (!selectedIds.size || bulkDeleting || bulkDeleteCount === null) return
    const targets = documents.filter((document) => selectedIds.has(document.id))
    setBulkDeleting(true)
    setBulkProgress({ done: 0, total: targets.length })
    let deletedFacts = 0
    let restoredFacts = 0
    let succeeded = 0
    const storagePaths: string[] = []
    const failed: SourceDocument[] = []
    for (const document of targets) {
      try {
        const { data, error } = await supabase.rpc('delete_source_document', { document_uuid: document.id })
        if (error) throw error
        const result = Array.isArray(data) ? data[0] : data
        deletedFacts += result?.deleted_facts ?? 0
        restoredFacts += result?.restored_facts ?? 0
        if (document.source_file_path) storagePaths.push(document.source_file_path)
        succeeded += 1
      } catch {
        failed.push(document)
      }
      setBulkProgress({ done: succeeded + failed.length, total: targets.length })
    }
    if (storagePaths.length) {
      const removed = await supabase.storage.from(STORAGE_BUCKET).remove(storagePaths)
      if (removed.error) toast.warning('Данные удалены, но часть исходных файлов осталась в Storage', { description: errorText(removed.error) })
    }
    setSelectedIds(new Set(failed.map((document) => document.id)))
    setBulkDeleteOpen(false)
    await load()
    if (failed.length) {
      toast.error('Удаление завершено частично', { description: `Успешно: ${succeeded}. Не удалось удалить: ${failed.map((document) => document.source_file_name ?? document.id).slice(0, 2).join(', ')}.` })
    } else {
      toast.success(`Удалено документов: ${succeeded}`, { description: `Удалено версий показателей: ${deletedFacts}. Восстановлено актуальных версий: ${restoredFacts}.` })
    }
    setBulkDeleting(false)
  }

  function openEdit(document: SourceDocument) {
    setEditing(document)
    setEditForm({ status: document.status, source_export_number: document.source_export_number ?? '', source_export_date: document.source_export_date ?? '' })
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    const { error } = await supabase.from('source_documents').update({ status: editForm.status, source_export_number: editForm.source_export_number || null, source_export_date: editForm.source_export_date || null }).eq('id', editing.id)
    if (error) return toast.error(errorText(error))
    toast.success('Документ обновлён'); setEditing(null); await load()
  }

  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d0d0c8] px-5 py-5"><div><h2 className="text-xl font-semibold tracking-tight">Исходные документы</h2><p className="mt-1 text-sm text-[#6c6e64]">Приватный bucket ras-source-files · до 50 МБ на файл</p></div>{!readOnly && <button className={primaryButtonClass} onClick={() => setUploadOpen(true)} disabled={!companies.length || !periods.length}><Upload size={16} />Загрузить файл</button>}</div>
      {loading ? <Loading /> : documents.length === 0 ? <div className="p-5"><Empty title="Документов пока нет" text="Загрузите XLSX здесь как исходный документ или используйте раздел «Импорт данных» для разбора показателей." /></div> : <>
        <div className="grid gap-3 border-b border-[#d0d0c8] px-5 py-4 md:grid-cols-2 xl:grid-cols-[1.5fr_1fr_0.55fr_0.8fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#74766d]" size={16} />
            <input aria-label="Поиск документов" className={`${inputClass} pl-10 pr-11`} placeholder="Файл, компания, ИНН или выгрузка" value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} />
            {filters.search && <button type="button" aria-label="Очистить поиск документов" title="Очистить поиск" className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-md text-[#6c6e64] transition hover:bg-[#ecece5] hover:text-[#242421] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#626b4d]" onClick={() => setFilters({ ...filters, search: '' })}><X size={16} /></button>}
          </div>
          <select aria-label="Фильтр по компании" className={inputClass} value={filters.company} onChange={(event) => setFilters({ ...filters, company: event.target.value })}><option value="">Все компании</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name} · {company.inn}</option>)}</select>
          <select aria-label="Фильтр по году" className={inputClass} value={filters.year} onChange={(event) => setFilters({ ...filters, year: event.target.value })}><option value="">Все годы</option>{years.map((year) => <option key={year} value={year}>{year}</option>)}</select>
          <select aria-label="Фильтр по статусу" className={inputClass} value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Все статусы</option><option value="uploaded">Загружен</option><option value="processing">Обработка</option><option value="processed">Обработан</option><option value="needs_review">Нужна проверка</option><option value="error">Ошибка</option></select>
          <button type="button" className={secondaryButtonClass} disabled={!hasFilters} onClick={() => setFilters({ search: '', company: '', year: '', status: '' })}>Сбросить</button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d0d0c8] bg-[#efeee8] px-5 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{!readOnly && <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-[#30352b]" aria-label="Выбрать все найденные документы" checked={allFilteredSelected} disabled={!filteredDocuments.length || bulkDeleting || deleting} onChange={toggleAll} />Выбрать все найденные</label>}<span className="text-xs text-[#6c6e64]">Показано: {filteredDocuments.length} из {documents.length}</span></div>
          {!readOnly && <div className="flex flex-wrap items-center gap-3"><span className="text-xs text-[#6c6e64]">Выбрано всего: {selectedIds.size}</span>{selectedIds.size > 0 && <button type="button" className={secondaryButtonClass} disabled={bulkDeleting || deleting} onClick={() => setSelectedIds(new Set())}>Снять выбор</button>}<button type="button" className={dangerButtonClass} disabled={!selectedIds.size || bulkDeleting || deleting} onClick={() => void openBulkDelete()}><Trash2 size={16} />Удалить выбранные{selectedIds.size ? ` (${selectedIds.size})` : ''}</button></div>}
        </div>
        {filteredDocuments.length === 0 ? <div className="p-5"><Empty title="Документы не найдены" text="Измените условия поиска или сбросьте фильтры." /></div> : <div className="grid">{filteredDocuments.map((document) => <article key={document.id} className="grid gap-4 border-b border-[#d0d0c8] px-5 py-5 lg:grid-cols-[1fr_auto]">
          <div className="flex min-w-0 items-start gap-4">
            {!readOnly && <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[#30352b]" aria-label={`Выбрать ${document.source_file_name ?? document.id}`} checked={selectedIds.has(document.id)} disabled={bulkDeleting || deleting} onChange={() => toggleSelected(document.id)} />}
            <FileSpreadsheet className="mt-1 shrink-0 text-[#626b4d]" size={24} />
            <div className="min-w-0"><h3 className="break-words font-medium leading-6">{document.source_file_name ?? 'Без имени'}</h3><p className="mt-1 text-sm text-[#676960]">{document.companies?.name ?? 'Компания'} · ИНН {document.companies?.inn ?? '—'}</p><div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#6c6e64]"><StatusBadge status={document.status} /><span>Основной период: {formatDate(document.reporting_periods?.period_end)}</span><span>Загружен: {new Date(document.created_at).toLocaleString('ru-RU')}</span>{document.source_export_number && <span>Выгрузка: {document.source_export_number}</span>}</div></div>
          </div>
          <div className="flex items-start gap-2"><button className={secondaryButtonClass} onClick={() => void download(document)}><Download size={16} />Скачать</button>{!readOnly && <><button title="Изменить" className="min-h-11 min-w-11 cursor-pointer rounded-md border border-[#b9bab2] hover:bg-[#e7e7df]" onClick={() => openEdit(document)}><Pencil className="inline" size={16} /></button><button title="Удалить импорт" aria-label={`Удалить импорт ${document.source_file_name ?? document.id}`} className="min-h-11 min-w-11 cursor-pointer rounded-md border border-[#b5564f] text-[#8c332e] hover:bg-[#f4e2df]" disabled={bulkDeleting || deleting} onClick={() => void openDelete(document)}><Trash2 className="inline" size={16} /></button></>}</div>
        </article>)}</div>}
      </>}

      {uploadOpen && <Modal title="Загрузка исходного XLSX" description="Файл будет сохранён без разбора показателей. Для импорта данных используйте раздел «Импорт данных»." onClose={() => setUploadOpen(false)}><form onSubmit={upload} className="space-y-4"><Field label="Компания" required><select required className={inputClass} value={uploadForm.company_id} onChange={(e) => setUploadForm({ ...uploadForm, company_id: e.target.value, main_period_id: '' })}><option value="">Выберите компанию</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name} · {company.inn}</option>)}</select></Field><Field label="Основной период" required><select required className={inputClass} value={uploadForm.main_period_id} onChange={(e) => setUploadForm({ ...uploadForm, main_period_id: e.target.value })}><option value="">Выберите период</option>{periods.filter((period) => period.company_id === uploadForm.company_id).map((period) => <option key={period.id} value={period.id}>{formatDate(period.period_end)} · {period.report_kind === 'annual' ? 'Годовой' : 'Промежуточный'}</option>)}</select></Field><Field label="XLSX-файл" required><input required type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className={`${inputClass} h-auto py-2`} onChange={(e) => setUploadForm({ ...uploadForm, file: e.target.files?.[0] ?? null })} /></Field><div className="flex justify-end gap-3 border-t border-[#d0d0c8] pt-5"><button type="button" className={secondaryButtonClass} onClick={() => setUploadOpen(false)}>Отмена</button><button className={primaryButtonClass} disabled={uploading || !uploadForm.file}>{uploading ? 'Загрузка…' : 'Загрузить'}</button></div></form></Modal>}

      {editing && <Modal title="Сведения о документе" description={editing.source_file_name ?? editing.id} onClose={() => setEditing(null)}><form onSubmit={saveEdit} className="space-y-4"><Field label="Статус"><select className={inputClass} value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}><option value="uploaded">Загружен</option><option value="processing">Обработка</option><option value="processed">Обработан</option><option value="needs_review">Нужна проверка</option><option value="error">Ошибка</option></select></Field><Field label="Номер выгрузки"><input className={inputClass} value={editForm.source_export_number} onChange={(e) => setEditForm({ ...editForm, source_export_number: e.target.value })} /></Field><Field label="Дата выгрузки"><input type="date" className={inputClass} value={editForm.source_export_date} onChange={(e) => setEditForm({ ...editForm, source_export_date: e.target.value })} /></Field><div className="flex justify-end gap-3 border-t border-[#d0d0c8] pt-5"><button type="button" className={secondaryButtonClass} onClick={() => setEditing(null)}>Отмена</button><button className={primaryButtonClass}>Сохранить</button></div></form></Modal>}
      {bulkDeleteOpen && <Modal title={`Удалить выбранные документы: ${selectedIds.size}?`} description="Будут удалены документы, исходные файлы и связанные версии показателей." onClose={() => { if (!bulkDeleting) setBulkDeleteOpen(false) }}>
        <div className="space-y-4">
          <div className="flex items-start gap-3 border border-[#b5564f] bg-[#f4e2df] p-4 text-sm text-[#74352f]"><AlertTriangle className="mt-0.5 shrink-0" size={19} /><div><p className="font-medium">Действие необратимо</p><p className="mt-1 leading-6">Всего связанных версий показателей: <strong>{bulkDeleteCount === null ? 'подсчёт…' : bulkDeleteCount}</strong>.</p></div></div>
          <p className="text-sm leading-6 text-[#62645b]">Документы обрабатываются последовательно. Предыдущие актуальные версии будут восстановлены автоматически. Компании и отчётные периоды сохранятся.</p>
          {bulkDeleting && <p className="text-sm font-medium text-[#62645b]" role="status">Удалено {bulkProgress.done} из {bulkProgress.total}…</p>}
          <div className="flex flex-wrap justify-end gap-3 border-t border-[#d0d0c8] pt-5"><button type="button" className={secondaryButtonClass} disabled={bulkDeleting} onClick={() => setBulkDeleteOpen(false)}>Отмена</button><button type="button" className={dangerButtonClass} disabled={bulkDeleting || bulkDeleteCount === null} onClick={() => void confirmBulkDelete()}><Trash2 size={16} />{bulkDeleting ? `Удаляем ${bulkProgress.done}/${bulkProgress.total}…` : 'Удалить безвозвратно'}</button></div>
        </div>
      </Modal>}

      {deleteTarget && <Modal title="Удалить импорт?" description={deleteTarget.source_file_name ?? deleteTarget.id} onClose={() => { if (!deleting) setDeleteTarget(null) }}>
        <div className="space-y-4">
          <div className="flex items-start gap-3 border border-[#b5564f] bg-[#f4e2df] p-4 text-sm text-[#74352f]"><AlertTriangle className="mt-0.5 shrink-0" size={19} /><div><p className="font-medium">Действие необратимо</p><p className="mt-1 leading-6">Будут удалены документ, исходный файл и связанные версии показателей: <strong>{deleteCount === null ? 'подсчёт…' : deleteCount}</strong>.</p></div></div>
          <p className="text-sm leading-6 text-[#62645b]">Если удаляется актуальная версия показателя, предыдущая версия из другого документа или ручной правки будет восстановлена автоматически. Компания и отчётные периоды сохранятся.</p>
          <div className="flex flex-wrap justify-end gap-3 border-t border-[#d0d0c8] pt-5"><button type="button" className={secondaryButtonClass} disabled={deleting} onClick={() => setDeleteTarget(null)}>Отмена</button><button type="button" className={dangerButtonClass} disabled={deleting || deleteCount === null} onClick={() => void confirmDelete()}><Trash2 size={16} />{deleting ? 'Удаляем…' : 'Удалить безвозвратно'}</button></div>
        </div>
      </Modal>}
    </section>
  )
}
