import type { CompactSample } from '../parser/positions.js'
import type { NadePath } from '../parser/nades.js'

export type TeamSide = 'T' | 'CT'

export interface KillRecord {
  roundNumber: number
  tick: number
  attackerSteamid?: string
  attackerName?: string
  victimSteamid?: string
  victimName?: string
  weapon?: string
  headshot: boolean
  isTeamkill: boolean
  isWorldKill: boolean // no attacker (world damage, suicide)
  attackerX?: number
  attackerY?: number
  attackerZ?: number
  victimX?: number
  victimY?: number
  victimZ?: number
  noscope: boolean
  thrusmoke: boolean
  penetration: boolean
  revenge: boolean
  dominated: boolean
}

export interface PlayerMatchStats {
  steamid: string
  name: string
  side: TeamSide // side at match start (players may switch at halftime)
  kills: number
  deaths: number
  kd: number
  adr: number // average damage per round
  headshotPercent: number // 0-100
  openingDuelsWon: number
  openingDuelsLost: number
  openingDuelWinPercent: number // 0-100
  killsPerRound: number
  clutches: number // clutch WON: last alive of winning team at round end
  clutchLost: number // clutch LOST: last death of losing team (see compute.ts)
  grenadesThrown: number
  assists: number // native game credit: enemy damage that helped a kill
  flashAssists: number // subset of assists credited via flash damage
  kastPercent: number // % rounds with Kill/Assist/Survive/Traded
  rating: number // community reverse-engineered HLTV Rating 2.0 approximation
  multiKills2: number // rounds with exactly 2 kills
  multiKills3: number // rounds with exactly 3 kills
  multiKills4: number // rounds with exactly 4 kills
  aces: number // rounds with 5 kills
  utilityDamage: number // effective damage dealt with grenades
  mvps: number
  roundsPlayed: number
}

export interface RoundSummary {
  roundNumber: number
  winner: TeamSide | null // winning SIDE that round ('T'/'CT')
  winnerTeam: 'A' | 'B' | null // 'A' = team that started on T, 'B' = started on CT
  endTick: number
  tScoreAfter: number // score of team A (started T) after this round
  ctScoreAfter: number // score of team B (started CT)
  bombPlantedTick?: number // tick of bomb_planted in this round
  bombDefusedTick?: number // tick of bomb_defused in this round
  bombExplodedTick?: number
  positions?: CompactSample[] // ~4 samples/sec per player (replay 2D)
}

export interface DamageRecord {
  roundNumber?: number
  tick: number
  attackerSteamid?: string
  victimSteamid?: string
  damage: number
  hitgroup?: string
  weapon?: string
}

export interface MatchAnalysis {
  mapName: string
  serverName?: string
  totalRounds: number
  // Wins by TEAM OF RECORD: scoreT = team that started the match on T
  // (initial team_number 2), scoreCT = team that started on CT (3).
  // Sides swap at halftime and possibly in overtime, so this is NOT the
  // same as counting 'T'/'CT' round winners.
  scoreT: number
  scoreCT: number
  rounds: RoundSummary[]
  kills: KillRecord[]
  damage: DamageRecord[]
  players: PlayerMatchStats[]
  /** grenade trajectories per round — replay file only, not persisted to DB */
  nadePaths?: Map<number, NadePath[]>
}
