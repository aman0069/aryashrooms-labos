import { createHash, randomUUID } from 'node:crypto'
import { Router, raw } from 'express'
import { writing } from './backups'
import { prisma } from './db'
import { planImport } from './import-plan'
import { applyImport } from './import-write'
import { parseReport } from './report-csv'
import { RequestValidationError } from './validation'

// Bind the confirmation to the exact upload and the reviewed changes. Never
// retain the report or its operator names in server-side preview state.
const previews = new Map<string, { digest: string; expires: number }>()
function remember(digest: string) {
  const now = Date.now()
  for (const [key, entry] of previews) {
    if (entry.expires <= now || previews.size >= 100) previews.delete(key)
  }
  const token = randomUUID()
  previews.set(token, { digest, expires: now + 600_000 })
  return token
}

function actorName(header?: string) {
  if (!header) return null
  try {
    const name = decodeURIComponent(header).trim()
    if (name.length <= 120 && !/[\u0000-\u001F]/u.test(name)) return name || null
  } catch { /* Invalid percent encoding. */ }
  throw new RequestValidationError('Check the importing operator name.')
}

export const reportImport = Router()
const upload = raw({ type: 'text/csv', limit: '16mb', inflate: false })

for (const action of ['preview', 'confirm']) {
  reportImport.post('/' + action, upload, writing(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new RequestValidationError('Upload a UTF-8 text/csv file.')
    const key = req.get('X-Import-Token') || ''
    const preview = action === 'confirm' ? previews.get(key) : undefined
    if (action === 'confirm') {
      if (!preview || preview.expires <= Date.now()) {
        throw new RequestValidationError('Preview the file again before confirming the import.', 409)
      }
      previews.delete(key)
    }
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(req.body)
    } catch {
      throw new RequestValidationError('Save the CSV in UTF-8 and try again.')
    }
    const rows = parseReport(text)
    const actor = actorName(req.get('X-Import-Actor'))
    const hash = createHash('sha256').update(req.body)
    const { summary, digest } = await prisma.$transaction(async tx => {
      const plan = await planImport(tx, rows)
      const digest = hash.update(JSON.stringify(plan.review)).digest('hex')
      if (preview) {
        if (preview.digest !== digest) {
          throw new RequestValidationError('The file or matching records changed. Preview the file again.', 409)
        }
        await applyImport(tx, plan, actor)
      }
      return { summary: plan.summary, digest }
    }, { timeout: 90_000 })
    res.json(preview ? summary : { ...summary, token: remember(digest) })
  }))
}
