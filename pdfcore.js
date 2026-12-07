// PDF -> lines of positioned text cells. Shared by the server (pdftext.js) and the in-browser
// demo (src/pdftext.browser.js); each passes in its own pdf.js build, document options and OCR
// worker. Pages with a real text layer are read directly; scanned pages (a big image, or no
// text) are rendered and run through Tesseract OCR.

const MAX_PAGES = 20
const MAX_OCR_PAGES = 8
const OCR_DPI = 300
// A page image this big (in pixels) is a scan, not a logo.
const SCAN_MIN_PIXELS = 1_000_000

/**
 * @param {object} env
 * @param {Function} env.getDocument   pdf.js getDocument
 * @param {object} env.OPS             pdf.js OPS
 * @param {object} env.documentOptions extra getDocument options (asset URLs, worker settings)
 * @param {() => Promise<object>} env.createOcrWorker  a configured Tesseract worker
 * @param {(canvas: object) => any} env.toImage        rendered canvas -> something Tesseract reads
 */
export function createPdfReader({ getDocument, OPS, documentOptions, createOcrWorker, toImage }) {
  const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat])

  // One OCR worker per process or tab; Tesseract queues jobs, and loading the model takes ~1 s.
  let workerPromise = null
  function ocrWorker() {
    workerPromise ??= (async () => {
      const worker = await createOcrWorker()
      // Keep runs of spaces between columns; treat the page as one block of text.
      await worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' })
      return worker
    })().catch((err) => {
      workerPromise = null
      throw err
    })
    return workerPromise
  }

  async function hasScanImage(page) {
    const { fnArray, argsArray } = await page.getOperatorList()
    return fnArray.some((fn, i) => {
      if (!imageOps.has(fn)) return false
      const [, width, height] = argsArray[i]
      return width * height >= SCAN_MIN_PIXELS
    })
  }

  async function ocrPage(doc, page) {
    const viewport = page.getViewport({ scale: OCR_DPI / 72 })
    const canvas = doc.canvasFactory.create(viewport.width, viewport.height)
    try {
      await page.render({ canvasContext: canvas.context, viewport, canvas: canvas.canvas }).promise
      const worker = await ocrWorker()
      const { data } = await worker.recognize(toImage(canvas.canvas), {}, { blocks: true })
      // Tesseract's own line grouping copes with slightly tilted scans better than baseline matching.
      const rows = (data.blocks ?? []).flatMap((b) =>
        b.paragraphs.flatMap((p) =>
          p.lines.map((l) =>
            l.words
              .filter((w) => w.text.trim() && w.confidence > 20)
              .map((w) => ({ text: w.text.trim(), x0: w.bbox.x0, x1: w.bbox.x1, y: w.bbox.y1, h: w.bbox.y1 - w.bbox.y0 })))))
      return rows.filter((row) => row.length).map((row) => toLine(row, { wordsAreWhole: true }))
    } finally {
      doc.canvasFactory.destroy(canvas)
    }
  }

  /**
   * @param {ArrayBuffer | Uint8Array} data
   * @param {(info: { page: number, pageCount: number, ocr: boolean }) => void} [onPage]
   * @returns {Promise<{ pages: Line[][], pageCount: number, ocrPages: number[], skippedPages: number[] }>}
   * Line = { text, cells: { text, x0, x1 }[], h, y }: cells left to right, h the text height, y the
   * baseline (growing down the page; units differ between text-layer and OCR pages).
   */
  async function readPdf(data, onPage) {
    const task = getDocument({ data: new Uint8Array(data), isEvalSupported: false, verbosity: 0, ...documentOptions })
    const doc = await task.promise
    const pages = []
    const ocrPages = []
    const skippedPages = []
    try {
      for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
        const page = await doc.getPage(p)
        const { items } = await page.getTextContent()
        const textItems = items.filter((it) => it.str.trim())
        const chars = textItems.reduce((n, it) => n + it.str.trim().length, 0)
        const scanned = chars < 30 || (await hasScanImage(page))
        onPage?.({ page: p, pageCount: doc.numPages, ocr: scanned && ocrPages.length < MAX_OCR_PAGES })

        if (!scanned) {
          pages.push(textLayerLines(textItems))
        } else if (ocrPages.length < MAX_OCR_PAGES) {
          pages.push(await ocrPage(doc, page))
          ocrPages.push(p)
        } else {
          // Over the OCR budget: fall back to whatever text layer the page has.
          pages.push(textLayerLines(textItems))
          skippedPages.push(p)
        }
      }
    } finally {
      await task.destroy()
    }
    return { pages, pageCount: doc.numPages, ocrPages, skippedPages }
  }

  // Stops the OCR worker so a script or test run can exit.
  async function closeOcr() {
    const pending = workerPromise
    workerPromise = null
    if (pending) await (await pending).terminate()
  }

  return { readPdf, closeOcr }
}

function textLayerLines(items) {
  const words = items.map((it) => {
    const h = Math.abs(it.transform[3]) || 10
    // PDF y grows upwards; flip so smaller y is higher on the page, like OCR boxes.
    const y = -it.transform[5]
    return { text: it.str.trim(), x0: it.transform[4], x1: it.transform[4] + it.width, y, h }
  })
  return groupLines(words)
}

// Words -> lines on the same baseline (text layer only; OCR comes with its own lines).
function groupLines(words) {
  const sorted = [...words].sort((a, b) => a.y - b.y || a.x0 - b.x0)
  const rows = []
  for (const w of sorted) {
    const row = rows.at(-1)
    if (row && Math.abs(row.y - w.y) <= Math.max(2, Math.min(row.h, w.h) * 0.5)) row.words.push(w)
    else rows.push({ y: w.y, h: w.h, words: [w] })
  }
  return rows.map((row) => toLine(row.words))
}

// One line's words -> cells, split where the horizontal gap is wide. Text-layer items can be
// word fragments (glue them when they touch); OCR words are whole (always join with a space).
function toLine(words, { wordsAreWhole = false } = {}) {
  const row = [...words].sort((a, b) => a.x0 - b.x0)
  // Measure gaps against the line's tallest word: short lowercase OCR boxes understate the font size.
  const h = Math.max(...row.map((w) => w.h))
  const cells = []
  for (const w of row) {
    const cell = cells.at(-1)
    // A gap wider than ~1 character height starts a new column.
    if (cell && w.x0 - cell.x1 < h * 0.9) {
      cell.text += wordsAreWhole || w.x0 - cell.x1 > h * 0.12 ? ` ${w.text}` : w.text
      cell.x1 = Math.max(cell.x1, w.x1)
    } else {
      cells.push({ text: w.text, x0: w.x0, x1: w.x1 })
    }
  }
  const y = Math.max(...row.map((w) => w.y))
  return { text: cells.map((c) => c.text).join('   '), cells, h, y }
}
