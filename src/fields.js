// Field catalog shared by the field picker (client), extraction (server) and the CSV export.
// `core` fields are the required minimum and are always extracted. Each `schema` documents the
// field's shape; object schemas also give the sub-field columns of the CSV export.
const str = (description) => ({ type: 'string', description })
const num = (description) => ({ type: 'string', description: `${description} Plain number, e.g. 1234.56.` })

const object = (description, properties) => ({
  type: 'object',
  description,
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})

const party = (who) =>
  object(`The ${who}.`, {
    name: str('Legal or trading name.'),
    address: str('Full postal address on one line.'),
    tax_id: str('Tax registration number (VAT, GST, NPWP, EIN, ...).'),
    email: str('Email address.'),
    phone: str('Phone number.'),
  })

export const FIELD_GROUPS = [
  {
    group: 'Required',
    fields: [
      { key: 'invoice_number', label: 'Invoice number', core: true, schema: str('Invoice number/ID exactly as printed.') },
      { key: 'invoice_date', label: 'Invoice date', core: true, schema: str('Invoice creation/issue date, YYYY-MM-DD.') },
      { key: 'due_date', label: 'Due date', core: true, schema: str('Payment due date, YYYY-MM-DD.') },
      { key: 'total_amount', label: 'Total amount', core: true, kind: 'money', schema: num('Final total payable, including tax.') },
      { key: 'currency', label: 'Currency', core: true, schema: str('ISO 4217 currency code, e.g. USD, EUR, IDR.') },
    ],
  },
  {
    group: 'Document',
    fields: [
      {
        key: 'document_type',
        label: 'Document type',
        schema: {
          type: 'string',
          enum: ['invoice', 'tax_invoice', 'commercial_invoice', 'proforma_invoice', 'credit_note', 'debit_note', 'other'],
        },
      },
      { key: 'purchase_order_number', label: 'PO number', schema: str("Buyer's purchase order number.") },
      { key: 'payment_terms', label: 'Payment terms', schema: str('Payment terms as printed, e.g. "Net 30", "Cash on delivery".') },
    ],
  },
  {
    group: 'Parties',
    fields: [
      { key: 'seller', label: 'Seller', kind: 'object', schema: party('seller / supplier issuing the invoice') },
      { key: 'buyer', label: 'Buyer', kind: 'object', schema: party('buyer / customer being billed') },
    ],
  },
  {
    group: 'Amounts',
    fields: [
      { key: 'subtotal', label: 'Subtotal', kind: 'money', schema: num('Sum of line items before tax, discount and shipping.') },
      { key: 'discount_amount', label: 'Discount', kind: 'money', schema: num('Total discount, as a positive number.') },
      { key: 'tax_amount', label: 'Tax', kind: 'money', schema: num('Total tax (VAT, GST, PPN, sales tax).') },
      { key: 'shipping_amount', label: 'Shipping', kind: 'money', schema: num('Shipping, freight or delivery charges.') },
      { key: 'amount_paid', label: 'Amount paid', kind: 'money', schema: num('Amount already paid or credited.') },
      { key: 'amount_due', label: 'Amount due', kind: 'money', schema: num('Balance still payable.') },
    ],
  },
  {
    group: 'Details',
    fields: [
      {
        key: 'line_items',
        label: 'Line items',
        kind: 'lines',
        schema: {
          type: 'array',
          description: 'Every line item, in document order.',
          items: object('One line item.', {
            description: str('Item or service description.'),
            sku: str('Product code, SKU or part number.'),
            quantity: num('Quantity.'),
            unit: str('Unit of measure, e.g. pcs, kg, hours.'),
            unit_price: num('Price per unit, as printed.'),
            tax_rate: num('Tax rate in percent, e.g. 10 for 10%.'),
            amount: num('Line total as printed.'),
          }),
        },
      },
      {
        key: 'bank_details',
        label: 'Bank details',
        kind: 'object',
        schema: object('Bank account the payment should go to.', {
          bank_name: str('Bank name.'),
          account_name: str('Account holder name.'),
          account_number: str('Account number.'),
          iban: str('IBAN.'),
          swift_code: str('SWIFT/BIC code.'),
        }),
      },
    ],
  },
]

export const FIELDS = FIELD_GROUPS.flatMap((g) => g.fields)

// User-typed custom field name -> safe JSON key, e.g. "Vendor ID #" -> "vendor_id".
export const toKey = (name) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)

// Display labels for line item columns: [key, label, kind].
export const LINE_COLUMNS = [
  ['description', 'Item'],
  ['sku', 'SKU'],
  ['quantity', 'Qty'],
  ['unit', 'Unit'],
  ['unit_price', 'Unit price', 'money'],
  ['tax_rate', 'Tax %'],
  ['amount', 'Amount', 'money'],
]

const LABEL_OVERRIDES = { tax_id: 'Tax ID', iban: 'IBAN', swift_code: 'SWIFT code' }

// Sub-field key -> label, e.g. "account_name" -> "Account name".
export const humanize = (key) => LABEL_OVERRIDES[key] ?? key[0].toUpperCase() + key.slice(1).replaceAll('_', ' ')
