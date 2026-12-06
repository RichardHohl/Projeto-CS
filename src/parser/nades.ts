import { parseGrenades } from '@laihoe/demoparser2'
import type { Row } from './demo.js'

/**
 * Grenade trajectories for the 2D replay.
 *
 * `parseGrenades` with `grenades=false` keeps only projectile entities —
 * ~220k rows / <1s / ~0.7 GB RSS on a 290 MB demo. With the default
 * (`true`) it also tracks lingering smoke/molly clouds (~2M rows, ~5 GB).
 * We keep only a subsampled path per entity anyway.
 */

export type NadeKind = 'smoke' | 'flash' | 'he' | 'fire' | 'decoy' | 'other'

export interface NadePath {
  throwTick: number
  steamid: string
  kind: NadeKind
  /** [tick, x, y] subsampled along the flight */
  points: [number, number, number][]
}

const TYPE_MAP: Record<string, NadeKind> = {
  CSmokeGrenadeProjectile: 'smoke',
  CHEGrenadeProjectile: 'he',
  CFlashbangProjectile: 'flash',
  CMolotovProjectile: 'fire',
  CIncendiaryGrenade: 'fire',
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

  // tick -> roundNumber (same windows as position sampling)
  const tickToRound = new Map<number, number>()
  const starts = roundStarts
    .filter((r) => !r.isWarmup && r.roundNumber != null && r.roundNumber > 0)
    .sort((a, b) => a.tick - b.tick)
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i]
    const end = starts[i + 1]?.tick ?? s.tick + 120 * 64
    for (let t = s.tick; t < end; t += stepTicks) tickToRound.set(t, s.roundNumber!)
  }

  let rows: Row[] = []
  try {
    rows = parseGrenades(path, undefined, false) as Row[]
  } catch {
    return result
  }

  // group rows by entity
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
    const first = entityRows[0]
    const kind = nadeKindOf(String(first.grenade_type ?? ''))
    if (!COUNTED.has(kind)) continue

    const points: [number, number, number][] = []
    entityRows.forEach((r, i) => {
      const t = Number(r.tick)
      // keep first, every stepTicks-th tick, and last point
      if (i === 0 || i === entityRows.length - 1 || t % stepTicks === 0) {
        if (points.length === 0 || points[points.length - 1][0] !== t) {
          points.push([t, Number(r.x ?? 0), Number(r.y ?? 0)])
        }
      }
    })
    if (points.length < 2) continue

    const throwTick = points[0][0]
    const rn = tickToRound.get(throwTick)
    if (rn == null) continue
    const nade: NadePath = {
      throwTick,
      steamid: String(first.steamid ?? ''),
      kind,
      points,
    }
    const arr = result.get(rn) ?? []
    arr.push(nade)
    result.set(rn, arr)
  }
  return result
}
