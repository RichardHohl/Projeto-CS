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
  clutches: number
  grenadesThrown: number
  mvps: number
  roundsPlayed: number
}

export interface RoundSummary {
  roundNumber: number
  winner: TeamSide | null
  endTick: number
  tScoreAfter: number
  ctScoreAfter: number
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
  scoreT: number
  scoreCT: number
  rounds: RoundSummary[]
  kills: KillRecord[]
  damage: DamageRecord[]
  players: PlayerMatchStats[]
}
