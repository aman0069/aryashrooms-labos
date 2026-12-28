import type { SensorSnapshot } from '@prisma/client'
import { CsvError, parse } from 'csv-parse/sync'
import { z } from 'zod'
import { flaskProcess, processes, run } from '../src/features/activities/rules'
import { activityMeasurements, contaminationProcesses, instant } from './report-data'
import { RequestValidationError, validateDetails } from './validation'

export const csvHeadings = [
  'Activity ID', 'Activity timestamp (UTC)', 'Process', 'Batch ID', 'Batch code', 'Batch strain',
  'Jar code', 'Flask code', 'Operator', 'Jar count', 'Fresh yield (g)', 'Dry yield (g)',
  'Description', 'Notes', 'Activity details (JSON)', 'Sensor snapshots (JSON)',
  'Drying method', 'Quality observation', 'Affected jar count', 'Contamination type', 'Disposition', 'Record saved at (UTC)',
] as const

type Cells = Record<typeof csvHeadings[number], string>
export type ImportRow = {
  row: number
  id: string
  activityDateTime: Date
  timestamp: Date
  process: string
  batchId: string | null
  batchCode: string | null
  strain: string | null
  jarCode: string | null
  flaskCode: string | null
  operator: string | null
  jarCount: number | null
  description: string
  notes: string | null
  detailsJson: string | null
  snapshots: Omit<SensorSnapshot, 'batchId' | 'activityId'>[]
}

// Prefix spreadsheet formulas on export. Protect a literal prefix too so repeated
// CSV transfers preserve the original text, even when it starts with an apostrophe.
const spreadsheetFormula = /^'*(?:[\s\u0000-\u001f]*[=+\-@＝＋－＠]|[\t\r\n])/u
export function csvText(value: string) {
  return spreadsheetFormula.test(value) ? "'" + value : value
}

function originalText(value: string) {
  return value.startsWith("'") && spreadsheetFormula.test(value) ? value.slice(1) : value
}

function invalid(message: string): never {
  throw new RequestValidationError(message)
}

function json(value: string, label: string): unknown {
  try { return JSON.parse(value) }
  catch { return invalid(label + ' contains invalid JSON.') }
}

const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/)
const code = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,199}$/).refine(s => s === s.trim())
// SQLite stores millisecond instants. Never silently truncate a newer source.
const timestamp = z.string().refine(s => !/\.\d{3}\d*[1-9]/.test(s)).pipe(instant)
const status = z.string().min(1).max(80)
const metadata = z.record(z.string().max(80), z.object({
  entityId: z.string().max(200).optional(),
  capturedAt: instant.optional(),
  rawState: z.string().nullable().optional(),
  rawUnit: z.string().nullable().optional(),
}))
const snapshots = z.array(z.strictObject({
  id: identifier,
  capturedAt: timestamp,
  roomLocation: z.string().max(200).nullable(),
  temperatureC: z.number().nullable(), temperatureStatus: status,
  humidityRh: z.number().nullable(), humidityStatus: status,
  co2Ppm: z.number().nullable(), co2Status: status,
  lux: z.number().nullable(), luxStatus: status,
  source: status,
  metadataJson: z.string().max(20000).refine(value => {
    try { return metadata.safeParse(JSON.parse(value)).success }
    catch { return false }
  }).nullable(),
})).max(100)

const fields = z.object({
  'Activity ID': identifier,
  'Activity timestamp (UTC)': timestamp,
  'Record saved at (UTC)': timestamp.or(z.literal('')),
  Process: z.string().refine(value => processes.includes(value)),
  'Batch ID': identifier.or(z.literal('')),
  'Batch code': code.or(z.literal('')),
  'Batch strain': z.string().max(200),
  'Jar code': code.or(z.literal('')),
  'Flask code': code.or(z.literal('')),
  'Jar count': z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative().max(2147483647)).or(z.literal('')),
  Operator: z.string().max(120),
  Description: z.string().max(5000),
  Notes: z.string().max(5000),
  'Activity details (JSON)': z.string().max(20000),
})

