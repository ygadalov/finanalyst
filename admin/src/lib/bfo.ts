import readXlsxFile from 'read-excel-file/browser'
import { strFromU8, strToU8, unzip, zip } from 'fflate'
import type { Period } from '../types'

export type ParsedFact = {
  periodStart: string
  periodEnd: string
  statement: 'BS' | 'IS' | 'CF'
  lineCode: string
  lineName: string
  value: number | null
  rawValue: string
  sourceSheet: string
  sourceCell: string
}

export type ParsedImport = {
  company: { inn: string; name: string; kpp: string | null; okpo: string | null; ogrn: string | null; legalForm: string | null; address: string | null }
  mainYear: number
  unit: Period['unit']
  exportNumber: string | null
  exportDate: string | null
  metadata: Record<string, unknown>
  facts: ParsedFact[]
}

type Cell = string | number | boolean | Date | null
type Rows = Cell[][]

function stripSuperscriptRuns(xml: string): string {
  if (!xml.includes('superscript')) return xml
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  const runs = Array.from(document.getElementsByTagNameNS('*', 'r'))
  let changed = false
  runs.forEach((run) => {
    const superscript = Array.from(run.getElementsByTagNameNS('*', 'vertAlign')).some((item) => item.getAttribute('val') === 'superscript')
    if (superscript) {
      run.parentNode?.removeChild(run)
      changed = true
    }
  })
  return changed ? new XMLSerializer().serializeToString(document) : xml
}

async function withoutSuperscriptFootnotes(file: File): Promise<File> {
  const buffer = new Uint8Array(await file.arrayBuffer())
  const archive = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(buffer, (error, data) => {
      if (error) reject(error)
      else resolve(data)
    })
  })
  const output: Record<string, Uint8Array> = {}
  let changed = false
  Object.entries(archive).forEach(([name, content]) => {
    const isTextXml = name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(name)
    if (!isTextXml) { output[name] = content; return }
    const source = strFromU8(content)
    const cleaned = stripSuperscriptRuns(source)
    output[name] = cleaned === source ? content : strToU8(cleaned)
    if (cleaned !== source) changed = true
  })
  if (!changed) return file
  const rebuilt = await new Promise<Uint8Array>((resolve, reject) => {
    zip(output, { level: 0 }, (error, data) => {
      if (error) reject(error)
      else resolve(data)
    })
  })
  return new File([rebuilt.buffer as ArrayBuffer], file.name, { type: file.type, lastModified: file.lastModified })
}

export async function extractXlsxFromZip(file: File, maxFileSize: number): Promise<File[]> {
  const buffer = new Uint8Array(await file.arrayBuffer())
  const maxTotalSize = maxFileSize * 5
  let fileCount = 0
  let totalSize = 0
  return new Promise((resolve, reject) => {
    unzip(buffer, {
      filter: (entry) => {
        if (!entry.name.toLowerCase().endsWith('.xlsx')) return false
        fileCount += 1
        if (fileCount > 100) throw new Error(`В архиве «${file.name}» больше 100 XLSX-файлов.`)
        const size = entry.originalSize
        if (size === undefined) throw new Error(`Не удалось определить размер файла «${entry.name}» в архиве.`)
        if (size === 0) return false
        if (size > maxFileSize) throw new Error(`Файл «${entry.name}» после распаковки превышает 50 МБ.`)
        totalSize += size
        if (totalSize > maxTotalSize) throw new Error(`Общий размер XLSX в архиве «${file.name}» превышает 250 МБ.`)
        return true
      },
    }, (error, archive) => {
      if (error) { reject(error); return }
      const files = Object.entries(archive).map(([name, content]) => new File([content.buffer as ArrayBuffer], `${file.name} → ${name}`, {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        lastModified: file.lastModified,
      }))
      resolve(files)
    })
  })
}

const months: Record<string, string> = {
  'января': '01', 'февраля': '02', 'марта': '03', 'апреля': '04', 'мая': '05', 'июня': '06',
  'июля': '07', 'августа': '08', 'сентября': '09', 'октября': '10', 'ноября': '11', 'декабря': '12',
}

function text(rows: Rows, row: number, col: number): string {
  const value = rows[row - 1]?.[col - 1]
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, '').trim()
}

function columnName(column: number): string {
  let value = column
  let name = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

export function storageFileName(fileName: string): string {
  const base = fileName.replace(/\.xlsx$/i, '')
  const safeBase = base.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 160)
  return `${safeBase || 'report'}.xlsx`
}

