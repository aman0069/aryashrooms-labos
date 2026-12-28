import { isDeepStrictEqual } from 'node:util'
import type { Prisma } from '@prisma/client'
import { run, loss } from '../src/features/activities/rules'
import type { ImportRow } from './report-csv'
import { reportFields, type ReportActivity } from './report-data'
import { initialFlasks } from './state'
import { activityProcesses, readDetails, RequestValidationError } from './validation'

type Transaction = Prisma.TransactionClient

export function rejectRow(row: ImportRow, reason: string): never {
  throw new RequestValidationError(`CSV row ${row.row}: ${reason}`, 409)
}

// Keep IN clauses below the bind-variable limits of older SQLite builds.
async function lookup<T>(values: string[], query: (part: string[]) => Promise<T[]>) {
  const unique = [...new Set(values)]
  const result: T[] = []
  for (let i = 0; i < unique.length; i += 300) result.push(...await query(unique.slice(i, i + 300)))
  return result
}

function comparable({ row: _row, snapshots, detailsJson, ...fields }: ImportRow) {
  return {
    ...fields,
    details: detailsJson ? JSON.parse(detailsJson) : null,
    snapshots: [...snapshots].sort((a, b) => a.id.localeCompare(b.id)),
  }
}

function storedRow(record: ReportActivity): ImportRow {
  return {
    row: 0, id: record.id, process: record.processType || record.type, activityDateTime: record.activityDateTime,
    timestamp: record.timestamp, batchId: record.batchId, batchCode: record.batch?.batchCode ?? null,
    strain: record.batch?.strain || null, jarCode: record.jar?.jarCode ?? null,
    flaskCode: record.cultureFlaskLog?.flask.flaskCode ?? null, operator: record.operator || null,
    description: record.description, notes: record.notes || null, jarCount: record.jarCount,
    detailsJson: record.detailsJson || null,
    snapshots: record.sensorSnapshots.map(({ activityId, batchId, ...snapshot }) => snapshot),
  }
}

async function newActivities(tx: Transaction, input: ImportRow[]) {
  const byId = new Map<string, ImportRow>()
  const skipped: string[] = []
  for (const row of input) {
    const other = byId.get(row.id)
    if (!other) byId.set(row.id, row)
    else if (!isDeepStrictEqual(comparable(row), comparable(other))) {
      rejectRow(row, `Activity ID conflicts with row ${other.row}.`)
    }
  }
  const stored = await lookup([...byId.keys()], ids => tx.activityLog.findMany({
    where: { id: { in: ids } }, include: reportFields,
  }))
  for (const record of stored) {
    const row = byId.get(record.id)!
    if (record.deletedAt) skipped.push(row.id)
    else {
      let same = false
      try {
        // Some older rows omit a batch strain that is present elsewhere in the file.
        const saved = storedRow(record)
        same = isDeepStrictEqual(comparable({ ...row, strain: row.strain ?? saved.strain }), comparable(saved))
      } catch { /* A legacy non-JSON body cannot safely match a structured entry. */ }
      if (!same) rejectRow(row, 'Activity ID already exists with different data. Check the saved record.')
    }
    byId.delete(record.id)
  }

  const rows = [...byId.values()]
  const sensorIds = new Map<string, ImportRow>()
  for (const row of rows) {
    for (const snapshot of row.snapshots) {
      if (sensorIds.has(snapshot.id)) rejectRow(row, 'Repeated sensor snapshot ID.')
      sensorIds.set(snapshot.id, row)
    }
  }
  const collisions = await lookup([...sensorIds.keys()], ids => tx.sensorSnapshot.findMany({
    where: { id: { in: ids } }, select: { id: true },
  }))
  if (collisions.length) rejectRow(sensorIds.get(collisions[0].id)!, 'Snapshot ID already belongs to a saved record.')
  return { rows, skipped: skipped.sort(), snapshots: sensorIds.size }
}

type BatchChange = {
  id: string
  batchCode: string
  strain: string
  dateCreated: Date
  addedLoad: number
  version?: number
}

async function planBatches(tx: Transaction, rows: ImportRow[]) {
  const batches = new Map<string, BatchChange>()
  const codes = new Map<string, string>()
  const sources = new Map<string, ImportRow>()
  const cycles = new Map<string, ImportRow>()
  for (const row of rows) {
    const { batchId: id, batchCode, activityDateTime: dateCreated } = row
    if (!id || !batchCode) continue
    const batch = batches.get(id) ?? { id, batchCode, dateCreated, strain: row.strain || '', addedLoad: 0 }
    if (batch.batchCode !== batchCode || (codes.has(batchCode) && codes.get(batchCode) !== id)) {
      rejectRow(row, 'Inconsistent batch ID and code.')
    }
    if (row.strain && batch.strain && batch.strain !== row.strain) rejectRow(row, 'Inconsistent batch strain.')
    batch.strain ||= row.strain || ''
    if (dateCreated < batch.dateCreated) batch.dateCreated = dateCreated
    if (row.process === run) {
      batch.addedLoad += row.jarCount!
      const cycle = readDetails(row.detailsJson).autoclaveCycleNumber
      if (cycle != null) {
        const key = id + '/' + Number(cycle)
        if (cycles.has(key)) rejectRow(row, 'This batch has two different activities for the same cycle.')
        cycles.set(key, row)
      }
    }
    batches.set(id, batch)
    codes.set(batchCode, id)
    if (!sources.has(id)) sources.set(id, row)
  }

  const existing = await lookup([...batches.keys()], ids => {
    const names = ids.map(id => batches.get(id)!.batchCode)
    return tx.batch.findMany({
      where: { OR: [{ id: { in: ids } }, { batchCode: { in: names } }, { barcodeValue: { in: names } }] },
      select: { id: true, batchCode: true, barcodeValue: true, strain: true, version: true, jarCount: true },
    })
  })
  for (const record of existing) {
    const batch = batches.get(record.id)
    for (const code of [record.batchCode, record.barcodeValue]) {
      const owner = codes.get(code)
      if (owner && owner !== record.id) rejectRow(sources.get(owner)!, 'This batch code belongs to a different batch ID.')
    }
    if (!batch) continue
    if (batch.batchCode !== record.batchCode || (batch.strain && batch.strain !== record.strain)) {
      rejectRow(sources.get(record.id)!, 'Batch code or strain differs from the saved batch.')
    }
    if (batch.addedLoad + record.jarCount > 2147483647) rejectRow(sources.get(record.id)!, 'Batch count is too large.')
    batch.version = record.version
  }
  if (cycles.size) {
    const previous = await lookup([...batches.keys()], ids => tx.activityLog.findMany({
      where: { batchId: { in: ids }, ...activityProcesses([run]) },
      select: { batchId: true, detailsJson: true },
    }))
    for (const row of previous) {
      const conflict = cycles.get(row.batchId + '/' + Number(readDetails(row.detailsJson).autoclaveCycleNumber))
      if (conflict) rejectRow(conflict, 'This cycle already exists under another ID. Check history and Trash.')
    }
  }
  return [...batches.values()]
}

