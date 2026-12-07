import { createServer as createHttpServer } from 'node:http'
import express from 'express'
import { readPdf } from './pdftext.js'
import { ExtractError, runExtraction } from './pipeline.js'

try { process.loadEnvFile() } catch {} // .env is optional; it only sets PORT

const PORT = process.env.PORT || 3000
const app = express()

// Body: { pdf: <base64>, fields: [field keys], customFields: [{ name, description }] }
app.post('/api/extract', express.json({ limit: '15mb' }), async (req, res) => {
  const { pdf: base64, fields, customFields } = req.body ?? {}
  if (typeof base64 !== 'string') throw new ExtractError(415, 'Unsupported file type. Please upload a PDF.')
  const pdf = new Uint8Array(Buffer.from(base64, 'base64'))
  res.json(await runExtraction(readPdf, pdf, { fields, customFields }))
})

app.use('/api', (err, req, res, next) => {
  let status = err instanceof ExtractError ? err.status : 500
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