export function normalizeStatementRawValue(raw: string): string {
  const trimmed = raw.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, '').trim()
  const placeholderWithFootnote = trimmed.match(/^\(\s*([-–—−])\s*\)\s*\d+$/)
  return placeholderWithFootnote ? `(${placeholderWithFootnote[1]})` : trimmed
}

export function isStatementPlaceholder(raw: string): boolean {
  const compact = normalizeStatementRawValue(raw).replace(/[\s\u00a0]/g, '')
  return !compact || /^[-–—−]$/.test(compact) || /^\([-–—−]\)$/.test(compact)
}

export function parseStatementNumber(raw: string): number | null {
  const compact = normalizeStatementRawValue(raw).replace(/[\s\u00a0]/g, '').replace(',', '.')
  if (isStatementPlaceholder(raw)) return null
  const negative = compact.startsWith('(') && compact.endsWith(')')
  const normalized = negative ? compact.slice(1, -1) : compact
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized)
  if (!Number.isFinite(value)) return null
  return negative ? -value : value
}

function parseBalanceDate(raw: string): string | null {
  const match = raw.match(/(\d{1,2})\s+([а-яё]+)\s+(20\d{2})/i)
  if (!match) return null
  const month = months[match[2].toLowerCase()]
  return month ? `${match[3]}-${month}-${match[1].padStart(2, '0')}` : null
}

function parseExportDate(raw: string): string | null {
  const match = raw.match(/(\d{2})\.(\d{2})\.(\d{4})/)
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null
}

function parseUnit(raw: string): Period['unit'] {
  const value = raw.toLowerCase()
  if (value.includes('млн')) return 'RUB_million'
  if (value.includes('тыс')) return 'RUB_thousand'
  return 'RUB'
}

type WorkbookSheet = { sheet: string; data: Rows }

function normalized(value: string): string {
  return value.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').trim()
}

function findStatementSheet(workbook: WorkbookSheet[], title: string) {
  const wanted = normalized(title)
  for (const sheet of workbook) {
    for (let row = 1; row <= Math.min(12, sheet.data.length); row += 1) {
      for (let column = 1; column <= 24; column += 1) {
        if (normalized(text(sheet.data, row, column)).startsWith(wanted)) return { sheet, row }
      }
    }
  }
  return null
}

function infoValue(rows: Rows, label: string, exact = false): string {
  const wanted = normalized(label)
  for (let row = 1; row <= rows.length; row += 1) {
    for (let column = 1; column <= 24; column += 1) {
      const cell = normalized(text(rows, row, column))
      if ((exact && cell === wanted) || (!exact && cell.startsWith(wanted))) {
        for (let valueColumn = column + 1; valueColumn <= 24; valueColumn += 1) {
          const value = text(rows, row, valueColumn)
          if (value) return value
        }
      }
    }
  }
  return ''
}

function yearAfterTitle(rows: Rows, titleRow: number): number | null {
  for (let row = titleRow + 1; row <= Math.min(titleRow + 3, rows.length); row += 1) {
    for (let column = 1; column <= 24; column += 1) {
      const year = text(rows, row, column).match(/20\d{2}/)?.[0]
      if (year) return Number(year)
    }
  }
  return null
}

