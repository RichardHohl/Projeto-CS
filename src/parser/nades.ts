import { parseGrenades } from '@laihoe/demoparser2'
import type { Row } from './demo.js'

/**
 * Grenade trajectories for the 2D replay.
 *
 * `parseGrenades` with `grenades=false` keeps only projectile entities —
 * ~220k rows / <1s / ~0.7 GB RSS on a 290 MB demo. With the default
 * (`true`) it also tracks lingering smoke/molly clouds (~2M rows, ~5 GB).
 *
 * Caveats handled here:
 * - `grenade_entity_id` is RECYCLED: the same id is reused for unrelated
 *   throws minutes apart. Rows are split into flight segments on tick
 *   gaps or position jumps.
 * - Smoke/molotov projectiles keep emitting rows after landing (the
 *   entity becomes the cloud/fire). The stationary tail is trimmed so a
 *   path only covers the actual flight.
 */

export type NadeKind = 'smoke' | 'flash' | 'he' | 'fire' | 'decoy' | 'other'

export interface NadePath {
  throwTick: number
  steamid: string
  kind: NadeKind
  /** [tick, x, y] subsampled along the flight */
  points: [number, number, number][]
  /** tick when the effect ends (smoke: landing + ~18s). Only for 'smoke'. */
  expireTick?: number
}

const TYPE_MAP: Record<string, NadeKind> = {
  CSmokeGrenadeProjectile: 'smoke',
  CHEGrenadeProjectile: 'he',
  CFlashbangProjectile: 'flash',
  CMolotovProjectile: 'fire',
  CIncendiaryGrenade: 'fire',
  CIncendiaryGrenadeProjectile: 'fire',
  CDecoyProjectile: 'decoy',
}

/** Map the demo's weapon/grenade names (grenade_thrown uses short names). */
export function nadeKindOf(raw: string): NadeKind {
  if (TYPE_MAP[raw]) return TYPE_MAP[raw]
  const s = raw.toLowerCase()
  if (s.includes('smoke')) return 'smoke'
  if (s.includes('flash')) return 'flash'
  if (s.includes('hegrenade') || s.includes('he_')) return 'he'
  if (s.includes('molotov') || s.includes('incendiary') || s.includes('fire')) return 'fire'
  if (s.includes('decoy')) return 'decoy'
  return 'other'
}

const COUNTED = new Set(['smoke', 'flash', 'he', 'fire', 'decoy'])

/** Max tick gap between consecutive rows of a live projectile (~0.5s). */
const MAX_TICK_GAP = 32
/** Max distance jumped between consecutive rows (units). */
const MAX_JUMP = 800
/** Positions closer than this (units) count as "landed/stationary". */
const STILL_EPS = 2
/** CS2 effect durations from landing/bloom, in ticks @64tick/s. */
const SMOKE_TICKS = Math.round(18 * 64)
const MOLOTOV_TICKS = Math.round(7 * 64)
const INCENDIARY_TICKS = Math.round(5.5 * 64)

function fireTicks(grenadeType: string): number {
  return /incendiary/i.test(grenadeType) ? INCENDIARY_TICKS : MOLOTOV_TICKS
}

/**
 * Split one entity's rows into flight segments: a new segment starts
 * when ticks jump forward (entity recycled) or the position teleports.
 */
function flightSegments(rows: Row[]): Row[][] {
  const segs: Row[][] = []
  let cur: Row[] = []
  let prev: Row | undefined
  for (const r of rows) {
    if (prev) {
      const gap = Number(r.tick) - Number(prev.tick)
      const dx = Number(r.x ?? 0) - Number(prev.x ?? 0)
      const dy = Number(r.y ?? 0) - Number(prev.y ?? 0)
      if (gap > MAX_TICK_GAP || Math.hypot(dx, dy) > MAX_JUMP) {
        if (cur.length) segs.push(cur)
        cur = []
      }
    }
    cur.push(r)
    prev = r
  }
  if (cur.length) segs.push(cur)
  return segs
}

