import { createStore, del, get, set } from 'idb-keyval'
import { useMemo, useSyncExternalStore } from 'react'
import { addDays } from './dates'
import { supabase } from './supabase'

export interface Receipt {
  id: string
  invoice_number: string
  page: number
  photo_path: string
  thumb_path: string
  version: number
  width: number
  height: number
  bytes: number
  taken_at: string
  updated_at: string
  saved_at: string | null
  entered_at: string | null
}

const COLUMNS = 'id,invoice_number,page,photo_path,thumb_path,version,width,height,bytes,taken_at,updated_at,saved_at,entered_at'
const FIRST_DAYS = 60
const misc = createStore('slipdrop-misc', 'misc')

interface State {
  rows: Receipt[]           // newest first
  ready: boolean            // something to show, from cache or server
  live: boolean             // hearing about changes as they happen
  from: number              // everything taken after this moment is loaded
}
let state: State = { rows: [], ready: false, live: false, from: Infinity }
const listeners = new Set<() => void>()
const byId = new Map<string, Receipt>()
let team = ''
let run = 0
let channel: ReturnType<typeof supabase.channel> | null = null

function publish(patch: Partial<State> = {}) {
  state = { ...state, ...patch, rows: [...byId.values()].sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.page - a.page)) }
  listeners.forEach((l) => l())
  clearTimeout(saving)
  saving = setTimeout(() => {
    const since = addDays(new Date(), -FIRST_DAYS).toISOString()
    if (team) set(`rows:${team}`, state.rows.filter((r) => r.taken_at > since), misc).catch(() => {})
  }, 800)
}
let saving: ReturnType<typeof setTimeout> | undefined

export function putReceipt(r: Receipt) {
  const old = byId.get(r.id)
  if (old && old.updated_at > r.updated_at) return   // late news
  byId.set(r.id, r)
  publish()
}

async function fetchRange(from: Date, to?: Date): Promise<Receipt[]> {
  const out: Receipt[] = []
  for (let page = 0; ; page++) {
    let q = supabase.from('receipts').select(COLUMNS).gte('taken_at', from.toISOString())
    if (to) q = q.lt('taken_at', to.toISOString())
    const { data, error } = await q.order('taken_at', { ascending: false }).order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw error
    out.push(...(data as Receipt[]))
    if (data.length < 1000) return out
  }
}

/** Loads (or reloads) everything from `from` on, and drops rows that were deleted meanwhile. */
async function load(from: Date) {
  const me = run
  const rows = await fetchRange(from)
  if (me !== run) return
  const alive = new Set(rows.map((r) => r.id))
  const edge = from.toISOString()
  for (const r of byId.values()) if (r.taken_at >= edge && !alive.has(r.id)) byId.delete(r.id)
  rows.forEach((r) => byId.set(r.id, r))
  publish({ ready: true, from: Math.min(state.from, from.getTime()) })
}

export const refresh = () => load(Number.isFinite(state.from) ? new Date(state.from) : addDays(new Date(), -FIRST_DAYS)).catch(() => {})

/** Makes sure receipts from this day on are loaded (used when the calendar goes back in time). */
export async function loadBack(to: Date) {
  if (to.getTime() >= state.from) return
  const me = run
  const rows = await fetchRange(to, Number.isFinite(state.from) ? new Date(state.from) : undefined)
  if (me !== run) return
  rows.forEach((r) => byId.set(r.id, r))
  publish({ from: to.getTime() })
}

/** Finds invoice numbers however old they are. */
export async function searchServer(text: string) {
  const safe = text.replace(/[%_\\,()]/g, '\\$&')
  const { data } = await supabase.from('receipts').select(COLUMNS).ilike('invoice_number', `%${safe}%`).order('taken_at', { ascending: false }).limit(200)
  if (data?.length) { (data as Receipt[]).forEach((r) => byId.set(r.id, r)); publish() }
}

