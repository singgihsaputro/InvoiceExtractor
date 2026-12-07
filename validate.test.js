import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateInvoice } from './validate.js'

const line = (quantity, unit_price, amount) => ({ quantity, unit_price, amount })

// Values from invoice_sample_3.pdf (DSV tax invoice).
const dsv = {
  invoice_number: 'ID00027274',
  invoice_date: '2014-02-19',
  due_date: '2014-02-19',
  currency: 'USD',
  seller: { name: 'PT. DFDS Transport Indonesia' },
  subtotal: 203,
  discount_amount: null,
  tax_amount: 20.3,
  shipping_amount: null,
  total_amount: 223.3,
  amount_paid: null,
  amount_due: 223.3,
  line_items: [line(1, 15, 15), line(1, 15, 15), line(1, 25, 25), line(1, 3, 3), line(1, 145, 145)],
}

const statusOf = (result) => Object.fromEntries(result.checks.map((c) => [c.label, c.status]))

test('a consistent invoice is valid', () => {
  const result = validateInvoice(dsv)
  assert.equal(result.status, 'valid', JSON.stringify(result.checks))
})

test('broken arithmetic, dates and currency are caught', () => {
  const result = validateInvoice({
    ...dsv,
    currency: 'XYZ',
    due_date: '2014-02-01',
    total_amount: 250,
    line_items: [...dsv.line_items.slice(0, 4), line(2, 145, 145)],
  })
  assert.equal(result.status, 'invalid')
  assert.deepEqual(statusOf(result), {
    'Required fields': 'pass',
    Currency: 'fail',
    'Due date': 'fail',
    'Line math': 'warn',
    'Line items total': 'pass',
    Totals: 'fail',
    'Amount due': 'warn',
  })
})

test('missing fields, impossible and future dates, extraction notes', () => {
  const result = validateInvoice(
    { invoice_number: null, invoice_date: '2030-01-01', due_date: '2024-02-30', total_amount: 10, currency: 'EUR', seller: { name: 'ACME' } },
    ['Seller address is missing.', { status: 'info', message: 'Read with OCR.' }],
    new Date('2026-10-19'),
  )
  assert.equal(result.status, 'invalid')
  assert.equal(result.checks[0].message, 'Missing invoice number.')
  assert.deepEqual(statusOf(result), {
    'Required fields': 'fail',
    Currency: 'pass',
    'Due date': 'fail',
    'Invoice date': 'warn',
    Extraction: 'info',
  })
})
