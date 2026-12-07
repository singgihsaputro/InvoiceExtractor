// Rule-based invoice reader. Works on the positioned lines from pdftext.js and returns the
// same shape the field catalog (src/fields.js) describes. No network, no model: just
// labels, layout and patterns, so results are best on clearly labelled invoices.
import { FIELDS } from './src/fields.js'

// ---------------------------------------------------------------- amounts

const AMOUNT_RE = /(?<![\w.,])-?(?:\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,6})?|\d+[.,]\d{1,6}|\d+)(?![\w]|[.,]\d)/g
const ZERO_DECIMAL = new Set(['IDR', 'JPY', 'KRW', 'VND', 'CLP', 'ISK', 'HUF', 'UGX'])

// "105,645.16", "223,30", "1.500.000", "3700.00" -> number. `currency` breaks "1.500" ties.
export function parseAmount(raw, currency) {
  const s = String(raw).replace(/[^\d.,-]/g, '')
  if (!/\d/.test(s)) return null
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  let normalized
  if (lastDot >= 0 && lastComma >= 0) {
    // Both separators: the later one is the decimal point.
    const dec = lastDot > lastComma ? '.' : ','
    const grp = dec === '.' ? ',' : '.'
    normalized = s.replaceAll(grp, '').replace(dec, '.')
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ','
    const parts = s.split(sep)
    const tail = parts.at(-1)
    const grouping = tail.length === 3 && (parts.length > 2 || sep === ',' || ZERO_DECIMAL.has(currency))
    normalized = grouping ? parts.join('') : `${parts.slice(0, -1).join('')}.${tail}`
  } else {
    normalized = s
  }
  const n = Number(normalized)
  return Number.isFinite(n) ? n : null
}

// Money-looking numbers in a piece of text, left to right. Bare integers only count when
// they sit next to a currency marker, so IDs, years and phone numbers stay out.
export function findAmounts(text, currency) {
  const out = []
  for (const m of text.matchAll(AMOUNT_RE)) {
    const raw = m[0]
    const before = text.slice(Math.max(0, m.index - 6), m.index)
    const after = text.slice(m.index + raw.length, m.index + raw.length + 3)
    if (/^\s*%/.test(after)) continue // a rate, not an amount
    if (/[=:]$/.test(before.trim()) && /%/.test(before)) continue // "10%=1,50" is the tax on a line
    const formatted = /[.,]/.test(raw)
    const tagged = /(?:[$€£¥₹]|US\$|Rp|RM|[A-Z]{3})\.?\s*$/.test(before)
    if (!formatted && !tagged) continue
    const value = parseAmount(raw, currency)
    if (value != null) out.push({ value, index: m.index })
  }
  return out
}

const lastAmount = (text, currency) => findAmounts(text, currency).at(-1)?.value ?? null

