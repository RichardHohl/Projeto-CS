import { config } from 'dotenv'
config()

import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import express, { type Request, type Response, type NextFunction } from 'express'
import multer from 'multer'
import { createClient } from '@supabase/supabase-js'
import ws from 'ws'
import { getServiceClient } from '../db/client.js'
import {
  DEFAULT_MAX_UPLOAD_MB,
  isDemoFile,
  validateUploadMeta,
} from './upload.js'

const PORT = Number(process.env.PORT ?? 8787)
const UPLOAD_DIR = process.env.UPLOAD_DIR ?? join(process.cwd(), 'uploads')
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB ?? DEFAULT_MAX_UPLOAD_MB)
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
const MAX_CONCURRENT_JOBS = Number(process.env.MAX_CONCURRENT_UPLOADS ?? 2)

const supabaseUrl = process.env.SUPABASE_URL
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY
if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing SUPABASE_URL / SUPABASE_ANON_KEY in .env')
  process.exit(1)
}

// Anon client used ONLY to verify the user's JWT (auth.getUser). All DB
// writes go through the service client below (server-side, RLS-bypassed).
const authClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { transport: ws },
} as any)

mkdirSync(UPLOAD_DIR, { recursive: true })

const app = express()
app.use(express.json({ limit: '1mb' }))

interface AuthedRequest extends Request {
  userId?: string
  jobId?: string
}

/** Verify the Supabase access token from the Authorization header. */
async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return res.status(401).json({ error: 'Login necessário.' })
  const { data, error } = await authClient.auth.getUser(token)
  if (error || !data.user) return res.status(401).json({ error: 'Sessão inválida ou expirada.' })
  req.userId = data.user.id
  next()
}

// multer streams the multipart body straight to disk — the file never sits
// fully in memory. The filename is the job id so the worker can find it.
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (req: AuthedRequest, _file, cb) => cb(null, `${req.jobId}.dem`),
})
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
})

function cleanup(path: string) {
  try {
    if (existsSync(path)) rmSync(path)
  } catch {
    /* best effort */
  }
}

app.get('/api/health', (_req, res) => res.json({ ok: true }))

app.post('/api/upload', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    // Reject early if the user already has too many jobs in flight.
    const { count, error } = await getServiceClient()
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', req.userId!)
      .in('status', ['pending', 'processing'])
    if (error) return next(error)
    if ((count ?? 0) >= MAX_CONCURRENT_JOBS) {
      return res.status(429).json({
        error: `Você já tem ${MAX_CONCURRENT_JOBS} análise(s) em andamento. Aguarde terminar.`,
      })
    }
    req.jobId = randomUUID()
    upload.single('demo')(req, res, (err: any) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            error: `Arquivo grande demais: máximo de ${MAX_UPLOAD_MB} MB.`,
          })
        }
        return res.status(400).json({ error: 'Falha no upload do arquivo.' })
      }
      next()
    })
  } catch (e) {
    next(e)
  }
}, async (req: AuthedRequest, res, next) => {
  try {
    const file = req.file
    if (!file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' })

    const metaError = validateUploadMeta(
      file.originalname,
      file.size,
      MAX_UPLOAD_BYTES,
    )
    if (metaError) {
      cleanup(file.path)
      return res.status(400).json({ error: metaError })
    }

    if (!(await isDemoFile(file.path))) {
      cleanup(file.path)
      return res.status(400).json({ error: 'Este arquivo não parece uma demo válida do CS2.' })
    }

    const { error } = await getServiceClient().from('jobs').insert({
      id: req.jobId,
      user_id: req.userId,
      filename: file.originalname,
      status: 'pending',
    })
    if (error) {
      cleanup(file.path)
      return next(error)
    }

    res.status(202).json({ jobId: req.jobId })
  } catch (e) {
    next(e)
  }
})

// Serve the built frontend (web/dist) when present — used by the portable
// package and for local prod-build checks. In dev, Vite on :5173 proxies
// /api here, so this is harmless.
const DIST_DIR = process.env.WEB_DIST ?? join(process.cwd(), 'web', 'dist')
if (existsSync(join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR))
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/')) {
      res.sendFile(join(DIST_DIR, 'index.html'))
    } else next()
  })
}

// Basic error handler — never leak internals to the client.
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[api]', err)
  res.status(500).json({ error: 'Erro interno do servidor.' })
})

app.listen(PORT, () => {
  console.log(`[api] listening on http://localhost:${PORT} (upload dir: ${UPLOAD_DIR})`)
})
