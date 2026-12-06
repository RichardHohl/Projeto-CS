import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { getMap, radarLevel, worldToMap, RADAR_SIZE } from '../maps'
import { buildFrame, groupByPlayer, type CompactSample } from '../replay/math'
import { WeaponIcon, HsIcon } from '../components/WeaponIcon'
import { roundOutcome, OUTCOME_ICON, OUTCOME_LABEL } from '../lib/roundOutcome'

interface Match {
  id: string
  map_name: string
  score_t: number
  score_ct: number
  total_rounds: number
  replay_path: string | null
}
interface ReplayFile {
  v: 1
  rounds: Record<string, CompactSample[]>
  nades?: Record<string, [number, string, string, [number, number, number][]][]>
}

type CompactNade = [number, string, string, [number, number, number][], number?]

/** Visual radius of a smoke cloud in world units (~cloud extent on radar). */
const SMOKE_RADIUS = 200
const FIRE_RADIUS = 150
/** Fallback effect durations in ticks when expireTick absent. */
const SMOKE_TICKS = 18 * 64
const FIRE_TICKS = 7 * 64
/** Nade trajectory trail stays visible this long after landing (8s). */
const NADE_TRAIL_TICKS = 8 * 64

const AREA_FX: Record<string, { radius: number; fill: string; stroke: string; pie: string; ticks: number }> = {
  smoke: { radius: SMOKE_RADIUS, fill: 'rgba(205,212,225,0.15)', stroke: 'rgba(215,222,235,0.55)', pie: 'rgba(255,217,77,0.28)', ticks: SMOKE_TICKS },
  fire: { radius: FIRE_RADIUS, fill: 'rgba(255,110,40,0.22)', stroke: 'rgba(255,140,60,0.6)', pie: 'rgba(255,190,80,0.35)', ticks: FIRE_TICKS },
}

const NADE_COLORS: Record<string, string> = {
  smoke: '#c8c8c8',
  flash: '#ffd94d',
  he: '#ff9944',
  fire: '#ff5544',
  decoy: '#bb77ff',
  other: '#999999',
}

/** Interpolated [x,y] of a nade at `tick`, or null if not flying. */
function nadePosAt(n: CompactNade, tick: number): [number, number] | null {
  const pts = n[3]
  if (tick < pts[0][0] || tick > pts[pts.length - 1][0]) return null
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, x0, y0] = pts[i]
    const [t1, x1, y1] = pts[i + 1]
    if (tick >= t0 && tick <= t1) {
      const f = t1 > t0 ? (tick - t0) / (t1 - t0) : 0
      return [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f]
    }
  }
  return [pts[pts.length - 1][1], pts[pts.length - 1][2]]
}
interface RoundRow {
  round_number: number
  winner: 'T' | 'CT' | null
  winner_team: 'A' | 'B' | null
  bomb_planted_tick: number | null
  bomb_defused_tick: number | null
  bomb_exploded_tick: number | null
  end_tick: number | null
}
interface RoundDetail extends RoundRow {
  positions: CompactSample[] | null
}
interface Kill {
  id: number
  round_number: number | null
  tick: number | null
  attacker_name: string | null
  attacker_steamid: string | null
  victim_name: string | null
  victim_steamid: string | null
  weapon: string | null
  headshot: boolean
  is_teamkill: boolean
}
interface MatchPlayer {
  steamid64: string
  side: 'T' | 'CT' | null
  players: { name: string }[] | { name: string } | null
}

const TICK_RATE = 64
const SPEED = 1
const FADE_TICKS = TICK_RATE * 4
const AIM_LEN = 300 // world units the aim line extends

