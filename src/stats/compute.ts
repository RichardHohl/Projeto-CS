import { compactSample } from '../parser/positions.js'
import type { ParsedDemo, Row } from '../parser/demo.js'
import type {
  DamageRecord,
  KillRecord,
  MatchAnalysis,
  PlayerMatchStats,
  RoundSummary,
  TeamSide,
} from './types.js'

const T_NUM = 2
const CT_NUM = 3

function sideOf(teamNum: number | undefined | null): TeamSide | null {
  if (teamNum === T_NUM) return 'T'
  if (teamNum === CT_NUM) return 'CT'
  return null
}

function num(v: any): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Pull an explicit winner out of a round_end event row, if the demo exposes one. */
function winnerFromRoundEnd(row: Row | undefined): TeamSide | null {
  if (!row) return null
  for (const key of ['winner', 'winning_team', 'round_winner', 'winner_team']) {
    const v = row[key]
    if (v == null) continue
    if (typeof v === 'number') return sideOf(v)
    const s = String(v).toLowerCase()
    if (s.includes('terrorist') || s === 't') return 'T'
    if (s.includes('counter') || s === 'ct') return 'CT'
  }
  return null
}

export function computeMatchStats(demo: ParsedDemo): MatchAnalysis {
  const playDeaths = demo.deaths.filter((d) => !d.isWarmup && (d.roundNumber ?? 0) > 0)
  const playHurts = demo.hurts.filter((h) => !h.isWarmup && (h.roundNumber ?? 0) > 0)

  // ---- rounds -----------------------------------------------------------
  const roundNumbers = new Set<number>()
  for (const r of demo.roundStarts) if (!r.isWarmup && (r.roundNumber ?? 0) > 0) roundNumbers.add(r.roundNumber!)
  for (const e of demo.roundEnds) if (!e.isWarmup && (e.roundNumber ?? 0) > 0) roundNumbers.add(e.roundNumber!)
  for (const d of playDeaths) if (d.roundNumber != null) roundNumbers.add(d.roundNumber)
  for (const k of demo.aliveAtRoundEnd.keys()) roundNumbers.add(k)
  const sortedRoundNums = [...roundNumbers].sort((a, b) => a - b)
  const totalRounds = sortedRoundNums.length

  const endTickByRound = new Map<number, number>()
  for (const e of demo.roundEnds) {
    if (e.roundNumber != null && e.tick != null) endTickByRound.set(e.roundNumber, e.tick)
  }
  for (const d of playDeaths) {
    const rn = d.roundNumber
    if (rn == null) continue
    endTickByRound.set(rn, Math.max(endTickByRound.get(rn) ?? 0, d.tick))
  }

  // Infer winner from who is still alive at round end. round_end events
  // don't reliably expose a winner field across game updates, so the alive
  // sample is the primary source; explicit event fields win when present.
  // Bomb events per round for replay markers.
  const bombByRound = new Map<number, { planted?: number; defused?: number; exploded?: number }>()
  for (const b of demo.bombEvents ?? []) {
    if (b.roundNumber == null) continue
    const e = bombByRound.get(b.roundNumber) ?? {}
    if (b.type === 'planted') e.planted = b.tick
    else if (b.type === 'defused') e.defused = b.tick
    else if (b.type === 'exploded') e.exploded = b.tick
    bombByRound.set(b.roundNumber, e)
  }

  const endEventByRound = new Map<number, Row>()
  for (const e of demo.roundEnds) {
    if (e.roundNumber != null) endEventByRound.set(e.roundNumber, e)
  }

  const rounds: RoundSummary[] = []
  let scoreT = 0 // team that started on T (initial team_number 2)
  let scoreCT = 0 // team that started on CT (initial team_number 3)
  const winnerByRound = new Map<number, TeamSide | null>()

  // Teams swap sides at halftime (and possibly in OT). Track which initial
  // team occupies each side per round using the alive-state samples, which
  // carry each player's current team_num.
  const initTeamBySteamid = new Map<string, number>()
  for (const p of demo.players) initTeamBySteamid.set(p.steamid, p.teamNumber)
  // initTeamNum -> current side team_num, carried forward until updated
  const sideByInitTeam = new Map<number, number>()
  for (const t of initTeamBySteamid.values()) {
    if ((t === T_NUM || t === CT_NUM) && !sideByInitTeam.has(t)) sideByInitTeam.set(t, t)
  }

  for (const rn of sortedRoundNums) {
    let winner: TeamSide | null = winnerFromRoundEnd(endEventByRound.get(rn))
    const aliveRows = demo.aliveAtRoundEnd.get(rn) ?? []
    const aliveT = aliveRows.some((r) => sideOf(r.teamNum) === 'T' && r.isAlive)
    const aliveCT = aliveRows.some((r) => sideOf(r.teamNum) === 'CT' && r.isAlive)
    if (winner == null) {
      if (aliveT && !aliveCT) winner = 'T'
      else if (aliveCT && !aliveT) winner = 'CT'
    }
    winnerByRound.set(rn, winner)

    // Refresh side mapping from this round's alive sample.
    for (const r of aliveRows) {
      const init = initTeamBySteamid.get(r.steamid)
      if (init != null && (r.teamNum === T_NUM || r.teamNum === CT_NUM)) {
        sideByInitTeam.set(init, r.teamNum)
      }
    }

    // Which initial team won? The winner side's team_num maps back to an
    // initial team via sideByInitTeam (invert the map).
    let winnerTeam: 'A' | 'B' | null = null
    if (winner != null) {
      const winnerSideNum = winner === 'T' ? T_NUM : CT_NUM
      for (const [init, side] of sideByInitTeam) {
        if (side === winnerSideNum && (init === T_NUM || init === CT_NUM)) {
          winnerTeam = init === T_NUM ? 'A' : 'B'
        }
      }
    }
    if (winnerTeam === 'A') scoreT++
    else if (winnerTeam === 'B') scoreCT++

    const bomb = bombByRound.get(rn)
    const positions = demo.positions?.get(rn)
    rounds.push({
      roundNumber: rn,
      winner,
      winnerTeam,
      endTick: endTickByRound.get(rn) ?? demo.aliveAtRoundEnd.get(rn)?.[0]?.tick ?? 0,
      tScoreAfter: scoreT,
      ctScoreAfter: scoreCT,
      bombPlantedTick: bomb?.planted,
      bombDefusedTick: bomb?.defused,
      bombExplodedTick: bomb?.exploded,
      positions: positions?.map(compactSample),
    })
  }

  // ---- kills ------------------------------------------------------------
  const kills: KillRecord[] = playDeaths.map((d) => ({
    roundNumber: d.roundNumber ?? 0,
    tick: d.tick,
    attackerSteamid: d.attackerSteamid,
    attackerName: d.attackerName,
    victimSteamid: d.victimSteamid,
    victimName: d.victimName,
    weapon: d.weapon,
    headshot: d.headshot,
    isTeamkill:
      d.attackerSteamid != null &&
      d.victimSteamid != null &&
      d.attackerSteamid === d.victimSteamid
        ? false
        : d.attackerTeamNum != null && d.victimTeamNum != null && d.attackerTeamNum === d.victimTeamNum,
    isWorldKill: d.attackerSteamid == null || d.attackerSteamid === d.victimSteamid,
    attackerX: d.attackerX,
    attackerY: d.attackerY,
    attackerZ: d.attackerZ,
    victimX: d.victimX,
    victimY: d.victimY,
    victimZ: d.victimZ,
    noscope: d.noscope,
    thrusmoke: d.thrusmoke,
    penetration: d.penetration,
    revenge: d.revenge,
    dominated: d.dominated,
  }))

  // ---- damage -----------------------------------------------------------
  // `dmg_health` includes overkill (an AWP headshot reports ~400+ even though
  // players have 100 HP). Stats sites count EFFECTIVE damage: capped at the
  // victim's health before the hit. We track each victim's HP per round —
  // it starts at 100 and only decreases (no healing in CS2).
  const sortedHurts = [...playHurts].sort((a, b) => a.tick - b.tick)
  const damage: DamageRecord[] = []
  const effectiveByIndex: number[] = []
  const hpBefore = new Map<string, number>()
  sortedHurts.forEach((h, i) => {
    const key = `${h.victimSteamid ?? '?'}|${h.roundNumber ?? 0}`
    const before = hpBefore.get(key) ?? 100
    const raw = num(h.damage)
    const effective = Math.min(raw, before)
    hpBefore.set(key, Math.max(0, before - effective))
    effectiveByIndex[i] = effective
    damage.push({
      roundNumber: h.roundNumber ?? undefined,
      tick: h.tick,
      attackerSteamid: h.attackerSteamid,
      victimSteamid: h.victimSteamid,
      damage: effective,
      hitgroup: h.hitgroup,
      weapon: h.weapon,
    })
  })

  // ---- per-player stats --------------------------------------------------
  const stats = new Map<string, PlayerMatchStats>()
  const ensure = (steamid: string, name?: string) => {
    let s = stats.get(steamid)
    if (!s) {
      const info = demo.players.find((p) => p.steamid === steamid)
      s = {
        steamid,
        name: name ?? info?.name ?? steamid,
        side: sideOf(info?.teamNumber) ?? 'T',
        kills: 0,
        deaths: 0,
        kd: 0,
        adr: 0,
        headshotPercent: 0,
        openingDuelsWon: 0,
        openingDuelsLost: 0,
        openingDuelWinPercent: 0,
        killsPerRound: 0,
        clutches: 0,
        clutchLost: 0,
        grenadesThrown: 0,
        assists: 0,
        flashAssists: 0,
        kastPercent: 0,
        rating: 0,
        multiKills2: 0,
        multiKills3: 0,
        multiKills4: 0,
        aces: 0,
        utilityDamage: 0,
        mvps: 0,
        roundsPlayed: totalRounds,
      }
      stats.set(steamid, s)
    }
    return s
  }

  for (const p of demo.players) ensure(p.steamid, p.name)

  for (const k of kills) {
    if (k.victimSteamid) {
      const v = ensure(k.victimSteamid, k.victimName)
      v.deaths++
    }
    if (k.attackerSteamid && !k.isWorldKill) {
      const a = ensure(k.attackerSteamid, k.attackerName)
      a.kills++
    }
  }

  // ADR: total EFFECTIVE damage dealt / rounds played. Skip friendly fire —
  // damage to teammates doesn't count toward ADR on stats sites.
  const damageByPlayer = new Map<string, number>()
  sortedHurts.forEach((h, i) => {
    if (!h.attackerSteamid || h.attackerSteamid === h.victimSteamid) return
    if (h.attackerTeamNum != null && h.victimTeamNum != null && h.attackerTeamNum === h.victimTeamNum) {
      return
    }
    damageByPlayer.set(
      h.attackerSteamid,
      (damageByPlayer.get(h.attackerSteamid) ?? 0) + effectiveByIndex[i],
    )
  })
  for (const [sid, dmg] of damageByPlayer) {
    const s = ensure(sid)
    s.adr = totalRounds > 0 ? dmg / totalRounds : 0
  }

  // Headshot %: headshot kills / total kills
  const hsByPlayer = new Map<string, { hs: number; total: number }>()
  for (const k of kills) {
    if (!k.attackerSteamid || k.isWorldKill) continue
    const e = hsByPlayer.get(k.attackerSteamid) ?? { hs: 0, total: 0 }
    e.total++
    if (k.headshot) e.hs++
    hsByPlayer.set(k.attackerSteamid, e)
  }
  for (const [sid, e] of hsByPlayer) {
    const s = ensure(sid)
    s.headshotPercent = e.total > 0 ? (e.hs / e.total) * 100 : 0
  }

  // Opening duels: first enemy-vs-enemy death of each round.
  const deathsByRound = new Map<number, Row[]>()
  for (const d of playDeaths) {
    const rn = d.roundNumber
    if (rn == null) continue
    const arr = deathsByRound.get(rn) ?? []
    arr.push(d)
    deathsByRound.set(rn, arr)
  }
  for (const [, roundDeaths] of deathsByRound) {
    roundDeaths.sort((a, b) => a.tick - b.tick)
    for (const d of roundDeaths) {
      const atk = d.attackerSteamid
      const vic = d.victimSteamid
      if (!atk || !vic || atk === vic) continue
      // If both teams are known and equal, this is a teamkill — not a duel.
      if (d.attackerTeamNum != null && d.victimTeamNum != null && d.attackerTeamNum === d.victimTeamNum) {
        continue
      }
      ensure(atk, d.attackerName).openingDuelsWon++
      ensure(vic, d.victimName).openingDuelsLost++
      break // only the first duel of the round counts
    }
  }
  for (const s of stats.values()) {
    const total = s.openingDuelsWon + s.openingDuelsLost
    s.openingDuelWinPercent = total > 0 ? (s.openingDuelsWon / total) * 100 : 0
    s.killsPerRound = totalRounds > 0 ? s.kills / totalRounds : 0
  }

  // Clutches: at round end exactly one player of the winning side is alive.
  for (const [rn, winner] of winnerByRound) {
    if (!winner) continue
    const winnerTeamNum = winner === 'T' ? T_NUM : CT_NUM
    const aliveWinners = (demo.aliveAtRoundEnd.get(rn) ?? []).filter(
      (r) => r.teamNum === winnerTeamNum && r.isAlive,
    )
    if (aliveWinners.length === 1) {
      const sid = aliveWinners[0].steamid
      ensure(sid).clutches++
    }
  }

  // Grenades thrown (deduplicated entity count)
  for (const g of demo.grenadeThrows) {
    if (g.steamid) ensure(g.steamid, g.name).grenadesThrown++
  }

  // MVPs sampled at round end (best effort; last sample wins)
  for (const rows of demo.aliveAtRoundEnd.values()) {
    for (const r of rows) {
      if (r.mvps != null && r.steamid) {
        const s = ensure(String(r.steamid))
        s.mvps = Math.max(s.mvps, num(r.mvps))
      }
    }
  }

  // ---- assists (native game credit on player_death) ----------------------
  // The demo records assister_steamid/assister_team_num on kills. We only
  // count ENEMY assists (assister on a different team than the victim) —
  // same convention as damage/ADR.
  const kastRounds = new Map<string, Set<number>>() // steamid -> qualifying rounds
  const kastAdd = (sid: string | undefined, rn: number | undefined) => {
    if (!sid || rn == null || rn <= 0) return
    const set = kastRounds.get(sid) ?? new Set<number>()
    set.add(rn)
    kastRounds.set(sid, set)
  }

  for (const d of playDeaths) {
    const vic = d.victimSteamid
    const atk = d.attackerSteamid
    if (atk && atk !== vic) {
      // enemy kill (teamkills excluded via team numbers when known)
      const isTK =
        d.attackerTeamNum != null && d.victimTeamNum != null && d.attackerTeamNum === d.victimTeamNum
      if (!isTK) kastAdd(atk, d.roundNumber)
    }
    const assister = d.assisterSteamid
    if (
      assister &&
      vic &&
      assister !== vic &&
      d.assisterTeamNum != null &&
      d.victimTeamNum != null &&
      d.assisterTeamNum !== d.victimTeamNum
    ) {
      const s = ensure(assister, d.assisterName)
      s.assists++
      if (d.assistedFlash) s.flashAssists++
      kastAdd(assister, d.roundNumber)
    }
  }

  // ---- KAST: survive + traded --------------------------------------------
  // Team membership per round comes from the alive-at-round-end samples
  // (team_num is the CURRENT side, which swaps at halftime/OT).
  const teamByRound = new Map<number, Map<string, number>>()
  for (const [rn, rows] of demo.aliveAtRoundEnd) {
    const m = new Map<string, number>()
    for (const r of rows) if (r.teamNum != null) m.set(r.steamid, r.teamNum)
    teamByRound.set(rn, m)
  }

  // index kills by (round, victim) for the trade lookup
  const killsByVictim = new Map<string, { tick: number; attackerSteamid?: string }[]>()
  for (const k of kills) {
    if (!k.victimSteamid || !k.attackerSteamid || k.isWorldKill) continue
    const key = `${k.roundNumber}|${k.victimSteamid}`
    const arr = killsByVictim.get(key) ?? []
    arr.push({ tick: k.tick, attackerSteamid: k.attackerSteamid })
    killsByVictim.set(key, arr)
  }

  const TRADE_WINDOW_TICKS = 5 * 64 // 5 seconds at 64 tick
  for (const d of playDeaths) {
    const vic = d.victimSteamid
    const atk = d.attackerSteamid
    const rn = d.roundNumber
    if (!vic || !atk || rn == null) continue
    if (d.attackerTeamNum != null && d.victimTeamNum != null && d.attackerTeamNum === d.victimTeamNum) {
      continue // teamkill — not a trade situation
    }
    // Traded: a teammate kills YOUR killer within 5s after your death.
    const candidates = killsByVictim.get(`${rn}|${atk}`) ?? []
    const teams = teamByRound.get(rn)
    const traded = candidates.some((k) => {
      if (k.tick < d.tick || k.tick > d.tick + TRADE_WINDOW_TICKS) return false
      if (!teams || !k.attackerSteamid) return true // no team info — assume enemy
      return teams.get(k.attackerSteamid) === d.victimTeamNum
    })
    if (traded) kastAdd(vic, rn)
  }

  // Survived: alive at round end.
  for (const [rn, rows] of demo.aliveAtRoundEnd) {
    for (const r of rows) {
      if (r.isAlive) kastAdd(r.steamid, rn)
    }
  }

  for (const s of stats.values()) {
    const q = kastRounds.get(s.steamid)?.size ?? 0
    s.kastPercent = totalRounds > 0 ? (q / totalRounds) * 100 : 0
  }

  // ---- multikills: exactly 2/3/4 kills or an ace (5) in one round ---------
  const killsPerRoundByPlayer = new Map<string, number>()
  for (const k of kills) {
    if (!k.attackerSteamid || k.isWorldKill || k.roundNumber == null) continue
    const key = `${k.attackerSteamid}|${k.roundNumber}`
    killsPerRoundByPlayer.set(key, (killsPerRoundByPlayer.get(key) ?? 0) + 1)
  }
  for (const [key, n] of killsPerRoundByPlayer) {
    const sid = key.slice(0, key.lastIndexOf('|'))
    const s = ensure(sid)
    if (n === 2) s.multiKills2++
    else if (n === 3) s.multiKills3++
    else if (n === 4) s.multiKills4++
    else if (n >= 5) s.aces++
  }

  // ---- clutch lost --------------------------------------------------------
  // The LAST death of the losing team in a round was the last player alive —
  // if the losing team had no survivors at round end, that death was a
  // failed clutch attempt. (Approximation: we only sample alive state at
  // round end, not mid-round.)
  const lastDeathByRoundTeam = new Map<string, Row>()
  for (const d of playDeaths) {
    if (d.roundNumber == null || d.victimSteamid == null || d.victimTeamNum == null) continue
    const key = `${d.roundNumber}|${d.victimTeamNum}`
    const prev = lastDeathByRoundTeam.get(key)
    if (!prev || d.tick > (prev.tick ?? 0)) lastDeathByRoundTeam.set(key, d)
  }
  for (const [rn, winner] of winnerByRound) {
    if (!winner) continue
    const losingTeamNum = winner === 'T' ? CT_NUM : T_NUM
    const d = lastDeathByRoundTeam.get(`${rn}|${losingTeamNum}`)
    if (!d?.victimSteamid) continue
    const loserAlive = (demo.aliveAtRoundEnd.get(rn) ?? []).filter(
      (r) => r.teamNum === losingTeamNum && r.isAlive,
    )
    if (loserAlive.length === 0) ensure(d.victimSteamid, d.victimName).clutchLost++
  }

  // ---- utility damage ------------------------------------------------------
  // Effective (HP-capped) damage dealt with grenades, enemy only.
  const NADE_WEAPONS = new Set([
    'hegrenade', 'flashbang', 'smokegrenade', 'molotov', 'incgrenade', 'decoy',
    'weapon_hegrenade', 'weapon_flashbang', 'weapon_smokegrenade',
    'weapon_molotov', 'weapon_incgrenade', 'weapon_decoy',
  ])
  sortedHurts.forEach((h, i) => {
    if (!h.attackerSteamid || h.attackerSteamid === h.victimSteamid) return
    if (h.attackerTeamNum != null && h.victimTeamNum != null && h.attackerTeamNum === h.victimTeamNum) {
      return
    }
    const w = String(h.weapon ?? '').toLowerCase()
    if (!NADE_WEAPONS.has(w)) return
    const s = ensure(h.attackerSteamid)
    s.utilityDamage += effectiveByIndex[i]
  })

  // ---- rating ---------------------------------------------------------------
  // Community reverse-engineered approximation of HLTV Rating 2.0 — the
  // official formula is confidential (see SPEC.md). Inputs are per-round
  // rates over rounds played.
  for (const s of stats.values()) {
    const rp = s.roundsPlayed > 0 ? s.roundsPlayed : 1
    const kpr = s.kills / rp
    const dpr = s.deaths / rp
    const apr = s.assists / rp
    const impact = 2.13 * kpr + 0.42 * apr - 0.41
    const raw =
      0.0073 * s.kastPercent +
      0.3591 * kpr -
      0.5329 * dpr +
      0.2372 * impact +
      0.0032 * s.adr +
      0.1587
    s.rating = Math.max(0, Math.round(raw * 100) / 100)
  }

  const players = [...stats.values()]
    .map((s) => ({
      ...s,
      kd: s.deaths > 0 ? s.kills / s.deaths : s.kills,
      adr: Math.round(s.adr * 10) / 10,
      headshotPercent: Math.round(s.headshotPercent * 10) / 10,
      openingDuelWinPercent: Math.round(s.openingDuelWinPercent * 10) / 10,
      killsPerRound: Math.round(s.killsPerRound * 100) / 100,
      kastPercent: Math.round(s.kastPercent * 10) / 10,
      utilityDamage: Math.round(s.utilityDamage * 10) / 10,
    }))
    .sort((a, b) => b.kills - a.kills)

  const header = demo.header ?? {}
  return {
    mapName: header.map_name ?? 'unknown',
    serverName: header.server_name,
    totalRounds,
    scoreT,
    scoreCT,
    rounds,
    kills,
    damage,
    players,
    nadePaths: demo.nadePaths,
  }
}
