import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'

interface MatchRow {
  id: string
  map_name: string
  total_rounds: number
  score_t: number
  score_ct: number
  demo_filename: string | null
  created_at: string
}

export default function Matches() {
  const [matches, setMatches] = useState<MatchRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase
      .from('matches')
      .select('id, map_name, total_rounds, score_t, score_ct, demo_filename, created_at')
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        setMatches((data ?? []) as MatchRow[])
        setLoading(false)
      })
  }, [])

  return (
    <div className="page">
      <header className="topbar">
        <Link to="/">
          <strong>CS2 Demo Analyzer</strong>
        </Link>
        <nav>
          <Link to="/">Upload</Link>
        </nav>
      </header>

      <h1>Minhas partidas</h1>
      {loading && <p className="muted">Carregando...</p>}
      {!loading && matches.length === 0 && (
        <p className="muted">
          Nenhuma partida ainda. <Link to="/">Envie uma demo</Link> para começar.
        </p>
      )}
      <table className="table">
        <thead>
          <tr>
            <th>Mapa</th>
            <th>Placar</th>
            <th>Rounds</th>
            <th>Demo</th>
            <th>Data</th>
          </tr>
        </thead>
        <tbody>
          {matches.map((m) => (
            <tr key={m.id}>
              <td>
                <Link to={`/matches/${m.id}`}>{m.map_name}</Link>
              </td>
              <td>
                {m.score_t} – {m.score_ct}
              </td>
              <td>{m.total_rounds}</td>
              <td className="muted">{m.demo_filename ?? '—'}</td>
              <td>{new Date(m.created_at).toLocaleString('pt-BR')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
