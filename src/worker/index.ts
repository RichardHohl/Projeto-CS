import { config } from 'dotenv'
config()

import { join } from 'node:path'
import { getServiceClient } from '../db/client.js'
import { processJob, type JobRow } from './processJob.js'

const UPLOAD_DIR = process.env.UPLOAD_DIR ?? join(process.cwd(), 'uploads')
const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 3000)

let running = true
let busy = false

async function tick() {
  if (busy) return
  busy = true
  try {
    const { data, error } = await getServiceClient()
      .from('jobs')
      .select('id, user_id, filename, status')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(1)
    if (error) {
      console.error('[worker] poll error:', error.message)
      return
    }
    const job = (data?.[0] ?? null) as JobRow | null
    if (job) await processJob(job, UPLOAD_DIR)
  } catch (err) {
    console.error('[worker] unexpected error:', err)
  } finally {
    busy = false
  }
}

console.log(`[worker] polling ${UPLOAD_DIR} every ${POLL_MS}ms`)
const timer = setInterval(() => {
  if (running) void tick()
}, POLL_MS)

async function shutdown() {
  running = false
  clearInterval(timer)
  // Let the current job finish before exiting.
  while (busy) await new Promise((r) => setTimeout(r, 500))
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