function activityDetails(cells: Cells, process: string) {
  const raw = cells['Activity details (JSON)']
  const value = raw ? json(raw, 'Activity details') : {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Activity details must be a JSON object.')
  const details = value as Record<string, unknown>
  let changed = false

  // The human-readable columns duplicate JSON values. Accept an omitted copy
  // but reject disagreements instead of arbitrarily selecting a source.
  function merge(column: keyof Cells, key: string, allowed: boolean, metric?: 'freshYieldG' | 'dryYieldG' | 'affectedJarCount') {
    const text = cells[column]
    if (!text) return
    if (!allowed) invalid(column + ' does not apply to this process.')
    const parsed = metric ? activityMeasurements(process, { [key]: text })[metric] : text
    if (parsed == null) invalid('Invalid ' + column + '.')
    const current = details[key]
    if (current == null || current === '') {
      details[key] = text
      changed = true
    } else if ((metric ? activityMeasurements(process, details)[metric] : current) !== parsed) {
      invalid(column + ' disagrees with Activity details (JSON).')
    }
  }
  const harvest = process === 'Harvest'
  const loss = contaminationProcesses.includes(process)
  merge('Fresh yield (g)', 'freshYield', harvest, 'freshYieldG')
  merge('Dry yield (g)', 'dryYield', harvest, 'dryYieldG')
  merge('Drying method', 'dryingMethod', harvest)
  merge('Quality observation', 'quality', harvest)
  merge('Affected jar count', 'affectedJarCount', loss, 'affectedJarCount')
  merge('Contamination type', 'contaminationType', loss)
  merge('Disposition', 'disposition', loss)

  validateDetails(process, details)
  const measured = activityMeasurements(process, details)
  const checks = harvest ? { freshYield: measured.freshYieldG, dryYield: measured.dryYieldG }
    : loss ? { affectedJarCount: measured.affectedJarCount, jarsCulled: measured.jarsCulled } : {}
  for (const [key, number] of Object.entries(checks)) {
    if (details[key] != null && details[key] !== '' && number === null) invalid('Invalid ' + key + ' measurement.')
  }
  if (process === run && details.autoclaveCycleNumber != null) {
    const cycle = String(details.autoclaveCycleNumber)
    if (!/^[1-9]\d*$/.test(cycle) || !Number.isSafeInteger(Number(cycle))) invalid('Invalid cycle number.')
  }
  return changed ? JSON.stringify(details) : raw || null
}

function readRow(cells: Cells, row: number): ImportRow {
  const result = fields.safeParse(cells)
  if (!result.success) invalid('Check ' + String(result.error.issues[0].path[0]) + '.')
  const entry = result.data
  const process = entry.Process
  const batchId = entry['Batch ID'] || null
  const batchCode = entry['Batch code'] || null
  const jarCode = entry['Jar code'] || null
  const flaskCode = entry['Flask code'] || null
  const jarCount = entry['Jar count'] === '' ? null : entry['Jar count']
  if (!!batchId !== !!batchCode || (!batchId && (jarCode || entry['Batch strain']))) {
    invalid('Specify both Batch ID and Batch code for a batch or jar.')
  }
  if (process === run) {
    if (!batchId || jarCode) invalid('A run needs a batch and no individual jar reference.')
    if (!jarCount || jarCount > 75) invalid('Jar count must be between 1 and 75 for a run.')
  }
  if (flaskCode && !flaskProcess(process) && process !== 'Inoculation') invalid('Flask code does not apply to this process.')

  const saved = snapshots.safeParse(json(cells['Sensor snapshots (JSON)'] || '[]', 'Sensor snapshots'))
  if (!saved.success) invalid('Check Sensor snapshots (JSON) at ' + (saved.error.issues[0].path.join('.') || 'the array') + '.')
  return {
    row, id: entry['Activity ID'], activityDateTime: entry['Activity timestamp (UTC)'],
    timestamp: entry['Record saved at (UTC)'] || entry['Activity timestamp (UTC)'],
    process, batchId, batchCode, strain: entry['Batch strain'] || null, jarCode, flaskCode, jarCount,
    operator: entry.Operator || null, description: entry.Description, notes: entry.Notes || null,
    detailsJson: activityDetails(cells, process), snapshots: saved.data,
  }
}

export function parseReport(csv: string): ImportRow[] {
  if (typeof csv !== 'string' || csv.includes('\0')) invalid('Choose a UTF-8 cultivation report CSV.')
  const limit = 5000
  let records: string[][]
  try {
    records = parse(csv, {
      bom: true, skip_empty_lines: true, max_record_size: 512 * 1024, to: limit + 2,
      cast(value, context) {
        // Empty fields don't count against the parser's record size limit.
        if (context.index >= csvHeadings.length) invalid('CSV row ' + (context.records + 1) + ': too many columns.')
        return originalText(value)
      },
    })
  } catch (error) {
    if (!(error instanceof CsvError)) throw error
    const row = Number(error.records ?? 0) + 1
    invalid('CSV row ' + row + ': check quoting, row size and column count.')
  }
  const [header, ...rows] = records
  if (header?.length !== csvHeadings.length || csvHeadings.some(column => !header.includes(column))) {
    invalid('CSV row 1: use the 22 original column headers from cultivation-report.csv.')
  }
  if (!rows.length) invalid('This CSV has no activity rows.')
  if (rows.length > limit) invalid('Import up to 5,000 activities at a time. Export a smaller date range.')
  return rows.map((values, index) => {
    const cells = Object.fromEntries(header.map((column, i) => [column, values[i]])) as Cells
    try { return readRow(cells, index + 2) }
    catch (error) {
      if (error instanceof RequestValidationError) invalid('CSV row ' + (index + 2) + ': ' + error.message)
      throw error
    }
  })
}
