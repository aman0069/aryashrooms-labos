import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse } from 'csv-parse/sync'
import { chromium } from 'playwright-core'
import type { Report } from '../src/features/analytics/report'

// Independent legacy format fixture. No user file or Home Assistant connection is needed.
const columns = [
  'Activity ID', 'Activity timestamp (UTC)', 'Process', 'Batch ID', 'Batch code', 'Batch strain',
  'Jar code', 'Flask code', 'Operator', 'Jar count', 'Fresh yield (g)', 'Dry yield (g)',
  'Description', 'Notes', 'Activity details (JSON)', 'Sensor snapshots (JSON)',
  'Drying method', 'Quality observation', 'Affected jar count', 'Contamination type', 'Disposition', 'Record saved at (UTC)',
]
const recorded = '2024-02-01T10:00:00.123Z'
const saved = '2024-02-01T10:04:03.456Z'
const snapshot = {
  id: 'test-snapshot-001', capturedAt: '2024-02-01T10:04:04.567Z', roomLocation: 'Room, A',
  temperatureC: null, temperatureStatus: 'missing', humidityRh: null, humidityStatus: 'unavailable',
  co2Ppm: null, co2Status: 'missing', lux: 0, luxStatus: 'home_assistant', source: 'home_assistant',
  metadataJson: JSON.stringify({ lux: { rawState: '0', rawUnit: 'lx', entityId: 'sensor.test' } }),
}
const batch = ['test-batch-001', 'AC-20240201-01', 'Synthetic']
const notes = 'Check "A", then B\r\nSecond line · café'
const harvest = [
  'test-harvest-001', recorded, 'Harvest', ...batch, '', '', 'Tester', '', '0', '1.25', 'Harvest', notes,
  JSON.stringify({ freshYield: '0', dryYield: '1.25', quality: 'A' }), JSON.stringify([snapshot]), '', 'A', '', '', '', saved,
]
const run = [
  'test-run-001', '2024-02-01T08:00:00.000Z', 'Autoclave run', ...batch, '', '', 'Tester', '4', '', '',
  'Autoclave run', '', '{"autoclaveCycleNumber":1}', '[]', '', '', '', '', '', '',
]
const flask = [
  'test-flask-001', '2024-02-01T07:00:00.000Z', 'Liquid culture observation', '', '', '', '', 'LC-003', 'Tester',
  '', '', '', 'Liquid culture observation', "'=A2", '{}', '[]', '', '', '', '', '', '',
]
function csv(...rows: string[][]) {
  return '\uFEFF' + [columns, ...rows].map(row =>
    row.map(cell => '"' + cell.replaceAll('"', '""') + '"').join(',') + '\r\n',
  ).join('')
}
const fixture = csv(harvest, run, flask)
const report = 'reports/cultivation'

