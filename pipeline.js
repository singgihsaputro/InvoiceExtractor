// The extraction pipeline after the PDF has been read: shared by the server (server.js) and
// the in-browser demo (src/extract.browser.js), so both return exactly the same response.
import { FIELDS, toKey } from './src/fields.js'
import { extractInvoice } from './extract.js'
import { validateInvoice } from './validate.js'

export const MAX_BYTES = 10 * 1024 * 1024
const MAX_CUSTOM_FIELDS = 20

export class ExtractError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

// Rejects anything that isn't a PDF by its magic bytes, not by the reported file name or type.
export function checkPdf(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 5))
  if (head !== '%PDF-') throw new ExtractError(415, 'Unsupported file type. Please upload a PDF.')
  if (bytes.length > MAX_BYTES) throw new ExtractError(413, 'File is larger than the 10 MB limit.')
}

export async function readDocument(readPdf, bytes) {
  try {
    return await readPdf(bytes)
  } catch (err) {
    if (err?.name === 'PasswordException') throw new ExtractError(422, 'This PDF is password-protected. Remove the password and upload it again.')
    throw new ExtractError(422, `Could not read this PDF. It may be damaged. (${err.message})`)
  }
}

export function parseCustomFields(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  return list.slice(0, MAX_CUSTOM_FIELDS).flatMap((c) => {
    const name = String(c?.name ?? '').slice(0, 60).trim()
    const key = toKey(name)
    if (!key || seen.has(key)) return []
    seen.add(key)
    return [{ key, name, hint: String(c?.description ?? '').slice(0, 200).trim() }]
  })
}

/**
 * Read text from the PDF bytes, extract and validate.
 * @returns {{ is_invoice, reason, meta: { pages, ocrPages, ms }, data?, validation? }}
 */
export async function runExtraction(readPdf, bytes, { fields, customFields } = {}) {
  checkPdf(bytes)
  const picked = new Set(FIELDS.filter((f) => f.core || (Array.isArray(fields) && fields.includes(f.key))).map((f) => f.key))
  const started = Date.now()
  const doc = await readDocument(readPdf, bytes)
  const result = extractInvoice(doc, { customFields: parseCustomFields(customFields) })
  const meta = { pages: doc.pageCount, ocrPages: doc.ocrPages, ms: Date.now() - started }
  if (!result.is_invoice) return { is_invoice: false, reason: result.reason, meta }

  // Every field is extracted so validation can run; only the picked ones go back to the UI.
  const data = Object.fromEntries(Object.entries(result.data).filter(([k]) => picked.has(k) || k === 'custom_fields'))
  return { is_invoice: true, reason: result.reason, meta, data, validation: validateInvoice(result.data, result.notes) }
}
