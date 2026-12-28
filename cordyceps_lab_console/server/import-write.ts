import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { run, transfer, loss, flaskProcess } from '../src/features/activities/rules'
import { type ImportPlan, rejectRow } from './import-plan'
import { scanToken } from './labels'
import { checkTotals, initialFlasks, refreshFlask, refreshStage, stageProcesses } from './state'
import { RequestValidationError } from './validation'

// Called only after revalidating the preview, inside the same SQLite transaction.
// Historical entries must not go through live sensor capture or daily ID allocation.
export async function applyImport(tx: Prisma.TransactionClient, plan: ImportPlan, actor: string | null) {
  if (!plan.rows.length) return
  const { batches, jars, flasks, rows } = plan
  if (plan.initializeInventory) await tx.cultureFlask.createMany({ data: initialFlasks() })

  const created = batches.filter(b => !b.version)
  if (created.length) await tx.batch.createMany({
    data: created.map(({ id, batchCode, strain, dateCreated, addedLoad }) => ({
      id, batchCode, strain, dateCreated, jarCount: addedLoad, currentStage: 'Not recorded',
      barcodeValue: batchCode, qrToken: scanToken(),
    })),
  })
  for (const batch of batches) {
    if (batch.version && batch.addedLoad) {
      await tx.batch.update({
        where: { id: batch.id, version: batch.version },
        data: { jarCount: { increment: batch.addedLoad }, version: { increment: 1 } },
      })
    }
  }
  const labels = [...jars.values()].filter(j => !j.id).map(j => {
    j.id = randomUUID()
    return { ...j, currentStage: 'Not recorded', qrToken: scanToken() }
  })
  if (labels.length) await tx.jar.createMany({ data: labels })

  const activities = rows.map(row => ({
    id: row.id, type: row.process, processType: row.process,
    activityDateTime: row.activityDateTime, timestamp: row.timestamp, updatedAt: row.timestamp,
    batchId: row.batchId, jarId: row.jarCode ? jars.get(row.jarCode)!.id! : null, jarCount: row.jarCount,
    description: row.description, notes: row.notes, operator: row.operator, detailsJson: row.detailsJson,
  }))
  await tx.activityLog.createMany({ data: activities })
  const links = rows.flatMap(row => row.flaskCode ? [{
    flaskId: flasks.get(row.flaskCode)!, activityId: row.id, action: row.process, createdAt: row.timestamp,
  }] : [])
  if (links.length) await tx.cultureFlaskLog.createMany({ data: links })
  for (let i = 0; i < rows.length; i += 100) {
    const data = rows.slice(i, i + 100).flatMap(row =>
      row.snapshots.map(s => ({ ...s, activityId: row.id, batchId: row.batchId })))
    if (data.length) await tx.sensorSnapshot.createMany({ data })
  }

  // Resolve stages against the full history, independent of CSV ordering.
  // A load also updates the first-run pointer. A transfer also updates location.
  const stages = new Map<string, typeof activities[number]>()
  const checkedLoads = new Set<string>()
  for (const [i, log] of activities.entries()) {
    const { batchId, jarId, type } = log
    if (batchId && stageProcesses.includes(type)) {
      const key = jarId ? 'jar/' + jarId : 'batch/' + batchId
      const current = stages.get(key)
      if (!current || type === run || (type === transfer && current.type !== run)) stages.set(key, log)
    }
    if (type === run && batchId) {
      if (checkedLoads.has(batchId)) continue
      checkedLoads.add(batchId)
    } else if (![loss, 'Petri dish record', 'Agar record', 'Culture register'].includes(type)) continue
    try { await checkTotals(tx, log) }
    catch (error) {
      if (error instanceof RequestValidationError) rejectRow(rows[i], error.message)
      throw error
    }
  }
  for (const log of stages.values()) await refreshStage(tx, log)
  const updatedFlasks = new Set(links.filter(link => flaskProcess(link.action)).map(link => link.flaskId))
  for (const id of updatedFlasks) await refreshFlask(tx, id)

  await tx.auditEvent.createMany({
    data: activities.map((log, index) => ({
      activityId: log.id, batchId: log.batchId, action: 'import', operator: actor,
      reason: 'Cultivation report CSV', afterJson: JSON.stringify({
        ...log, flaskCode: rows[index].flaskCode, snapshotCount: rows[index].snapshots.length,
      }),
    })),
  })
}
