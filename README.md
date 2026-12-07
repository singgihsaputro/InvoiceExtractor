# Invoice Extractor

Upload invoice PDFs and get structured data back, fully offline: no API key, no cloud service, nothing leaves your machine. For each file the app:

- checks that it is an invoice, and rejects resumes, quotations, purchase orders and statements with a reason
- extracts the fields you choose, using rules for labels, layout and patterns
- reads scanned pages with OCR (Tesseract, English model bundled)
- re-checks the arithmetic and dates, and gives each invoice a verdict

You can export the results as CSV for an ERP import.

**Live demo:** https://singgihsaputro.github.io/InvoiceExtractor/ — runs entirely in your browser (the PDF is never uploaded). Click "Try the 3 sample invoices" or drop your own PDF. Scanned pages take a few seconds each, and the first OCR run downloads the ~3 MB English model.

Built with React + Vite (frontend) and Node.js + Express (backend). A single command runs both.

---

## Requirements

| What | Version / notes |
|---|---|
| Node.js | **20.19+ or 22.12+** (npm comes with it) |
| Browser | Any current Chrome, Edge, Firefox or Safari |

An internet connection is only needed once, for `npm install`. After that the app runs without one.

Check your Node version:

```bash
node -v
```

If the command is not found or the version is too old, install Node first:

