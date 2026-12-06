import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

interface Match {
  id: string
  map_name: string
  total_rounds: number
  score_t: number
  score_ct: number
  demo_filename: string | null
  created_at: string
}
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
  grenades_thrown: number
  mvps: number
  rounds_played: number
  players: { name: string } | null
}
interface Round {
  round_number: number
  winner: 'T' | 'CT' | null
  winner_team: 'A' | 'B' | null
  t_score_after: number | null
  ct_score_after: number | null
}
interface Kill {
  id: number
  round_number: number | null
  attacker_name: string | null
  victim_name: string | null
  weapon: string | null
  headshot: boolean
  is_teamkill: boolean
  is_world_kill: boolean
}

export default function MatchDetail() {
  const { id } = useParams<{ id: string }>()
  const [match, setMatch] = useState<Match | null>(null)
  const [players, setPlayers] = useState<MatchPlayer[]>([])
  const [rounds, setRounds] = useState<Round[]>([])
  const [kills, setKills] = useState<Kill[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!id) return
    Promise.all([
      supabase.from('matches').select('*').eq('id', id).single(),
      supabase.from('match_players').select('*, players(name)').eq('match_id', id),
      supabase.from('rounds').select('*').eq('match_id', id).order('round_number'),
      supabase.from('kills').select('*').eq('match_id', id).order('round_number').order('tick'),
    ]).then(([m, p, r, k]) => {
      setMatch(m.data as Match | null)
      setPlayers(((p.data ?? []) as MatchPlayer[]).sort((a, b) => b.kd - a.kd))
      setRounds((r.data ?? []) as Round[])
      setKills((k.data ?? []) as Kill[])
      setLoading(false)
    })
  }, [id])

  if (loading) return <div className="center muted">Carregando partida...</div>
  if (!match) return <div className="center muted">Partida não encontrada.</div>

  const killsByRound = new Map<number, Kill[]>()
  for (const k of kills) {
    const rn = k.round_number ?? 0
    const arr = killsByRound.get(rn) ?? []
    arr.push(k)
    killsByRound.set(rn, arr)
  }

  return (
    <div className="page">
      <header className="topbar">
        <Link to="/matches">
          <strong>CS2 Demo Analyzer</strong>
        </Link>
        <nav>
          <Link to="/">Upload</Link>
          <Link to="/matches">Partidas</Link>
        </nav>
      </header>

      <h1>
        {match.map_name}{' '}
        <span className="muted">
          {match.score_t} – {match.score_ct} ({match.total_rounds} rounds)
        </span>
      </h1>
      <p className="muted small">{match.demo_filename}</p>

      <h2>Scoreboard</h2>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Jogador</th>
              <th>Time</th>
              <th>K</th>
              <th>D</th>
              <th>K/D</th>
              <th>ADR</th>
              <th>HS%</th>
              <th>Opening</th>
              <th>OD%</th>
              <th>K/R</th>
              <th>Clutch</th>
              <th>Nades</th>
              <th>MVPs</th>
            </tr>
          </thead>
          <tbody>
            {players.map((p) => (
              <tr key={p.steamid64}>
                <td>
                  <Link to={`/matches/${id}/player/${p.steamid64}`}>
                    {p.players?.name ?? p.steamid64}
                  </Link>
                </td>
                <td>{p.side ?? '—'}</td>
                <td>{p.kills}</td>
                <td>{p.deaths}</td>
                <td>{p.kd.toFixed(2)}</td>
                <td>{Number(p.adr).toFixed(1)}</td>
                <td>{Number(p.headshot_percent).toFixed(1)}</td>
                <td>
                  {p.opening_duels_won}/{p.opening_duels_lost}
                </td>
                <td>{Number(p.opening_duel_win_percent).toFixed(1)}</td>
                <td>{Number(p.kills_per_round).toFixed(2)}</td>
                <td>{p.clutches}</td>
                <td>{p.grenades_thrown}</td>
                <td>{p.mvps}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Rounds</h2>
      <ul className="round-list">
        {rounds.map((r) => {
          const rk = killsByRound.get(r.round_number) ?? []
          return (
            <li key={r.round_number} className="card">
              <div className="row">
                <strong>
                  Round {r.round_number}
                  {r.t_score_after != null && r.ct_score_after != null && (
                    <span className="muted">
                      {' '}
                      — {r.t_score_after} x {r.ct_score_after}
                    </span>
                  )}
                </strong>
                <span className="muted small">
                  venceu: {r.winner_team === 'A' ? 'Time A (início T)' : r.winner_team === 'B' ? 'Time B (início CT)' : r.winner ?? '—'}
                </span>
              </div>
              {rk.length > 0 && (
                <ul className="kill-list">
                  {rk.map((k) => (
                    <li key={k.id}>
                      {k.attacker_name ?? 'Mundo'}{' '}
                      <span className="muted">[{k.weapon ?? '?'}{k.headshot ? ' · HS' : ''}{k.is_teamkill ? ' · TK' : ''}]</span>{' '}
                      → {k.victim_name ?? '?'}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
