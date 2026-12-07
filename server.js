import { createServer as createHttpServer } from 'node:http'
import express from 'express'
import { FIELDS, toKey } from './src/fields.js'
import { readPdf } from './pdftext.js'
import { extractInvoice } from './extract.js'
import { validateInvoice } from './validate.js'

try { process.loadEnvFile() } catch {} // .env is optional; it only sets PORT

const PORT = process.env.PORT || 3000
const MAX_BYTES = 10 * 1024 * 1024
const MAX_CUSTOM_FIELDS = 20

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

function parseCustomFields(list) {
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

async function readDocument(pdf) {
  try {
    return await readPdf(pdf)
  } catch (err) {
    if (err?.name === 'PasswordException') throw new HttpError(422, 'This PDF is password-protected. Remove the password and upload it again.')
    throw new HttpError(422, `Could not read this PDF. It may be damaged. (${err.message})`)
  }
}

const app = express()

// Body: { pdf: <base64>, fields: [field keys], customFields: [{ name, description }] }
app.post('/api/extract', express.json({ limit: '15mb' }), async (req, res) => {
  const { pdf: base64, fields, customFields } = req.body ?? {}
  const pdf = typeof base64 === 'string' ? Buffer.from(base64, 'base64') : null
  // Don't trust the file name or type the browser reported: check the PDF magic bytes.
  if (!pdf || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new HttpError(415, 'Unsupported file type. Please upload a PDF.')
  }
  if (pdf.length > MAX_BYTES) throw new HttpError(413, 'File is larger than the 10 MB limit.')

  const picked = new Set(FIELDS.filter((f) => f.core || (Array.isArray(fields) && fields.includes(f.key))).map((f) => f.key))
  const started = Date.now()
  const doc = await readDocument(pdf)
  const result = extractInvoice(doc, { customFields: parseCustomFields(customFields) })
  const meta = { pages: doc.pageCount, ocrPages: doc.ocrPages, ms: Date.now() - started }
  if (!result.is_invoice) return res.json({ is_invoice: false, reason: result.reason, meta })

  // Every field is extracted so validation can run; only the picked ones go back to the UI.
  const data = Object.fromEntries(Object.entries(result.data).filter(([k]) => picked.has(k) || k === 'custom_fields'))
  res.json({ is_invoice: true, reason: result.reason, meta, data, validation: validateInvoice(result.data, result.notes) })
})

app.use('/api', (err, req, res, next) => {
  let status = err instanceof HttpError ? err.status : 500
  let message = status === 500 ? 'Something went wrong while reading this PDF.' : err.message
  if (err.type === 'entity.too.large') [status, message] = [413, 'File is larger than the 10 MB limit.']
  if (status >= 500) console.error(err)
  res.status(status).json({ error: message })
})

const server = createHttpServer(app)

// A flag rather than NODE_ENV=production so `npm start` works in Windows shells too.
if (process.argv.includes('--production') || process.env.NODE_ENV === 'production') {
  app.use(express.static('dist'))
} else {
  const { createServer } = await import('vite')
  // Live reload rides on this server's port instead of Vite's fixed 24678, so two copies can run side by side.
  const vite = await createServer({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' })
  app.use(vite.middlewares)
}

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop the other app or set PORT in .env.` : err.message)
  process.exit(1)
})

server.listen(PORT, () => {
  console.log(`Invoice Extractor running at http://localhost:${PORT}`)
})
