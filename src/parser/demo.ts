import { existsSync } from 'node:fs'
import { parseHeader, parsePlayerInfo, parseEvent, parseGrenades, parseTicks } from '@laihoe/demoparser2'

// demoparser2 returns plain JSON objects/arrays. We keep rows loosely typed
// because the exact columns depend on the demo/game update; normalization
// happens in src/stats.
export type Row = Record<string, any>

export interface PlayerInfo {
  steamid: string
  name: string
  teamNumber: number // 2 = T, 3 = CT
}

export interface ParsedDemo {
  path: string
  header: Record<string, string>
  players: PlayerInfo[]
  deaths: Row[]
  hurts: Row[]
  roundStarts: Row[]
  roundEnds: Row[]
  grenadeThrows: { steamid: string; name: string; grenadeType: string; tick: number }[]
  aliveAtRoundEnd: Map<number, Row[]> // roundNumber -> tick rows (steamid, team_num, is_alive)
}

const PLAYER_EXTRAS = ['X', 'Y', 'Z', 'health', 'is_alive', 'team_num']
const OTHER_EXTRAS = ['total_rounds_played', 'is_warmup_period']

function num(v: any): number | undefined {
  if (v === null || v === undefined || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

function bool(v: any): boolean {
  return v === true || v === 1 || v === 'true'
}

function normalizePlayers(rows: any): PlayerInfo[] {
  const list = Array.isArray(rows) ? rows : []
  return list.map((r) => ({
    steamid: String(r.steamid ?? r.player_steamid ?? ''),
    name: String(r.name ?? r.player_name ?? ''),
    teamNumber: num(r.team_number ?? r.team_num) ?? 0,
  }))
}

function normalizeDeaths(rows: any): Row[] {
  const list = Array.isArray(rows) ? rows : []
  return list.map((r) => ({
    ...r,
    tick: num(r.tick) ?? 0,
    weapon: r.weapon ?? r.user_weapon ?? undefined,
    headshot: bool(r.headshot),
    roundNumber: num(r.total_rounds_played),
    isWarmup: bool(r.is_warmup_period),
    attackerSteamid: r.attacker_steamid != null ? String(r.attacker_steamid) : undefined,
    victimSteamid: r.user_steamid != null ? String(r.user_steamid) : undefined,
    attackerName: r.attacker_name ?? r.attacker ?? undefined,
    victimName: r.user_name ?? r.user ?? undefined,
    attackerTeamNum: num(r.attacker_team_num ?? r.attacker_team_number),
    victimTeamNum: num(r.user_team_num ?? r.user_team_number ?? r.team_num),
    victimX: num(r.user_X ?? r.X),
    victimY: num(r.user_Y ?? r.Y),
    victimZ: num(r.user_Z ?? r.Z),
    attackerX: num(r.attacker_X),
    attackerY: num(r.attacker_Y),
    attackerZ: num(r.attacker_Z),
    damage: num(r.damage ?? r.user_damage),
    penetration: bool(r.penetrated ?? r.penetration),
    noscope: bool(r.noscope),
    thrusmoke: bool(r.thrusmoke),
    revenge: bool(r.revenge),
    dominated: bool(r.dominated),
    entry: bool(r.entry),
  }))
}

function normalizeHurts(rows: any): Row[] {
  const list = Array.isArray(rows) ? rows : []
  return list.map((r) => ({
    ...r,
    tick: num(r.tick) ?? 0,
    attackerSteamid: r.attacker_steamid != null ? String(r.attacker_steamid) : undefined,
    victimSteamid: r.user_steamid != null ? String(r.user_steamid) : undefined,
    damage: num(r.dmg_health ?? r.damage ?? r.user_damage) ?? 0,
    damageArmor: num(r.dmg_armor) ?? 0,
    hitgroup: r.hitgroup ?? undefined,
    weapon: r.weapon ?? undefined,
    roundNumber: num(r.total_rounds_played),
    isWarmup: bool(r.is_warmup_period),
    attackerTeamNum: num(r.attacker_team_num ?? r.attacker_team_number),
    victimTeamNum: num(r.user_team_num ?? r.user_team_number ?? r.team_num),
  }))
}

function normalizeRoundEvents(rows: any): Row[] {
  const list = Array.isArray(rows) ? rows : []
  return list.map((r) => ({
    ...r,
    tick: num(r.tick) ?? 0,
    // Raw round fields are unreliable across game versions (`round` and
    // `total_rounds_played` have inconsistent meanings). Canonical round
    // numbers are assigned later from tick order in parseDemo.
    roundNumber: undefined as number | undefined,
    isWarmup: bool(r.is_warmup_period),
    reason: r.reason ?? undefined,
    winner: r.winner ?? undefined,
  }))
}

// Grenade types without a `*Projectile` variant (e.g. decoys) that should
// still count as throws.
const COUNTED_GRENADE_TYPES = new Set(['CDecoyGrenade'])

function isCountedGrenadeType(grenadeType: string): boolean {
  return grenadeType.endsWith('Projectile') || COUNTED_GRENADE_TYPES.has(grenadeType)
}

/**
 * Deduplicate grenade trajectory rows: demoparser returns one row per tick.
 * We keep only projectile entities (one per thrown nade) — effect entities
 * like smoke clouds and molotov fires are separate entities and would
 * double-count. entity ids are only unique per player, so the dedup key
 * includes the steamid.
 */
function summarizeGrenades(rows: any): ParsedDemo['grenadeThrows'] {
  const list = Array.isArray(rows) ? rows : []
  const seen = new Map<string, ParsedDemo['grenadeThrows'][number]>()
  for (const r of list) {
    const grenadeType = String(r.grenade_type ?? 'unknown')
    if (!isCountedGrenadeType(grenadeType)) continue
    // The entity id field is `grenade_entity_id` in current versions
    // (`entity_id` in older docs). Fall back to a composite key.
    const entityId = r.grenade_entity_id ?? r.entity_id
    const key = `${r.steamid}|${entityId ?? `${grenadeType}:${r.tick}`}`
    if (seen.has(key)) continue
    seen.set(key, {
      steamid: String(r.steamid ?? ''),
      name: String(r.name ?? ''),
      grenadeType,
      tick: num(r.tick) ?? 0,
    })
  }
  return [...seen.values()]
}

/**
 * Canonical round numbering: the `round`/`total_rounds_played` fields on
 * round events change meaning between game versions, so we number rounds
 * by tick order instead. Real round_end events have a winner; warmup /
 * match-start markers don't.
 */
function numberRounds(roundStarts: Row[], roundEnds: Row[]): void {
  const realEnds = roundEnds
    .filter((e) => e.winner != null)
    .sort((a, b) => a.tick - b.tick)
  // Fallback: no winner fields at all — use non-warmup events that look
  // like real round ends (match-start markers have neither winner nor reason).
  const ends =
    realEnds.length > 0
      ? realEnds
      : roundEnds
          .filter((e) => !e.isWarmup && (e.winner != null || e.reason != null))
          .sort((a, b) => a.tick - b.tick)
  ends.forEach((e, i) => {
    e.roundNumber = i + 1
  })
  if (ends.length === 0) return

  // Each round_start belongs to the round whose end comes next.
  const starts = roundStarts
    .filter((s) => !s.isWarmup)
    .sort((a, b) => a.tick - b.tick)
  for (const s of starts) {
    const end = ends.find((e) => e.tick >= s.tick)
    s.roundNumber = end ? end.roundNumber : ends[ends.length - 1].roundNumber
  }
}

/**
 * Set row.roundNumber to the round whose window contains row.tick, using
 * round_start ticks as lower bounds. Rows before the first start get 0.
 */
function assignRoundsByTick(rows: Row[], roundStarts: Row[]): void {
  const starts = roundStarts
    .filter((r) => r.roundNumber != null && r.roundNumber > 0)
    .sort((a, b) => a.tick - b.tick)
  if (starts.length === 0) return
  for (const row of rows) {
    let round = 0
    for (const s of starts) {
      if (row.tick != null && row.tick >= s.tick) round = s.roundNumber!
      else break
    }
    row.roundNumber = round
  }
}

export function demoExists(path: string): boolean {
  return existsSync(path)
}

/**
 * Parse a .dem file once and return everything the stats engine needs.
 * Note: each parseEvent/parseGrenades/parseTicks call re-reads the file;
 * this is acceptable for the MVP (single demo, CLI/worker).
 */
export function parseDemo(path: string): ParsedDemo {
  const header = (parseHeader(path) ?? {}) as Record<string, string>
  const players = normalizePlayers(parsePlayerInfo(path))

  const deaths = normalizeDeaths(
    parseEvent(path, 'player_death', PLAYER_EXTRAS, OTHER_EXTRAS),
  )
  const hurts = normalizeHurts(
    parseEvent(path, 'player_hurt', PLAYER_EXTRAS, OTHER_EXTRAS),
  )
  const roundStarts = normalizeRoundEvents(
    parseEvent(path, 'round_start', [], OTHER_EXTRAS),
  )
  const roundEnds = normalizeRoundEvents(
    parseEvent(path, 'round_end', [], OTHER_EXTRAS),
  )
  numberRounds(roundStarts, roundEnds)
  // `total_rounds_played` on player_death/player_hurt counts COMPLETED
  // rounds (0-indexed) and round fields vary by game version, so the real
  // round number is derived from tick position instead.
  assignRoundsByTick(deaths, roundStarts)
  assignRoundsByTick(hurts, roundStarts)

  const grenadeRows = parseGrenades(path)
  const grenadeThrows = summarizeGrenades(grenadeRows)

  // Alive states at each round end, used for score inference + clutch stats.
  const aliveAtRoundEnd = sampleAliveAtRoundEnds(path, roundStarts, roundEnds, deaths)

  return { path, header, players, deaths, hurts, roundStarts, roundEnds, grenadeThrows, aliveAtRoundEnd }
}

/**
 * For every round, sample player alive/team state at the tick where the
 * round ends (round_end event tick, else last death tick, else next
 * round_start tick - 1).
 */
function sampleAliveAtRoundEnds(
  path: string,
  roundStarts: Row[],
  roundEnds: Row[],
  deaths: Row[],
): Map<number, Row[]> {
  const result = new Map<number, Row[]>()
  // Prefer round_end events: they carry winner/reason and mark round end.
  // Fall back to round_start if a demo lacks round_end events.
  const boundaryEvents =
    roundEnds.filter((e) => e.roundNumber != null && e.roundNumber > 0 && !e.isWarmup).length > 0
      ? roundEnds.filter((e) => e.roundNumber != null && e.roundNumber > 0 && !e.isWarmup)
      : roundStarts.filter((r) => !r.isWarmup && (r.roundNumber ?? 0) > 0)
  const playRounds = boundaryEvents
  if (playRounds.length === 0) return result

  const endByRound = new Map<number, number>()
  for (const e of roundEnds) {
    if (e.roundNumber != null) endByRound.set(e.roundNumber, e.tick)
  }
  const lastDeathByRound = new Map<number, number>()
  for (const d of deaths) {
    if (d.roundNumber == null) continue
    lastDeathByRound.set(d.roundNumber, Math.max(lastDeathByRound.get(d.roundNumber) ?? 0, d.tick))
  }

  const ticksToSample: { round: number; tick: number }[] = []
  for (let i = 0; i < playRounds.length; i++) {
    const r = playRounds[i]
    const round = r.roundNumber ?? i + 1
    const endTick =
      endByRound.get(round) ??
      lastDeathByRound.get(round) ??
      (playRounds[i + 1]?.tick ?? r.tick + 15 * 64) - 1
    ticksToSample.push({ round, tick: Math.max(endTick, r.tick) })
  }

  const uniqueTicks = [...new Set(ticksToSample.map((t) => t.tick))]
  if (uniqueTicks.length === 0) return result

  let tickRows: Row[] = []
  try {
    tickRows = parseTicks(path, ['is_alive', 'team_num', 'mvps'], uniqueTicks) as Row[]
  } catch {
    return result
  }

  const byTick = new Map<number, Row[]>()
  for (const row of tickRows) {
    const t = num(row.tick) ?? 0
    const arr = byTick.get(t) ?? []
    arr.push({
      steamid: String(row.steamid ?? ''),
      teamNum: num(row.team_num),
      isAlive: row.is_alive === true || row.is_alive === 1,
      mvps: num(row.mvps),
    })
    byTick.set(t, arr)
  }

  for (const { round, tick } of ticksToSample) {
    const rows = byTick.get(tick)
    if (rows) result.set(round, rows)
  }
  return result
}
