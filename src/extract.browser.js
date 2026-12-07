// Static-demo stand-in for POST /api/extract: the same pipeline, run inside the browser tab.
import { runExtraction } from '../pipeline.js'
import { readPdf } from './pdftext.browser.js'

export async function extractInBrowser(file, config) {
  return runExtraction(readPdf, new Uint8Array(await file.arrayBuffer()), config)
}
