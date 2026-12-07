// Server-side PDF reader: pdf.js legacy build, @napi-rs/canvas for rendering scans, and
// Tesseract with the English model from @tesseract.js-data/eng. Fully offline.
import path from 'node:path'
import { createRequire } from 'node:module'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createWorker } from 'tesseract.js'
import { createPdfReader } from './pdfcore.js'

const require = createRequire(import.meta.url)
const PDFJS_DIR = path.dirname(require.resolve('pdfjs-dist/package.json'))
const LANG_PATH = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int')

export const { readPdf, closeOcr } = createPdfReader({
  getDocument,
  OPS,
  documentOptions: {
    // Decoders and fonts ship inside pdfjs-dist; point at them so scans in JBIG2/JPX render.
    wasmUrl: path.join(PDFJS_DIR, 'wasm') + path.sep,
    standardFontDataUrl: path.join(PDFJS_DIR, 'standard_fonts') + path.sep,
    cMapUrl: path.join(PDFJS_DIR, 'cmaps') + path.sep,
  },
  createOcrWorker: () => createWorker('eng', 1, { langPath: LANG_PATH, gzip: true, cacheMethod: 'none' }),
  toImage: (canvas) => canvas.toBuffer('image/png'),
})
