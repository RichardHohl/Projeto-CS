import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { WeaponIcon, HsIcon } from '../components/WeaponIcon'
import { roundOutcome, OUTCOME_ICON, OUTCOME_LABEL } from '../lib/roundOutcome'

interface Match {
  id: string
  map_name: string
  total_rounds: number
  score_t: number
  score_ct: number
  demo_filename: string | null
  replay_path: string | null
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
interface Round {
  round_number: number
  winner: 'T' | 'CT' | null
  winner_team: 'A' | 'B' | null
  t_score_after: number | null
  ct_score_after: number | null
  bomb_exploded_tick: number | null
  bomb_defused_tick: number | null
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
  const [sortKey, setSortKey] = useState<keyof MatchPlayer>('kd')
  const [sortDir, setSortDir] = useState<1 | -1>(-1)
  const [deleting, setDeleting] = useState(false)
  const navigate = useNavigate()

  const deleteMatch = async () => {
    if (!id || deleting) return
    if (!window.confirm('Excluir esta partida e todos os dados dela (scoreboard, rounds, replay)? Essa ação não pode ser desfeita.')) return
    setDeleting(true)
    // remove the replay file from Storage first (owner delete policy),
    // then the match row (cascades rounds/kills/etc.)
    if (match?.replay_path) {
      await supabase.storage.from('replays').remove([match.replay_path])
    }
    const { error } = await supabase.from('matches').delete().eq('id', id)
    if (error) {
      window.alert(`Erro ao excluir: ${error.message}`)
      setDeleting(false)
      return
    }
    navigate('/matches')
  }

  useEffect(() => {
    if (!id) return
    Promise.all([
      supabase.from('matches').select('*').eq('id', id).single(),
      supabase.from('match_players').select('*, players(name)').eq('match_id', id),
      supabase.from('rounds').select('*').eq('match_id', id).order('round_number'),
      supabase.from('kills').select('*').eq('match_id', id).order('round_number').order('tick'),
    ]).then(([m, p, r, k]) => {
      setMatch(m.data as Match | null)
      setPlayers((p.data ?? []) as MatchPlayer[])
      setRounds((r.data ?? []) as Round[])
      setKills((k.data ?? []) as Kill[])
      setLoading(false)
    })
  }, [id])