/**
 * Drop the stationary tail: after landing, projectile entities keep
 * emitting the same x/y every tick. Returns rows ending at the last
 * point that actually moved.
 */
function trimLandedTail(rows: Row[]): Row[] {
  const last = rows[rows.length - 1]
  const lx = Number(last.x ?? 0)
  const ly = Number(last.y ?? 0)
  let cut = rows.length
  // walk backwards while rows sit on the landing spot
  while (cut > 1) {
    const r = rows[cut - 1]
    if (Math.hypot(Number(r.x ?? 0) - lx, Number(r.y ?? 0) - ly) > STILL_EPS) break
    cut--
  }
  // keep the last moving point AND the landing point itself
  return rows.slice(0, Math.min(Math.max(cut + 1, 2), rows.length))
}

/**
 * Extract subsampled trajectories for every thrown nade, grouped by
 * roundNumber. `roundStarts` provides tick->round assignment.
 */
export function sampleNadePaths(
  path: string,
  roundStarts: Row[],
  stepTicks = 8, // ~8 points/sec of flight
): Map<number, NadePath[]> {
  const result = new Map<number, NadePath[]>()

  // round windows: sorted non-warmup round starts
  const starts = roundStarts
    .filter((r) => !r.isWarmup && r.roundNumber != null && r.roundNumber > 0)
    .sort((a, b) => a.tick - b.tick)
  if (starts.length === 0) return result

  const roundAt = (tick: number): number | undefined => {
    // binary search: last start <= tick
    let lo = 0, hi = starts.length - 1, ans = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (Number(starts[mid].tick) <= tick) { ans = mid; lo = mid + 1 }
      else hi = mid - 1
    }
    if (ans < 0) return undefined
    const end = starts[ans + 1]?.tick ?? Number(starts[ans].tick) + 120 * 64
    return tick < end ? starts[ans].roundNumber! : undefined
  }

  let rows: Row[] = []
  try {
    rows = parseGrenades(path, undefined, false) as Row[]
  } catch {
    return result
  }

  // group rows by entity, then split recycled ids into flight segments
  const byEntity = new Map<string, Row[]>()
  for (const r of rows) {
    const id = String(r.grenade_entity_id ?? r.entity_id ?? '')
    if (!id) continue
    const arr = byEntity.get(id) ?? []
    arr.push(r)
    byEntity.set(id, arr)
  }

  for (const entityRows of byEntity.values()) {
    entityRows.sort((a, b) => Number(a.tick) - Number(b.tick))
    const kind = nadeKindOf(String(entityRows[0].grenade_type ?? ''))
    if (!COUNTED.has(kind)) continue

    for (const seg of flightSegments(entityRows)) {
      const flight = trimLandedTail(seg)
      if (flight.length < 2) continue

      const points: [number, number, number][] = []
      flight.forEach((r, i) => {
        const t = Number(r.tick)
        if (i === 0 || i === flight.length - 1 || t % stepTicks === 0) {
          if (points.length === 0 || points[points.length - 1][0] !== t) {
            points.push([t, Number(r.x ?? 0), Number(r.y ?? 0)])
          }
        }
      })
      if (points.length < 2) continue

      const throwTick = points[0][0]
      const rn = roundAt(throwTick)
      if (rn == null) continue
      const landTick = Number(flight[flight.length - 1].tick)
      const nade: NadePath = {
        throwTick,
        steamid: String(flight[0].steamid ?? ''),
        kind,
        points,
        ...(kind === 'smoke'
          ? { expireTick: landTick + SMOKE_TICKS }
          : kind === 'fire'
            ? { expireTick: landTick + fireTicks(String(flight[0].grenade_type ?? '')) }
            : {}),
      }
      const arr = result.get(rn) ?? []
      arr.push(nade)
      result.set(rn, arr)
    }
  }
  return result
}
