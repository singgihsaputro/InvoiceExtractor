import { Fragment, useRef, useState } from 'react'
import { FIELD_GROUPS, FIELDS, LINE_COLUMNS, humanize, toKey } from './fields.js'
import { invoiceRows, lineItemRows, toCsv } from './csv.js'

const MAX_BYTES = 10 * 1024 * 1024
const MAX_CUSTOM_FIELDS = 20
const COLUMNS = ['File', 'Uploaded', 'Invoice number', 'Invoice date', 'Due date', 'Total amount', 'Currency', 'Check']
const STATUS_LABEL = { processing: 'Reading…', done: 'Completed', rejected: 'Not an invoice', error: 'Failed' }
const VERDICT_LABEL = { valid: 'Valid', warning: 'Warnings', invalid: 'Invalid' }
const isPdf = (file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
const show = (v) => v ?? '—'
const formatSize = (bytes) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const pad = (n) => String(n).padStart(2, '0')
// Local time, same YYYY-MM-DD style as the invoice dates.
const formatDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const formatTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
// ISO 8601 in local time with offset, e.g. 2026-10-20T04:20:14+07:00, so the export matches the table.
function toLocalIso(d) {
  const m = -d.getTimezoneOffset()
  const offset = `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}:${pad(Math.abs(m) % 60)}`
  return `${formatDate(d)}T${formatTime(d)}:${pad(d.getSeconds())}${offset}`
}
// "Read in 9.4 s · 4 pages · OCR on pages 1–4" so slow scanned files explain themselves.
function describeRead({ pages, ocrPages, ms }) {
  const parts = [`Read in ${(ms / 1000).toFixed(1)} s`, `${pages} ${pages === 1 ? 'page' : 'pages'}`]
  if (ocrPages.length) parts.push(`OCR on ${ocrPages.length === 1 ? 'page' : 'pages'} ${ocrPages.join(', ')}`)
  else parts.push('text layer')
  return parts.join(' · ')
}
const formatAmount = (n) =>
  n == null ? '—' : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// The GitHub Pages build has no server: it runs the same pipeline inside the browser tab.
const STATIC_DEMO = Boolean(import.meta.env.VITE_STATIC)
const SAMPLES = ['invoice_sample_1.pdf', 'invoice_sample_2.pdf', 'invoice_sample_3.pdf']

async function extractOnServer(item) {
  const res = await fetch('/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pdf: await readBase64(item.file), ...item.config }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status}).`)
  return body
}

async function extractLocally(item) {
  const { extractInBrowser } = await import('./extract.browser.js')
  return extractInBrowser(item.file, item.config)
}

async function loadSamples() {
  return Promise.all(
    SAMPLES.map(async (name) => {
      const res = await fetch(`${import.meta.env.BASE_URL}samples/${name}`)
      if (!res.ok) throw new Error(`Could not load ${name}.`)
      return new File([await res.blob()], name, { type: 'application/pdf' })
    }),
  )
}

function download(filename, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  Object.assign(document.createElement('a'), { href: url, download: filename }).click()
  URL.revokeObjectURL(url)
}

const customLabelsOf = (config) => Object.fromEntries(config.customFields.map((c) => [toKey(c.name), c.name]))

const Verdict = ({ status }) => <span className={`verdict ${status}`}>{VERDICT_LABEL[status]}</span>

export default function App() {
  const [items, setItems] = useState([])
  const [dragging, setDragging] = useState(false)
  const [picked, setPicked] = useState(() => new Set(FIELDS.map((f) => f.key)))
  const [custom, setCustom] = useState([])
  const workspace = useRef(null)
  const done = items.filter((it) => it.status === 'done')

  const update = (id, patch) => setItems((all) => all.map((it) => (it.id === id ? { ...it, ...patch } : it)))

  async function extract(item) {
    try {
      const body = STATIC_DEMO ? await extractLocally(item) : await extractOnServer(item)
      if (!body.is_invoice) {
        update(item.id, { status: 'rejected', meta: body.meta, message: `${body.reason} Please upload a different file.` })
      } else {
        update(item.id, { status: 'done', meta: body.meta, data: body.data, validation: body.validation })
      }
    } catch (err) {
      update(item.id, { status: 'error', message: err.message })
    }
  }

  function addFiles(fileList) {
    // Each upload keeps the field selection that was active when it was added.
    const config = { fields: [...picked], customFields: custom }
    const added = [...fileList].map((file) => {
      const item = { id: crypto.randomUUID(), file, config, uploadedAt: new Date(), status: 'processing' }
      if (!isPdf(file)) {
        return { ...item, status: 'error', message: `"${file.name}" is not a PDF. Only PDF files are supported.` }
      }
      if (file.size > MAX_BYTES) return { ...item, status: 'error', message: 'File is larger than the 10 MB limit.' }
      return item
    })
    setItems((all) => [...added, ...all])
    // Bring the status cards into view; they sit below the hero.
    requestAnimationFrame(() => workspace.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    added.filter((it) => it.status === 'processing').forEach(extract)
  }

  const exportable = () =>
    done.map(({ file, uploadedAt, data, validation, config }) => ({
      file: file.name,
      uploaded_at: toLocalIso(uploadedAt),
      data,
      validation,
      customLabels: customLabelsOf(config),
    }))
  // BOM so Excel opens the file as UTF-8.
  // Download time suffix, e.g. invoices_2026-10-20_04-12-31.csv (no ':' so it is a valid file name everywhere).
  const exportCsv = (name, rows) => {
    const now = new Date()
    const stamp = `${formatDate(now)}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
    download(`${name}_${stamp}.csv`, 'text/csv;charset=utf-8', '\ufeff' + toCsv(rows))
  }
  const hasLines = done.some((it) => it.data.line_items?.length)

  return (
    <main className="page">
      <header className="hero">
        <p className="badge">Runs offline · no API key needed</p>
        <h1>Invoice Extractor</h1>
        <p className="tagline">Your One-Stop Solution</p>
        <ul className="features">
          <li>PDF Upload</li>
          <li>Invoice Validation</li>
          <li>ERP-ready Extraction</li>
        </ul>
      </header>

      <div ref={workspace} className={items.length ? 'workspace has-items' : 'workspace'}>
        <div className="side">
          <div className="upload-card">
            <h2>Upload Files Here</h2>
            <label
              className={dragging ? 'dropzone dragging' : 'dropzone'}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                addFiles(e.dataTransfer.files)
              }}
            >
              <input
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="sr-only"
                onChange={(e) => {
                  addFiles(e.target.files)
                  e.target.value = ''
                }}
              />
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 13v8" />
                <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
                <path d="m8 17 4-4 4 4" />
              </svg>
              <span>
                <u>Click to upload</u> or drag and drop
              </span>
              <small>PDF only · Max file size 10MB</small>
            </label>
            {STATIC_DEMO && (
              <div className="demo-note">
                <button type="button" className="sample-button" onClick={() => loadSamples().then(addFiles, (err) => alert(err.message))}>
                  Try the 3 sample invoices
                </button>
                <p>Live demo: your PDF is read inside this browser tab and never uploaded. Scanned pages run OCR, which takes a few seconds per page.</p>
              </div>
            )}
          </div>

          {items.length > 0 && (
            <ul className="files">
              {items.map((item) => (
                <li key={item.id} className={`file-card ${item.status}`}>
                  <span className="file-icon" aria-hidden="true">PDF</span>
                  <div className="file-info">
                    <div className="file-row">
                      <span className="file-name" title={item.file.name}>{item.file.name}</span>
                      <button
                        className="remove"
                        aria-label={`Remove ${item.file.name}`}
                        onClick={() => setItems((all) => all.filter((it) => it.id !== item.id))}
                      >
                        ×
                      </button>
                    </div>
                    <div className="file-row">
                      <span className="file-size">{formatSize(item.file.size)}</span>
                      <span className="status" role="status">{STATUS_LABEL[item.status]}</span>
                    </div>
                    {item.meta && <p className="file-meta">{describeRead(item.meta)}</p>}
                    {item.message && <p className="file-message">{item.message}</p>}
                    <div className="bar"><span /></div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <FieldPicker picked={picked} setPicked={setPicked} custom={custom} setCustom={setCustom} />
        </div>

        {items.length > 0 && (
          <section className="summary">
            <div className="summary-head">
              <h2>Invoice Summary</h2>
              <div className="exports">
                <button className="export" onClick={() => exportCsv('invoices', invoiceRows(exportable()))} disabled={!done.length}>
                  Invoices CSV
                </button>
                <button className="export" onClick={() => exportCsv('invoice-lines', lineItemRows(exportable()))} disabled={!hasLines}>
                  Line items CSV
                </button>
              </div>
            </div>
            <div className="table-wrap">
              <table className="results">
                <thead>
                  <tr>
                    <th aria-label="Details" />
                    {COLUMNS.map((h) => <th key={h}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {done.length ? (
                    done.map((item) => (
                      <Fragment key={item.id}>
                        <tr className="row" onClick={() => update(item.id, { expanded: !item.expanded })}>
                          <td>
                            <button
                              className="chevron"
                              aria-expanded={!!item.expanded}
                              aria-label={`${item.expanded ? 'Hide' : 'Show'} details for ${item.file.name}`}
                            >
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                            </button>
                          </td>
                          <td className="file-col" title={item.file.name}>{item.file.name}</td>
                          <td className="uploaded">
                            <time dateTime={item.uploadedAt.toISOString()}>
                              {formatDate(item.uploadedAt)}
                              <span>{formatTime(item.uploadedAt)}</span>
                            </time>
                          </td>
                          <td>{show(item.data.invoice_number)}</td>
                          <td>{show(item.data.invoice_date)}</td>
                          <td>{show(item.data.due_date)}</td>
                          <td className="num">{formatAmount(item.data.total_amount)}</td>
                          <td>{show(item.data.currency)}</td>
                          <td><Verdict status={item.validation.status} /></td>
                        </tr>
                        {item.expanded && (
                          <tr className="details">
                            <td colSpan={COLUMNS.length + 1}><InvoiceDetails item={item} /></td>
                          </tr>
                        )}
                      </Fragment>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={COLUMNS.length + 1} className="empty">
                        {items.some((it) => it.status === 'processing') ? 'Reading your invoices…' : 'No invoices extracted yet.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  )
}

function FieldPicker({ picked, setPicked, custom, setCustom }) {
  const count = FIELDS.filter((f) => f.core || picked.has(f.key)).length + custom.length

  function toggle(key) {
    setPicked((prev) => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  function addCustom(e) {
    e.preventDefault()
    const { fieldName, fieldHint } = e.currentTarget.elements
    const name = fieldName.value.trim()
    const key = toKey(name)
    const taken = FIELDS.some((f) => f.key === key) || custom.some((c) => toKey(c.name) === key)
    if (!key || taken) {
      fieldName.setCustomValidity(key ? 'That field is already in the list.' : 'Use at least one letter or number.')
      fieldName.reportValidity()
      return
    }
    setCustom([...custom, { name, description: fieldHint.value.trim() }])
    e.currentTarget.reset()
  }

  return (
    <details className="fields-card" open>
      <summary>
        Fields to extract <span>{count} selected</span>
      </summary>
      <div className="picker-actions">
        <button type="button" onClick={() => setPicked(new Set(FIELDS.map((f) => f.key)))}>Select all</button>
        <button type="button" onClick={() => setPicked(new Set())}>Required only</button>
      </div>
      {FIELD_GROUPS.map(({ group, fields }) => (
        <fieldset key={group}>
          <legend>{group}</legend>
          {fields.map((f) => (
            <label key={f.key} className="check">
              <input type="checkbox" checked={f.core || picked.has(f.key)} disabled={f.core} onChange={() => toggle(f.key)} />
              {f.label}
            </label>
          ))}
        </fieldset>
      ))}
      <fieldset>
        <legend>Custom fields</legend>
        {custom.length > 0 && (
          <ul className="chips">
            {custom.map((c) => (
              <li key={c.name} title={c.description || undefined}>
                {c.name}
                <button
                  type="button"
                  aria-label={`Remove ${c.name}`}
                  onClick={() => setCustom(custom.filter((x) => x !== c))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <form className="custom-form" onSubmit={addCustom}>
          <input
            name="fieldName"
            aria-label="Custom field name"
            placeholder="Field name, e.g. Vessel name"
            maxLength={60}
            required
            onInput={(e) => e.currentTarget.setCustomValidity('')}
          />
          <input name="fieldHint" aria-label="What to look for" placeholder="What to look for (optional)" maxLength={200} />
          <button type="submit" disabled={custom.length >= MAX_CUSTOM_FIELDS}>Add field</button>
        </form>
      </fieldset>
    </details>
  )
}

function KeyValues({ entries }) {
  return (
    <dl className="kv">
      {entries.map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

function InvoiceDetails({ item: { data, validation, config } }) {
  const customLabels = customLabelsOf(config)
  const shown = FIELDS.filter((f) => f.key in data)
  const lines = data.line_items
  const lineColumns = lines ? LINE_COLUMNS.filter(([key]) => lines.some((l) => l[key] != null)) : []

  return (
    <div className="details-body">
      <section className="wide">
        <h3>
          Validation <Verdict status={validation.status} />
        </h3>
        <ul className="checks">
          {validation.checks.map((c, i) => (
            <li key={i} className={c.status}>
              <strong>{c.label}</strong> {c.message}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Invoice</h3>
        <KeyValues
          entries={[
            ...shown.filter((f) => !f.kind || f.kind === 'money').map((f) => [f.label, f.kind === 'money' ? formatAmount(data[f.key]) : show(data[f.key])]),
            ...Object.entries(data.custom_fields ?? {}).map(([k, v]) => [customLabels[k] ?? humanize(k), show(v)]),
          ]}
        />
      </section>

      {shown.filter((f) => f.kind === 'object').map((f) => (
        <section key={f.key}>
          <h3>{f.label}</h3>
          <KeyValues entries={Object.entries(data[f.key]).map(([k, v]) => [humanize(k), show(v)])} />
        </section>
      ))}

      {lines && (
        <section className="wide">
          <h3>Line items</h3>
          {lines.length ? (
            <div className="table-wrap">
              <table className="lines">
                <thead>
                  <tr>{lineColumns.map(([key, label, kind]) => <th key={key} className={kind ? 'num' : undefined}>{label}</th>)}</tr>
                </thead>
                <tbody>
                  {lines.map((line, i) => (
                    <tr key={i}>
                      {lineColumns.map(([key, , kind]) => (
                        <td key={key} className={kind ? 'num' : undefined}>
                          {kind === 'money' ? formatAmount(line[key]) : show(line[key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No line items found.</p>
          )}
        </section>
      )}
    </div>
  )
}
