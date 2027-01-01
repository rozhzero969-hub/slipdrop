import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'

export type Role = 'sender' | 'receiver'
export interface Profile {
  id: string
  team_id: string
  username: string
  display_name: string
  role: Role
}

const KEY = 'slipdrop-profile'
type State = { status: 'loading' | 'out' | 'in'; profile: Profile | null }
let state: State = { status: 'loading', profile: null }
const listeners = new Set<() => void>()
const set = (s: State) => { state = s; listeners.forEach((l) => l()) }

// Supabase logins are emails underneath; ".invalid" can never be a real address.
const emailFor = (username: string) => `${username.trim().toLowerCase()}@login.slipdrop.invalid`

async function fetchProfile(id: string): Promise<Profile | null> {
  const { data, error } = await supabase.from('profiles').select('id,team_id,username,display_name,role').eq('id', id).maybeSingle()
  if (error) throw error
  if (data) localStorage.setItem(KEY, JSON.stringify(data))
  return data as Profile | null
}

export async function restoreLogin() {
  const { data } = await supabase.auth.getSession()
  if (!data.session) return set({ status: 'out', profile: null })
  const id = data.session.user.id
  // open instantly with what we knew last time, even with no signal, then check
  const known = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Profile | null
  if (known?.id === id) set({ status: 'in', profile: known })
  try {
    const fresh = await fetchProfile(id)
    if (fresh) set({ status: 'in', profile: fresh })
    else await signOut()
  } catch {
    if (known?.id !== id) set({ status: 'out', profile: null })
  }
}

export async function signIn(username: string, password: string): Promise<string | null> {
  const { data, error } = await supabase.auth.signInWithPassword({ email: emailFor(username), password })
  if (error) {
    if (error.name === 'AuthRetryableFetchError') return 'Can’t reach the server. Check your internet and try again.'
    if (error.status === 429) return 'Too many tries. Wait a minute, then try again.'
    return 'That username and password don’t match.'
  }
  try {
    const profile = await fetchProfile(data.user.id)
    if (!profile) {
      await supabase.auth.signOut({ scope: 'local' })
      return 'This login isn’t set up for receipts yet.'
    }
    set({ status: 'in', profile })
    return null
  } catch {
    return 'Signed in, but your details didn’t load. Try again.'
  }
}

export async function signOut() {
  localStorage.removeItem(KEY)
  await supabase.auth.signOut({ scope: 'local' })
  set({ status: 'out', profile: null })
}

export async function changePassword(password: string): Promise<string | null> {
  const { error } = await supabase.auth.updateUser({ password })
  if (!error) return null
  if (error.code === 'same_password') return 'That’s already your password. Pick a new one.'
  if (error.code === 'weak_password') return 'That password is too easy to guess. Make it longer.'
  return 'Your password wasn’t changed. Check your internet and try again.'
}

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' && state.status === 'in') { localStorage.removeItem(KEY); set({ status: 'out', profile: null }) }
})

export const useAuth = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state)
export const currentProfile = () => state.profile
