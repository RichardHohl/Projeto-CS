import { getServiceClient } from './client.js'
import { saveReplayFile } from '../replay/store.js'
import type { MatchAnalysis } from '../stats/types.js'

/**
 * Persist a parsed match: match row, players, per-player stats, rounds,
 * kills and damage events. Uses the service role key (server-side only —
 * never expose it to the frontend).
 */
export async function saveMatch(
  match: MatchAnalysis,
  demoPath: string,
  userId?: string,
): Promise<string> {
  const supabase = getServiceClient()

  const { data: matchRow, error: matchErr } = await supabase
    .from('matches')
    .insert({
      user_id: userId ?? null,
      map_name: match.mapName,
      server_name: match.serverName ?? null,
      total_rounds: match.totalRounds,
      score_t: match.scoreT,
      score_ct: match.scoreCT,
      demo_filename: demoPath.split('/').pop() ?? demoPath,
    })
    .select('id')
    .single()
  if (matchErr) throw new Error(`insert matches: ${matchErr.message}`)
  const matchId: string = matchRow.id

  // Position samples are too big for Postgres (~6-12 MB/match of JSONB) —
  // they go to Supabase Storage as one gzipped file per match. Postgres
  // keeps only stats/metadata. Failure here fails the job: a match
  // without replay data is not what the user paid attention for.
  const replayPath = await saveReplayFile(match, matchId, userId)
  if (replayPath) {
    const { error: rpErr } = await supabase
      .from('matches')
      .update({ replay_path: replayPath })
      .eq('id', matchId)
    if (rpErr) throw new Error(`update matches.replay_path: ${rpErr.message}`)
  }

  const { error: playersErr } = await supabase.from('players').upsert(
    match.players.map((p) => ({
      steamid64: p.steamid,
      name: p.name,
    })),
    { onConflict: 'steamid64' },
  )
  if (playersErr) throw new Error(`upsert players: ${playersErr.message}`)

  const { error: mpErr } = await supabase.from('match_players').insert(
    match.players.map((p) => ({
      match_id: matchId,
      steamid64: p.steamid,
      side: p.side,
      kills: p.kills,
      deaths: p.deaths,
      kd: p.kd,
      adr: p.adr,
      headshot_percent: p.headshotPercent,
      opening_duels_won: p.openingDuelsWon,
      opening_duels_lost: p.openingDuelsLost,
      opening_duel_win_percent: p.openingDuelWinPercent,
      kills_per_round: p.killsPerRound,
      clutches: p.clutches,
      clutch_lost: p.clutchLost,
      grenades_thrown: p.grenadesThrown,
      assists: p.assists,
      flash_assists: p.flashAssists,
      kast_percent: p.kastPercent,
      rating: p.rating,
      multi_kills_2: p.multiKills2,
      multi_kills_3: p.multiKills3,
      multi_kills_4: p.multiKills4,
      aces: p.aces,
      utility_damage: p.utilityDamage,
      mvps: p.mvps,
      rounds_played: p.roundsPlayed,
    })),
  )
  if (mpErr) throw new Error(`insert match_players: ${mpErr.message}`)

  const { error: roundsErr } = await supabase.from('rounds').insert(
    match.rounds.map((r) => ({
      match_id: matchId,
      round_number: r.roundNumber,
      winner: r.winner,
      winner_team: r.winnerTeam,
      end_tick: r.endTick,
      t_score_after: r.tScoreAfter,
      ct_score_after: r.ctScoreAfter,
      bomb_planted_tick: r.bombPlantedTick ?? null,
      bomb_defused_tick: r.bombDefusedTick ?? null,
      bomb_exploded_tick: r.bombExplodedTick ?? null,
      positions: null, // replay positions live in Storage (see replay_path)
    })),
  )
  if (roundsErr) throw new Error(`insert rounds: ${roundsErr.message}`)

  const { error: killsErr } = await supabase.from('kills').insert(
    match.kills.map((k) => ({
      match_id: matchId,
      round_number: k.roundNumber,
      tick: k.tick,
      attacker_steamid: k.attackerSteamid ?? null,
      attacker_name: k.attackerName ?? null,
      victim_steamid: k.victimSteamid ?? null,
      victim_name: k.victimName ?? null,
      weapon: k.weapon ?? null,
      headshot: k.headshot,
      is_teamkill: k.isTeamkill,
      is_world_kill: k.isWorldKill,
      attacker_x: k.attackerX ?? null,
      attacker_y: k.attackerY ?? null,
      attacker_z: k.attackerZ ?? null,
      victim_x: k.victimX ?? null,
      victim_y: k.victimY ?? null,
      victim_z: k.victimZ ?? null,
      noscope: k.noscope,
      thrusmoke: k.thrusmoke,
      penetration: k.penetration,
      revenge: k.revenge,
      dominated: k.dominated,
    })),
  )
  if (killsErr) throw new Error(`insert kills: ${killsErr.message}`)

  if (match.damage.length > 0) {
    const { error: dmgErr } = await supabase.from('damage_events').insert(
      match.damage.map((h) => ({
        match_id: matchId,
        round_number: h.roundNumber ?? null,
        tick: h.tick,
        attacker_steamid: h.attackerSteamid ?? null,
        victim_steamid: h.victimSteamid ?? null,
        damage: h.damage,
        hitgroup: h.hitgroup ?? null,
        weapon: h.weapon ?? null,
      })),
    )
    if (dmgErr) throw new Error(`insert damage_events: ${dmgErr.message}`)
  }

  return matchId
}
