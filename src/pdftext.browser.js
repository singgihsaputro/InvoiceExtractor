// In-browser PDF reader for the static demo (GitHub Pages). The PDF never leaves the tab:
// pdf.js runs in a web worker and Tesseract OCR runs in WebAssembly, both loaded from this
// site's own vendor/ folder (copied there by scripts/copy-assets.mjs).
import { getDocument, GlobalWorkerOptions, OPS } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { createWorker } from 'tesseract.js'
import { createPdfReader } from '../pdfcore.js'

GlobalWorkerOptions.workerSrc = pdfWorkerUrl

// Absolute URLs: Tesseract's worker resolves paths from its own location, not the page's.
const vendor = new URL(`${import.meta.env.BASE_URL}vendor/`, window.location.href).href

export const { readPdf } = createPdfReader({
  getDocument,
  OPS,
  documentOptions: {
    wasmUrl: `${vendor}pdfjs/wasm/`,
    standardFontDataUrl: `${vendor}pdfjs/standard_fonts/`,
    cMapUrl: `${vendor}pdfjs/cmaps/`,
  },
  createOcrWorker: () =>
    createWorker('eng', 1, {
      workerPath: `${vendor}tesseract/worker.min.js`,
      corePath: `${vendor}tesseract/core/`,
      langPath: `${vendor}tesseract/lang`,
      gzip: true,
      // Keep the model in IndexedDB so a second visit doesn't download it again.
      cacheMethod: 'write',
    }),
  toImage: (canvas) => canvas,
})
