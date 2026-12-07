// Deterministic sanity checks on extracted invoice data: the arithmetic and date logic an
// AP clerk would redo by hand, so a misread value shows up as a failed check.

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'))
const DAY_MS = 86_400_000

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
// Money tolerance: `tol` (rounding cents), or 0.01% of the amount for large IDR/JPY figures.
const close = (a, b, tol = 0.02) => Math.abs(a - b) <= Math.max(tol, Math.abs(b) * 1e-4)
const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T00:00:00Z`)
  // Round-trip rejects impossible dates such as 2024-02-30.
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s) ? d : null
}

// `notes` are the extractor's own remarks: { status: 'warn' | 'info', message } (a plain string is a warning).
// Info notes (e.g. "read with OCR") are shown but don't change the verdict.
export function validateInvoice(d, notes = [], today = new Date()) {
  const checks = []
  const check = (label, status, message) => checks.push({ label, status, message })

  const missing = [
    ['invoice number', d.invoice_number],
    ['invoice date', d.invoice_date],
    ['total amount', d.total_amount],
    ['currency', d.currency],
    ['seller name', d.seller?.name],
  ].filter(([, v]) => v == null || v === '').map(([name]) => name)
  check('Required fields', missing.length ? 'fail' : 'pass',
    missing.length ? `Missing ${missing.join(', ')}.` : 'Invoice number, date, total, currency and seller are present.')

  if (d.currency) {
    const ok = CURRENCIES.has(d.currency)
    check('Currency', ok ? 'pass' : 'fail', ok ? `${d.currency} is a valid ISO 4217 code.` : `"${d.currency}" is not an ISO 4217 currency code.`)
  }

  const issued = parseDate(d.invoice_date)
  const due = parseDate(d.due_date)
  if (d.invoice_date && !issued) check('Invoice date', 'fail', `"${d.invoice_date}" is not a valid date.`)
  if (d.due_date && !due) check('Due date', 'fail', `"${d.due_date}" is not a valid date.`)
  if (issued && issued - today > DAY_MS) check('Invoice date', 'warn', `Invoice date ${d.invoice_date} is in the future.`)
  if (issued && due) {
    check('Due date', due >= issued ? 'pass' : 'fail',
      due >= issued ? 'Due date is on or after the invoice date.' : `Due date ${d.due_date} is before invoice date ${d.invoice_date}.`)
  }

  const lines = Array.isArray(d.line_items) ? d.line_items : []
  const priced = lines.filter((l) => isNum(l.quantity) && isNum(l.unit_price) && isNum(l.amount))
  if (priced.length) {
    const bad = lines.flatMap((l, i) =>
      priced.includes(l) && !close(l.quantity * l.unit_price, l.amount)
        ? [`line ${i + 1}: ${l.quantity} × ${money(l.unit_price)} ≠ ${money(l.amount)}`]
        : [])
    check('Line math', bad.length ? 'warn' : 'pass',
      bad.length ? `${bad.join('; ')}.` : 'Quantity × unit price matches each line amount.')
  }

  const lineSum = lines.length && lines.every((l) => isNum(l.amount)) ? lines.reduce((s, l) => s + l.amount, 0) : null
  if (lineSum != null && isNum(d.subtotal)) {
    const ok = close(lineSum, d.subtotal, 0.01 * lines.length)
    check('Line items total', ok ? 'pass' : 'warn',
      ok ? `Line items add up to the subtotal (${money(lineSum)}).` : `Line items add up to ${money(lineSum)}, but the subtotal is ${money(d.subtotal)}.`)
  }

  // Printed subtotal mismatch is a hard fail; a subtotal derived from line items only warns,
  // since some invoices print tax-inclusive line amounts.
  const base = isNum(d.subtotal) ? d.subtotal : lineSum
  if (base != null && isNum(d.total_amount)) {
    const expected = base - Math.abs(d.discount_amount ?? 0) + (d.tax_amount ?? 0) + (d.shipping_amount ?? 0)
    const ok = close(expected, d.total_amount)
    const from = isNum(d.subtotal) ? 'Subtotal' : 'Line items'
    check('Totals', ok ? 'pass' : isNum(d.subtotal) ? 'fail' : 'warn',
      ok
        ? `${from} − discount + tax + shipping = total (${money(d.total_amount)}).`
        : `${from} − discount + tax + shipping = ${money(expected)}, but the total is ${money(d.total_amount)}.`)
  }

  if (isNum(d.amount_due) && isNum(d.total_amount)) {
    const expected = d.total_amount - (d.amount_paid ?? 0)
    const ok = close(expected, d.amount_due)
    check('Amount due', ok ? 'pass' : 'warn',
      ok ? 'Amount due equals total minus amount paid.' : `Expected amount due ${money(expected)}, document says ${money(d.amount_due)}.`)
  }

  if (isNum(d.total_amount) && d.total_amount <= 0 && d.document_type !== 'credit_note') {
    check('Total', 'warn', 'Total is zero or negative, but the document is not a credit note.')
  }

  for (const note of notes) {
    const { status = 'warn', message } = typeof note === 'string' ? { message: note } : note
    check('Extraction', status, message)
  }

  const status = checks.some((c) => c.status === 'fail') ? 'invalid' : checks.some((c) => c.status === 'warn') ? 'warning' : 'valid'
  return { status, checks }
}
