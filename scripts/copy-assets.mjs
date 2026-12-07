// Copies what the in-browser demo loads at run time into public/ (gitignored):
// the Tesseract worker, WebAssembly core and English model, pdf.js decoders, fonts and
// CMaps, and the sample invoices. Run by `npm run build:pages`.
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const pkg = (name) => path.dirname(require.resolve(`${name}/package.json`))
const out = (...p) => path.join('public', ...p)

rmSync(out('vendor'), { recursive: true, force: true })
rmSync(out('samples'), { recursive: true, force: true })

const copy = (from, to) => {
  mkdirSync(path.dirname(to), { recursive: true })
  cpSync(from, to, { recursive: true })
}

copy(path.join(pkg('tesseract.js'), 'dist/worker.min.js'), out('vendor/tesseract/worker.min.js'))
// OEM 1 (LSTM only) loads one of these, picked by what the browser's WebAssembly supports.
for (const variant of ['', 'simd-', 'relaxedsimd-']) {
  const file = `tesseract-core-${variant}lstm.wasm.js`
  copy(path.join(pkg('tesseract.js-core'), file), out('vendor/tesseract/core', file))
}
copy(path.join(pkg('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz'), out('vendor/tesseract/lang/eng.traineddata.gz'))

for (const dir of ['wasm', 'standard_fonts', 'cmaps']) copy(path.join(pkg('pdfjs-dist'), dir), out('vendor/pdfjs', dir))

for (const n of [1, 2, 3]) copy(`invoice sample/invoice_sample_${n}.pdf`, out('samples', `invoice_sample_${n}.pdf`))

console.log('Copied demo assets into public/vendor and public/samples')