export default function Replay() {
  const { id } = useParams<{ id: string }>()
  const [match, setMatch] = useState<Match | null>(null)
  const [rounds, setRounds] = useState<RoundRow[]>([])
  const [players, setPlayers] = useState<MatchPlayer[]>([])
  const [roundNum, setRoundNum] = useState(1)
  const [detail, setDetail] = useState<RoundDetail | null>(null)
  const [replayData, setReplayData] = useState<ReplayFile | null>(null)
  const [replayState, setReplayState] = useState<'none' | 'loading' | 'ready' | 'legacy'>('none')
  const [kills, setKills] = useState<Kill[]>([])
  const [loading, setLoading] = useState(true)

  const [playing, setPlaying] = useState(false)
  const [feedOpen, setFeedOpen] = useState(true)
  const [tick, setTick] = useState(0)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number>(0)
  const lastTsRef = useRef<number>(0)
  const tickRef = useRef(0)

  const mapCfg = match ? getMap(match.map_name) : null
  const nameOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of players) {
      const rel = Array.isArray(p.players) ? p.players[0] : p.players
      m.set(p.steamid64, rel?.name ?? p.steamid64.slice(-6))
    }
    return m
  }, [players])

  // initial load: match + rounds (no positions) + players + all kills
  useEffect(() => {
    if (!id) return
    Promise.all([
      supabase.from('matches').select('id, map_name, score_t, score_ct, total_rounds, replay_path').eq('id', id).single(),
      supabase.from('rounds').select('round_number, winner, winner_team, bomb_planted_tick, bomb_defused_tick, bomb_exploded_tick, end_tick').eq('match_id', id).order('round_number'),
      supabase.from('match_players').select('steamid64, side, players(name)').eq('match_id', id),
      supabase.from('kills').select('id, round_number, tick, attacker_name, attacker_steamid, victim_name, victim_steamid, weapon, headshot, is_teamkill').eq('match_id', id),
    ]).then(([m, r, p, k]) => {
      setMatch(m.data as Match | null)
      setRounds((r.data ?? []) as RoundRow[])
      setPlayers((p.data ?? []) as MatchPlayer[])
      setKills((k.data ?? []) as Kill[])
      setLoading(false)
    })
  }, [id])

  // load the compressed replay file from Storage once per match
  useEffect(() => {
    if (!match?.replay_path) {
      setReplayState('none')
      return
    }
    let cancelled = false
    setReplayState('loading')
    ;(async () => {
      try {
        const { data: signed, error } = await supabase.storage
          .from('replays')
          .createSignedUrl(match.replay_path!, 60 * 10)
        if (error || !signed?.signedUrl) throw new Error(error?.message ?? 'sem URL')
        const res = await fetch(signed.signedUrl)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const buf = await res.arrayBuffer()
        // gunzip via the browser's built-in DecompressionStream
        const ds = new DecompressionStream('gzip')
        const stream = new Blob([buf]).stream().pipeThrough(ds)
        const text = await new Response(stream).text()
        if (!cancelled) {
          setReplayData(JSON.parse(text) as ReplayFile)
          setReplayState('ready')
        }
      } catch (e) {
        console.error('replay load failed', e)
        if (!cancelled) setReplayState('none')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [match?.replay_path])

  // positions for the selected round: Storage file (new) or rounds.positions (legacy)
  useEffect(() => {
    if (!id || rounds.length === 0) return
    const r = rounds.find((x) => x.round_number === roundNum)
    if (!r) return
    setDetail(null)

    const applyPositions = (positions: CompactSample[] | null | undefined) => {
      const d: RoundDetail = { ...r, positions: positions ?? null }
      setDetail(d)
      const first = positions?.[0]?.[0]
      const startTick = first ?? Math.max(0, (r.end_tick ?? 0) - TICK_RATE * 60)
      tickRef.current = startTick
      setTick(startTick)
      setPlaying(false)
    }

    if (replayState === 'ready' && replayData) {
      applyPositions(replayData.rounds[String(roundNum)] ?? [])
      return
    }
    if (replayState === 'loading') return // wait for the file
    if (replayState === 'none' && match?.replay_path) return // load failed; nothing to show

    // legacy path: positions column still populated (matches saved before Phase 5)
    setReplayState('legacy')
    supabase
      .from('rounds')
      .select('positions')
      .eq('match_id', id)
      .eq('round_number', roundNum)
      .single()
      .then(({ data }) => {
        applyPositions((data as { positions?: CompactSample[] | null } | null)?.positions)
      })
  }, [id, roundNum, rounds, replayState, replayData, match?.replay_path])

  const roundKills = useMemo(
    () => kills.filter((k) => k.round_number === roundNum).sort((a, b) => (a.tick ?? 0) - (b.tick ?? 0)),
    [kills, roundNum],
  )

  const byPlayer = useMemo(
    () => (detail?.positions ? groupByPlayer(detail.positions) : new Map()),
    [detail],
  )

  // victim's team (2=T red, 3=CT blue) at the kill tick, from position samples
  const teamAtTick = (steamid: string | null, t: number): number => {
    if (!steamid) return 0
    const rows = byPlayer.get(steamid)
    if (!rows?.length) return 0
    let lo = 0, hi = rows.length - 1
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (rows[m].tick < t) lo = m + 1
      else hi = m
    }
    const cands = [rows[lo], rows[lo - 1]].filter(Boolean)
    cands.sort((a, b) => Math.abs(a.tick - t) - Math.abs(b.tick - t))
    return cands[0]?.teamNum ?? 0
  }

  const tickRange = useMemo(() => {
    if (!detail?.positions?.length) return { start: 0, end: 0 }
    let min = Infinity, max = -Infinity
    for (const c of detail.positions) {
      if (c[0] < min) min = c[0]
      if (c[0] > max) max = c[0]
    }
    return { start: min, end: max }
  }, [detail])

  // playback loop — advances tickRef by real elapsed time * speed * 64
  useEffect(() => {
    if (!playing || tickRange.end <= tickRange.start) return
    lastTsRef.current = performance.now()
    const step = (ts: number) => {
      const dt = (ts - lastTsRef.current) / 1000
      lastTsRef.current = ts
      tickRef.current = Math.min(tickRange.end, tickRef.current + dt * SPEED * TICK_RATE)
      setTick(tickRef.current)
      if (tickRef.current >= tickRange.end) {
        setPlaying(false)
        return
      }
      rafRef.current = requestAnimationFrame(step)
    }
    rafRef.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafRef.current)
  }, [playing, tickRange])

  // pick the dominant radar level for the round (multi-level maps like Nuke)
  const radarImg = useMemo(() => {
    if (!mapCfg) return ''
    if (!mapCfg.imageLower || !detail?.positions?.length) return mapCfg.image
    let lower = 0, upper = 0
    for (const c of detail.positions) {
      if (radarLevel(mapCfg, c[4]) === 'lower') lower++
      else upper++
    }
    return lower > upper ? mapCfg.imageLower : mapCfg.image
  }, [mapCfg, detail])

  // draw frame
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !mapCfg || !detail) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const img = new Image()
    img.src = radarImg
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      } else {
        ctx.fillStyle = '#14171d'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }

      // grenade trajectories: real-time trail (only the flown part) + live dot
      const nades = (replayData?.nades?.[String(roundNum)] ?? []) as CompactNade[]
      const nowTick = tickRef.current
      for (const n of nades) {
        const color = NADE_COLORS[n[2]] ?? NADE_COLORS.other
        const pts = n[3]
        const flying = nadePosAt(n, nowTick) != null
        const landed = nowTick > pts[pts.length - 1][0]
        const trailVisible =
          (flying || landed) && nowTick <= pts[pts.length - 1][0] + NADE_TRAIL_TICKS
        if (trailVisible) {
        // draw only the portion already flown
        ctx.strokeStyle = color
        ctx.globalAlpha = flying ? 0.55 : landed ? 0.18 : 0
        ctx.lineWidth = flying ? 2 : 1.5
        ctx.beginPath()
        let started = false
        for (const [t, x, y] of pts) {
          if (t > nowTick) break
          const { px, py } = worldToMap(mapCfg, x, y)
          const sx = (px / RADAR_SIZE) * canvas.width
          const sy = (py / RADAR_SIZE) * canvas.height
          if (!started) { ctx.moveTo(sx, sy); started = true }
          else ctx.lineTo(sx, sy)
        }
        ctx.stroke()
        ctx.globalAlpha = 1

        const pos = nadePosAt(n, nowTick)
        if (pos) {
          const { px, py } = worldToMap(mapCfg, pos[0], pos[1])
          const sx = (px / RADAR_SIZE) * canvas.width
          const sy = (py / RADAR_SIZE) * canvas.height
          ctx.beginPath()
          ctx.arc(sx, sy, 5, 0, Math.PI * 2)
          ctx.fillStyle = color
          ctx.fill()
          ctx.strokeStyle = '#0b0d10'
          ctx.lineWidth = 1
          ctx.stroke()
        }
        }

        // area effect (smoke cloud / molotov fire): circle + shrinking pie timer
        const fx = AREA_FX[n[2]]
        if (fx) {
          const land = pts[pts.length - 1]
          const landTick = land[0]
          const expire = n[4] ?? landTick + fx.ticks
          if (nowTick >= landTick && nowTick <= expire) {
            const { px, py } = worldToMap(mapCfg, land[1], land[2])
            const cx = (px / RADAR_SIZE) * canvas.width
            const cy = (py / RADAR_SIZE) * canvas.height
            const r = (fx.radius / mapCfg.scale) * (canvas.width / RADAR_SIZE)
            const remain = Math.max(0, (expire - nowTick) / (expire - landTick))

            ctx.beginPath()
            ctx.arc(cx, cy, r, 0, Math.PI * 2)
            ctx.fillStyle = fx.fill
            ctx.fill()
            ctx.strokeStyle = fx.stroke
            ctx.lineWidth = 1.5
            ctx.stroke()

            // pie sector = fraction of effect time remaining
            ctx.beginPath()
            ctx.moveTo(cx, cy)
            ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + remain * Math.PI * 2)
            ctx.closePath()
            ctx.fillStyle = fx.pie
            ctx.fill()

            ctx.fillStyle = 'rgba(255,255,255,0.9)'
            ctx.font = '600 13px system-ui'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(`${Math.ceil((expire - nowTick) / TICK_RATE)}s`, cx, cy)
          }
        }
      }

      const frame = buildFrame(byPlayer, tickRef.current, FADE_TICKS)
      for (const p of frame) {
        const { px, py } = worldToMap(mapCfg, p.x, p.y)
        const sx = (px / RADAR_SIZE) * canvas.width
        const sy = (py / RADAR_SIZE) * canvas.height
        if (sx < -20 || sy < -20 || sx > canvas.width + 20 || sy > canvas.height + 20) continue

        const alpha = p.isAlive ? 1 : Math.max(0, 1 - p.deadFor / FADE_TICKS)
        if (alpha <= 0) continue
        ctx.globalAlpha = alpha

        if (p.isAlive) {
          // aim line: short ray along view yaw (Source: fwd = (cos yaw, sin yaw))
          if (p.yaw != null) {
            const rad = (p.yaw * Math.PI) / 180
            const ax = p.x + Math.cos(rad) * AIM_LEN
            const ay = p.y + Math.sin(rad) * AIM_LEN
            const { px: axpx, py: aypy } = worldToMap(mapCfg, ax, ay)
            ctx.beginPath()
            ctx.moveTo(sx, sy)
            ctx.lineTo((axpx / RADAR_SIZE) * canvas.width, (aypy / RADAR_SIZE) * canvas.height)
            ctx.strokeStyle = p.teamNum === 2 ? '#e8c33c' : '#4f8cff'
            ctx.globalAlpha = 0.65
            ctx.lineWidth = 2
            ctx.stroke()
            ctx.globalAlpha = alpha
          }
          ctx.beginPath()
          ctx.arc(sx, sy, 7, 0, Math.PI * 2)
          ctx.fillStyle = p.teamNum === 2 ? '#e8c33c' : '#4f8cff'
          ctx.fill()
          ctx.strokeStyle = '#0b0d10'
          ctx.lineWidth = 1.5
          ctx.stroke()
          ctx.fillStyle = '#fff'
          ctx.font = '10px system-ui'
          ctx.textAlign = 'center'
          ctx.fillText(nameOf.get(p.steamid) ?? '?', sx, sy - 10)
        } else {
          // dead: X marker
          ctx.strokeStyle = '#ff6b6b'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.moveTo(sx - 5, sy - 5); ctx.lineTo(sx + 5, sy + 5)
          ctx.moveTo(sx + 5, sy - 5); ctx.lineTo(sx - 5, sy + 5)
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }
    }
    img.onload = draw
    draw()
  }, [tick, detail, byPlayer, mapCfg, radarImg, nameOf, replayData, roundNum])

  const seek = (t: number) => {
    tickRef.current = t
    setTick(t)
  }

  if (loading) return <div className="center muted">Carregando replay...</div>
  if (!match) return <div className="center muted">Partida não encontrada.</div>
  if (!mapCfg) {
    return (
      <div className="page">
        <p className="muted">
          Replay ainda não disponível para <strong>{match.map_name}</strong> — radar do mapa
          não configurado.
        </p>
        <Link to={`/matches/${id}`}>Voltar à partida</Link>
      </div>
    )
  }

  const fmt = (sec: number) => {
    const s = Math.max(0, Math.floor(sec))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }
  const elapsedSec = tickRange.end > tickRange.start ? (tick - tickRange.start) / TICK_RATE : 0
  const totalSec = tickRange.end > tickRange.start ? (tickRange.end - tickRange.start) / TICK_RATE : 0
  const fillPct = tickRange.end > tickRange.start ? ((tick - tickRange.start) / (tickRange.end - tickRange.start)) * 100 : 0
  const span = tickRange.end - tickRange.start
  const plantPct = detail?.bomb_planted_tick != null && span > 0
    ? Math.min(100, Math.max(0, ((detail.bomb_planted_tick - tickRange.start) / span) * 100))
    : 100
  // pre-plant: accent fill over dark; post-plant zone is red (dim until watched)
  const preFill = Math.min(fillPct, plantPct)
  const postFill = Math.max(fillPct, plantPct)
  const barBg = `linear-gradient(to right,
    #4f8cff 0%, #4f8cff ${preFill}%,
    #2a2f38 ${preFill}%, #2a2f38 ${plantPct}%,
    #ff5252 ${plantPct}%, #ff5252 ${postFill}%,
    #5a2626 ${postFill}%, #5a2626 100%)`

  return (
    <div className="page replay">
      <header className="topbar">
        <Link to={`/matches/${id}`}>
          <strong>← {match.map_name} — Replay</strong>
        </Link>
        <nav>
          <Link to="/matches">Partidas</Link>
        </nav>
      </header>

      {detail && !detail.positions?.length && (
        <div className="replay-controls card">
          <span className="muted small">Sem dados de posição (partida antiga — faça novo upload)</span>
        </div>
      )}

      <div className="replay-main">
        <div className="replay-canvas-wrap">
          <canvas ref={canvasRef} width={1024} height={1024} />
          {/* timeline */}
          <div className="timeline">
            <input
              type="range"
              min={tickRange.start}
              max={tickRange.end || 1}
              value={tick}
              onChange={(e) => seek(Number(e.target.value))}
              disabled={!detail?.positions?.length}
              style={{ background: barBg }}
            />
            <div className="timeline-markers">
              {roundKills.map((k) => {
                const p = tickRange.end > tickRange.start ? ((k.tick ?? tickRange.start) - tickRange.start) / (tickRange.end - tickRange.start) : 0
                const secs = tickRange.end > tickRange.start ? ((k.tick ?? tickRange.start) - tickRange.start) / TICK_RATE : 0
                const team = teamAtTick(k.attacker_steamid, k.tick ?? tickRange.start) || teamAtTick(k.victim_steamid, k.tick ?? tickRange.start)
                const color = team === 2 ? '#ff5252' : team === 3 ? '#4f8cff' : '#ff6b6b'
                return <span key={k.id} className="marker kill" style={{ left: `${p * 100}%`, background: color }} title={`${k.victim_name ?? '?'} · ${fmt(secs)}`} />
              })}
              {(detail?.bomb_defused_tick ?? detail?.bomb_exploded_tick) != null && detail && (
                <span className="marker bomb-end" style={{ left: `${(((detail.bomb_defused_tick ?? detail.bomb_exploded_tick ?? 0) - tickRange.start) / (tickRange.end - tickRange.start || 1)) * 100}%` }} title="Defuse/Explode" />
              )}
            </div>
          </div>
          <div className="replay-transport">
            <button className="play-btn" onClick={() => setPlaying((p) => !p)} disabled={!detail?.positions?.length}>
              {playing ? '⏸ Pausar' : '▶ Play'}
            </button>
            <span className="time mono">
              {fmt(elapsedSec)} / {fmt(totalSec)}
            </span>
            <div className="round-picker">
              {[rounds.slice(0, 12), rounds.slice(12)].map((row, i) => (
                <div className="round-row" key={i}>
                  {row.map((r) => (
                    <button
                      key={r.round_number}
                      className={`${r.round_number === roundNum ? 'active' : ''} won-${r.winner ?? 'none'}`}
                      onClick={() => setRoundNum(r.round_number)}
                      title={`${OUTCOME_LABEL[roundOutcome(r)]} — venceu ${r.winner ?? '?'}`}
                    >
                      <span className="outcome-icon">{OUTCOME_ICON[roundOutcome(r)]}</span>
                      {r.round_number}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        {feedOpen ? (
          <aside className="kill-feed card">
            <div className="feed-head">
              <h3>Abates — Round {roundNum}</h3>
              <button className="link" onClick={() => setFeedOpen(false)} title="Recolher">–</button>
            </div>
            {roundKills.length === 0 && <p className="muted small">Sem kills neste round.</p>}
            <ul>
              {roundKills.map((k) => (
                <li key={k.id}>
                  <span className="muted small">{fmt(tickRange.end > tickRange.start ? ((k.tick ?? tickRange.start) - tickRange.start) / TICK_RATE : 0)}</span>{' '}
                  {k.attacker_name ?? 'Mundo'} <WeaponIcon weapon={k.weapon} size={16} /> {k.headshot && <HsIcon />}{k.is_teamkill ? ' TK' : ''} → {k.victim_name ?? '?'}
                </li>
              ))}
            </ul>
          </aside>
        ) : (
          <button className="feed-toggle" onClick={() => setFeedOpen(true)} title="Mostrar abates">
            Abates ({roundKills.length}) ▸
          </button>
        )}
      </div>
    </div>
  )
}