async function isolated<T>(test: (base: string) => Promise<T>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'labos-report-import-'))
  let api: ChildProcess | undefined
  try {
    const socket = createServer().listen(0, '127.0.0.1')
    await once(socket, 'listening')
    const address = socket.address()
    assert.ok(address && typeof address !== 'string')
    const base = 'http://127.0.0.1:' + address.port + '/'
    socket.close()
    await once(socket, 'close')
    const env = {
      ...process.env, DATABASE_URL: 'file:' + path.join(dir, 'test.db'), PORT: String(address.port),
      HA_TOKEN: '', SUPERVISOR_TOKEN: '', HA_URL: '',
    }
    execFileSync(process.execPath, ['--import', 'tsx', 'server/migrate.ts'], { env })
    api = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: 'inherit' })
    for (let i = 0; i < 150 && api.exitCode === null; i++) {
      if (await fetch(base + 'api/health').then(r => r.ok).catch(() => false)) return await test(base)
      await delay(100)
    }
    throw new Error('The isolated import API did not start.')
  } finally {
    if (api && api.exitCode === null && api.signalCode === null) {
      api.kill()
      await once(api, 'exit')
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

async function summary(base: string): Promise<Report> {
  const response = await fetch(base + 'api/' + report + '?compact=1')
  assert.ok(response.ok)
  return response.json()
}
async function download(base: string) {
  const response = await fetch(base + 'api/' + report + '?format=csv')
  assert.ok(response.ok)
  assert.match(response.headers.get('content-disposition') ?? '', /cultivation-report\.csv/)
  return Buffer.from(await response.arrayBuffer()).toString('utf8')
}

assert.ok(existsSync('dist/index.html'), 'Run npm run build before testing CSV imports.')
const exported = await isolated(async base => {
  const post = async (step: 'preview' | 'confirm', body: string, token?: string, rejected = false) => {
    const response = await fetch(base + 'api/' + report + '/import/' + step, {
      method: 'POST', body,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'X-Import-Actor': encodeURIComponent('Test reviewer'),
        ...(token && { 'X-Import-Token': token }),
      },
    })
    const data = await response.json()
    if (rejected) {
      assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(data))
      assert.ok(data.error)
    } else assert.ok(response.ok, JSON.stringify(data))
    return data
  }
  assert.equal(await download(base), csv())
  await post('confirm', fixture, undefined, true)
  await post('preview', fixture.replace('Activity ID', 'Wrong heading'), undefined, true)
  await post('preview', fixture.replace('2024-02-01T07:00:00.000Z', 'not a date'), undefined, true)
  await post('preview', fixture.replace(snapshot.capturedAt, 'bad snapshot timestamp'), undefined, true)
  await post('preview', fixture.replace('"1.25"', '"4.5"'), undefined, true)
  await post('preview', fixture.replace('"4"', '"76"'), undefined, true)
  await post('preview', fixture.replace('LC-003', 'LC-999'), undefined, true)
  const repeated = await post('preview', csv(run, run))
  assert.deepEqual([repeated.added, repeated.duplicates], [1, 1])
  const preview = await post('preview', fixture)
  assert.ok(preview.token)
  assert.deepEqual(
    [preview.total, preview.added, preview.duplicates, preview.batches, preview.jars, preview.flaskLinks, preview.snapshots],
    [3, 3, 0, 1, 0, 1, 1],
  )
  await post('confirm', csv(run, flask), preview.token, true)
  assert.equal((await summary(base)).total, 0)
  assert.deepEqual(await (await fetch(base + 'api/batches')).json(), [])

  const fresh = await post('preview', fixture)
  const result = await post('confirm', fixture, fresh.token)
  assert.equal(result.added, 3)
  await post('confirm', fixture, fresh.token, true)
  const history = await (await fetch(base + 'api/activities/' + harvest[0] + '/audit')).json()
  assert.equal(history.length, 1)
  assert.equal(history[0].action, 'import')
  assert.equal(history[0].operator, 'Test reviewer')
  const data = await summary(base)
  assert.equal(data.total, 3)
  assert.equal(data.rows[0].operator, 'Tester')
  assert.equal(data.summary.recordedJars, 4)
  assert.equal(data.summary.linkedJars, 0)
  assert.equal(data.summary.dryYieldG, 1.25)
  assert.equal(data.summary.freshYieldG, 0)
  assert.equal(data.summary.activitiesWithReadings, 1)
  assert.equal(data.rows[0].notes, notes)
  assert.equal(data.rows[0].batch?.id, batch[0])
  assert.equal(data.rows[2].cultureFlaskLog?.flask.flaskCode, 'LC-003')
  assert.equal(data.rows[2].notes, '=A2', 'Decode one protective quote and reapply it on export.')
  assert.equal(data.rows[0].sensorSnapshots[0].capturedAt, snapshot.capturedAt)
  const output = await download(base)
  assert.ok(output.startsWith(csv()), 'Expected the original BOM, column order, quoting and CRLF')
  const rows: string[][] = parse(output, { bom: true })
  assert.deepEqual(rows, [columns, harvest, run, flask])
  const replay = await post('preview', output)
  assert.equal(replay.duplicates, 3)
  assert.equal(replay.added, 0)
  assert.equal((await post('preview', output.replaceAll('"Synthetic"', '""'))).duplicates, 3)
  await post('preview', output.replace('Synthetic', 'Different'), undefined, true)
  await post('preview', csv(['another-run', ...run.slice(1)]), undefined, true)
  await post('preview', csv(['another-run', ...run.slice(1)]).replace(batch[0], 'different-batch'), undefined, true)

  // A valid new record before a conflicting existing ID must never be partially saved.
  const newRow = [...flask]
  newRow[0] = 'test-flask-002'
  const conflict = csv(newRow, harvest).replace('Second line', 'Changed')
  await post('preview', conflict, undefined, true)
  await post('preview', csv(['test-harvest-002', ...harvest.slice(1)]), undefined, true)
  assert.equal(await download(base), output)

  // An invalid total must roll back the new activity and its new jar reference.
  const loss = [
    'test-loss-001', recorded, 'Contamination observation', ...batch, batch[1] + '-J001', '', 'Tester', '', '', '',
    'Contamination observation', '', '{"stage":"A","contaminationType":"reported","jarsCulled":"9"}',
    '[]', '', '', '', 'reported', '', '',
  ]
  const invalid = csv(newRow, loss)
  const proposed = await post('preview', invalid)
  assert.equal(proposed.jars, 1)
  await post('confirm', invalid, proposed.token, true)
  assert.equal(await download(base), output)
  const savedBatch = await (await fetch(base + 'api/batches/' + batch[0])).json()
  assert.deepEqual(savedBatch.jars, [])

  const removed = await fetch(base + 'api/activities/' + flask[0], { method: 'DELETE' })
  assert.ok(removed.ok)
  const mixed = csv(harvest, run, flask, newRow)
  const next = await post('preview', mixed)
  assert.equal(next.trashed, 1)
  assert.equal(next.duplicates, 3)
  assert.equal(next.added, 1)
  assert.equal((await post('confirm', mixed, next.token)).added, 1)
  assert.deepEqual((await summary(base)).rows.map(r => r.id), [harvest[0], run[0], newRow[0]])
  assert.equal((await summary(base)).summary.recordedJars, 4)

  // A conflicting correction between preview and confirmation must cancel the entire import.
  const pending = csv(['test-flask-003', ...flask.slice(1)], harvest).slice(1)
  const beforeEdit = await post('preview', pending)
  assert.equal(beforeEdit.added, 1)
  const correction = await fetch(base + 'api/activities/' + harvest[0], {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operator: 'Tester', notes: 'Corrected since preview', details: {} }),
  })
  assert.ok(correction.ok)
  await post('confirm', pending, beforeEdit.token, true)
  const afterEdit = await summary(base)
  assert.equal(afterEdit.total, 3)
  assert.equal(afterEdit.rows[0].notes, 'Corrected since preview')
  // A partial CSV may identify one actual jar, without representing the other labels.
  const linked = csv(loss).replace('""jarsCulled"":""9""', '""jarsCulled"":""1""')
  const ready = await post('preview', linked)
  assert.equal(ready.jars, 1)
  assert.equal((await post('confirm', linked, ready.token)).jars, 1)
  const batchState = await (await fetch(base + 'api/batches/' + batch[0])).json()
  assert.equal(batchState.jars.length, 1)
  assert.equal(batchState.jars[0].jarCode, batch[1] + '-J001')
  assert.equal((await post('preview', linked)).duplicates, 1)
  assert.equal((await summary(base)).summary.recordedJars, 4)
  return output
})