// ---------------------------------------------------------------- dates

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8,
  sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12,
}
const MONTH = '(jan|feb|mar|apr|may|mei|jun|jul|aug|agu|agt|sep|oct|okt|nov|dec|des)[a-z]*\\.?'
const DATE_PATTERNS = [
  // 2024-10-22, 2024/10/22
  [/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, (m) => [+m[1], +m[2], +m[3]]],
  // 22-Oct-2024, 19 Feb 14, 9 February 2015
  [new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[-\\s.,]*${MONTH}[-\\s.,]*(\\d{4}|\\d{2})(?!\\d)`, 'gi'),
    (m) => [year(m[3]), MONTHS[m[2].toLowerCase().slice(0, 3)], +m[1]]],
  // February 9, 2015 / February, 9 2015 / Oct 22 2024
  [new RegExp(`\\b${MONTH}[\\s,]+(\\d{1,2})(?:st|nd|rd|th)?[\\s,]+(\\d{4})(?!\\d)`, 'gi'),
    (m) => [+m[3], MONTHS[m[1].toLowerCase().slice(0, 3)], +m[2]]],
  // 03/07/2015, 19-02-14, 03.07.15: day/month order is decided per document
  [/(?<![\d/-])(?<!\d\.)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?![\d/])/g, (m, order) => {
    const [a, b] = [+m[1], +m[2]]
    const mdy = a <= 12 && (b > 12 || (order === 'mdy' && b <= 12))
    return mdy ? [year(m[3]), a, b] : [year(m[3]), b, a]
  }],
]

function year(y) {
  const n = +y
  return y.length === 2 ? (n < 70 ? 2000 + n : 1900 + n) : n
}

function iso([y, m, d]) {
  if (!y || !m || !d || m > 12 || d > 31 || y < 1970 || y > 2100) return null
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCMonth() !== m - 1) return null
  return date.toISOString().slice(0, 10)
}

export function findDates(text, order = 'dmy') {
  const found = []
  for (const [re, toParts] of DATE_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const value = iso(toParts(m, order))
      // Earlier (less ambiguous) patterns win where matches overlap.
      if (value && !found.some((f) => m.index < f.end && f.index < m.index + m[0].length)) {
        found.push({ value, index: m.index, end: m.index + m[0].length })
      }
    }
  }
  return found.sort((a, b) => a.index - b.index)
}

const firstDate = (text, order) => findDates(text, order)[0]?.value ?? null

// Numeric dates are ambiguous (03/07/2015). Any unambiguous date in the document settles the
// order; otherwise US sellers write month first and almost everyone else day first.
function dateOrder(lines, sellerLines) {
  for (const { text } of lines) {
    for (const m of text.matchAll(/(?<![\d/.-])(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?![\d/])/g)) {
      if (+m[1] > 12 && +m[2] <= 12) return 'dmy'
      if (+m[2] > 12 && +m[1] <= 12) return 'mdy'
    }
  }
  const header = sellerLines.map((l) => l.text).join(' ')
  return /\bUSA\b|United States|\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/.test(header) ? 'mdy' : 'dmy'
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------- currency

const SYMBOLS = [
  [/US\s?\$|\$\s?US|USD/i, 'USD'], [/S\$|SGD/, 'SGD'], [/A\$|AUD/, 'AUD'], [/C\$|CAD/, 'CAD'],
  [/HK\$|HKD/, 'HKD'], [/NZ\$|NZD/, 'NZD'], [/€/, 'EUR'], [/£/, 'GBP'], [/₹/, 'INR'], [/¥/, 'JPY'],
  [/\bRp\.?\s?\d/, 'IDR'], [/\bRM\s?\d/, 'MYR'], [/₱/, 'PHP'], [/₩/, 'KRW'], [/฿/, 'THB'], [/₫/, 'VND'],
]
// Codes that are also everyday words or abbreviations (ALL, CUP, NAD...) are not on this list.
const CODES = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CNY', 'RMB', 'IDR', 'SGD', 'MYR', 'THB', 'PHP', 'VND', 'INR', 'AUD', 'NZD', 'CAD',
  'CHF', 'HKD', 'KRW', 'TWD', 'AED', 'SAR', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'ZAR', 'BRL', 'MXN', 'ARS', 'TRY',
])

function detectCurrency(lines, totalLine) {
  const score = new Map()
  const bump = (code, w) => score.set(code === 'RMB' ? 'CNY' : code, (score.get(code) ?? 0) + w)
  for (const { text } of lines) {
    const weight = text === totalLine ? 5 : 1
    for (const m of text.matchAll(/\b[A-Z]{3}\b/g)) if (CODES.has(m[0])) bump(m[0], weight)
    for (const [re, code] of SYMBOLS) if (re.test(text)) bump(code, weight)
  }
  if (!score.size && lines.some((l) => /\$\s?\d/.test(l.text))) return 'USD'
  return [...score].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

// ---------------------------------------------------------------- labels and layout

const clean = (s) => s.replace(/^[\s:#.,;|\-–—=*]+|[\s:;|,*]+$/g, '').trim()
const looksLikeLabel = (s) => /:\s*$/.test(s) || /^\W*$/.test(s)

/**
 * Finds `label` and returns candidate values for it, nearest first: the rest of the same
 * cell, the next cells on the line, then the cell right below (same column), up to 2 lines.
 */
function valuesFor(lines, label, { below = 2 } = {}) {
  const out = []
  lines.forEach((line, li) => {
    line.cells.forEach((cell, ci) => {
      const m = label.exec(cell.text)
      if (!m) return
      const raw = cell.text.slice(m.index + m[0].length)
      const rest = clean(raw)
      // "VESSEL / VOYAGE" or "(VESSEL, VOYAGE)": the label is part of a compound column header.
      if (rest && !/^\s*[/,&)]/.test(raw)) out.push({ text: rest, li, where: 'same' })
      // In a header row (several text-only cells) the value is below, not to the right.
      const headerRow = line.cells.length >= 3 && line.cells.every((c) => !/\d/.test(c.text))
      for (const next of headerRow ? [] : line.cells.slice(ci + 1)) {
        if (!looksLikeLabel(next.text)) {
          out.push({ text: clean(next.text), li, where: 'right' })
          break
        }
      }
      for (let k = 1; k <= below && li + k < lines.length; k++) {
        const under = lines[li + k].cells.find((c) => c.x0 < cell.x1 + 5 && c.x1 > cell.x0 - 5)
        if (under) out.push({ text: clean(under.text), li: li + k, where: 'below' })
      }
    })
  })
  return out.filter((v) => v.text)
}

function pick(lines, labels, accept) {
  for (const label of labels) {
    for (const v of valuesFor(lines, label)) {
      const value = accept(v.text, v)
      if (value != null && value !== '') return value
    }
  }
  return null
}

const ID_TOKEN = /^(?=[A-Z0-9\-/._]*\d)[A-Z0-9][A-Z0-9\-/._]{2,}$/i
function idFrom(text, order) {
  for (const token of text.split(/\s+/)) {
    const t = token.replace(/^[#:.]+|[,.;:]+$/g, '')
    if (ID_TOKEN.test(t) && !findDates(t, order).length) return t
  }
  return null
}

// ---------------------------------------------------------------- classification

const DOC_TYPES = [
  [/\b(?:tax invoice|faktur pajak)\b/i, 'tax_invoice'],
  [/\bcommercial invoice\b/i, 'commercial_invoice'],
  [/\bpro[\s-]?forma(?: invoice)?\b/i, 'proforma_invoice'],
  [/\bcredit (?:note|memo)\b/i, 'credit_note'],
  [/\bdebit (?:note|memo)\b/i, 'debit_note'],
]

const NOT_INVOICE = [
  [/\b(?:curriculum vitae|resume|résumé)\b|\b(?:work experience|education|skills|employment history)\b/gi, 'a resume or CV'],
  [/\b(?:quotation|price quote|quote (?:no|number|#)|estimate (?:no|number|#))\b/gi, 'a quotation or estimate'],
  [/^\W*purchase order\W*$/gim, 'a purchase order'],
  [/\b(?:bank statement|account statement|statement of account)\b/gi, 'a statement'],
  [/\b(?:payment receipt|official receipt|cash receipt)\b/gi, 'a receipt'],
  [/\b(?:this agreement|terms and conditions of this contract|the parties agree)\b/gi, 'a contract'],
]

function scorePage(lines) {
  const text = lines.map((l) => l.text).join('\n')
  const has = (re) => re.test(text)
  let score = 0
  const titled = lines.some((l) => /\b(?:invoice|faktur|tagihan|factura|rechnung|facture)\b/i.test(l.text) && l.text.split(/\s+/).length <= 6)
  if (titled) score += 4
  if (has(/\binvoice\s*(?:no|number|num|#|id)\b|\bno\.?\s*(?:of\s*)?invoice\b|nomor faktur/i)) score += 3
  if (has(/\binvoice\b/i)) score += 1
  if (has(/\b(?:invoice date|date of invoice|tanggal faktur)\b/i)) score += 2
  if (has(/\b(?:bill(?:ed)? to|sold to|messrs)\b/i)) score += 1
  if (has(/\b(?:amount due|balance due|total due|due date|jatuh tempo)\b/i)) score += 2
  if (has(/\bsub[\s-]?total\b/i)) score += 1
  if (has(/\btotal\b/i)) score += 1
  if (has(/\b(?:tax|vat|gst|ppn)\b/i)) score += 1
  const against = NOT_INVOICE.map(([re, kind]) => [kind, text.match(re)?.length ?? 0]).filter(([, n]) => n)
  score -= against.reduce((s, [, n]) => s + 3 * Math.min(n, 3), 0)
  return { score, titled, against, hasTotal: has(/\btotal\b/i) || has(/\bamount due\b/i) }
}

// ---------------------------------------------------------------- parties

const COMPANY = /\b(?:PT|CV|TBK|INC|LLC|L\.?L\.?C|LTD|LIMITED|CORP|CORPORATION|COMPANY|CO|GMBH|AG|SA|SRL|S\.?R\.?L|BV|NV|AB|A\/S|PLC|PTY|KOPERASI|COOP|ELECTRONICS|TRADING|LOGISTICS|TRANSPORT|INDUSTRIES|GROUP|ENTERPRISES?|SOLUTIONS|SERVICES|STUDIO|STORE|SHOP)\b\.?/i
const BUYER_LABEL = /^\W*(?:bill(?:ed)? to|sold to|invoice to|ship to|(?:customer|buyer|client)\s*:|messrs\.?|kepada(?: yth)?|to\s*:)\s*:?/i
const SELLER_LABEL = /^\W*(?:seller|supplier|vendor|ship(?:ped)? from|bill from|remit to|sold by|penjual)\b\s*:?/i
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/
const PHONE_LABEL = /\b(?:phone|tel|telp|telephone|ph|mobile|hp)\b\.?\s*:?\s*/i
const TAX_ID_LABEL = /\b(?:npwp|vat(?:\s*(?:no|number|reg(?:istration)?))?|tax\s*(?:id|no|number|reg(?:istration)?)|tin|gst(?:\s*no)?|abn|ein|ppn\s*#?)\b\s*[:#.]?\s*/i

const isCompanyName = (s) => COMPANY.test(s) && /[A-Z]{2}/i.test(s) && !/@|www\.|http/i.test(s) && s.length <= 70
const isContact = (s) => EMAIL.test(s) || PHONE_LABEL.test(s) || TAX_ID_LABEL.test(s) || /\bfax\b|www\.|https?:/i.test(s)
// Two names for the same party ("PERMATA GAYO" / "PERMATA GAYO COOP"): two or more shared words.
const sharesWords = (a, b) => a.split(/\W+/).filter((w) => w.length > 3 && !COMPANY.test(w)).filter((w) => b.toUpperCase().includes(w.toUpperCase())).length >= 2

// The address block a label or name sits in: lines above and below that start in the same column.
function columnBlock(lines, li, cell, { up = 4, down = 5 } = {}) {
  const h = lines[li].h || 10
  const at = (k) => lines[k]?.cells.find((c) => Math.abs(c.x0 - cell.x0) <= h * 1.6)
  // Blocks end at a blank gap, another label, a heading or a table header.
  const gap = (a, b) => Math.abs(lines[a].y - lines[b].y) > h * 2.4
  const stop = (c) => !c || looksLikeLabel(c.text) || BUYER_LABEL.test(c.text) || SELLER_LABEL.test(c.text)
    || /\binvoice\b/i.test(c.text) || /^(?:description|items?|qty|quantity|product|no\.?)$/i.test(c.text.trim())
  const block = []
  for (let k = li - 1; k >= Math.max(0, li - up); k--) {
    const c = at(k)
    // Going up, contact lines belong to whatever block is above.
    if (stop(c) || gap(k, k + 1) || isContact(c.text)) break
    block.unshift({ li: k, text: clean(c.text) })
  }
  block.push({ li, text: cell.text, self: true })
  for (let k = li + 1; k <= Math.min(lines.length - 1, li + down); k++) {
    const c = at(k)
    if (stop(c) || gap(k - 1, k)) break
    block.push({ li: k, text: clean(c.text) })
  }
  return block
}

function partyFrom(lines, li, cell, label) {
  const block = columnBlock(lines, li, cell)
  const own = block.find((b) => b.self)
  own.text = label ? clean(own.text.replace(label, '')) : clean(own.text)
  // Name: the company-looking line nearest the label (below wins ties); else the label's own text.
  const byDistance = block.filter((b) => b.text).sort((a, b) => Math.abs(a.li - li) - Math.abs(b.li - li) || b.li - a.li)
  const name = byDistance.find((b) => isCompanyName(b.text) && !isContact(b.text))
    ?? (own.text && /[A-Za-z]{3}/.test(own.text) && !/\d/.test(own.text) ? own : null)
    ?? block.find((b) => b.li > li && /[A-Za-z]{3}/.test(b.text) && !/^\d/.test(b.text))
  if (!name) return null
  const address = block.filter((b) => b.li > name.li && b.text && b !== name && !isContact(b.text)).slice(0, 4).map((b) => b.text)
  return { name: name.text, li: name.li, address: address.join(', ') || null, from: block[0].li, to: block.at(-1).li }
}

function findParties(lines, titleLine) {
  const labelled = (label, exclude) => {
    for (let li = 0; li < lines.length; li++) {
      for (const cell of lines[li].cells) {
        if (!label.test(cell.text)) continue
        const p = partyFrom(lines, li, cell, label)
        if (p && p.name !== exclude?.name) return p
      }
    }
    return null
  }
  const firstCompany = (after, exclude) => {
    for (let li = after; li < lines.length; li++) {
      for (const cell of lines[li].cells) {
        const name = clean(cell.text)
        if (!isCompanyName(name) || isContact(name) || BUYER_LABEL.test(name) || SELLER_LABEL.test(name)) continue
        if (exclude && (name === exclude.name || sharesWords(exclude.name, name))) continue
        return partyFrom(lines, li, cell)
      }
    }
    return null
  }

  let buyer = labelled(BUYER_LABEL)
  let seller = labelled(SELLER_LABEL, buyer)
  // Unlabelled seller: the first company name in the letterhead, above or near the "Invoice" title.
  if (!seller) {
    const top = firstCompany(0, buyer)
    if (top && top.li <= Math.max(titleLine + 2, 12)) seller = top
  }
  if (!buyer) buyer = firstCompany((seller?.li ?? -1) + 1, seller)

  const toParty = (p, from, to) => {
    if (!p) return { name: null, address: null, tax_id: null, email: null, phone: null }
    const c = contactNear(lines, from, to)
    return { name: p.name, address: p.address, tax_id: c.taxId, email: c.email, phone: c.phone }
  }
  // Contact details between a party's name and the next party belong to that party.
  const sellerTo = buyer && seller && buyer.from > seller.li ? buyer.from : (seller?.to ?? 0) + 4
  const buyerTo = seller && buyer && seller.from > buyer.li ? seller.from : (buyer?.to ?? 0) + 3
  return {
    seller: toParty(seller, seller?.from ?? 0, sellerTo),
    buyer: toParty(buyer, buyer?.from ?? 0, buyerTo),
  }
}

function contactNear(lines, from, to) {
  const slice = lines.slice(Math.max(0, from), Math.max(from, to))
  const text = slice.map((l) => l.text).join('\n')
  const email = text.match(EMAIL)?.[0] ?? null
  const phone = pick(slice, [PHONE_LABEL], (v) => (/\d{3}/.test(v) ? clean(v.replace(/\s*(?:fax|e-?mail).*$/i, '')) : null))
  const taxId = pick(slice, [TAX_ID_LABEL], (v) => (/\d{3}/.test(v) && !/%/.test(v) && !/^[\d.,\s-]+[.,]\d{2}$/.test(v) ? v.split(/\s{2,}/)[0] : null))
  return { email, phone, taxId }
}

// ---------------------------------------------------------------- line items

const HEADER_WORDS = /\b(?:description|item|items|product|service|goods|qty|quantity|unit price|price|rate|amount|total|charges?|uom|unit|sku|part|code|no\.?)\b/gi
const STOP_ROW = /\b(?:sub[\s-]?total|total|sales amount|amount due|balance|tax|vat|ppn|shipping|freight|discount|grand)\b/i

function findLineItems(lines, currency) {
  const header = lines.findIndex((l) => l.cells.length >= 2 && new Set(l.text.toLowerCase().match(HEADER_WORDS) ?? []).size >= 2 && !findAmounts(l.text, currency).length)
  if (header < 0) return []
  const items = []
  for (let li = header + 1; li < lines.length && li < header + 80; li++) {
    const { text, cells } = lines[li]
    if (STOP_ROW.test(text) && findAmounts(text, currency).length) break
    const amounts = findAmounts(text, currency)
    if (!amounts.length || cells.length < 2) continue
    const last = cells.at(-1)
    const amount = lastAmount(last.text, currency)
    if (amount == null) continue

    const middle = cells.slice(0, -1)
    const nums = middle.map((c) => (/^[\d.,]+$/.test(c.text) ? parseAmount(c.text, currency) : null))
    // Unit price: the number just left of the amount; quantity: the last whole number before the text.
    const priceIdx = nums.findLastIndex((n) => n != null)
    const textIdx = middle.findIndex((c) => /[A-Za-z]{2}/.test(c.text))
    const unitPrice = priceIdx > textIdx && priceIdx >= 0 ? nums[priceIdx] : null
    const qtyIdx = nums.slice(0, textIdx < 0 ? priceIdx : textIdx).findLastIndex((n) => n != null && Number.isInteger(n))
    let quantity = qtyIdx >= 0 ? nums[qtyIdx] : null
    if (quantity == null && unitPrice) {
      const q = amount / unitPrice
      if (Math.abs(q - Math.round(q)) < 1e-6) quantity = Math.round(q)
    }

    const words = middle.filter((c) => /[A-Za-z]{2}/.test(c.text)).map((c) => c.text)
    const joined = words.join(' ')
    const sku = joined.match(/\b(?:part|sku|item|code|p\/n)\s*(?:no\.?|#)?\s*:\s*(\S+)/i)?.[1] ?? null
    const description = clean(
      (joined.match(/\b(?:desc(?:ription)?)\s*:\s*(.+)/i)?.[1] ?? joined.replace(/\b(?:part|sku|code|p\/n)\s*(?:no\.?|#)?\s*:\s*\S+/i, ''))
        .replace(/\d+(?:[.,]\d+)?%=[\d.,]+/g, ''),
    ) || null
    const rate = text.match(/(\d+(?:[.,]\d+)?)\s*%/)
    const unit = text.match(/\b\d+\s*(pcs|pc|units?|kg|kgs|hrs?|hours?|days?|bags?|boxes|box|ea|set|m3|lot)\b/i)?.[1] ?? null

    items.push({
      description,
      sku,
      quantity,
      unit,
      unit_price: unitPrice,
      tax_rate: rate ? parseAmount(rate[1]) : null,
      amount,
    })
  }
  return items
}

// ---------------------------------------------------------------- totals

const notSub = (s) => !/\bsub[\s-]?total\b/i.test(s)
const notMeasure = (s) => !/\b(?:kgs?|mtons?|lbs?|m3|cbm|pcs|pkgs?|qty|quantity|weight|volume|items?)\b/i.test(s)

function amountOnLabel(lines, label, currency, accept = () => true, { first = false } = {}) {
  // The amount printed right of the label (or in the cell below it); the last one on the page
  // wins, or the first with `first` (an invoice's first "subtotal" is the goods subtotal).
  let found = null
  lines.forEach((line, li) => {
    if (!label.test(line.text) || !accept(line.text)) return
    const ci = line.cells.findIndex((c) => label.test(c.text))
    const right = line.cells.slice(ci).map((c) => c.text).join('   ')
    const tail = right.slice(right.search(label))
    let value = lastAmount(tail.replace(label, ' '), currency)
    if (value == null && li + 1 < lines.length) {
      const cell = line.cells[ci]
      const under = lines[li + 1].cells.find((c) => c.x0 < cell.x1 + 5 && c.x1 > cell.x0 - 5)
      if (under) value = lastAmount(under.text, currency)
    }
    if (value != null && !(first && found)) found = { value, line: line.text }
  })
  return found
}

function findTotals(lines, currency) {
  const grand = /\b(?:grand total|invoice total|total amount|total payable|amount payable|total invoice|total charged|total to pay|jumlah tagihan|total tagihan|total)\b/i
  // Several "total" lines (Total FOB, Total C&F): the biggest is the grand total.
  const candidates = []
  lines.forEach((line) => {
    if (!grand.test(line.text) || !notSub(line.text) || !notMeasure(line.text)) return
    const v = amountOnLabel([line], grand, currency)
    if (v) candidates.push({ ...v, strong: /grand|invoice total|total amount|payable|charged/i.test(line.text) })
  })
  const strong = candidates.filter((c) => c.strong)
  const total = (strong.length ? strong : candidates).sort((a, b) => b.value - a.value)[0] ?? null

  const subtotal = amountOnLabel(lines, /\b(?:sub[\s-]?total|sales amount|net amount|total before tax|dasar pengenaan pajak|jumlah)\b/i, currency, () => true, { first: true })
  const tax = amountOnLabel(lines, /\b(?:add\s+)?(?:tax|vat|gst|ppn|sales tax|pajak)\b(?!\s*(?:id|no|number|reg|invoice|#))/i, currency,
    (s) => notSub(s) && !/\btotal\b/i.test(s) && !/\btax invoice\b/i.test(s))
  const shipping = amountOnLabel(lines, /\b(?:shipping|freight|delivery charges?|postage|ongkos kirim)\b/i, currency, (s) => !/\btotal\b/i.test(s))
  const discount = amountOnLabel(lines, /\b(?:discount|rebate|diskon|potongan)\b/i, currency)
  const paid = amountOnLabel(lines, /\b(?:amount paid|paid amount|payments? received|less payments?|deposit|uang muka)\b/i, currency)
  const due = amountOnLabel(lines, /\b(?:amount due|balance due|total due|balance|due|sisa tagihan)\b(?!\s*date)/i, currency, (s) => !/\bdue date\b/i.test(s))

  return {
    total_amount: total?.value ?? due?.value ?? null,
    totalLine: total?.line ?? null,
    subtotal: subtotal?.value ?? null,
    tax_amount: tax?.value ?? null,
    shipping_amount: shipping?.value ?? null,
    discount_amount: discount ? Math.abs(discount.value) : null,
    amount_paid: paid?.value ?? null,
    amount_due: due?.value ?? null,
  }
}

// ---------------------------------------------------------------- bank

const KNOWN_BANK = /\b(?:[Bb]ank\s*of\s*[A-Z][a-z]+(?: [A-Z][a-z]+)?|[A-Z][A-Za-z]+ bank|bank [A-Z][A-Za-z]+|HSBC|BCA|BNI|BRI|Mandiri|CIMB(?: Niaga)?|Citibank|DBS|OCBC|UOB|Maybank|Wells Fargo|Chase|Barclays)\b/

function findBank(lines) {
  // Payment details sit together; read them from the first line that mentions a bank onwards.
  const start = Math.max(0, lines.findIndex((l) => /\bbank\b|\bswift\b|\biban\b|rekening/i.test(l.text)) - 1)
  const near = start > 0 ? lines.slice(start) : lines
  const text = near.map((l) => l.text).join('\n')
  const iban = text.match(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,4})?\b/)?.[0]?.replace(/\s/g, '') ?? null
  const swift = text.match(/\b(?:swift|bic)(?:\s*code)?\s*[:.]?\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/i)?.[1]
    ?? pick(near, [/\b(?:swift|bic)(?:\s*code)?\s*[:.]?/i], (v) => v.match(/\b[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/)?.[0] ?? null)
  const accountName = pick(near, [/\b(?:beneficiary\s*name|account name|a\/c name|atas nama|beneficiary)\b\s*:?/i],
    (v) => (/[A-Za-z]{3}/.test(v) && !/^account/i.test(v) ? clean(v.split(/,|\s{3}|beneficiary/i)[0]) : null))
  const accountNumber = pick(near, [/\b(?:beneficiary\s*account|account(?!\s*name)(?:\s*(?:no|number|#))?|acct(?:\s*no)?|a\/c(?!\s*name)(?:\s*no)?|rekening|no\.?\s*rek)\b\.?\s*:?/i],
    (v) => (/\biban\b|\bswift\b|[A-Z]{2}\d{2}\s?\d{4}/i.test(v) ? null : v.match(/\b\d[\d -]{5,}\d\b/)?.[0]?.trim() ?? null))
  const bankName = text.match(KNOWN_BANK)?.[0]?.replace(/\s*of\s*/i, ' of ') ?? pick(near, [/^\W*bank(?:\s*name)?\b\s*:?/i], (v) => {
    const s = clean(v)
    return /[A-Za-z]{3}/.test(s) ? s.split(/\s{3}|,/)[0] : null
  })
  return { bank_name: bankName, account_name: accountName, account_number: accountNumber, iban, swift_code: swift }
}

// ---------------------------------------------------------------- main

/**
 * @param {{ pages: { text: string, cells: object[] }[][], ocrPages: number[] }} doc  from readPdf()
 * @param {{ customFields?: { key: string, name: string, hint: string }[] }} options
 */
export function extractInvoice(doc, { customFields = [] } = {}) {
  const scored = doc.pages.map((lines, i) => ({ i, lines, ...scorePage(lines) }))
  const best = [...scored].sort((a, b) => b.score - a.score || a.i - b.i)[0]
  const allText = doc.pages.flat().map((l) => l.text).join('\n')

  if (!best || !allText.trim()) {
    return { is_invoice: false, reason: 'No readable text was found in this PDF, even with OCR.' }
  }
  const lines = best.lines
  const pageText = lines.map((l) => l.text).join('\n')
  const order0 = 'dmy'
  const number = pick(lines, [/\b(?:invoice|inv|faktur|bill)\s*(?:no\.?|number|num|nr\.?|#|id(?=\s*[:#]))\s*[:.#]?/i, /\bno\.?\s*(?:of\s*)?invoice\s*[:.#]?/i, /\bnomor faktur\s*:?/i],
    (v) => idFrom(v, order0))
    ?? pick(lines, [/\b(?:tax |commercial |proforma )?invoice\b(?!\s*(?:date|to|total|amount|period|due|address|no))\s*[:#]?/i], (v) => idFrom(v, order0))

  if (!(best.titled || number) || best.score < 4 || (!best.hasTotal && !number)) {
    const kind = [...new Map(scored.flatMap((s) => s.against)).entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    return {
      is_invoice: false,
      reason: kind
        ? `This looks like ${kind}, not an invoice.`
        : 'No invoice heading, invoice number or total was found, so this does not look like an invoice.',
    }
  }

  const titleLine = Math.max(0, lines.findIndex((l) => /\b(?:invoice|faktur)\b/i.test(l.text)))
  const sellerLines = lines.slice(0, Math.max(5, titleLine))
  const order = dateOrder(doc.pages.flat(), sellerLines)

  const totalsFirst = findTotals(lines, null)
  const currency = detectCurrency(lines, totalsFirst.totalLine)
  const totals = ZERO_DECIMAL.has(currency) ? findTotals(lines, currency) : totalsFirst

  const invoiceDate =
    pick(lines, [/\b(?:invoice date|date of invoice|inv\.? date|tanggal faktur|tgl\.? faktur|billing date|date of issue|issue date|issued)\b\s*:?/i], (v) => firstDate(v, order))
    ?? pick(lines, [/\b(?:date|dated|tanggal|tgl)\b\.?\s*:?/i], (v) => firstDate(v, order))
    // Unlabelled: the date printed nearest the "Invoice" heading.
    ?? [titleLine, titleLine + 1, titleLine - 1, titleLine + 2, titleLine + 3]
      .map((li) => lines[li] && firstDate(lines[li].text.replace(/^.*?\bd\.?d\.?\s*/i, ''), order)).find(Boolean)
    ?? null

  const paymentTerms = pick(lines, [/\b(?:payment terms|terms of payment|terms|syarat pembayaran|termin)\b\s*:?/i],
    (v) => (/[A-Za-z]{3}|\d/.test(v) && !/^(?:and|of|&)\b/i.test(v) ? clean(v.split(/\s{3}/)[0]) : null))
  let dueDate = pick(lines, [/\b(?:due date|payment due|due on|due by|pay by|jatuh tempo|tanggal jatuh tempo)\b\s*:?/i], (v) => firstDate(v, order))
  if (!dueDate && invoiceDate && paymentTerms) {
    const net = paymentTerms.match(/\b(?:net|n)\s*(\d{1,3})\b|\b(\d{1,3})\s*(?:days|hari)\b/i)
    if (net) dueDate = addDays(invoiceDate, +(net[1] ?? net[2]))
    else if (/\b(?:due on receipt|upon receipt|cash on delivery|c\.?o\.?d|immediate|in advance|cash)\b/i.test(paymentTerms)) dueDate = invoiceDate
  }

  const docType = DOC_TYPES.find(([re]) => re.test(pageText))?.[1] ?? 'invoice'
  const po = pick(lines, [/\b(?:purchase order|p\.?o\.?\s*(?:no|number|#)|po#|order no|your ref(?:erence)?)\b\.?\s*[:#]?/i],
    (v) => (/\d/.test(v) ? clean(v.split(/\s{3}/)[0]) : null))

  const { seller, buyer } = findParties(lines, titleLine)
  const lineItems = findLineItems(lines, currency)

  const notes = []
  if (doc.ocrPages.length) {
    notes.push({ status: 'info', message: `Read with OCR (scanned ${doc.ocrPages.length > 1 ? 'pages' : 'page'} ${doc.ocrPages.join(', ')}). Check values against the PDF.` })
  }
  if (doc.pages.length > 1) notes.push({ status: 'info', message: `Fields were read from page ${best.i + 1} of ${doc.pageCount}.` })
  const codes = new Set([...pageText.matchAll(/\b[A-Z]{3}\b/g)].map((m) => m[0]).filter((c) => CODES.has(c)))
  if (codes.size > 1) notes.push({ status: 'warn', message: `More than one currency appears on the invoice: ${[...codes].join(', ')}.` })

  const data = {
    invoice_number: number,
    invoice_date: invoiceDate,
    due_date: dueDate,
    total_amount: totals.total_amount,
    currency,
    document_type: docType,
    purchase_order_number: po,
    payment_terms: paymentTerms,
    seller,
    buyer,
    subtotal: totals.subtotal,
    discount_amount: totals.discount_amount,
    tax_amount: totals.tax_amount,
    shipping_amount: totals.shipping_amount,
    amount_paid: totals.amount_paid,
    amount_due: totals.amount_due,
    line_items: lineItems,
    bank_details: findBank(lines),
  }
  if (customFields.length) {
    data.custom_fields = Object.fromEntries(customFields.map((c) => [c.key, findCustom(lines, c) ?? findCustom(doc.pages.flat(), c)]))
  }

  const found = FIELDS.filter((f) => f.core && data[f.key] != null).length
  return {
    is_invoice: true,
    reason: `Recognised as ${docType.replace('_', ' ')} (${found} of 5 required fields found).`,
    data,
    notes,
  }
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')
}

// A custom field is found by its name (or hint) used as a label: "Vessel: FRISIAN PIONEER".
function findCustom(lines, { name, hint }) {
  const labels = [name, ...(hint ? hint.split(/[,;/]| or /) : [])].map((s) => s.trim()).filter((s) => s.length > 1)
  return pick(lines, labels.map((l) => new RegExp(`\\b${escapeRe(l)}\\b\\s*[:#.]?`, 'i')), (v) => (looksLikeLabel(v) ? null : clean(v.split(/\s{3}/)[0])))
}
