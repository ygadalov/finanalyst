import { unitNames } from '../types'
import type { MetricDefinition, MetricExpression, MetricFormat, MetricSource, MetricTerm, Period } from '../types'

const precedence: Record<MetricTerm['op'], number> = { '+': 1, '-': 1, '*': 2, '/': 2 }

export const emptyMetricTerm = (src: MetricSource = 'IS'): MetricTerm => ({ op: '+', open: '', close: '', src, el: '', vt: src === 'BS' ? 'end' : 'period' })

export function metricTermToExpression(term: MetricTerm): MetricExpression | null {
  if (term.src === 'CONST') {
    const value = Number(term.konst)
    return Number.isFinite(value) ? { kind: 'const', value } : null
  }
  if (!term.el) return null
  if (term.src === 'METRIC') return { kind: 'metric', id: term.el, ...(term.vt === 'abs' ? { vt: 'abs' as const } : {}) }
  return { kind: 'fact', statement: term.src, code: term.el, vt: term.vt }
}

export function termsToExpression(terms: MetricTerm[]): MetricExpression | null {
  if (!terms.length) return null
  const output: MetricExpression[] = []
  const operators: Array<MetricTerm['op'] | '('> = []
  const popOperator = () => {
    const op = operators.pop()
    if (!op || op === '(') return false
    const right = output.pop()
    const left = output.pop()
    if (!left || !right) return false
    output.push({ kind: 'binary', op, left, right })
    return true
  }

  for (let index = 0; index < terms.length; index += 1) {
    const term = terms[index]
    if (index > 0) {
      const nextOp = term.op
      while (operators.length) {
        const previous = operators[operators.length - 1]
        if (previous === '(' || precedence[previous] < precedence[nextOp]) break
        if (!popOperator()) return null
      }
      operators.push(nextOp)
    }
    if (term.open === '(') operators.push('(')
    const operand = metricTermToExpression(term)
    if (!operand) return null
    output.push(operand)
    if (term.close === ')') {
      while (operators.length && operators[operators.length - 1] !== '(') {
        if (!popOperator()) return null
      }
      if (!operators.length) return null
      operators.pop()
    }
  }
  while (operators.length) {
    if (operators[operators.length - 1] === '(') return null
    if (!popOperator()) return null
  }
  return output.length === 1 ? output[0] : null
}

export function metricFormulaText(terms: MetricTerm[], codeNames: Record<string, string>, metricNames: Record<string, string>): string {
  if (!terms.length) return 'Добавьте первый элемент формулы'
  return terms.map((term, index) => {
    const operator = index === 0 ? '' : ` ${term.op === '*' ? '×' : term.op} `
    const open = term.open === '(' ? '( ' : ''
    const close = term.close === ')' ? ' )' : ''
    let operand = ''
    if (term.src === 'CONST') operand = term.konst || '…'
    else if (term.src === 'METRIC') operand = metricNames[term.el] ?? 'Метрика…'
    else operand = `${codeNames[`${term.src}:${term.el}`] ?? (term.el || '…')}${term.vt === 'avg' ? ' (среднее)' : term.vt === 'begin' ? ' (начало)' : term.vt === 'abs' ? ' (модуль)' : ''}`
    return `${operator}${open}${operand}${close}`
  }).join('')
}

export function metricExpressionText(
  expression: MetricExpression | null | undefined,
  codeNames: Record<string, string>,
  metricNames: Record<string, string>,
): string | null {
  type Rendered = { text: string; precedence: number }

  const render = (node: MetricExpression | null | undefined): Rendered | null => {
    if (!node) return null
    if (node.kind === 'const') {
      return typeof node.value === 'number' && Number.isFinite(node.value)
        ? { text: String(node.value), precedence: 3 }
        : null
    }
    if (node.kind === 'fact') {
      if (!node.statement || !node.code) return null
      const operand = codeNames[`${node.statement}:${node.code}`] ?? node.code
      const suffix = node.vt === 'avg' ? ' (среднее)' : node.vt === 'begin' ? ' (начало)' : node.vt === 'abs' ? ' (модуль)' : ''
      return { text: `${operand}${suffix}`, precedence: 3 }
    }
    if (node.kind === 'metric') {
      if (!node.id) return null
      const suffix = node.vt === 'abs' ? ' (модуль)' : ''
      return { text: `${metricNames[node.id] ?? 'Метрика…'}${suffix}`, precedence: 3 }
    }
    if (node.kind !== 'binary' || !node.op || !node.left || !node.right) return null

    const left = render(node.left)
    const right = render(node.right)
    if (!left || !right) return null
    const currentPrecedence = precedence[node.op]
    const leftText = left.precedence < currentPrecedence ? `(${left.text})` : left.text
    const rightNeedsBrackets = right.precedence < currentPrecedence
      || (right.precedence === currentPrecedence && (node.op === '-' || node.op === '/'))
    const rightText = rightNeedsBrackets ? `(${right.text})` : right.text
    const operator = node.op === '*' ? '×' : node.op === '-' ? '−' : node.op
    return { text: `${leftText} ${operator} ${rightText}`, precedence: currentPrecedence }
  }

  return render(expression)?.text ?? null
}

export function expressionUsesMetric(expression: MetricExpression | null | undefined, metricId: string): boolean {
  if (!expression) return false
  if (expression.kind === 'metric') return expression.id === metricId
  if (expression.kind !== 'binary') return false
  return expressionUsesMetric(expression.left, metricId) || expressionUsesMetric(expression.right, metricId)
}

export function inferMetricFormat(expression: MetricExpression | null, definitions: MetricDefinition[]): MetricFormat | null {
  if (!expression) return null
  if (expression.kind === 'fact') return 'money'
  if (expression.kind === 'const') return 'ratio'
  if (expression.kind === 'metric') return definitions.find((definition) => definition.id === expression.id)?.format ?? null
  if (expression.kind !== 'binary' || !expression.left || !expression.right) return null
  const left = inferMetricFormat(expression.left, definitions)
  const right = inferMetricFormat(expression.right, definitions)
  if (!left || !right) return null
  if (expression.op === '+' || expression.op === '-') return left === 'money' || right === 'money' ? 'money' : 'ratio'
  if (expression.op === '*') return (left === 'money' && right === 'ratio') || (left === 'ratio' && right === 'money') ? 'money' : 'ratio'
  if (expression.op === '/') return left === 'money' && right === 'ratio' ? 'money' : 'ratio'
  return null
}

export function formatMetricValue(value: number | null | undefined, format: MetricFormat, unit: Period['unit'] = 'RUB'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (format === 'pct') return `${(value * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`
  if (format === 'money') {
    const scale = unit === 'RUB_thousand' ? 1000 : unit === 'RUB_million' ? 1000000 : 1
    return `${(value / scale).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${unitNames[unit]}`
  }
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })
}

export function suggestIndustryProfile(okved: string, profiles: import('../types').IndustryProfile[]): import('../types').IndustryProfile | null {
  const match = okved.match(/(\d{1,2})/)
  const universal = profiles.find((profile) => profile.profile_key === 'universal') ?? null
  if (!match) return universal
  const industryClass = Number.parseInt(match[1], 10)
  return profiles.find((profile) => profile.profile_key !== 'universal' && profile.is_active && profile.okved_rules.some((rule) => industryClass >= rule.from && industryClass <= rule.to)) ?? universal
}

export function newMetricKey(): string {
  return `u${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`
}
