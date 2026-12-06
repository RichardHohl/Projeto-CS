import { existsSync } from 'node:fs'
import { parseHeader, parsePlayerInfo, parseEvents, parseTicks } from '@laihoe/demoparser2'
import { samplePositions, type PositionSample } from './positions.js'
import { sampleNadePaths } from './nades.js'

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
  grenadeThrows: {
    steamid: string
    name: string
    grenadeType: string // weapon name: hegrenade, flashbang, smokegrenade, molotov, incgrenade, decoy
    tick: number
    roundNumber?: number
    isWarmup?: boolean
  }[]
  aliveAtRoundEnd: Map<number, Row[]> // roundNumber -> tick rows (steamid, team_num, is_alive)
  bombEvents: BombEvent[] // plant/defuse/explode/dropped/pickup with ticks
  positions: Map<number, PositionSample[]> // roundNumber -> ~4 samples/sec
  nadePaths: Map<number, import('./nades.js').NadePath[]> // roundNumber -> trajectories (replay)
}

export interface BombEvent {
  type: 'planted' | 'defused' | 'exploded' | 'dropped' | 'picked_up'
  tick: number
  roundNumber?: number
  steamid?: string
  name?: string
  site?: number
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
    // Native assist credit from the game event (enemy damage that helped
    // the kill). assister_team_num is the ASSISTER's team — compare with
    // victimTeamNum to confirm it was an enemy assist.
    assisterSteamid: r.assister_steamid != null ? String(r.assister_steamid) : undefined,
    assisterName: r.assister_name ?? undefined,
    assisterTeamNum: num(r.assister_team_num),
    assistedFlash: bool(r.assistedflash),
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

/**
 * `grenade_thrown` game events: exactly one row per nade thrown (the old
 * parseGrenades API returns one row per TICK per entity — millions of rows
 * and several GB of JSON). Fields: user_steamid, user_name, weapon
 * ('hegrenade', 'flashbang', 'smokegrenade', 'molotov', 'incgrenade',
 * 'decoy'), tick.
 */
function normalizeGrenadeThrows(rows: any): ParsedDemo['grenadeThrows'] {
  const list = Array.isArray(rows) ? rows : []
  return list.map((r) => ({
    steamid: String(r.user_steamid ?? ''),
    name: String(r.user_name ?? ''),
    grenadeType: String(r.weapon ?? 'unknown'),
    tick: num(r.tick) ?? 0,
    roundNumber: num(r.total_rounds_played),
    isWarmup: bool(r.is_warmup_period),
  }))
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

export type ProgressFn = (percent: number, stage: string) => void

/**
 * Parse a .dem file once and return everything the stats engine needs.
 *
 * Performance notes (measured on a 440 MB demo):
 * - All game events are extracted in ONE `parseEvents` pass (~0.3 s)
 *   instead of one `parseEvent` call per event type.
 * - Grenades come from the `grenade_thrown` game event (1 row per throw)
 *   instead of `parseGrenades`, which materializes one row per tick per
 *   projectile entity (~3.2 M rows / ~9 GB RSS on large demos).
 * - `onProgress` reports coarse stage percentages for the job UI; the
 *   parser itself is a single blocking call per stage, so progress is
 *   per-stage, not per-tick.
 */
export function parseDemo(path: string, onProgress?: ProgressFn): ParsedDemo {
  const report = (pct: number, stage: string) => onProgress?.(pct, stage)

  report(5, 'lendo cabeçalho')
  const header = (parseHeader(path) ?? {}) as Record<string, string>
  const players = normalizePlayers(parsePlayerInfo(path))

  report(15, 'extraindo eventos')
  const BOMB_EVENTS = [
    'bomb_planted',
    'bomb_defused',
    'bomb_exploded',
    'bomb_dropped',
    'bomb_pickup',
  ]
  const events = parseEvents(
    path,
    ['player_death', 'player_hurt', 'round_start', 'round_end', 'grenade_thrown', ...BOMB_EVENTS],
    PLAYER_EXTRAS,
    OTHER_EXTRAS,
  )
  const byEvent = new Map<string, any[]>()
  for (const row of Array.isArray(events) ? events : []) {
    const name = String(row.event_name ?? '')
    const arr = byEvent.get(name) ?? []
    arr.push(row)
    byEvent.set(name, arr)
  }

  const deaths = normalizeDeaths(byEvent.get('player_death') ?? [])
  const hurts = normalizeHurts(byEvent.get('player_hurt') ?? [])
  const roundStarts = normalizeRoundEvents(byEvent.get('round_start') ?? [])
  const roundEnds = normalizeRoundEvents(byEvent.get('round_end') ?? [])
  numberRounds(roundStarts, roundEnds)
  // `total_rounds_played` on player_death/player_hurt counts COMPLETED
  // rounds (0-indexed) and round fields vary by game version, so the real
  // round number is derived from tick position instead.
  assignRoundsByTick(deaths, roundStarts)
  assignRoundsByTick(hurts, roundStarts)

  const grenadeThrows = normalizeGrenadeThrows(byEvent.get('grenade_thrown') ?? [])
  assignRoundsByTick(grenadeThrows as Row[], roundStarts)

  // Bomb lifecycle events for the replay markers.
  const bombEvents: BombEvent[] = []
  const bombType: Record<string, BombEvent['type']> = {
    bomb_planted: 'planted',
    bomb_defused: 'defused',
    bomb_exploded: 'exploded',
    bomb_dropped: 'dropped',
    bomb_pickup: 'picked_up',
  }
  for (const [eventName, type] of Object.entries(bombType)) {
    for (const r of byEvent.get(eventName) ?? []) {
      bombEvents.push({
        type,
        tick: num(r.tick) ?? 0,
        roundNumber: undefined,
        steamid: r.user_steamid != null ? String(r.user_steamid) : undefined,
        name: r.user_name ?? undefined,
        site: num(r.site),
        isWarmup: bool(r.is_warmup_period),
      } as BombEvent & { isWarmup?: boolean })
    }
  }
  // assign round numbers by tick like kills/damage
  assignRoundsByTick(bombEvents as unknown as Row[], roundStarts)
  for (const b of bombEvents) delete (b as any).isWarmup

  report(60, 'amostrando rounds')
  // Alive states at each round end, used for score inference + clutch stats.
  const aliveAtRoundEnd = sampleAliveAtRoundEnds(path, roundStarts, roundEnds, deaths)

  report(70, 'amostrando posições')
  const positions = samplePositions(path, roundStarts, roundEnds)

  report(85, 'extraindo trajetórias de granadas')
  const nadePaths = sampleNadePaths(path, roundStarts)

  report(95, 'fim da leitura')
  return { path, header, players, deaths, hurts, roundStarts, roundEnds, grenadeThrows, aliveAtRoundEnd, bombEvents, positions, nadePaths }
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
