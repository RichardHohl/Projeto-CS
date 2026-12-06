export type RoundOutcome = 'elimination' | 'exploded' | 'defused'

export interface RoundBombTicks {
  bomb_exploded_tick?: number | null
  bomb_defused_tick?: number | null
}

export function roundOutcome(r: RoundBombTicks): RoundOutcome {
  if (r.bomb_exploded_tick != null) return 'exploded'
  if (r.bomb_defused_tick != null) return 'defused'
  return 'elimination'
}

export const OUTCOME_ICON: Record<RoundOutcome, string> = {
  elimination: '☠',
  exploded: '💥',
  defused: '🛡',
}

export const OUTCOME_LABEL: Record<RoundOutcome, string> = {
  elimination: 'Eliminação',
  exploded: 'Bomba explodiu',
  defused: 'Bomba desarmada',
}
