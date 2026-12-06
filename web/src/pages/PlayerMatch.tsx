import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { WeaponIcon, HsIcon } from '../components/WeaponIcon'

interface MatchPlayer {
  steamid64: string
  side: 'T' | 'CT' | null
  kills: number
  deaths: number
  kd: number
  adr: number
  headshot_percent: number
  opening_duels_won: number
  opening_duels_lost: number
  opening_duel_win_percent: number
  kills_per_round: number
  clutches: number
  clutch_lost: number
  grenades_thrown: number
  assists: number
  flash_assists: number
  kast_percent: number
  rating: number
  multi_kills_2: number
  multi_kills_3: number
  multi_kills_4: number
  aces: number
  utility_damage: number
  mvps: number
  rounds_played: number
  players: { name: string }[] | { name: string } | null
}
interface Kill {
  id: number
  round_number: number | null
  tick: number | null
  attacker_name: string | null
  victim_name: string | null
  weapon: string | null
  headshot: boolean
  is_teamkill: boolean
}

export default function PlayerMatch() {
  const { id, steamid } = useParams<{ id: string; steamid: string }>()
  const [player, setPlayer] = useState<MatchPlayer | null>(null)
  const [kills, setKills] = useState<Kill[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!id || !steamid) return
    Promise.all([
      supabase
        .from('match_players')
        .select('*, players(name)')
        .eq('match_id', id)
        .eq('steamid64', steamid)
        .single(),
      supabase
        .from('kills')
        .select('id, round_number, tick, attacker_name, victim_name, weapon, headshot, is_teamkill')
        .eq('match_id', id)
        .eq('attacker_steamid', steamid)
        .order('round_number')
        .order('tick'),
    ]).then(([p, k]) => {
      setPlayer((p.data as MatchPlayer | null) ?? null)
      setKills((k.data ?? []) as Kill[])
      setLoading(false)
    })
  }, [id, steamid])

  if (loading) return <div className="center muted">Carregando...</div>
  if (!player) return <div className="center muted">Jogador não encontrado nesta partida.</div>

  const rel = Array.isArray(player.players) ? player.players[0] : player.players
  const name = rel?.name ?? player.steamid64

  return (
    <div className="page">
      <header className="topbar">
        <Link to={`/matches/${id}`}>
          <strong>← Voltar à partida</strong>
        </Link>
      </header>

      <h1>{name}</h1>
      <p className="muted small">
        {player.side === 'T' ? 'Time A (começou no T)' : player.side === 'CT' ? 'Time B (começou no CT)' : 'Time: —'}
      </p>

      <div className="stat-grid">
        <div className="card stat"><span className="stat-value">{player.kills}</span><span className="muted">Kills</span></div>
        <div className="card stat"><span className="stat-value">{player.deaths}</span><span className="muted">Deaths</span></div>
        <div className="card stat"><span className="stat-value">{player.kd.toFixed(2)}</span><span className="muted">K/D</span></div>
        <div className="card stat"><span className="stat-value">{Number(player.adr).toFixed(1)}</span><span className="muted">ADR</span></div>
        <div className="card stat"><span className="stat-value">{Number(player.headshot_percent).toFixed(1)}%</span><span className="muted">HS%</span></div>
        <div className="card stat"><span className="stat-value">{player.opening_duels_won}/{player.opening_duels_lost}</span><span className="muted">Opening duels</span></div>
        <div className="card stat"><span className="stat-value">{Number(player.opening_duel_win_percent).toFixed(1)}%</span><span className="muted">OD%</span></div>
        <div className="card stat"><span className="stat-value">{Number(player.kills_per_round).toFixed(2)}</span><span className="muted">Kills/round</span></div>
        <div className="card stat"><span className="stat-value">{player.assists}</span><span className="muted">Assists ({player.flash_assists} flash)</span></div>
        <div className="card stat"><span className="stat-value">{Number(player.kast_percent).toFixed(1)}%</span><span className="muted">KAST</span></div>
        <div className="card stat"><span className="stat-value">{Number(player.rating).toFixed(2)}</span><span className="muted">Rating*</span></div>
        <div className="card stat"><span className="stat-value">{player.multi_kills_2}/{player.multi_kills_3}/{player.multi_kills_4}/{player.aces}</span><span className="muted">2k/3k/4k/Ace</span></div>
        <div className="card stat"><span className="stat-value">{player.clutches}/{player.clutch_lost}</span><span className="muted">Clutch W/L</span></div>
        <div className="card stat"><span className="stat-value">{Number(player.utility_damage).toFixed(0)}</span><span className="muted">Dano de utilidade</span></div>
        <div className="card stat"><span className="stat-value">{player.clutches}</span><span className="muted">Clutches</span></div>
        <div className="card stat"><span className="stat-value">{player.grenades_thrown}</span><span className="muted">Granadas</span></div>
        <div className="card stat"><span className="stat-value">{player.mvps}</span><span className="muted">MVPs</span></div>
        <div className="card stat"><span className="stat-value">{player.rounds_played}</span><span className="muted">Rounds</span></div>
      </div>

      <h2>Abates ({kills.length})</h2>
      <ul className="kill-list">
        {kills.map((k) => (
          <li key={k.id}>
            <span className="muted">R{k.round_number ?? '?'} · </span>
            {name} <WeaponIcon weapon={k.weapon} size={15} /> {k.headshot && <HsIcon />}{k.is_teamkill ? ' TK' : ''} →{' '}
            {k.victim_name ?? '?'}
          </li>
        ))}
      </ul>
    </div>
  )
}
