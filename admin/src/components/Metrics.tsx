/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Calculator, Pencil, Plus, Save, Trash2, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { errorText, supabase } from '../lib/supabase'
import { emptyMetricTerm, expressionUsesMetric, formatMetricValue, metricExpressionText, metricFormulaText, newMetricKey, suggestIndustryProfile, termsToExpression } from '../lib/semantics'
import type { Company, CompanyIndustryProfile, IndustryProfile, LineMapping, MetricDefinition, MetricFormat, MetricSource, MetricTerm, MetricValue, Period } from '../types'
import { formatDate, unitNames } from '../types'
import { ConfirmDialog, Empty, Field, Loading, Modal, inputClass, primaryButtonClass, secondaryButtonClass } from './Ui'

type BuilderState = {
  id: string | null
  name: string
  category: string
  format: MetricFormat
  terms: MetricTerm[]
}

const categories = ['Ликвидность', 'Устойчивость', 'Рентабельность', 'Денежный поток', 'Деловая активность', 'Прочее']
const sourceNames: Record<MetricSource, string> = { BS: 'Баланс', IS: 'ОФР', CF: 'ОДДС', METRIC: 'Метрика', CONST: 'Число' }
const termInputClass = 'h-11 lg:h-9 w-full min-w-0 rounded-md border border-[#c9c9c2] bg-[#fbfaf7] px-3 text-sm lg:text-xs text-[#242421] outline-none transition placeholder:text-[#85857e] focus:border-[#626b4d] focus:ring-2 focus:ring-[#626b4d]/20 disabled:cursor-not-allowed disabled:opacity-50'
const bracketInputClass = `${termInputClass} !px-2 !text-xs text-center [text-align-last:center] [&>option]:px-2 [&>option]:text-center`

function newBuilder(): BuilderState {
  return {
    id: null, name: '', category: 'Ликвидность', format: 'ratio',
    terms: [
      { op: '+', open: '(', close: '', src: 'BS', el: '1200', vt: 'end' },
      { op: '-', open: '', close: ')', src: 'BS', el: '1210', vt: 'end' },
      { op: '/', open: '', close: '', src: 'BS', el: '1500', vt: 'end' },
    ],
  }
}

function MetricFormula({ formulaText, expressionText }: { formulaText: string; expressionText?: string | null }) {
  const [rawExpression, ...guardParts] = formulaText.split(';')
  const expression = expressionText?.trim() || rawExpression.trim() || 'Формула хранится в JSON'
  const [rawCondition, ...resultParts] = guardParts.join(';').split('→')
  const condition = rawCondition.trim()
  const result = resultParts.join('→').trim()

  return (
    <div className="flex min-h-[42px] min-w-0 flex-col justify-center gap-1">
      <span className="block min-w-0 font-mono text-[13px] font-medium leading-5 text-[#34372f] [overflow-wrap:anywhere]">{expression}</span>
      {(condition || result) && (
        <p className="m-0 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] leading-[17px] text-[#74766d]">
          <span className="text-[#85877d]">Условие:</span>
          {condition && <span>{condition}</span>}
          {result && <ArrowRight className="h-[13px] w-[13px] shrink-0 self-center" strokeWidth={1.5} aria-hidden="true" />}
          {result && <span>{result}</span>}
        </p>
      )}
    </div>
  )
}

