import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, Building2, CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { errorText, supabase } from '../lib/supabase'
import type { Company, Period } from '../types'
import { formatDate, unitNames } from '../types'
import { Empty, Field, Loading, Modal, ConfirmDialog, inputClass, primaryButtonClass, secondaryButtonClass } from './Ui'

const emptyCompany = { inn: '', name: '', kpp: '', okpo: '', ogrn: '', legal_form: '', address: '', industry: '' }
const emptyPeriod = { period_start: '', period_end: '', report_kind: 'annual', unit: 'RUB_thousand' }
type DeleteTarget = { kind: 'company'; value: Company } | { kind: 'period'; value: Period }
type BlockedTarget =
  | { kind: 'company'; value: Company; periods: number }
  | { kind: 'period'; value: Period; facts: number; documents: number }
type RegistryProps = { onNavigate: (tab: 'facts' | 'documents') => void; readOnly?: boolean }

export default function Registry({ onNavigate, readOnly = false }: RegistryProps) {
  const [companies, setCompanies] = useState<Company[]>([])
  const [periods, setPeriods] = useState<Period[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [companyModal, setCompanyModal] = useState<'new' | Company | null>(null)
  const [companyForm, setCompanyForm] = useState(emptyCompany)
  const [periodModal, setPeriodModal] = useState<'new' | Period | null>(null)
  const [periodForm, setPeriodForm] = useState(emptyPeriod)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [blockedTarget, setBlockedTarget] = useState<BlockedTarget | null>(null)
  const [checkingDelete, setCheckingDelete] = useState<string | null>(null)

  const loadCompanies = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase.from('companies').select('*').order('name')
    setLoading(false)
    if (error) return toast.error('Не удалось загрузить компании', { description: errorText(error) })
    setCompanies(data ?? [])
    setSelected((current) => current && data?.some((item) => item.id === current) ? current : data?.[0]?.id ?? null)
  }, [])

  useEffect(() => { void loadCompanies() }, [loadCompanies])
  useEffect(() => {
    if (!selected) { setPeriods([]); return }
    void supabase.from('reporting_periods').select('*').eq('company_id', selected).order('period_end', { ascending: false }).then(({ data, error }) => {
      if (error) toast.error('Не удалось загрузить периоды', { description: errorText(error) })
      else setPeriods(data ?? [])
    })
  }, [selected])

  async function reloadPeriods() {
    if (!selected) return
    const { data, error } = await supabase.from('reporting_periods').select('*').eq('company_id', selected).order('period_end', { ascending: false })
    if (error) toast.error(errorText(error)); else setPeriods(data ?? [])
  }

  function openCompany(value: 'new' | Company) {
    setCompanyModal(value)
    setCompanyForm(value === 'new' ? emptyCompany : {
      inn: value.inn, name: value.name, kpp: value.kpp ?? '', okpo: value.okpo ?? '', ogrn: value.ogrn ?? '',
      legal_form: value.legal_form ?? '', address: value.address ?? '', industry: value.industry ?? '',
    })
  }

  async function saveCompany(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    const payload = Object.fromEntries(Object.entries(companyForm).map(([key, value]) => [key, value || null]))
    const result = companyModal === 'new'
      ? await supabase.from('companies').insert(payload).select().single()
      : await supabase.from('companies').update(payload).eq('id', (companyModal as Company).id).select().single()
    setSaving(false)
    if (result.error) return toast.error('Ошибка сохранения', { description: errorText(result.error) })
    toast.success(companyModal === 'new' ? 'Компания добавлена' : 'Компания обновлена')
    setCompanyModal(null)
    await loadCompanies()
    if (companyModal === 'new') setSelected(result.data.id)
  }

  async function removeCompany(company: Company) {
    if (checkingDelete) return
    setCheckingDelete(company.id)
    try {
      const { count, error: countError } = await supabase.from('reporting_periods').select('id', { count: 'exact', head: true }).eq('company_id', company.id)
      if (countError) throw countError
      if (count) setBlockedTarget({ kind: 'company', value: company, periods: count })
      else setDeleteTarget({ kind: 'company', value: company })
    } catch (error) {
      toast.error('Не удалось проверить зависимости', { description: errorText(error) })
    } finally {
      setCheckingDelete(null)
    }
  }

  function openPeriod(value: 'new' | Period) {
    setPeriodModal(value)
    setPeriodForm(value === 'new' ? emptyPeriod : { period_start: value.period_start, period_end: value.period_end, report_kind: value.report_kind, unit: value.unit })
  }

  async function savePeriod(event: FormEvent) {
    event.preventDefault()
    if (!selected) return
    setSaving(true)
    const payload = { ...periodForm, company_id: selected, standard: 'RAS' }
    const result = periodModal === 'new'
      ? await supabase.from('reporting_periods').insert(payload)
      : await supabase.from('reporting_periods').update(payload).eq('id', (periodModal as Period).id)
    setSaving(false)
    if (result.error) return toast.error('Ошибка сохранения периода', { description: errorText(result.error) })
    toast.success(periodModal === 'new' ? 'Период добавлен' : 'Период обновлён')
    setPeriodModal(null)
    await reloadPeriods()
  }

  async function removePeriod(period: Period) {
    if (checkingDelete) return
    setCheckingDelete(period.id)
    try {
      const [factsResult, documentsResult] = await Promise.all([
        supabase.from('report_facts').select('id', { count: 'exact', head: true }).eq('period_id', period.id),
        supabase.from('source_documents').select('id', { count: 'exact', head: true }).eq('main_period_id', period.id),
      ])
      if (factsResult.error) throw factsResult.error
      if (documentsResult.error) throw documentsResult.error
      const facts = factsResult.count ?? 0
      const documents = documentsResult.count ?? 0
      if (facts + documents > 0) setBlockedTarget({ kind: 'period', value: period, facts, documents })
      else setDeleteTarget({ kind: 'period', value: period })
    } catch (error) {
      toast.error('Не удалось проверить зависимости', { description: errorText(error) })
    } finally {
      setCheckingDelete(null)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    const result = deleteTarget.kind === 'company'
      ? await supabase.from('companies').delete().eq('id', deleteTarget.value.id)
      : await supabase.from('reporting_periods').delete().eq('id', deleteTarget.value.id)
    if (result.error) toast.error('Ошибка удаления', { description: errorText(result.error) })
    else {
      toast.success(deleteTarget.kind === 'company' ? 'Компания удалена' : 'Период удалён')
      if (deleteTarget.kind === 'company') await loadCompanies()
      else await reloadPeriods()
      setDeleteTarget(null)
    }
    setDeleting(false)
  }

  return (
    <div className="grid min-h-[calc(100dvh-73px)] lg:grid-cols-[360px_1fr]">
      <aside className="flex flex-col border-b border-[#d0d0c8] lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-3 border-b border-[#d0d0c8] px-5 py-4"><div><h2 className="font-semibold">Компании</h2><p className="mt-1 text-xs text-[#74766d]">{companies.length} в реестре</p></div>{!readOnly && <button className={primaryButtonClass} onClick={() => openCompany('new')}><Plus size={16} />Добавить</button>}</div>
        {loading ? <Loading /> : companies.length === 0 ? <div className="p-5"><Empty title="Пока нет компаний" text="Добавьте компанию вручную или загрузите первый файл ГИР БФО через раздел «Импорт данных»." /></div> : <div>{companies.map((company) => <div key={company.id} className={`group border-b border-[#d8d8d0] ${selected === company.id ? 'bg-[#e3e5d9]' : 'hover:bg-[#ecece5]'}`}>
          <button className="w-full cursor-pointer px-5 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#626b4d]" onClick={() => setSelected(company.id)}><span className="flex items-start gap-3"><Building2 className="mt-0.5 shrink-0 text-[#656b55]" size={18} /><span><span className="block text-[15px] font-medium leading-5">{company.name}</span><span className="mt-1 block text-xs text-[#74766d]">ИНН {company.inn}</span></span></span></button>
          {!readOnly && <div className="flex justify-end gap-1 px-3 pb-2"><button className="min-h-9 cursor-pointer rounded px-3 text-xs text-[#5e6057] hover:bg-[#dcded2]" onClick={() => openCompany(company)}><Pencil className="mr-1 inline" size={13} />Изменить</button><button className="min-h-9 cursor-pointer rounded px-3 text-xs text-[#8c332e] hover:bg-[#f0dcd8] disabled:cursor-not-allowed disabled:opacity-50" disabled={checkingDelete !== null} onClick={() => void removeCompany(company)}><Trash2 className="mr-1 inline" size={13} />{checkingDelete === company.id ? 'Проверка…' : 'Удалить'}</button></div>}
        </div>)}</div>}
      </aside>
      <section className="flex min-w-0 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d0d0c8] px-5 py-4"><div><h2 className="font-semibold">Отчётные периоды</h2><p className="mt-1 text-xs text-[#74766d]">{readOnly ? 'Просмотр периодов выбранной компании' : 'Удаление доступно после очистки связанных документов и показателей'}</p></div>{!readOnly && <button className={secondaryButtonClass} disabled={!selected} onClick={() => openPeriod('new')}><Plus size={16} />Добавить период</button>}</div>
        {!selected ? <div className="p-5"><Empty title="Выберите компанию" text="Здесь появятся её отчётные периоды." /></div> : periods.length === 0 ? <div className="p-5"><Empty title="Нет периодов" text="Добавьте период вручную или импортируйте XLSX." /></div> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-collapse text-left text-sm"><thead><tr className="border-b border-[#bcbdb4] bg-[#e9e9e1] text-xs text-[#5d5f56]"><th className="px-5 py-3 font-medium">Период</th><th className="px-5 py-3 font-medium">Тип</th><th className="px-5 py-3 font-medium">Стандарт</th><th className="px-5 py-3 font-medium">Единицы</th><th aria-label="Действия" className="px-5 py-3 font-medium"></th></tr></thead><tbody>{periods.map((period) => <tr key={period.id} className="border-b border-[#d8d8d0] hover:bg-[#ecece5]"><td className="px-5 py-4"><CalendarDays className="mr-2 inline text-[#6c715c]" size={16} />{formatDate(period.period_start)} — {formatDate(period.period_end)}</td><td className="px-5 py-4">{period.report_kind === 'annual' ? 'Годовой' : 'Промежуточный'}</td><td className="px-5 py-4">{period.standard}</td><td className="px-5 py-4">{unitNames[period.unit]}</td><td className="px-5 py-3 text-right">{!readOnly && <><button className="mr-1 min-h-9 cursor-pointer rounded px-3 text-xs hover:bg-[#dcded2]" onClick={() => openPeriod(period)}>Изменить</button><button className="min-h-9 cursor-pointer rounded px-3 text-xs text-[#8c332e] hover:bg-[#f0dcd8] disabled:cursor-not-allowed disabled:opacity-50" disabled={checkingDelete !== null} onClick={() => void removePeriod(period)}>{checkingDelete === period.id ? 'Проверка…' : 'Удалить'}</button></>}</td></tr>)}</tbody></table></div>}
      </section>

      {blockedTarget && <Modal title="Что мешает удалению" description={blockedTarget.kind === 'company' ? blockedTarget.value.name : `Период по ${formatDate(blockedTarget.value.period_end)}`} onClose={() => setBlockedTarget(null)}>
        <div className="space-y-5">
          <div className="flex items-start gap-3 border border-[#d7cbaa] bg-[#eee7d6] p-4 text-sm text-[#665735]"><AlertTriangle className="mt-0.5 shrink-0" size={19} /><p className="leading-6">{blockedTarget.kind === 'company' ? 'Сначала нужно удалить отчётные периоды компании. Перед этим очистите связанные с ними документы и показатели.' : 'Период нельзя удалить отдельно от связанных данных. Сначала удалите их, затем вернитесь в реестр.'}</p></div>
          {blockedTarget.kind === 'company' ? <div className="grid grid-cols-1 gap-px bg-[#d0d0c8]"><div className="bg-[#efeee8] p-4"><span className="block text-xs text-[#6c6e64]">Связанных периодов</span><strong className="mt-1 block font-mono text-2xl">{blockedTarget.periods}</strong></div></div> : <div className="grid grid-cols-2 gap-px bg-[#d0d0c8]"><div className="bg-[#efeee8] p-4"><span className="block text-xs text-[#6c6e64]">Документов</span><strong className="mt-1 block font-mono text-2xl">{blockedTarget.documents}</strong></div><div className="bg-[#efeee8] p-4"><span className="block text-xs text-[#6c6e64]">Версий показателей</span><strong className="mt-1 block font-mono text-2xl">{blockedTarget.facts}</strong></div></div>}
          <p className="text-sm leading-6 text-[#62645b]">{blockedTarget.kind === 'period' ? 'Учитываются все записи report_facts, включая исторические и мягко удалённые версии. Это защищает целостность хранимой отчётности.' : 'Удаление компании станет доступно, когда у неё не останется отчётных периодов.'}</p>
          <div className="flex flex-wrap justify-end gap-3 border-t border-[#d0d0c8] pt-5">
            <button type="button" className={secondaryButtonClass} onClick={() => setBlockedTarget(null)}>Закрыть</button>
            {blockedTarget.kind === 'company' && <button type="button" className={primaryButtonClass} onClick={() => { setSelected(blockedTarget.value.id); setBlockedTarget(null) }}>Показать периоды</button>}
            {blockedTarget.kind === 'period' && blockedTarget.facts > 0 && <button type="button" className={secondaryButtonClass} onClick={() => { setBlockedTarget(null); onNavigate('facts') }}>Перейти к показателям</button>}
            {blockedTarget.kind === 'period' && blockedTarget.documents > 0 && <button type="button" className={primaryButtonClass} onClick={() => { setBlockedTarget(null); onNavigate('documents') }}>Перейти к документам</button>}
          </div>
        </div>
      </Modal>}

      {deleteTarget && <ConfirmDialog title={deleteTarget.kind === 'company' ? 'Удалить компанию?' : 'Удалить отчётный период?'} description={deleteTarget.kind === 'company' ? deleteTarget.value.name : formatDate(deleteTarget.value.period_end)} busy={deleting} onClose={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()}>{deleteTarget.kind === 'company' ? 'Компания будет удалена из реестра. Это действие нельзя отменить.' : 'Период будет удалён из реестра. Связанных показателей и документов у него нет.'}</ConfirmDialog>}

      {companyModal && <Modal title={companyModal === 'new' ? 'Новая компания' : 'Редактирование компании'} onClose={() => setCompanyModal(null)}><form onSubmit={saveCompany} className="grid gap-4 sm:grid-cols-2"><Field label="Название" required><input required className={inputClass} value={companyForm.name} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} /></Field><Field label="ИНН" required><input required pattern="\d{10}|\d{12}" title="10 или 12 цифр" className={inputClass} value={companyForm.inn} onChange={(e) => setCompanyForm({ ...companyForm, inn: e.target.value.replace(/\D/g, '') })} /></Field><Field label="КПП"><input className={inputClass} value={companyForm.kpp} onChange={(e) => setCompanyForm({ ...companyForm, kpp: e.target.value })} /></Field><Field label="ОКПО"><input className={inputClass} value={companyForm.okpo} onChange={(e) => setCompanyForm({ ...companyForm, okpo: e.target.value })} /></Field><Field label="ОГРН"><input className={inputClass} value={companyForm.ogrn} onChange={(e) => setCompanyForm({ ...companyForm, ogrn: e.target.value })} /></Field><Field label="Организационно-правовая форма"><input className={inputClass} value={companyForm.legal_form} onChange={(e) => setCompanyForm({ ...companyForm, legal_form: e.target.value })} /></Field><div className="sm:col-span-2"><Field label="Адрес"><input className={inputClass} value={companyForm.address} onChange={(e) => setCompanyForm({ ...companyForm, address: e.target.value })} /></Field></div><div className="sm:col-span-2"><Field label="Отрасль"><input className={inputClass} value={companyForm.industry} onChange={(e) => setCompanyForm({ ...companyForm, industry: e.target.value })} /></Field></div><div className="flex flex-wrap justify-end gap-3 border-t border-[#d0d0c8] pt-5 sm:col-span-2"><button type="button" className={secondaryButtonClass} onClick={() => setCompanyModal(null)}>Отмена</button><button className={primaryButtonClass} disabled={saving}>{saving ? 'Сохранение…' : 'Сохранить'}</button></div></form></Modal>}

      {periodModal && <Modal title={periodModal === 'new' ? 'Новый период' : 'Редактирование периода'} onClose={() => setPeriodModal(null)}><form onSubmit={savePeriod} className="grid gap-4 sm:grid-cols-2"><Field label="Начало периода" required><input required type="date" className={inputClass} value={periodForm.period_start} onChange={(e) => setPeriodForm({ ...periodForm, period_start: e.target.value })} /></Field><Field label="Конец периода" required><input required type="date" className={inputClass} value={periodForm.period_end} onChange={(e) => setPeriodForm({ ...periodForm, period_end: e.target.value })} /></Field><Field label="Тип"><select className={inputClass} value={periodForm.report_kind} onChange={(e) => setPeriodForm({ ...periodForm, report_kind: e.target.value })}><option value="annual">Годовой</option><option value="interim">Промежуточный</option></select></Field><Field label="Единица измерения"><select className={inputClass} value={periodForm.unit} onChange={(e) => setPeriodForm({ ...periodForm, unit: e.target.value })}><option value="RUB">Рубли</option><option value="RUB_thousand">Тыс. руб.</option><option value="RUB_million">Млн руб.</option></select></Field><div className="flex justify-end gap-3 border-t border-[#d0d0c8] pt-5 sm:col-span-2"><button type="button" className={secondaryButtonClass} onClick={() => setPeriodModal(null)}>Отмена</button><button className={primaryButtonClass} disabled={saving}>{saving ? 'Сохранение…' : 'Сохранить'}</button></div></form></Modal>}
    </div>
  )
}
