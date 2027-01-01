import { createClient } from '@supabase/supabase-js'

// The publishable key is meant to be public: what a login may see is decided by the
// row level security rules in supabase/migrations, not by hiding this key.
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? ''
export const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_KEY ?? ''
export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY)

export const supabase = createClient(SUPABASE_URL || 'http://localhost', SUPABASE_KEY || 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'slipdrop-login' },
})
