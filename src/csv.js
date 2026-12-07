import { FIELDS, LINE_COLUMNS, humanize } from './fields.js'

// Text that Excel/Sheets would run as a formula. A leading +/- followed only by digits, spaces,
// dots, dashes or parentheses (phone numbers like +62 21 7970550) is left alone.
const FORMULA_START = /^(?:[=@\t\r]|[+-](?![\d\s().-]*$))/

function cell(value) {
  if (value == null) return ''
  let s = String(value)
  if (typeof value === 'string' && FORMULA_START.test(s)) s = `'${s}`
  return /[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

// Semicolon-separated: Excel on comma-decimal locales (e.g. Indonesian) opens it straight into columns.
export const toCsv = (rows) => rows.map((row) => row.map(cell).join(';')).join('\r\n')

// Invoices are { file, uploaded_at, data, validation, customLabels }.
// The export is two tables, like an ERP's AP header/line import: one row per invoice here,
// and one row per line item in lineItemRows, joined on File + Invoice number.
export function invoiceRows(invoices) {
  const columns = []
  const add = (header, get) => columns.push([header, get])

  add('File', (inv) => inv.file)
  add('Uploaded at', (inv) => inv.uploaded_at)
  // Only fields extracted for at least one invoice get a column, in catalog order.
  for (const f of FIELDS) {
    if (f.kind === 'lines' || !invoices.some((inv) => f.key in inv.data)) continue
    if (f.kind === 'object') {
      for (const k of Object.keys(f.schema.properties)) add(`${f.label}: ${humanize(k)}`, (inv) => inv.data[f.key]?.[k])
    } else {
      add(f.label, (inv) => inv.data[f.key])
    }
  }
  const custom = new Map(
    invoices.flatMap((inv) => Object.keys(inv.data.custom_fields ?? {}).map((k) => [k, inv.customLabels[k] ?? humanize(k)])),
  )
  for (const [k, label] of custom) add(label, (inv) => inv.data.custom_fields?.[k])
  if (invoices.some((inv) => 'line_items' in inv.data)) add('Line items', (inv) => inv.data.line_items?.length)
  add('Validation', (inv) => inv.validation.status)
  add('Validation issues', (inv) =>
    inv.validation.checks.filter((c) => c.status === 'warn' || c.status === 'fail').map((c) => `${c.label}: ${c.message}`).join(' | '))

  return [columns.map(([header]) => header), ...invoices.map((inv) => columns.map(([, get]) => get(inv)))]
}

export function lineItemRows(invoices) {
  return [
    ['File', 'Invoice number', 'Line no', ...LINE_COLUMNS.map(([, label]) => label), 'Currency'],
    ...invoices.flatMap((inv) =>
      (inv.data.line_items ?? []).map((line, i) => [
        inv.file,
        inv.data.invoice_number,
        i + 1,
        ...LINE_COLUMNS.map(([key]) => line[key]),
        inv.data.currency,
      ]),
    ),
  ]
}
