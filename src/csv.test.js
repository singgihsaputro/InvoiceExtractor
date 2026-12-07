import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceRows, lineItemRows, toCsv } from './csv.js'

test('toCsv uses ; separators, quotes, escapes, blanks nulls and neutralises formulas', () => {
  assert.equal(
    toCsv([
      ['File', 'Total'],
      ['a; b.pdf', 1600.5],
      ['Jl. Buncit, Jakarta', null],
      ['say "hi"', 3],
      ['=HYPERLINK("x")', -12],
      ['+cmd|calc', '+62 21 7970550'],
    ]),
    'File;Total\r\n"a; b.pdf";1600.5\r\nJl. Buncit, Jakarta;\r\n"say ""hi""";3\r\n"\'=HYPERLINK(""x"")";-12\r\n\'+cmd|calc;+62 21 7970550',
  )
})

const invoices = [
  {
    file: 'a.pdf',
    uploaded_at: '2026-10-20T04:12:00.000Z',
    data: {
      invoice_number: 'INV-1',
      currency: 'USD',
      seller: { name: 'ACME', address: null, tax_id: '99', email: null, phone: null },
      line_items: [{ description: 'Sink', quantity: 2, unit_price: 100, amount: 200 }, { description: 'Labor', amount: 200 }],
      custom_fields: { vessel_name: 'X' },
    },
    validation: { status: 'warning', checks: [{ label: 'Totals', status: 'pass', message: 'ok' }, { label: 'Extraction', status: 'warn', message: 'Odd.' }] },
    customLabels: { vessel_name: 'Vessel name' },
  },
  {
    file: 'b.pdf',
    uploaded_at: '2026-10-20T04:13:00.000Z',
    data: { invoice_number: 'INV-2', currency: 'EUR', line_items: [] },
    validation: { status: 'valid', checks: [] },
    customLabels: {},
  },
]

test('invoiceRows: one row per invoice, readable headers, no line item duplication', () => {
  assert.deepEqual(invoiceRows(invoices), [
    ['File', 'Uploaded at', 'Invoice number', 'Currency', 'Seller: Name', 'Seller: Address', 'Seller: Tax ID', 'Seller: Email', 'Seller: Phone', 'Vessel name', 'Line items', 'Validation', 'Validation issues'],
    ['a.pdf', '2026-10-20T04:12:00.000Z', 'INV-1', 'USD', 'ACME', null, '99', null, null, 'X', 2, 'warning', 'Extraction: Odd.'],
    ['b.pdf', '2026-10-20T04:13:00.000Z', 'INV-2', 'EUR', undefined, undefined, undefined, undefined, undefined, undefined, 0, 'valid', ''],
  ])
})

test('lineItemRows: one row per line, keyed by file and invoice number', () => {
  assert.deepEqual(lineItemRows(invoices), [
    ['File', 'Invoice number', 'Line no', 'Item', 'SKU', 'Qty', 'Unit', 'Unit price', 'Tax %', 'Amount', 'Currency'],
    ['a.pdf', 'INV-1', 1, 'Sink', undefined, 2, undefined, 100, undefined, 200, 'USD'],
    ['a.pdf', 'INV-1', 2, 'Labor', undefined, undefined, undefined, undefined, undefined, 200, 'USD'],
  ])
})
