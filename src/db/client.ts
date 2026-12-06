import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import ws from 'ws'

let client: SupabaseClient | null = null

/** Service-role client — server-side only, bypasses RLS. Never expose to frontend. */
export function getServiceClient(): SupabaseClient {
  if (client) return client
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new Error(
      'Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Copy .env.example to .env and fill them in.',
    )
  }
  // Node 20 has no native WebSocket; supabase-js needs `ws` for its
  // realtime client even though we only use PostgREST here.
  client = createClient(url, key, {
    auth: { persistSession: false },
    realtime: { transport: ws },
  } as any)
  return client
}
