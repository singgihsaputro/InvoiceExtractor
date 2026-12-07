import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readPdf, closeOcr } from './pdftext.js'
import { extractInvoice, parseAmount, findDates } from './extract.js'
import { validateInvoice } from './validate.js'

after(closeOcr)

const read = async (path, options) => extractInvoice(await readPdf(readFileSync(path)), options)
const core = ({ invoice_number, invoice_date, due_date, total_amount, currency }) =>
  ({ invoice_number, invoice_date, due_date, total_amount, currency })

test('amounts in both decimal styles', () => {
  assert.equal(parseAmount('105,645.16'), 105645.16)
  assert.equal(parseAmount('223,30'), 223.3)
  assert.equal(parseAmount('1.250,00'), 1250)
  assert.equal(parseAmount('3700.00'), 3700)
  assert.equal(parseAmount('1,200'), 1200)
  assert.equal(parseAmount('1.500.000'), 1500000)
  assert.equal(parseAmount('1.500', 'IDR'), 1500)
  assert.equal(parseAmount('4.77000'), 4.77)
})

test('dates in common formats', () => {
  const one = (s, order) => findDates(s, order)[0]?.value
  assert.equal(one('22-Oct-2024'), '2024-10-22')
  assert.equal(one('DUE DATE: 19-Feb-14'), '2014-02-19')
  assert.equal(one('February, 9 2015'), '2015-02-09')
  assert.equal(one('dd.03/07/2015'), '2015-07-03')
  assert.equal(one('03/07/2015', 'mdy'), '2015-03-07')
  assert.equal(one('2026-03-05'), '2026-03-05')
  assert.equal(one('31/02/2026'), undefined)
})

test('sample 1: scanned bundle, invoice on page 2', { timeout: 120_000 }, async () => {
  const r = await read('invoice sample/invoice_sample_1.pdf')
  assert.equal(r.is_invoice, true)
  assert.deepEqual(core(r.data), {
    invoice_number: '052/INV/PGC/2014/2015', invoice_date: '2015-07-03', due_date: null, total_amount: 105645.16, currency: 'USD',
  })
  assert.equal(r.data.document_type, 'commercial_invoice')
  assert.equal(r.data.buyer.name, 'COOPERATIVE COFFEES, INC')
  assert.equal(r.data.bank_details.swift_code, 'BOFAUS3N')
})

test('sample 2: text PDF with line items', { timeout: 60_000 }, async () => {
  const r = await read('invoice sample/invoice_sample_2.pdf')
  assert.deepEqual(core(r.data), {
    invoice_number: '107941293', invoice_date: '2024-10-22', due_date: null, total_amount: 101.97, currency: 'USD',
  })
  assert.equal(r.data.seller.name, 'DIGI-KEY ELECTRONICS')
  assert.equal(r.data.buyer.name, 'M & G AUTOELEVADORES SRL')
  assert.equal(r.data.line_items.length, 4)
  assert.deepEqual(r.data.line_items[0], {
    description: 'IC PWR DRVR N-CHAN 1:1 PWRSSO24', sku: '497-11476-1-ND', quantity: 2, unit: null, unit_price: 4.77, tax_rate: null, amount: 9.54,
  })
  assert.equal(validateInvoice(r.data, r.notes).status, 'valid')
})

test('sample 3: scanned tax invoice', { timeout: 120_000 }, async () => {
  const r = await read('invoice sample/invoice_sample_3.pdf')
  assert.deepEqual(core(r.data), {
    invoice_number: 'ID00027274', invoice_date: '2014-02-19', due_date: '2014-02-19', total_amount: 223.3, currency: 'USD',
  })
  assert.equal(r.data.seller.name, 'PT. DFDS TRANSPORT INDONESIA')
  assert.equal(r.data.subtotal, 203)
  assert.equal(r.data.tax_amount, 20.3)
  assert.equal(r.data.line_items.reduce((s, l) => s + l.amount, 0), 203)
  // OCR is reported as info, so a consistent scanned invoice still comes out valid.
  const v = validateInvoice(r.data, r.notes)
  assert.ok(v.checks.some((c) => c.status === 'info' && /OCR/.test(c.message)))
  assert.equal(v.status, 'valid')
})

test('text invoice: Net 30, EUR, discount, payment, bank, custom field', async () => {
  const r = await read('test/fixtures/invoice_eur.pdf', { customFields: [{ key: 'po', name: 'PO Number', hint: '' }] })
  assert.deepEqual(core(r.data), {
    invoice_number: 'NL-2026-0042', invoice_date: '2026-03-05', due_date: '2026-04-04', total_amount: 2380, currency: 'EUR',
  })
  assert.deepEqual(
    [r.data.subtotal, r.data.discount_amount, r.data.tax_amount, r.data.amount_paid, r.data.amount_due],
    [2250, 250, 380, 1000, 1380],
  )
  assert.equal(r.data.seller.tax_id, 'DE123456789')
  assert.equal(r.data.buyer.name, 'Acme Retail Ltd')
  assert.equal(r.data.bank_details.iban, 'DE89370400440532013000')
  assert.equal(r.data.custom_fields.po, 'PO-7781')
  assert.equal(validateInvoice(r.data, r.notes).status, 'valid')
})

test('non-invoices are rejected with a reason', async () => {
  const resume = await read('test/fixtures/resume.pdf')
  assert.equal(resume.is_invoice, false)
  assert.match(resume.reason, /resume/)
  const quote = await read('test/fixtures/quotation.pdf')
  assert.equal(quote.is_invoice, false)
  assert.match(quote.reason, /quotation/)
})
