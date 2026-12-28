import { useEffect, useRef, useState } from 'react'
import { FileSpreadsheet, Upload } from 'lucide-react'
import { apiUrl } from '../../api'
import { useLab } from '../../app/context'
import { dateTime } from '../../utilities/time'
import './import-csv.css'

type Summary = {
  token?: string
  total: number
  added: number
  duplicates: number
  trashed: number
  batches: number
  jars: number
  flaskLinks: number
  snapshots: number
  sample: {
    row: number
    id: string
    process: string
    activityDateTime: string
    batchCode: string | null
    operator: string | null
  }[]
}

async function upload(file: File, operator: string, token?: string): Promise<Summary> {
  const headers = new Headers({ 'Content-Type': 'text/csv; charset=utf-8' })
  if (token) headers.set('X-Import-Token', token)
  if (operator.trim()) headers.set('X-Import-Actor', encodeURIComponent(operator.trim()))
  const endpoint = 'reports/cultivation/import/' + (token ? 'confirm' : 'preview')
  const response = await fetch(apiUrl(endpoint), { method: 'POST', body: file, headers, redirect: 'error' })
  const result = await response.json().catch(() => null)
  if (!response.ok && result?.error) throw new Error(String(result.error))
  if (response.status === 413) throw new Error('The upload is too large. Export a shorter date range.')
  if (!response.ok || !Number.isInteger(result?.added) || (!token && result.added && !result.token)) {
    throw new Error('The server did not return an import report. Check your Home Assistant connection.')
  }
  return result
}

export default function ImportCsv() {
  const { timezone, operator, refresh } = useLab()
  const [file, setFile] = useState<File>()
  const [summary, setSummary] = useState<Summary>()
  const [complete, setComplete] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (summary || error) heading.current?.focus()
  }, [summary, error, complete])

  function reset() {
    setFile(undefined)
    setSummary(undefined)
    setComplete(false)
    setShowAll(false)
    setError('')
  }

  async function submit(confirm: boolean) {
    if (!file || busy || (confirm && (!summary?.token || complete))) return
    setError('')
    setBusy(true)
    try {
      const result = await upload(file, operator, confirm ? summary?.token : undefined)
      setSummary(result)
      if (confirm) {
        setComplete(true)
        refresh()
      }
    } catch (e) {
      if (confirm) {
        reset()
        refresh()
      }
      setError(e instanceof TypeError
        ? 'Connection interrupted. Check Home Assistant and preview the file again.'
        : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!summary) {
    return (
      <section className="panel stack csv-import">
        <h2 ref={heading} tabIndex={-1}>Cultivation report</h2>
        <p>Choose a cultivation-report.csv file exported by LabOS or Mushroom Logbook. Review new records and duplicates before saving.</p>
        <label>
          CSV file
          <input
            type="file"
            accept=".csv,text/csv"
            aria-describedby="csv-limits"
            disabled={busy}
            onChange={event => {
              const selected = event.target.files?.[0]
              const problem = selected?.size === 0 ? 'Choose a file that contains data.'
                : selected && selected.size > 16 * 1024 * 1024 ? 'This file exceeds 16 MiB. Export a shorter date range.' : ''
              setFile(problem ? undefined : selected)
              setError(problem)
            }}
          />
        </label>
        <small className="muted" id="csv-limits">UTF-8 · 22 columns · up to 5,000 rows and 16 MiB per file</small>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Checking rows and linked records…</p>}
        <div className="row">
          <button className="primary" disabled={busy || !file} onClick={() => submit(false)}>
            <FileSpreadsheet />Preview import
          </button>
          <a href="#analytics">Back to Analytics</a>
        </div>
        <hr />
        <p className="muted">The CSV contains activities and recorded sensor readings. For photos, QR tokens, settings and audit history, use <a href="#backup">Backup and restore</a>.</p>
      </section>
    )
  }

  const counts = [
    ['Rows in file', summary.total],
    [complete ? 'Activities added' : 'New activities', summary.added],
    ['Duplicates skipped', summary.duplicates],
    ['New batches', summary.batches],
    ['New jar records', summary.jars],
    ['Flask links', summary.flaskLinks],
    ['Sensor snapshots', summary.snapshots],
  ] as const

  return (
    <section className="panel stack csv-import">
      <div className="between">
        <h2 ref={heading} tabIndex={-1}>
          {complete ? 'Import complete' : summary.added ? 'Import preview' : 'No new activities'}
        </h2>
        <span className="muted">{file?.name}</span>
      </div>
      <dl className="csv-counts">
        {counts.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value.toLocaleString('en-IN')}</dd></div>
        ))}
      </dl>
      {summary.duplicates > 0 && (
        <p>Matching activity IDs are skipped. Existing records stay unchanged.
          {summary.trashed > 0 && <> This includes {summary.trashed} in <a href="#trash">Trash</a>.</>}
        </p>
      )}
      {!complete && !!summary.sample.length && (
        <div>
          <div className="between">
            <h3>Sample rows</h3>
            <small className="muted">Times in {timezone}</small>
          </div>
          <table id="sample-rows" className="csv-sample" aria-label="Sample CSV rows" data-expanded={showAll}>
            <thead><tr><th>Row</th><th>Activity</th><th>Date and time</th><th>Batch</th><th>Operator</th></tr></thead>
            <tbody>
              {summary.sample.map(row => (
                <tr key={row.row}>
                  <td data-name="Row">{row.row}</td>
                  <td data-name="Activity">{row.process}</td>
                  <td data-name="Date and time"><time dateTime={row.activityDateTime}>{dateTime(row.activityDateTime, timezone)}</time></td>
                  <td data-name="Batch">{row.batchCode || '—'}</td>
                  <td data-name="Operator">{row.operator || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {summary.sample.length > 1 && (
            <button className="link csv-show-all" aria-expanded={showAll} aria-controls="sample-rows" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show first row only' : `Show all ${summary.sample.length} sample rows`}
            </button>
          )}
        </div>
      )}
      {complete || !summary.added ? (
        <div className="row">
          <a className="button primary" href="#analytics/overview?period=all">View all activities</a>
          <button onClick={reset}>Choose another file</button>
        </div>
      ) : (
        <>
          <p>Confirm within 10 minutes to save all new activities. Jar counts alone do not create individual jar labels.</p>
          {busy && <p role="status">Saving records. Keep this page open…</p>}
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => submit(true)}><Upload />Confirm import</button>
            <button disabled={busy} onClick={reset}>Cancel</button>
          </div>
        </>
      )}
    </section>
  )
}