export default function Metrics({ readOnly = false }: { readOnly?: boolean }) {
  const [companies, setCompanies] = useState<Company[]>([])
  const [periods, setPeriods] = useState<Period[]>([])
  const [mappings, setMappings] = useState<LineMapping[]>([])
  const [definitions, setDefinitions] = useState<MetricDefinition[]>([])
  const [values, setValues] = useState<MetricValue[]>([])
  const [industryProfiles, setIndustryProfiles] = useState<IndustryProfile[]>([])
  const [companyProfile, setCompanyProfile] = useState<CompanyIndustryProfile | null>(null)
  const [profileSaving, setProfileSaving] = useState(false)
  const [filters, setFilters] = useState({ company: '', period: '', category: '' })
  const [loading, setLoading] = useState(true)
  const [valuesLoading, setValuesLoading] = useState(false)
  const [builder, setBuilder] = useState<BuilderState | null>(null)
  const [preview, setPreview] = useState<{ loading: boolean; value: number | null; attempted: boolean }>({ loading: false, value: null, attempted: false })
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MetricDefinition | null>(null)
  const [deleting, setDeleting] = useState(false)

  const loadDefinitions = useCallback(async () => {
    const { data, error } = await supabase.from('metric_definitions').select('*').order('is_builtin', { ascending: false }).order('name')
    if (error) toast.error('Не удалось загрузить каталог метрик', { description: errorText(error) })
    else setDefinitions((data ?? []) as MetricDefinition[])
  }, [])

  const loadValues = useCallback(async () => {
    if (!filters.company || !filters.period) { setValues([]); return }
    setValuesLoading(true)
    const { data, error } = await supabase.from('metric_values').select('*').eq('company_id', filters.company).eq('period_id', filters.period)
    setValuesLoading(false)
    if (error) toast.error('Не удалось рассчитать показатели', { description: errorText(error) })
    else setValues((data ?? []) as MetricValue[])
  }, [filters.company, filters.period])

  const loadCompanyProfile = useCallback(async () => {
    if (!filters.company) { setCompanyProfile(null); return }
    const { data, error } = await supabase.from('company_industry_profiles').select('*').eq('company_id', filters.company).maybeSingle()
    if (error) toast.error('Не удалось загрузить профиль компании', { description: errorText(error) })
    else setCompanyProfile((data ?? null) as CompanyIndustryProfile | null)
  }, [filters.company])

  useEffect(() => { void loadCompanyProfile() }, [loadCompanyProfile])

  useEffect(() => {
    void Promise.all([
      supabase.from('companies').select('*').order('name'),
      supabase.from('reporting_periods').select('*').order('period_end', { ascending: false }),
      supabase.from('line_mappings').select('*').order('statement').order('source_code'),
      supabase.from('industry_profiles').select('*').order('name'),
      loadDefinitions(),
    ]).then(([companyResult, periodResult, mappingResult, profileResult]) => {
      if (companyResult.error) toast.error(errorText(companyResult.error)); else setCompanies(companyResult.data ?? [])
      if (periodResult.error) toast.error(errorText(periodResult.error)); else setPeriods(periodResult.data ?? [])
      if (mappingResult.error) toast.error(errorText(mappingResult.error)); else setMappings(mappingResult.data ?? [])
      if (profileResult.error) toast.error(errorText(profileResult.error)); else setIndustryProfiles((profileResult.data ?? []) as IndustryProfile[])
      const firstCompany = companyResult.data?.[0]
      const firstPeriod = periodResult.data?.find((period) => period.company_id === firstCompany?.id)
      if (firstCompany && firstPeriod) setFilters((current) => ({ ...current, company: current.company || firstCompany.id, period: current.period || firstPeriod.id }))
      setLoading(false)
    })
  }, [loadDefinitions])

  useEffect(() => { void loadValues() }, [loadValues])

  const codeNames = useMemo(() => Object.fromEntries(mappings.map((mapping) => [`${mapping.statement}:${mapping.source_code}`, `${mapping.source_code} · ${mapping.canonical_name}`])), [mappings])
  const metricNames = useMemo(() => Object.fromEntries(definitions.map((definition) => [definition.id, definition.name])), [definitions])
  const valueById = useMemo(() => new Map(values.map((value) => [value.metric_id, value.value])), [values])
  const visibleDefinitions = useMemo(() => definitions.filter((definition) => !filters.category || definition.category === filters.category), [definitions, filters.category])
  const universalProfile = industryProfiles.find((profile) => profile.profile_key === 'universal')
  const selectedProfileId = companyProfile?.profile_id ?? universalProfile?.id ?? ''
  const selectedProfileName = industryProfiles.find((profile) => profile.id === selectedProfileId)?.name ?? 'Универсальный'
  const suggestedProfile = suggestIndustryProfile(companyProfile?.okved_code ?? '', industryProfiles)
  const expression = builder ? termsToExpression(builder.terms) : null
  const previewFormat = builder?.format ?? 'ratio'
  const selectedPeriod = periods.find((period) => period.id === filters.period)
  const displayUnit = selectedPeriod?.unit ?? 'RUB'
  const deleteDependents = deleteTarget
    ? definitions.filter((definition) => definition.id !== deleteTarget.id && expressionUsesMetric(definition.expression, deleteTarget.id))
    : []
  const formulaText = builder ? metricFormulaText(builder.terms, codeNames, metricNames) : ''
  const nameError = builder && !builder.name.trim() ? 'Укажите название показателя' : ''
  const formulaError = builder && !expression ? 'Проверьте элементы формулы и баланс скобок' : ''
  const builderError = nameError || formulaError

  const closeBuilder = useCallback(() => setBuilder(null), [])

  function selectCompany(companyId: string) {
    const period = periods.find((item) => item.company_id === companyId)
    setFilters({ ...filters, company: companyId, period: period?.id ?? '' })
  }

  function updateCompanyProfile(patch: Partial<CompanyIndustryProfile>) {
    setCompanyProfile((current) => ({
      profile_id: selectedProfileId, okved_code: '', source: 'manual',
      created_by: null, created_at: '', updated_at: '', ...current, ...patch, company_id: filters.company,
    }))
  }

  function updateBuilder(patch: Partial<BuilderState>) {
    setBuilder((current) => current ? { ...current, ...patch } : current)
    setPreview({ loading: false, value: null, attempted: false })
  }

  function updateTerm(index: number, patch: Partial<MetricTerm>) {
    if (!builder) return
    const terms = builder.terms.map((term, termIndex) => termIndex === index ? { ...term, ...patch } : term)
    updateBuilder({ terms })
  }

  function changeSource(index: number, src: MetricSource) {
    if (!builder) return
    let el = ''
    let vt: MetricTerm['vt'] = src === 'BS' ? 'end' : 'period'
    if (src === 'METRIC') {
      el = definitions.find((definition) => definition.id !== builder.id && definition.is_active)?.id ?? ''
      vt = 'end'
    } else if (src === 'CONST') {
      vt = 'end'
    } else {
      el = mappings.find((mapping) => mapping.statement === src)?.source_code ?? ''
    }
    updateTerm(index, { src, el, vt, konst: src === 'CONST' ? '1' : undefined })
  }

  function openEdit(definition: MetricDefinition) {
    setBuilder({
      id: definition.id, name: definition.name, category: definition.category, format: definition.format, terms: definition.terms,
    })
    setPreview({ loading: false, value: null, attempted: false })
  }

  async function calculatePreview() {
    if (!expression || !filters.period) return
    setPreview({ loading: true, value: null, attempted: true })
    const { data, error } = await supabase.rpc('evaluate_metric_expression', { p_period_id: filters.period, p_expression: expression })
    if (error) {
      setPreview({ loading: false, value: null, attempted: true })
      toast.error('Не удалось рассчитать предпросмотр', { description: errorText(error) })
    } else setPreview({ loading: false, value: data, attempted: true })
  }

  async function saveMetric() {
    if (!builder || !expression || builderError) return
    setSaving(true)
    const payload = {
      name: builder.name.trim(), category: builder.category, format: builder.format,
      expression, terms: builder.terms, formula_text: formulaText, is_active: true,
    }
    const result = builder.id
      ? await supabase.from('metric_definitions').update(payload).eq('id', builder.id)
      : await supabase.from('metric_definitions').insert({ ...payload, metric_key: newMetricKey() })
    setSaving(false)
    if (result.error) return toast.error('Не удалось сохранить показатель', { description: errorText(result.error) })
    toast.success(builder.id ? 'Показатель обновлён' : 'Показатель добавлен в семантический слой')
    closeBuilder()
    await Promise.all([loadDefinitions(), loadValues()])
  }

  async function saveCompanyProfile() {
    if (!filters.company || !selectedProfileId || profileSaving) return
    setProfileSaving(true)
    const source = suggestedProfile?.id === selectedProfileId && companyProfile?.okved_code ? 'okved' : 'manual'
    const { error } = await supabase.from('company_industry_profiles').upsert({
      company_id: filters.company, profile_id: selectedProfileId, okved_code: companyProfile?.okved_code?.trim() || null, source,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'company_id' })
    setProfileSaving(false)
    if (error) return toast.error('Не удалось сохранить профиль', { description: errorText(error) })
    toast.success(`Профиль сохранён: ${selectedProfileName}`)
    await Promise.all([loadCompanyProfile(), loadValues()])
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    const { error } = await supabase.from('metric_definitions').delete().eq('id', deleteTarget.id)
    setDeleting(false)
    if (error) return toast.error('Не удалось удалить показатель', { description: errorText(error) })
    toast.success('Пользовательский показатель удалён')
    setDeleteTarget(null)
    await Promise.all([loadDefinitions(), loadValues()])
  }

  return (
    <section className="min-w-0">
      <div className="border-b border-[#d0d0c8] px-5 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><h2 className="text-xl font-semibold tracking-tight">Семантический слой</h2><p className="mt-1 text-sm text-[#6c6e64]">Каталог метрик FinAnalyst, формулы и расчёт показателей. Денежные результаты показаны в размерности выбранного периода.</p></div>
          {!readOnly && <button className={primaryButtonClass} onClick={() => { setBuilder(newBuilder()); setPreview({ loading: false, value: null, attempted: false }) }}><Plus size={16} />Новый показатель</button>}
        </div>
        <div className="mt-5 grid gap-3 md:grid-cols-3">
          <select aria-label="Компания для расчёта" className={inputClass} value={filters.company} onChange={(event) => selectCompany(event.target.value)}><option value="">Выберите компанию</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name} · {company.inn}</option>)}</select>
          <select aria-label="Период для расчёта" className={inputClass} value={filters.period} onChange={(event) => setFilters({ ...filters, period: event.target.value })}><option value="">Выберите период</option>{periods.filter((period) => period.company_id === filters.company).map((period) => <option key={period.id} value={period.id}>{formatDate(period.period_end)} · {period.report_kind === 'annual' ? 'Годовой' : 'Промежуточный'}</option>)}</select>
          <select aria-label="Категория показателей" className={inputClass} value={filters.category} onChange={(event) => setFilters({ ...filters, category: event.target.value })}><option value="">Все категории</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}</select>
        </div>
        <div className="mt-4 grid gap-3 border-t border-[#deded6] pt-4 md:grid-cols-[1fr_1fr_auto]">
          <Field label="ОКВЭД 2"><input className={inputClass} value={companyProfile?.okved_code ?? ''} disabled={!filters.company || readOnly} onChange={(event) => updateCompanyProfile({ okved_code: event.target.value })} placeholder="Например, 52.21" /></Field>
          <Field label="Отраслевой профиль"><select className={inputClass} value={selectedProfileId} disabled={!filters.company || !industryProfiles.length || readOnly} onChange={(event) => updateCompanyProfile({ profile_id: event.target.value, source: 'manual' })}>{industryProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></Field>
          {!readOnly && <div className="flex items-end"><button type="button" className={secondaryButtonClass} disabled={!filters.company || !selectedProfileId || profileSaving} onClick={() => void saveCompanyProfile()}>{profileSaving ? 'Сохраняем…' : 'Сохранить профиль'}</button></div>}
        </div>
        {suggestedProfile && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#62645b]"><span>По ОКВЭД рекомендуется профиль «{suggestedProfile.name}».</span>{!readOnly && suggestedProfile.id !== selectedProfileId && <button type="button" className="min-h-11 cursor-pointer rounded-md px-3 font-medium text-[#455238] underline decoration-[#9ca58e] underline-offset-4 hover:bg-[#e7e7df]" onClick={() => updateCompanyProfile({ profile_id: suggestedProfile.id, source: 'okved' })}>Применить рекомендацию</button>}</div>}
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#6c6e64]"><span>Профиль: {selectedProfileName}</span><span>Встроенных: {definitions.filter((definition) => definition.is_builtin).length}</span><span>Пользовательских: {definitions.filter((definition) => !definition.is_builtin).length}</span><span>Пороги оценки отключены; структура для будущих профильных нормативов зарезервирована.</span></div>
      </div>

      {loading ? <Loading /> : visibleDefinitions.length === 0 ? <div className="p-5"><Empty title="Показатели не найдены" text="Примените SQL семантического слоя, выберите другую категорию или создайте новый показатель." /></div> : <div className="overflow-x-auto"><table className="w-full min-w-[1000px] table-fixed border-collapse text-left text-sm"><colgroup><col className="w-[34%]" /><col className="w-[26%]" /><col className="w-[9%]" /><col className="w-[12%]" /><col className="w-[19%]" /></colgroup><thead><tr className="border-b border-[#bcbdb4] bg-[#e9e9e1] text-xs text-[#5d5f56]"><th className="px-4 py-3 font-medium">Показатель</th><th className="px-4 py-3 font-medium">Формула</th><th className="px-4 py-3 text-right font-medium">Значение</th><th className="px-4 py-3 font-medium">Тип</th><th className="px-4 py-3 text-right font-medium">Действия</th></tr></thead><tbody>{visibleDefinitions.map((definition) => <tr key={definition.id} className="border-b border-[#d8d8d0] align-middle hover:bg-[#ecece5]"><td className="min-w-0 px-4 py-4"><span className="block font-medium leading-5">{definition.name}</span><span className="mt-1 block text-xs text-[#74766d]">{definition.category} · {definition.metric_key}</span></td><td className="min-w-0 px-4 py-3"><MetricFormula formulaText={definition.formula_text} expressionText={metricExpressionText(definition.expression, codeNames, metricNames)} /></td><td className="px-4 py-4 text-right font-mono text-base font-semibold tabular-nums">{valuesLoading ? '…' : formatMetricValue(valueById.get(definition.id), definition.format, displayUnit)}</td><td className="px-4 py-4 text-xs">{definition.is_builtin ? 'FinAnalyst' : 'Пользовательская'}</td><td className="px-2 py-3 text-right whitespace-nowrap">{!readOnly && !definition.is_builtin && <><button type="button" title="Изменить показатель" aria-label={`Изменить ${definition.name}`} className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-medium hover:bg-[#dcded2]" onClick={() => openEdit(definition)}><Pencil size={16} />Изменить</button><button type="button" title="Удалить показатель" aria-label={`Удалить ${definition.name}`} className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-medium text-[#8c332e] hover:bg-[#f4e2df]" onClick={() => setDeleteTarget(definition)}><Trash2 size={16} />Удалить</button></>}</td></tr>)}</tbody></table></div>}

      {builder && <Modal wide title={builder.id ? 'Изменить показатель' : 'Новый показатель'} description="Формула сохраняется как JSON-дерево. Произвольный SQL не используется." onClose={closeBuilder}>
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2"><Field label="Название" required><input className={inputClass} value={builder.name} aria-invalid={Boolean(nameError)} aria-describedby={nameError ? 'metric-name-error' : undefined} onChange={(event) => updateBuilder({ name: event.target.value })} placeholder="Например, быстрая ликвидность" /></Field>{nameError && <p id="metric-name-error" role="alert" className="mt-2 flex items-center gap-2 rounded-md border border-[#e1c1bb] bg-[#f7eae7] px-3 py-2 text-xs leading-5 text-[#8c332e]"><TriangleAlert className="shrink-0" size={15} aria-hidden="true" /><span>{nameError}</span></p>}</div>
            <Field label="Категория"><select className={inputClass} value={builder.category} onChange={(event) => updateBuilder({ category: event.target.value })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></Field>
            <div><Field label="Формат результата"><select className={inputClass} value={builder.format} onChange={(event) => updateBuilder({ format: event.target.value as MetricFormat })}><option value="ratio">Коэффициент</option><option value="pct">Процент</option><option value="money">Абсолютное значение</option></select></Field><p className="mt-2 text-xs leading-5 text-[#74766d]">Коэффициент: 0,51. Процент: 51,0%. Абсолютное значение: в размерности периода ({unitNames[displayUnit]}).</p></div>
          </div>

          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><span className="text-[13px] font-medium text-[#55564f]">Элементы формулы</span><button type="button" className={secondaryButtonClass} onClick={() => updateBuilder({ terms: [...builder.terms, emptyMetricTerm('IS')] })}><Plus size={15} />Добавить элемент</button></div>
            <div className="hidden whitespace-nowrap pb-2 text-[11px] text-[#66675f] lg:grid lg:grid-cols-[76px_64px_108px_minmax(200px,1fr)_132px_64px_40px] lg:gap-2"><span>Оператор</span><span>Откр. (</span><span>Источник</span><span>Строка отчётности / значение</span><span>Вид значения</span><span>Закр. )</span><span></span></div>
            <div className="border-y border-[#d0d0c8]">{builder.terms.map((term, index) => <div key={index} className="grid grid-cols-[44px_64px_minmax(0,1fr)_64px] items-center gap-2 border-b border-[#deded6] py-3 last:border-b-0 lg:grid-cols-[76px_64px_108px_minmax(200px,1fr)_132px_64px_40px] lg:py-2">
              <div className="max-lg:col-start-1 max-lg:row-start-2">{index > 0 && <select aria-label={`Оператор ${index + 1}`} className={`${bracketInputClass} lg:w-[76px]`} value={term.op} onChange={(event) => updateTerm(index, { op: event.target.value as MetricTerm['op'] })}><option value="+">+</option><option value="-">−</option><option value="*">×</option><option value="/">/</option></select>}</div>
              <div className="max-lg:col-start-2 max-lg:row-start-2"><select aria-label={`Открывающая скобка ${index + 1}`} title="Открывающая скобка" className={`${bracketInputClass} lg:w-16`} value={term.open ?? ''} onChange={(event) => updateTerm(index, { open: event.target.value as '(' | '' })}><option value="">Нет</option><option value="(">(</option></select></div>
              <div className="max-lg:col-start-1 max-lg:col-end-3 max-lg:row-start-1"><select aria-label={`Источник ${index + 1}`} className={`${termInputClass} lg:w-[108px]`} value={term.src} onChange={(event) => changeSource(index, event.target.value as MetricSource)}>{Object.entries(sourceNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
              <div className="min-w-0 max-lg:col-start-3 max-lg:row-start-1">{term.src === 'CONST' ? <input aria-label={`Константа ${index + 1}`} type="number" step="any" className={termInputClass} value={term.konst ?? ''} onChange={(event) => updateTerm(index, { konst: event.target.value })} /> : term.src === 'METRIC' ? <select aria-label={`Метрика ${index + 1}`} className={termInputClass} value={term.el} onChange={(event) => updateTerm(index, { el: event.target.value })}><option value="">Выберите метрику</option>{definitions.filter((definition) => definition.id !== builder.id && definition.is_active).map((definition) => <option key={definition.id} value={definition.id}>{definition.name}</option>)}</select> : <select aria-label={`Строка отчётности ${index + 1}`} className={termInputClass} value={term.el} onChange={(event) => updateTerm(index, { el: event.target.value })}><option value="">Выберите строку</option>{mappings.filter((mapping) => mapping.statement === term.src).map((mapping) => <option key={mapping.id} value={mapping.source_code}>{mapping.source_code} · {mapping.canonical_name}</option>)}</select>}</div>
              {term.src !== 'CONST' && <div className="max-lg:col-start-3 max-lg:row-start-2"><select aria-label={`Вид значения ${index + 1}`} className={`${termInputClass} lg:w-[132px]`} value={term.vt} onChange={(event) => updateTerm(index, { vt: event.target.value as MetricTerm['vt'] })}>{(term.src === 'BS' ? [['end', 'на конец'], ['begin', 'на начало'], ['avg', 'среднее'], ['abs', 'модуль']] : term.src === 'METRIC' ? [['end', 'значение'], ['abs', 'модуль']] : [['period', 'за период'], ['abs', 'модуль']]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>}
              <div className="max-lg:col-start-4 max-lg:row-start-2"><select aria-label={`Закрывающая скобка ${index + 1}`} title="Закрывающая скобка" className={`${bracketInputClass} lg:w-16`} value={term.close ?? ''} onChange={(event) => updateTerm(index, { close: event.target.value as ')' | '' })}><option value="">Нет</option><option value=")">)</option></select></div>
              <div className="max-lg:col-start-4 max-lg:row-start-1"><button type="button" aria-label={`Удалить элемент ${index + 1}`} title="Удалить элемент" className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-md text-[#8c332e] hover:bg-[#f4e2df] lg:h-9 lg:w-9" onClick={() => updateBuilder({ terms: builder.terms.filter((_, termIndex) => termIndex !== index) })}><X size={16} /></button></div>
            </div>)}</div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="overflow-hidden rounded-md border border-[#bcbdb4] bg-[#fbfaf7]"><div className="flex items-center justify-between gap-3 border-b border-[#deded6] px-3 py-2.5 text-xs font-medium text-[#55564f]"><span>Формула</span><span className="font-normal text-[#6c6e64]">Элементов: {builder.terms.length}</span></div><div className="p-3"><p className="flex min-h-[76px] items-center rounded-md border border-[#d2d9c8] bg-[#e9ede2] p-3 font-mono text-sm leading-6 text-[#45473f]">{formulaText}</p>{formulaError && <p role="alert" className="mt-2 flex items-center gap-2 rounded-md border border-[#e1c1bb] bg-[#f7eae7] px-3 py-2 text-xs leading-5 text-[#8c332e]"><TriangleAlert className="shrink-0" size={15} aria-hidden="true" /><span>{formulaError}</span></p>}</div></div>
            <div className="overflow-hidden rounded-md border border-[#bcbdb4] bg-[#fbfaf7]"><div className="flex items-center justify-between gap-3 border-b border-[#deded6] px-3 py-2.5 text-xs font-medium text-[#55564f]"><span>Результат расчёта</span><span className="font-normal text-[#6c6e64]">{formatDate(periods.find((period) => period.id === filters.period)?.period_end)}</span></div><div className="p-3"><button type="button" className={`${secondaryButtonClass} w-full`} disabled={!expression || !filters.period || preview.loading} onClick={() => void calculatePreview()}><Calculator size={16} />{preview.loading ? 'Считаем…' : 'Рассчитать'}</button><div className="mt-3 flex min-h-[64px] items-center justify-between gap-3 rounded-md border border-[#d2d9c8] bg-[#e9ede2] p-3"><span className="text-xs text-[#62645b]">Значение показателя</span><span className="font-mono text-[22px] font-semibold tabular-nums">{preview.loading ? '…' : formatMetricValue(preview.value, previewFormat, displayUnit)}</span></div></div></div>
          </div>

          <div className="flex flex-wrap justify-end gap-3 border-t border-[#d0d0c8] pt-5"><button type="button" className={secondaryButtonClass} disabled={saving} onClick={closeBuilder}>Отмена</button><button type="button" className={primaryButtonClass} disabled={Boolean(builderError) || saving} onClick={() => void saveMetric()}><Save size={16} />{saving ? 'Сохраняем…' : builder.id ? 'Сохранить изменения' : 'Сохранить показатель'}</button></div>
        </div>
      </Modal>}

      {deleteTarget && <ConfirmDialog title="Удалить пользовательский показатель?" description={`${deleteTarget.name} · ${deleteTarget.metric_key}`} busy={deleting} onClose={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()}>
        <p>Определение и связанные с ним пороги будут удалены из семантического слоя. Исходные строки отчётности не изменятся.</p>
        {deleteDependents.length > 0 && <div className="mt-4 border-l-2 border-[#a76d32] bg-[#f1e8d8] px-3 py-3 text-[#69471f]"><p className="font-medium">Показатель используется в других формулах:</p><ul className="mt-2 list-disc space-y-1 pl-5">{deleteDependents.map((definition) => <li key={definition.id}>{definition.name} · {definition.metric_key}</li>)}</ul><p className="mt-2">После удаления расчёт перечисленных показателей станет недоступен до корректировки их формул.</p></div>}
      </ConfirmDialog>}
    </section>
  )
}
