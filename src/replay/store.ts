import { gzipSync } from 'node:zlib'
import { getServiceClient } from '../db/client.js'
import type { MatchAnalysis } from '../stats/types.js'
import type { CompactSample } from '../parser/positions.js'

export const REPLAY_BUCKET = 'replays'

/**
 * Replay payload stored as one compressed file per match:
 *   { "v": 1, "rounds": { "<roundNumber>": CompactSample[] } }
 * Positions no longer live in Postgres (they were ~6-12 MB of JSONB per
 * match); this file is ~1-2 MB gzipped and lives in Supabase Storage.
 */
export interface ReplayFile {
  v: 1
  rounds: Record<string, CompactSample[]>
  /** grenade trajectories per round: [throwTick, steamid, kind, [[t,x,y],...], expireTick?] */
  nades?: Record<string, [number, string, string, [number, number, number][], number?][]>
}

export function buildReplayPayload(match: MatchAnalysis): ReplayFile {
  const rounds: Record<string, CompactSample[]> = {}
  for (const r of match.rounds) {
    if (r.positions?.length) rounds[String(r.roundNumber)] = r.positions
  }
  const nades: ReplayFile['nades'] = {}
  if (match.nadePaths) {
    for (const [rn, paths] of match.nadePaths) {
      if (paths.length === 0) continue
      nades[String(rn)] = paths.map((n): [number, string, string, [number, number, number][], number?] => {
        const pts = n.points.map((p) => [p[0], Math.round(p[1] * 10) / 10, Math.round(p[2] * 10) / 10] as [number, number, number])
        return n.expireTick != null
          ? [n.throwTick, n.steamid, n.kind, pts, n.expireTick]
          : [n.throwTick, n.steamid, n.kind, pts]
      })
    }
  }
  return Object.keys(nades).length ? { v: 1, rounds, nades } : { v: 1, rounds }
}

export function replayObjectPath(userId: string | undefined, matchId: string): string {
  return `${userId ?? 'shared'}/${matchId}.json.gz`
}

/**
 * Upload the compressed replay file for a match. Creates the private
 * bucket on first use. Returns the storage object path, or null when the
 * match has no position data.
 */
export async function saveReplayFile(
  match: MatchAnalysis,
  matchId: string,
  userId?: string,
): Promise<string | null> {
  const payload = buildReplayPayload(match)
  if (Object.keys(payload.rounds).length === 0) return null

  const supabase = getServiceClient()
  const body = gzipSync(JSON.stringify(payload), { level: 9 })
  const path = replayObjectPath(userId, matchId)

  const { error: bucketErr } = await supabase.storage.createBucket(REPLAY_BUCKET, {
    public: false,
  })
  if (bucketErr && !/already exists|duplicate/i.test(bucketErr.message)) {
    throw new Error(`create replay bucket: ${bucketErr.message}`)
  }

  const { error } = await supabase.storage
    .from(REPLAY_BUCKET)
    .upload(path, body, { contentType: 'application/gzip', upsert: true })
  if (error) throw new Error(`upload replay file: ${error.message}`)
  return path
}

/** Signed URL for the replay file (short-lived, per request). */
export async function replaySignedUrl(path: string, expiresIn = 60 * 10): Promise<string> {
  const supabase = getServiceClient()
  const { data, error } = await supabase.storage
    .from(REPLAY_BUCKET)
    .createSignedUrl(path, expiresIn)
  if (error) throw new Error(`signed url: ${error.message}`)
  return data.signedUrl
}

/** Remove the replay file (called when a match is deleted). */
export async function deleteReplayFile(path: string): Promise<void> {
  const supabase = getServiceClient()
  await supabase.storage.from(REPLAY_BUCKET).remove([path])
}
