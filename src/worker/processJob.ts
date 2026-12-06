import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseDemo } from '../parser/demo.js'
import { computeMatchStats } from '../stats/compute.js'
import { saveMatch } from '../db/save.js'
import { getServiceClient } from '../db/client.js'

export interface JobRow {
  id: string
  user_id: string
  filename: string
  status: string
}

/** Temp file name = job id (set by the API server). */
export function demoPathForJob(jobId: string, uploadDir: string): string {
  return join(uploadDir, `${jobId}.dem`)
}

/**
 * Process one queued job end-to-end: parse -> stats -> save -> mark done.
 * The temp .dem file is ALWAYS deleted afterwards, success or failure.
 */
export async function processJob(job: JobRow, uploadDir: string): Promise<void> {
  const supabase = getServiceClient()
  const demoPath = demoPathForJob(job.id, uploadDir)

  await supabase
    .from('jobs')
    .update({ status: 'processing', updated_at: new Date().toISOString() })
    .eq('id', job.id)

  try {
    // Coarse stage progress — the parser is a few blocking calls, so we
    // report per-stage percentages rather than per-tick. Reports are
    // serialized through a promise chain because parseDemo's callback is
    // synchronous and cannot await.
    let chain: Promise<unknown> = Promise.resolve()
    const report = (pct: number, stage: string) => {
      chain = chain.then(() =>
        supabase
          .from('jobs')
          .update({ progress: pct, stage, updated_at: new Date().toISOString() })
          .eq('id', job.id),
      )
      return chain
    }

    await report(10, 'lendo demo')
    const demo = parseDemo(demoPath, (pct, stage) => void report(pct, stage))
    await chain

    await report(85, 'calculando estatísticas')
    const match = computeMatchStats(demo)

    await report(95, 'salvando no banco')
    const matchId = await saveMatch(match, demoPath, job.user_id)

    await supabase
      .from('jobs')
      .update({
        status: 'done',
        progress: 100,
        stage: 'concluído',
        match_id: matchId,
        error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id)
    console.log(`[worker] job ${job.id} done -> match ${matchId} (${job.filename})`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[worker] job ${job.id} failed:`, message)
    await supabase
      .from('jobs')
      .update({
        status: 'failed',
        stage: 'falhou',
        error: message.slice(0, 1000),
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id)
  } finally {
    // The demo file is temporary — always remove it, even on failure.
    await rm(demoPath, { force: true }).catch(() => {})
  }
}