- **macOS**: download the LTS installer from [nodejs.org](https://nodejs.org), or run `brew install node`.
- **Windows**: download the LTS installer from [nodejs.org](https://nodejs.org) and keep the default options.
- **Linux**: use [nodejs.org](https://nodejs.org/en/download) or [nvm](https://github.com/nvm-sh/nvm).

Close and reopen your terminal after installing, then check `node -v` again.

---

## Setup

### 1. Get the code and open the folder in a terminal

```bash
git clone https://github.com/<your-account>/InvoiceExtractor.git
cd InvoiceExtractor
```

### 2. Install dependencies

```bash
npm install
```

This downloads everything into `node_modules/`, including the PDF renderer and the OCR engine and its English model (about 15 MB), and takes a minute the first time.

### 3. Start the app

```bash
npm run dev
```

You should see:

```
Invoice Extractor running at http://localhost:3000
```

Open **http://localhost:3000** in your browser. To stop the app, press `Ctrl+C` in the terminal.

If port 3000 is already taken, copy `.env.example` to `.env` and set another port, e.g. `PORT=3001`.

- **Restart needed:** after changing `server.js`, `extract.js`, `pdftext.js`, `validate.js` or `src/fields.js`, stop the app and run `npm run dev` again.
- **No restart needed:** changes to the rest of `src/` reload in the browser automatically.

### 4. Try it

Sample invoices are in `invoice sample/`, and a resume and a quotation for the rejection check are in `test/fixtures/`.

1. Optionally, untick fields under **Fields to extract**, or add a custom field (for example *Vessel*).
2. Drag the sample PDFs onto **Upload Files Here**, or click it to choose files.
3. Each file gets a status card showing **Reading…**, then **Completed**, **Not an invoice** or **Failed**. The card says how the file was read: a PDF with a text layer takes well under a second, and a scanned PDF takes about 3–5 seconds per page for OCR.
4. In **Invoice Summary**, click a row to see every field, the line items and the validation checks.
5. Click **Invoices CSV** or **Line items CSV** to download the results.

---

## Other commands

| Command | What it does |
|---|---|
| `npm run dev` | Development mode: one server on port 3000 with live reload |
| `npm test` | Runs the extraction, validation and CSV tests (`node:test`), including the three samples |
| `npm run build` | Builds the optimised frontend into `dist/` |
| `npm start` | Serves the built `dist/` plus the API. Run `npm run build` first. |
| `npm run build:pages` | Builds the static browser-only demo into `dist/` for GitHub Pages (base path `/InvoiceExtractor/`) |

### Deploying the live demo

GitHub Pages can't run `server.js`, so the Pages build runs the same pipeline in the browser: pdf.js in a web worker and Tesseract in WebAssembly, with every asset served from the site itself. To update it:

```bash
npm run build:pages
cd dist && touch .nojekyll && git init -b gh-pages && git add -A && git commit -m "Deploy demo"
git push -f https://github.com/singgihsaputro/InvoiceExtractor.git gh-pages
```

Pages is set to publish the `gh-pages` branch root.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `Port 3000 is already in use. Stop the other app or set PORT in .env.` | Another app (or another copy of this one) is using port 3000. Stop it, or set `PORT=3001` in `.env`. |
| Vite says your Node.js version is not supported | Upgrade Node to 20.19+ or 22.12+ (see Requirements). |
| `This PDF is password-protected.` | Open it, save a copy without a password, and upload that. |
| A field shows **—** although it is on the invoice | The extractor didn't recognise its label or layout. Check the value on the PDF. For a field your invoices always label the same way, add it as a custom field with that label. |
| Wrong values on a scanned invoice | OCR misread the scan. A sharper scan (300 dpi, straight, black on white) helps most. |
| The CSV opens in a single column in Excel | The file uses `;` as the separator. In Excel, use **Data → From Text/CSV** and choose *Semicolon*. |

---

## Features

- **Upload**: use the file picker or drag and drop.
  - Files that aren't PDFs, or are over 10 MB, are rejected with a message.
  - The server also checks the file's `%PDF-` signature.
- **Invoice check**: each page is scored on invoice signals, such as an "Invoice" heading, an invoice number or date, Bill To, totals and tax, and on signals against, such as resume, quotation, purchase order, statement or contract wording. A PDF that bundles several documents (contract, invoice, bill of lading…) is read from its most invoice-like page. Non-invoices are rejected with a reason.
- **Field picker**: invoice number, invoice date, due date, total and currency are always extracted. You can also pick:
  - document type, PO number, payment terms
  - seller and buyer (name, address, tax ID, email, phone)
  - subtotal, discount, tax, shipping, amount paid, amount due
  - line items (description, SKU, quantity, unit, unit price, tax %, amount)
  - bank details (bank, account name and number, IBAN, SWIFT)
  - your own custom fields: a name, plus an optional hint with other spellings of the label, separated by commas
- **Validation**: `validate.js` re-checks the extracted data:
  - required fields are present, and the currency is a valid ISO 4217 code
  - dates are real dates, the due date is not before the invoice date, and the invoice date is not in the future
  - quantity × unit price matches each line, and the line items add up to the subtotal
  - subtotal − discount + tax + shipping equals the total
  - the amount due is consistent with the total and amount paid

  Extraction notes appear alongside these checks, such as which page the fields came from, OCR use, or mixed currencies. Each invoice gets a verdict of **Valid**, **Warnings** or **Invalid**. A misread value usually shows up here as a failed check.
- **Read info**: each file card shows the time taken, the page count, and whether OCR was used and on which pages.
- **Export**: two `;`-separated CSV files, the same header/lines split that ERP accounts-payable imports use. Join them on *File* + *Invoice number*. File names end with the download time, e.g. `invoices_2026-10-20_05-16-48.csv`.
  - **Invoices CSV**: one row per invoice. Columns: upload time, every extracted field (labels like `Seller: Tax ID`), your custom fields, the line item count, the validation verdict and any issues.
  - **Line items CSV**: one row per line item, with File, Invoice number, Line no, item details and Currency.

## How extraction works

1. **Text** (`pdftext.js`): pdf.js reads each page's text layer and keeps each word's position, so table columns stay apart. A page with no text, or with a full-page scanned image, is rendered at 300 dpi and read with Tesseract OCR instead. That includes scans whose built-in OCR layer is poor.
2. **Classify** (`extract.js`): every page is scored and the most invoice-like page is used.
3. **Fields** (`extract.js`):
   - **Labelled values** ("Invoice No:", "Due Date", "Bill To") are read to the right of the label or in the column below it.
   - **Dates** are normalised to `YYYY-MM-DD`. Day/month order comes from other dates in the document, or from the seller's country.
   - **Due date**: when the invoice has none, it is computed from payment terms such as "Net 30" or "Cash on delivery".
   - **Amounts** accept both `1,234.56` and `1.234,56`.
   - **Totals**: the largest "total" line is taken as the grand total (e.g. Total C&F over Total FOB).
   - **Currency** comes from ISO codes and symbols, weighted towards the total line.
   - **Parties** are company-looking names in the letterhead or under Bill To, Messrs or Ship From, with the address block beneath.
   - **Line items** are the rows between a table header and the totals.
4. **Validate** (`validate.js`): the checks listed above.

### Limits

Rules don't understand documents the way a language model does, so expect gaps on unusual layouts:

- **Unlabelled values**: the seller, buyer and dates are found by position and wording. Invoices that rely only on a logo, or put values far from their labels, may leave fields empty.
- **OCR**: English model only. Handwriting, stamps, low-resolution or skewed scans can be misread. OCR is limited to 8 pages per file.
- **Line items** need a recognisable table header and one row per item. Items that wrap over several lines keep only their first line.
- **Numeric dates** like `03/07/2015` are ambiguous. When nothing in the document settles it, day-first is assumed, except for US sellers.

## Project structure

```
server.js           Express API (POST /api/extract) and Vite dev server / static files
pipeline.js         Read -> extract -> validate, shared by the server and the browser demo
pdfcore.js          PDF -> positioned text lines (pdf.js text layer, Tesseract OCR for scans)
pdftext.js          Node setup for pdfcore.js (legacy pdf.js, @napi-rs/canvas, bundled model)
src/pdftext.browser.js, src/extract.browser.js   Browser setup for the static demo
scripts/copy-assets.mjs   Copies OCR/pdf.js assets and samples into public/ for the demo build
extract.js          Rule-based invoice detection and field extraction
validate.js         Arithmetic and date checks on extracted data
src/App.jsx         The whole UI: upload, field picker, status cards, results table, export
src/fields.js       Field catalog shared by the UI, extraction and CSV export
src/csv.js          CSV builders (invoices and line items)
src/App.css         Styles
*.test.js           Tests, run with npm test
test/fixtures/      Small generated PDFs for the tests (python3 test/make-fixtures.py)
invoice sample/     The three sample invoices
```

## Notes

- Fields that validation needs are always extracted, even if you untick them. Unticked fields are only hidden from the results and exports.
- Results live only in the browser tab. Reloading the page clears them, so export first.