type JarRef = { batchId: string; jarCode: string; sequenceNumber: number; id?: string }
async function planJars(tx: Transaction, rows: ImportRow[]) {
  const sources = new Map<string, ImportRow>()
  for (const row of rows) {
    if (!row.jarCode) continue
    const previous = sources.get(row.jarCode)
    if (previous && previous.batchId !== row.batchId) rejectRow(row, 'Jar belongs to another batch in this file.')
    sources.set(row.jarCode, row)
  }
  const jars = new Map<string, JarRef>()
  const registered = await lookup([...sources.keys()], codes => tx.jar.findMany({
    where: { jarCode: { in: codes } },
    select: { id: true, batchId: true, jarCode: true, sequenceNumber: true, deletedAt: true },
  }))
  for (const jar of registered) {
    const row = sources.get(jar.jarCode)!
    if (jar.deletedAt || jar.batchId !== row.batchId) rejectRow(row, 'Jar is retired or belongs to a different batch.')
    jars.set(jar.jarCode, jar)
  }
  // The CSV carries individual references, never the full roster or printed QR tokens.
  for (const [jarCode, row] of sources) {
    if (jars.has(jarCode)) continue
    const sequenceNumber = Number(/-J(\d{3,10})$/.exec(jarCode)?.[1])
    if (!sequenceNumber || sequenceNumber > 2147483647 ||
        jarCode !== row.batchCode + '-J' + String(sequenceNumber).padStart(3, '0')) {
      rejectRow(row, 'Unknown jar. Use an existing jar code or its original batch code followed by -J001, -J002, etc.')
    }
    jars.set(jarCode, { batchId: row.batchId!, jarCode, sequenceNumber })
  }
  const missing = [...jars.values()].filter(jar => !jar.id)
  for (let i = 0; i < missing.length; i += 200) {
    const occupied = await tx.jar.findMany({
      where: { OR: missing.slice(i, i + 200).map(({ batchId, sequenceNumber }) => ({ batchId, sequenceNumber })) },
      select: { batchId: true, sequenceNumber: true },
    })
    for (const jar of occupied) {
      const ref = missing.find(j => j.batchId === jar.batchId && j.sequenceNumber === jar.sequenceNumber)!
      rejectRow(sources.get(ref.jarCode)!, 'The jar sequence number is already in use.')
    }
  }
  return jars
}

// The preview path performs reads only. Rebuild the plan inside the write
// transaction as well, so a concurrent save cannot change the reviewed scope.
export async function planImport(tx: Transaction, input: ImportRow[]) {
  const { rows, skipped, snapshots } = await newActivities(tx, input)
  const batches = await planBatches(tx, rows)
  const jars = await planJars(tx, rows)
  const linked = rows.filter(row => row.flaskCode)
  const inventory = linked.length
    ? await tx.cultureFlask.findMany({ select: { id: true, flaskCode: true } }) : []
  const initializeInventory = !!linked.length && !inventory.length
  const flasks = new Map((initializeInventory ? initialFlasks() : inventory).map(f => [f.flaskCode, f.id]))
  for (const row of linked) {
    if (!flasks.has(row.flaskCode!)) rejectRow(row, 'Unknown flask code. Check the flask inventory.')
  }
  for (const row of rows) {
    if (row.process === loss && Number(readDetails(row.detailsJson).jarsCulled) > 0 && !row.jarCode) {
      rejectRow(row, 'Missing jar reference for a recorded loss.')
    }
  }
  const summary = {
    total: input.length, added: rows.length, duplicates: input.length - rows.length, trashed: skipped.length,
    batches: batches.filter(batch => !batch.version).length, jars: [...jars.values()].filter(j => !j.id).length,
    flaskLinks: linked.length, snapshots,
    sample: rows.slice(0, 5).map(({ row, id, process, activityDateTime, batchCode, operator }) =>
      ({ row, id, process, activityDateTime, batchCode, operator })),
  }
  const review = {
    activities: rows.map(row => row.id), skipped, batches, jars: [...jars.values()].sort((a, b) => a.jarCode.localeCompare(b.jarCode)),
    flaskIds: linked.map(row => flasks.get(row.flaskCode!)),
  }
  return { summary, review, rows, batches, jars, flasks, initializeInventory }
}

export type ImportPlan = Awaited<ReturnType<typeof planImport>>