const changeListeners = new Set<() => void>()
/** Called after any live change or reconnect; the PC uses it to start saving. */
export const onChange = (f: () => void) => { changeListeners.add(f); return () => { changeListeners.delete(f) } }

export async function startReceipts(teamId: string) {
  stopReceipts()
  team = teamId
  const me = run
  const kept = await get<Receipt[]>(`rows:${team}`, misc).catch(() => undefined)
  if (me !== run) return
  if (kept?.length) { kept.forEach((r) => byId.set(r.id, r)); publish({ ready: true }) }
  refresh().then(() => changeListeners.forEach((f) => f()))

  channel = supabase
    .channel(`receipts-${team}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'receipts' }, (m) => {
      if (m.eventType === 'DELETE') { if (byId.delete((m.old as Receipt).id)) publish() }
      else putReceipt(m.new as Receipt)
      changeListeners.forEach((f) => f())
    })
    .subscribe((s) => {
      const live = s === 'SUBSCRIBED'
      if (live !== state.live) publish({ live })
      if (live) refresh().then(() => changeListeners.forEach((f) => f()))
    })
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', wake)
}

// iOS freezes the app in the background; catch up the moment it is looked at again
function wake() {
  if (document.visibilityState === 'visible') refresh().then(() => changeListeners.forEach((f) => f()))
}

export function stopReceipts() {
  run++
  if (channel) supabase.removeChannel(channel)
  channel = null
  window.removeEventListener('online', wake)
  document.removeEventListener('visibilitychange', wake)
  clearTimeout(saving)
  byId.clear()
  team = ''
  state = { rows: [], ready: false, live: false, from: Infinity }
  listeners.forEach((l) => l())
}

export async function forgetReceipts(teamId: string) {
  stopReceipts()
  await del(`rows:${teamId}`, misc).catch(() => {})
}

// ── changes ──

async function patch(id: string, values: Partial<Receipt>) {
  const { data, error } = await supabase.from('receipts').update(values).eq('id', id).select(COLUMNS).single()
  if (error) throw error
  putReceipt(data as Receipt)
  return data as Receipt
}

export const renumber = (id: string, invoice_number: string) => patch(id, { invoice_number })
export const markSaved = (id: string) => patch(id, { saved_at: new Date().toISOString() })

export async function markEntered(r: Receipt, entered: boolean) {
  const entered_at = entered ? new Date().toISOString() : null
  byId.set(r.id, { ...r, entered_at })   // show it right away
  publish()
  try { await patch(r.id, { entered_at }) } catch (e) { byId.set(r.id, r); publish(); throw e }
}

export async function removeReceipt(r: Receipt) {
  const { error } = await supabase.from('receipts').delete().eq('id', r.id)
  if (error) throw error
  byId.delete(r.id)
  publish()
  await supabase.storage.from('receipts').remove([r.photo_path, r.thumb_path])
}

export async function unsavedReceipts(): Promise<Receipt[]> {
  const { data, error } = await supabase.from('receipts').select(COLUMNS).is('saved_at', null).order('taken_at').limit(500)
  if (error) throw error
  return data as Receipt[]
}

export async function photosFor(invoice: string): Promise<Receipt[]> {
  const local = state.rows.filter((r) => r.invoice_number === invoice)
  const { data, error } = await supabase.from('receipts').select(COLUMNS).eq('invoice_number', invoice).order('page')
  return error ? local.reverse() : (data as Receipt[])
}

export async function storageUsed(): Promise<number | null> {
  const { data, error } = await supabase.rpc('storage_used')
  return error ? null : Number(data)
}

export const isOffline = (e: unknown) => !navigator.onLine || /fetch|network|load failed/i.test(String((e as Error)?.message ?? e))

// ── reading ──

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const useReceipts = () => useSyncExternalStore(subscribe, () => state)
export const getReceipt = (id: string) => byId.get(id)
export function useDaysWithReceipts(rows: Receipt[], key: (iso: string) => string) {
  return useMemo(() => new Set(rows.map((r) => key(r.taken_at))), [rows, key])
}
