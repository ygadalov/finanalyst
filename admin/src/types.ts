export type Company = {
  id: string
  inn: string
  name: string
  kpp: string | null
  okpo: string | null
  ogrn: string | null
  legal_form: string | null
  address: string | null
  industry: string | null
  created_at: string
}

export type Period = {
  id: string
  company_id: string
  period_start: string
  period_end: string
  report_kind: 'annual' | 'interim'
  standard: 'RAS'
  unit: 'RUB' | 'RUB_thousand' | 'RUB_million'
  created_at: string
}

export type CurrentFact = {
  id: number
  company_id: string
  company_name: string
  company_inn: string
  period_id: string
  period_start: string
  period_end: string
  report_kind: 'annual' | 'interim'
  standard: 'RAS'
  unit: Period['unit']
  statement: 'BS' | 'IS' | 'CF'
  line_code: string
  line_name: string
  canonical_code: string | null
  value: number | null
  raw_value: string
  source_document_id: string | null
  source_sheet: string | null
  source_cell: string | null
  version: number
  change_reason: string | null
  created_by: string | null
  created_at: string
}

export type FactRow = {
  id: number
  period_id: string
  statement: 'BS' | 'IS' | 'CF'
  line_code: string
  line_name: string
  canonical_code: string | null
  value: number | null
  raw_value: string
  source_document_id: string | null
  source_sheet: string | null
  source_cell: string | null
  version: number
  is_current: boolean
  deleted_at: string | null
  change_reason: string | null
  created_by: string | null
  created_at: string
}

export type SourceDocument = {
  id: string
  company_id: string
  main_period_id: string | null
  source_system: string | null
  source_export_number: string | null
  source_export_date: string | null
  source_metadata: Record<string, unknown>
  source_file_name: string | null
  source_file_path: string | null
  source_file_sha256: string | null
  status: 'uploaded' | 'processing' | 'processed' | 'needs_review' | 'error'
  created_at: string
  companies?: { name: string; inn: string } | null
  reporting_periods?: { period_end: string } | null
}

export type MetricFormat = 'ratio' | 'pct' | 'money'
export type MetricSource = 'BS' | 'IS' | 'CF' | 'METRIC' | 'CONST'
export type MetricValueType = 'end' | 'begin' | 'avg' | 'period' | 'abs'

export type MetricTerm = {
  op: '+' | '-' | '*' | '/'
  open?: '(' | ''
  close?: ')' | ''
  src: MetricSource
  el: string
  vt: MetricValueType
  konst?: string
}

export type MetricExpression = {
  kind: 'const' | 'fact' | 'metric' | 'binary'
  value?: number
  statement?: 'BS' | 'IS' | 'CF'
  code?: string
  id?: string
  vt?: MetricValueType
  op?: '+' | '-' | '*' | '/'
  left?: MetricExpression
  right?: MetricExpression
}

export type MetricDefinition = {
  id: string
  metric_key: string
  name: string
  category: string
  format: MetricFormat
  expression: MetricExpression
  terms: MetricTerm[]
  formula_text: string
  guard_code: string | null
  is_builtin: boolean
  is_active: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export type MetricValue = {
  period_id: string
  company_id: string
  company_inn: string
  company_name: string
  period_end: string
  report_kind: 'annual' | 'interim'
  metric_id: string
  metric_key: string
  metric_name: string
  category: string
  format: MetricFormat
  formula_text: string
  is_builtin: boolean
  industry_profile_key: string
  industry_profile_name: string
  okved_code: string | null
  value: number | null
}

export type OkvedRule = { from: number; to: number }

export type IndustryProfile = {
  id: string
  profile_key: string
  name: string
  description: string
  okved_rules: OkvedRule[]
  is_builtin: boolean
  is_active: boolean
  created_at: string
}

export type CompanyIndustryProfile = {
  company_id: string
  profile_id: string
  okved_code: string | null
  source: 'okved' | 'manual'
  created_by: string | null
  created_at: string
  updated_at: string
}

export type LineMapping = {
  id: number
  statement: 'BS' | 'IS' | 'CF'
  source_code: string
  source_name: string | null
  canonical_code: string
  canonical_name: string
}

export const statementNames = {
  BS: 'Баланс',
  IS: 'ОФР',
  CF: 'ОДДС',
} as const

export const unitNames = {
  RUB: 'рубли',
  RUB_thousand: 'тыс. руб.',
  RUB_million: 'млн руб.',
} as const

export function formatNumber(value: number | null): string {
  if (value === null || value === undefined) return '—'
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 }).format(value)
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const [year, month, day] = value.slice(0, 10).split('-')
  return `${day}.${month}.${year}`
}