// Upload the actual export into a second, entirely empty installation.
await isolated(async base => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
    page.setDefaultTimeout(12_000)
    const capture = async (name: string) => {
      const out = process.env.LABOS_SCREENSHOTS
      if (!out) return
      await page.mouse.move(0, 0)
      for (const size of [{ width: 1366, height: 900 }, { width: 360, height: 800 }]) {
        await page.setViewportSize(size)
        await page.evaluate(() => document.fonts.ready)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        // Keep fixed navigation at the edges of the captured screen.
        const height = await page.evaluate(() => document.documentElement.scrollHeight)
        if (height > size.height) await page.setViewportSize({ ...size, height })
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.screenshot({
          path: path.join(out, `csv-${name}-${size.width}.png`), animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 360, height: 800 })
    }
    const errors: string[] = []
    page.on('pageerror', err => errors.push(err.message))
    await page.goto(base + '#analytics')
    await page.getByRole('link', { name: 'Import CSV', exact: true }).click()
    await page.getByLabel('CSV file', { exact: true }).setInputFiles({
      name: 'cultivation-report.csv', mimeType: 'text/csv', buffer: Buffer.from(exported),
    })
    await capture('upload')
    await page.getByRole('button', { name: 'Preview import', exact: true }).click()
    const confirm = page.getByRole('button', { name: 'Confirm import', exact: true })
    await confirm.waitFor()
    assert.equal((await summary(base)).total, 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await capture('preview')
    await confirm.click()
    await page.getByRole('heading', { name: 'Import complete' }).waitFor()
    await capture('complete')
    await page.getByRole('link', { name: 'View all activities' }).click()
    await page.waitForURL('**/#analytics/overview?period=all')
    for (const name of ['Export CSV', 'Export all CSV']) {
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name, exact: true }).click(),
      ])
      assert.equal(file.suggestedFilename(), 'cultivation-report.csv')
      assert.equal(readFileSync(await file.path(), 'utf8'), exported)
    }
    await capture('analytics')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
console.log('CSV checks passed for the legacy layout, preview, replay, mixed imports, Trash and a mobile round trip.')
