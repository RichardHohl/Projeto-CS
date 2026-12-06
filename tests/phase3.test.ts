import { config } from 'dotenv'
config()

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, writeFile, access } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import ws from 'ws'
import { validateUploadMeta, isDemoFile, DEFAULT_MAX_UPLOAD_MB } from '../src/server/upload.js'
import { processJob, demoPathForJob, type JobRow } from '../src/worker/processJob.js'

// ---------- pure upload validation (always runs) ----------

describe('validateUploadMeta', () => {
  const max = DEFAULT_MAX_UPLOAD_MB * 1024 * 1024

  it('accepts a normal .dem file', () => {
    expect(validateUploadMeta('match.dem', 10 * 1024 * 1024, max)).toBeNull()
  })

  it('rejects non-.dem extensions', () => {
    expect(validateUploadMeta('match.zip', 100, max)).toMatch(/\.dem/)
    expect(validateUploadMeta('match.exe', 100, max)).not.toBeNull()
    expect(validateUploadMeta('noext', 100, max)).not.toBeNull()
  })

  it('rejects empty and oversized files', () => {
    expect(validateUploadMeta('a.dem', 0, max)).not.toBeNull()
    expect(validateUploadMeta('a.dem', max + 1, max)).toMatch(/grande demais/)
  })

  it('accepts .DEM uppercase', () => {
    expect(validateUploadMeta('MATCH.DEM', 100, max)).toBeNull()
  })
})

// ---------- demo magic check ----------

const fixtureDir = join(process.cwd(), 'fixtures')
const anyDemo = (() => {
  try {
    return readdirSync(fixtureDir).find((f) => f.endsWith('.dem'))
  } catch {
    return undefined
  }
})()

describe.skipIf(!anyDemo)('isDemoFile', () => {
  it('recognizes a real CS2 demo', async () => {
    expect(await isDemoFile(join(fixtureDir, anyDemo!))).toBe(true)
  })

  it('rejects a non-demo file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'up-'))
    const p = join(dir, 'fake.dem')
    await writeFile(p, 'this is not a demo file at all........')
    expect(await isDemoFile(p)).toBe(false)
  })
})

// ---------- Supabase-backed tests (need real credentials) ----------

const hasSupabase = Boolean(
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SUPABASE_ANON_KEY,
)

function serviceClient(): SupabaseClient {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
    realtime: { transport: ws },
  } as any)
}

async function createTestUser(svc: SupabaseClient, tag: string) {
  const email = `devin-test-${tag}-${randomUUID().slice(0, 8)}@example.com`
  const password = 'test-password-123'
  const { data, error } = await svc.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  })
  if (error) throw error
  return { id: data.user.id, email, password }
}

const clientOpts = {
  auth: { persistSession: false },
  realtime: { transport: ws },
} as any

async function userClient(email: string, password: string): Promise<SupabaseClient> {
  const c = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, clientOpts)
  const { data, error } = await c.auth.signInWithPassword({ email, password })
  if (error) throw error
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    ...clientOpts,
    global: { headers: { Authorization: `Bearer ${data.session!.access_token}` } },
  })
}

describe.skipIf(!hasSupabase)('RLS isolation', () => {
  let svc: SupabaseClient
  let userA: { id: string; email: string; password: string }
  let userB: { id: string; email: string; password: string }
  let matchAId: string
  let matchBId: string

  beforeAll(async () => {
    svc = serviceClient()
    userA = await createTestUser(svc, 'a')
    userB = await createTestUser(svc, 'b')
    const { data: a, error: ea } = await svc
      .from('matches')
      .insert({ user_id: userA.id, map_name: 'de_dust2', total_rounds: 1, score_t: 1, score_ct: 0 })
      .select('id')
      .single()
    const { data: b, error: eb } = await svc
      .from('matches')
      .insert({ user_id: userB.id, map_name: 'de_nuke', total_rounds: 1, score_t: 0, score_ct: 1 })
      .select('id')
      .single()
    if (ea || eb) throw ea ?? eb
    matchAId = a.id
    matchBId = b.id
  }, 30000)

  afterAll(async () => {
    await svc.from('matches').delete().in('id', [matchAId, matchBId])
    await svc.auth.admin.deleteUser(userA.id)
    await svc.auth.admin.deleteUser(userB.id)
  })

  it('user A sees only their own matches', async () => {
    const ca = await userClient(userA.email, userA.password)
    const { data, error } = await ca.from('matches').select('id, map_name')
    expect(error).toBeNull()
    const ids = (data ?? []).map((r: any) => r.id)
    expect(ids).toContain(matchAId)
    expect(ids).not.toContain(matchBId)
  })

  it('user B sees only their own matches', async () => {
    const cb = await userClient(userB.email, userB.password)
    const { data } = await cb.from('matches').select('id')
    const ids = (data ?? []).map((r: any) => r.id)
    expect(ids).toContain(matchBId)
    expect(ids).not.toContain(matchAId)
  })

  it('user A cannot read jobs of user B', async () => {
    await svc.from('jobs').insert({
      user_id: userB.id,
      filename: 'b.dem',
      status: 'done',
    })
    const ca = await userClient(userA.email, userA.password)
    const { data } = await ca.from('jobs').select('user_id')
    expect((data ?? []).every((r: any) => r.user_id === userA.id)).toBe(true)
  })
})

describe.skipIf(!hasSupabase)('job lifecycle', () => {
  let svc: SupabaseClient
  let user: { id: string; email: string; password: string }
  let dir: string

  beforeAll(async () => {
    svc = serviceClient()
    user = await createTestUser(svc, 'job')
    dir = await mkdtemp(join(tmpdir(), 'jobs-'))
  }, 30000)

  afterAll(async () => {
    await svc.from('jobs').delete().eq('user_id', user.id)
    await svc.auth.admin.deleteUser(user.id)
  })

  it('failed parse marks job failed and deletes the temp file', async () => {
    const jobId = randomUUID()
    const filePath = demoPathForJob(jobId, dir)
    await writeFile(filePath, 'not a real demo........................')

    const job: JobRow = { id: jobId, user_id: user.id, filename: 'bad.dem', status: 'pending' }
    await svc.from('jobs').insert({ id: jobId, user_id: user.id, filename: 'bad.dem', status: 'pending' })

    await processJob(job, dir)

    const { data } = await svc.from('jobs').select('status, error').eq('id', jobId).single()
    expect(data!.status).toBe('failed')
    expect(data!.error).toBeTruthy()
    await expect(access(filePath)).rejects.toThrow()
  }, 60000)
})