  const sortedPlayers = useMemo(() => {
    const val = (p: MatchPlayer): number | string => {
      const rel = Array.isArray(p.players) ? p.players[0] : p.players
      if (sortKey === 'players') return rel?.name ?? p.steamid64
      const v = p[sortKey]
      return typeof v === 'number' ? v : String(v ?? '')
    }
    return [...players].sort((a, b) => {
      const va = val(a)
      const vb = val(b)
      const cmp = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb))
      return cmp * sortDir
    })
  }, [players, sortKey, sortDir])

  if (loading) return <div className="center muted">Carregando partida...</div>
  if (!match) return <div className="center muted">Partida não encontrada.</div>

  const toggleSort = (key: keyof MatchPlayer) => {
    if (key === sortKey) setSortDir((d) => (d === 1 ? -1 : 1))
    else {
      setSortKey(key)
      setSortDir(-1)
    }
  }

  const killsByRound = new Map<number, Kill[]>()
  for (const k of kills) {
    const rn = k.round_number ?? 0
    const arr = killsByRound.get(rn) ?? []
    arr.push(k)
    killsByRound.set(rn, arr)
  }

  // side = side the team STARTED on; teams swap at halftime/OT.
  // Time A = started on T (score_t), Time B = started on CT (score_ct).
  const teamA = sortedPlayers.filter((p) => p.side === 'T')
  const teamB = sortedPlayers.filter((p) => p.side === 'CT')

  const scoreTable = (rows: MatchPlayer[]) => (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <Th k="players" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="Jogador" />
            <Th k="kills" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="K" />
            <Th k="deaths" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="D" />
            <Th k="assists" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="A" />
            <Th k="flash_assists" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="FA" />
            <Th k="kd" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="K/D" />
            <Th k="adr" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="ADR" />
            <Th k="headshot_percent" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="HS%" />
            <Th k="opening_duel_win_percent" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="OD%" />
            <Th k="kast_percent" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="KAST" />
            <Th k="rating" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="Rating (aprox.)" tip="Rating 2.0 aproximado (fórmula comunitária) — não é o Rating 3.0 oficial do HLTV" />
            <Th k="multi_kills_2" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="2k/3k/4k/A" />
            <Th k="clutches" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="Clutch W/L" />
            <Th k="utility_damage" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="Util dmg" />
            <Th k="mvps" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} label="MVPs" />
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.steamid64}>
              <td>
                <Link to={`/matches/${id}/player/${p.steamid64}`}>
                  {(Array.isArray(p.players) ? p.players[0]?.name : p.players?.name) ?? p.steamid64}
                </Link>
              </td>
              <td>{p.kills}</td>
              <td>{p.deaths}</td>
              <td>{p.assists}</td>
              <td>{p.flash_assists}</td>
              <td>{Number(p.kd).toFixed(2)}</td>
              <td>{Number(p.adr).toFixed(1)}</td>
              <td>{Number(p.headshot_percent).toFixed(1)}</td>
              <td>{Number(p.opening_duel_win_percent).toFixed(1)}</td>
              <td>{Number(p.kast_percent).toFixed(1)}</td>
              <td>{Number(p.rating).toFixed(2)}</td>
              <td>
                {p.multi_kills_2}/{p.multi_kills_3}/{p.multi_kills_4}/{p.aces}
              </td>
              <td>
                {p.clutches}/{p.clutch_lost}
              </td>
              <td>{Number(p.utility_damage).toFixed(0)}</td>
              <td>{p.mvps}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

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
          Time A {match.score_t} – {match.score_ct} Time B
        </span>{' '}
        <Link className="badge processing" to={`/matches/${id}/replay`}>
          Replay 2D
        </Link>{' '}
        <button className="btn-danger" onClick={deleteMatch} disabled={deleting}>
          {deleting ? 'Excluindo...' : 'Excluir'}
        </button>
      </h1>
      <p className="muted small">
        {match.demo_filename} — Time A começou no lado T; os times trocam de lado no
        intervalo e no overtime (melhor de 13, 12 rounds por lado).
      </p>

      <h2>Scoreboard</h2>
      <p className="muted small">
        Rating = aproximação comunitária do HLTV Rating 2.0 (fórmula oficial é confidencial).
        Clique nos cabeçalhos para ordenar.
      </p>
      <h3>
        Time A <span className="muted">(começou no T) — {match.score_t}</span>
      </h3>
      {scoreTable(teamA)}
      <h3>
        Time B <span className="muted">(começou no CT) — {match.score_ct}</span>
      </h3>
      {scoreTable(teamB)}

      <h2>Rounds</h2>
      <ul className="round-list">
        {rounds.map((r) => {
          const rk = killsByRound.get(r.round_number) ?? []
          return (
            <li key={r.round_number} className={`card round-card won-${r.winner ?? 'none'}`}>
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
                  {OUTCOME_ICON[roundOutcome(r)]} {OUTCOME_LABEL[roundOutcome(r)]} — venceu: {r.winner ?? '—'}
                </span>
              </div>
              {rk.length > 0 && (
                <ul className="kill-list">
                  {rk.map((k) => (
                    <li key={k.id}>
                      {k.attacker_name ?? 'Mundo'}{' '}
                      <WeaponIcon weapon={k.weapon} size={15} /> {k.headshot && <HsIcon />}{k.is_teamkill ? ' TK' : ''}{' '}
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

function Th({
  k,
  label,
  tip,
  sortKey,
  sortDir,
  onSort,
}: {
  k: keyof MatchPlayer
  label: string
  tip?: string
  sortKey: keyof MatchPlayer
  sortDir: 1 | -1
  onSort: (k: keyof MatchPlayer) => void
}) {
  return (
    <th className="sortable" onClick={() => onSort(k)} title={tip}>
      {label}
      {sortKey === k ? (sortDir === -1 ? ' ↓' : ' ↑') : ''}
    </th>
  )
}