function parseFacts(rows: Rows, sheet: string, statement: 'BS' | 'IS' | 'CF'): ParsedFact[] {
  const isBalance = statement === 'BS'
  let headerRow = 0
  let codeColumn = 0
  let nameColumn = 0
  for (let row = 1; row <= Math.min(15, rows.length); row += 1) {
    for (let column = 1; column <= 24; column += 1) {
      const header = normalized(text(rows, row, column))
      if (header === 'код строки' || header === 'код показателя') {
        headerRow = row
        codeColumn = column
      }
      if (header === 'наименование показателя') nameColumn = column
    }
    if (headerRow) break
  }
  if (!headerRow || !codeColumn || !nameColumn) throw new Error(`Не удалось определить заголовки столбцов на листе «${sheet}».`)

  const valueColumns: { column: number; start: string; end: string }[] = []
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 24)
  for (let column = codeColumn + 1; column <= columnCount; column += 1) {
    const header = text(rows, headerRow, column)
    if (isBalance) {
      const end = parseBalanceDate(header)
      if (end) valueColumns.push({ column, start: `${end.slice(0, 4)}-01-01`, end })
    } else {
      const year = header.match(/20\d{2}/)?.[0]
      if (year) valueColumns.push({ column, start: `${year}-01-01`, end: `${year}-12-31` })
    }
  }
  if (!valueColumns.length) throw new Error(`Не удалось определить отчётные периоды на листе «${sheet}».`)

  const facts: ParsedFact[] = []
  for (let row = headerRow + 1; row <= rows.length; row += 1) {
    const lineCode = text(rows, row, codeColumn)
    if (!/^\d{4}$/.test(lineCode)) continue
    let lineName = ''
    for (let column = nameColumn; column < codeColumn; column += 1) {
      const candidate = text(rows, row, column)
      if (candidate) { lineName = candidate; break }
    }
    if (!lineName) continue

    valueColumns.forEach(({ column, start, end }) => {
      const rawValue = normalizeStatementRawValue(text(rows, row, column))
      if (!rawValue) return
      const value = parseStatementNumber(rawValue)
      if (value === null && !isStatementPlaceholder(rawValue)) {
        throw new Error(`Не распознано значение «${rawValue}» (${sheet}, ${columnName(column)}${row}, строка ${lineCode}). Проверьте исходную ячейку.`)
      }
      facts.push({
        periodStart: start,
        periodEnd: end,
        statement,
        lineCode,
        lineName,
        value,
        rawValue,
        sourceSheet: sheet,
        sourceCell: `${columnName(column)}${row}`,
      })
    })
  }
  return facts
}

export async function parseBfoFile(file: File): Promise<ParsedImport> {
  const workbook = await readXlsxFile(await withoutSuperscriptFootnotes(file)) as WorkbookSheet[]
  const infoSheet = workbook.find((sheet) => sheet.sheet === 'Сведения об организации') ?? workbook[0]
  const info = infoSheet?.data
  if (!info) throw new Error('В книге нет листа сведений об организации.')

  const balance = findStatementSheet(workbook, 'Бухгалтерский баланс')
  const income = findStatementSheet(workbook, 'Отчет о финансовых результатах')
  const cash = findStatementSheet(workbook, 'Отчет о движении денежных средств')
  if (!balance) throw new Error('Не найден лист «Бухгалтерский баланс». Проверьте формат выгрузки ГИР БФО.')

  const inn = infoValue(info, 'ИНН', true)
  const name = infoValue(info, 'Полное наименование юридического лица')
  if (!/^\d{10}(\d{2})?$/.test(inn) || !name) throw new Error('Не удалось определить ИНН и название компании.')

  const balanceSheet = balance.sheet.data
  const facts = [
    ...parseFacts(balanceSheet, 'Бухгалтерский баланс', 'BS'),
    ...(income ? parseFacts(income.sheet.data, 'Отчет о финансовых результатах', 'IS') : []),
    ...(cash ? parseFacts(cash.sheet.data, 'Отчет о движении денежных средств', 'CF') : []),
  ]
  if (!facts.length) throw new Error('В файле не найдены строки отчётности с четырёхзначными кодами.')
  const mainYear = yearAfterTitle(balanceSheet, balance.row) ?? Math.max(...facts.map((fact) => Number(fact.periodEnd.slice(0, 4))))
  if (!mainYear) throw new Error('Не удалось определить основной отчётный год.')

  return {
    company: {
      inn, name,
      kpp: infoValue(info, 'КПП', true) || null,
      okpo: infoValue(info, 'Код по ОКПО') || null,
      ogrn: infoValue(info, 'ОГРН/ОГРНИП') || null,
      legalForm: infoValue(info, 'Организационно-правовая форма') || null,
      address: infoValue(info, 'Местонахождение') || null,
    },
    mainYear,
    unit: parseUnit(infoValue(info, 'Единица измерения')),
    exportNumber: infoValue(info, 'Номер выгрузки информации').replace(/^№\s*/, '') || null,
    exportDate: parseExportDate(infoValue(info, 'Дата формирования информации')),
    metadata: {
      source_sheet: infoSheet.sheet,
      ownership: infoValue(info, 'Форма собственности') || null,
      mandatory_audit: infoValue(info, 'Бухгалтерская отчетность подлежит обязательному аудиту') || null,
      auditor: infoValue(info, 'Наименование аудиторской организации') || null,
    },
    facts,
  }
}

export async function sha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
