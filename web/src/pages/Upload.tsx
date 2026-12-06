import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

interface Job {
  id: string
  filename: string
  status: 'pending' | 'processing' | 'done' | 'failed'
  error: string | null
  match_id: string | null
  progress: number
  stage: string
  created_at: string
}

const STATUS_LABEL: Record<Job['status'], string> = {
  pending: 'Na fila',
  processing: 'Processando',
  done: 'Concluído',
  failed: 'Falhou',
}

export default function Upload() {
  const { session } = useAuth()
  const [jobs, setJobs] = useState<Job[]>([])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  async function refresh() {
    const { data } = await supabase
      .from('jobs')
      .select('id, filename, status, error, match_id, progress, stage, created_at')
      .order('created_at', { ascending: false })
      .limit(20)
    setJobs((data ?? []) as Job[])
  }

  useEffect(() => {
    void refresh()
    // Poll while any job is still running.
    const t = setInterval(() => {
      setJobs((prev) => {
        if (prev.some((j) => j.status === 'pending' || j.status === 'processing')) void refresh()
        return prev
      })
    }, 3000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function onUpload(e: React.FormEvent) {
    e.preventDefault()
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setError(null)
    setUploading(true)

    const body = new FormData()
    body.append('demo', file)
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session?.access_token}` },
      body,
    })
    const data = await res.json().catch(() => ({}))
    setUploading(false)

    if (!res.ok) {
      setError(data.error ?? 'Falha no upload.')
      return
    }
    if (fileRef.current) fileRef.current.value = ''
    void refresh()
  }

  async function clearFinished() {
    if (!confirm('Remover todos os jobs concluídos e com falha? As partidas já analisadas não são afetadas.')) return
    await supabase.from('jobs').delete().in('status', ['done', 'failed'])
    void refresh()
  }

  async function logout() {
    await supabase.auth.signOut()
  }

  return (
    <div className="page">
      <header className="topbar">
        <strong>CS2 Demo Analyzer</strong>
        <nav>
          <Link to="/matches">Partidas</Link>
          <button className="link" onClick={logout}>
            Sair
          </button>
        </nav>
      </header>

      <h1>Enviar demo</h1>
      <form className="card" onSubmit={onUpload}>
        <p className="muted">
          Arquivo <code>.dem</code> do CS2 (máx. 300 MB). O processamento pode levar alguns
          minutos.
        </p>
        <input ref={fileRef} type="file" accept=".dem" required />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={uploading}>
          {uploading ? 'Enviando...' : 'Enviar e analisar'}
        </button>
      </form>

      <div className="jobs-head">
        <h2>Jobs recentes</h2>
        {jobs.some((j) => j.status === 'done' || j.status === 'failed') && (
          <button className="link" onClick={clearFinished}>
            Limpar concluídos/falhos
          </button>
        )}
      </div>
      {jobs.length === 0 && <p className="muted">Nenhum envio ainda.</p>}
      <ul className="job-list">
        {jobs.map((j) => (
          <li key={j.id} className="card row">
            <div>
              <strong>{j.filename}</strong>
              <div className="muted small">{new Date(j.created_at).toLocaleString('pt-BR')}</div>
              {(j.status === 'pending' || j.status === 'processing') && (
                <div className="progress">
                  <div className="progress-bar" style={{ width: `${j.progress ?? 0}%` }} />
                  <span className="muted small">
                    {j.progress ?? 0}% — {j.stage ?? ''}
                  </span>
                </div>
              )}
              {j.status === 'failed' && j.error && <div className="error small">{j.error}</div>}
            </div>
            <div className="row-end">
              <span className={`badge ${j.status}`}>{STATUS_LABEL[j.status]}</span>
              {j.status === 'done' && j.match_id && (
                <Link to={`/matches/${j.match_id}`}>Ver partida</Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
