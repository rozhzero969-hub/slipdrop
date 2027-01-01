import { createStore, del, entries, set as put } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { currentProfile } from './auth'
import { seedImage } from './images'
import { putReceipt, type Receipt } from './receipts'
import { SUPABASE_KEY, SUPABASE_URL, supabase } from './supabase'

/**
 * Photos wait here until the server has them, and survive the app being closed.
 * No signal in the stock room? They go out by themselves once there is some.
 */
export interface Outgoing {
  id: string
  team: string
  invoice: string
  takenAt: string
  photo: ArrayBuffer
  thumb: ArrayBuffer
  width: number
  height: number
  photoPath: string
  thumbPath: string
  /** set when this photo takes the place of one already sent */
  replaces?: string
}
export interface Waiting { item: Outgoing; thumbUrl: string; progress: number; state: 'waiting' | 'sending' | 'stuck'; problem?: string }

const store = createStore('slipdrop-outbox', 'outbox')
let list: Waiting[] = []
const listeners = new Set<() => void>()
const publish = () => { list = [...list]; listeners.forEach((l) => l()) }
const update = (id: string, p: Partial<Waiting>) => { list = list.map((w) => (w.item.id === id ? { ...w, ...p } : w)); publish() }

const wrap = (item: Outgoing): Waiting => ({
  item, progress: 0, state: 'waiting', thumbUrl: URL.createObjectURL(new Blob([item.thumb], { type: 'image/jpeg' })),
})

let busy = false
let retry: ReturnType<typeof setTimeout> | undefined
let tries = 0

export async function startOutbox(team: string) {
  const kept = await entries<string, Outgoing>(store).catch(() => [])
  const have = new Set(list.map((w) => w.item.id))
  list = [...list, ...kept.map(([, v]) => v).filter((v) => v.team === team && !have.has(v.id)).map(wrap)]
  publish()
  window.addEventListener('online', kick)
  document.addEventListener('visibilitychange', kick)
  kick()
}

export function stopOutbox() {
  window.removeEventListener('online', kick)
  document.removeEventListener('visibilitychange', kick)
  clearTimeout(retry)
  list.forEach((w) => URL.revokeObjectURL(w.thumbUrl))
  list = []
  publish()
}

export async function send(shot: { invoice: string; takenAt: Date; photo: Blob; thumb: Blob; width: number; height: number; replaces?: Receipt }) {
  const me = currentProfile()
  if (!me) throw new Error('signed out')
  const id = shot.replaces?.id ?? crypto.randomUUID()
  const name = crypto.randomUUID().slice(0, 8)
  const item: Outgoing = {
    id, team: me.team_id, invoice: shot.invoice, takenAt: shot.takenAt.toISOString(),
    photo: await shot.photo.arrayBuffer(), thumb: await shot.thumb.arrayBuffer(),
    width: shot.width, height: shot.height,
    photoPath: `${me.team_id}/${id}/${name}.jpg`, thumbPath: `${me.team_id}/${id}/${name}-thumb.jpg`,
    replaces: shot.replaces?.id,
  }
  await put(id, item, store)            // safe on the phone first, then off it goes
  list = [wrap(item), ...list.filter((w) => w.item.id !== id)]
  publish()
  kick()
}

export async function discard(id: string) {
  await del(id, store)
  list = list.filter((w) => w.item.id !== id)
  publish()
}

export function kick() {
  clearTimeout(retry)
  list = list.map((w) => (w.state === 'stuck' ? { ...w, state: 'waiting', problem: undefined } : w))
  void work()
}

class Refused extends Error {}

async function work() {
  if (busy) return
  busy = true
  let offline = false
  try {
    for (;;) {
      const next = [...list].reverse().find((w) => w.state === 'waiting')
      if (!next) break
      const { item } = next
      update(item.id, { state: 'sending', progress: 0.03 })
      try {
        await deliver(item)
        tries = 0
        await del(item.id, store)
        list = list.filter((w) => w.item.id !== item.id || w.item !== item)
        publish()
      } catch (e) {
        if (e instanceof Refused) update(item.id, { state: 'stuck', problem: e.message })
        else { update(item.id, { state: 'waiting', progress: 0 }); offline = true; break }
      }
    }
  } finally { busy = false }
  if (offline) { clearTimeout(retry); retry = setTimeout(kick, Math.min(60_000, 3000 * 2 ** tries++)) }
}

async function deliver(item: Outgoing) {
  const photo = new Blob([item.photo], { type: 'image/jpeg' })
  const thumb = new Blob([item.thumb], { type: 'image/jpeg' })
  await Promise.all([
    upload(item.thumbPath, thumb, () => {}),
    upload(item.photoPath, photo, (p) => update(item.id, { progress: 0.05 + p * 0.85 })),
  ])

  const values = {
    invoice_number: item.invoice, photo_path: item.photoPath, thumb_path: item.thumbPath,
    width: item.width, height: item.height, bytes: photo.size + thumb.size, taken_at: item.takenAt,
  }
  let row: Receipt | null = null
  if (item.replaces) {
    const before = await supabase.from('receipts').select('photo_path,thumb_path').eq('id', item.id).maybeSingle()
    check(before.error)
    if (before.data) {
      const { data, error } = await supabase.from('receipts').update(values).eq('id', item.id).select().single()
      check(error)
      row = data as Receipt
      const old = [before.data.photo_path, before.data.thumb_path].filter((p) => p !== item.photoPath && p !== item.thumbPath)
      if (old.length) void supabase.storage.from('receipts').remove(old)
    }
  }
  if (!row) {
    const { data, error } = await supabase.from('receipts').upsert({ id: item.id, team_id: item.team, ...values }, { onConflict: 'id', ignoreDuplicates: true }).select()
    check(error)
    row = (data as Receipt[])[0]
    if (!row) {
      // a retry after a lost reply: the receipt is already there
      const { data: mine, error: e2 } = await supabase.from('receipts').select().eq('id', item.id).single()
      check(e2)
      row = mine as Receipt
    }
  }
  await Promise.all([seedImage(item.photoPath, photo), seedImage(item.thumbPath, thumb)])
  putReceipt(row)
}

function check(error: { code?: string; message: string } | null) {
  if (!error) return
  // a database code means the server understood and said no; anything else is the connection
  if (error.code && /^[0-9A-Z]{5}$/.test(error.code) && !/^(08|53|57)/.test(error.code)) throw new Refused('The server didn’t accept this receipt.')
  throw new Error(error.message)
}

async function upload(path: string, blob: Blob, progress: (p: number) => void) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('no session')
  await new Promise<void>((done, fail) => {
    const x = new XMLHttpRequest()
    x.open('POST', `${SUPABASE_URL}/storage/v1/object/receipts/${path}`)
    x.setRequestHeader('Authorization', `Bearer ${token}`)
    x.setRequestHeader('apikey', SUPABASE_KEY)
    x.setRequestHeader('x-upsert', 'true')
    x.setRequestHeader('cache-control', 'max-age=31536000')
    x.timeout = 90_000
    x.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total)
    x.onload = () => {
      if (x.status < 300) done()
      else if (x.status === 413) fail(new Refused('This photo is too large to send.'))
      else if (x.status === 507 || /quota|exceeded/i.test(x.responseText)) fail(new Refused('The photo storage is full. Delete old receipts to make room.'))
      else if (x.status === 400 || x.status === 403) fail(/jwt|token|expired/i.test(x.responseText) ? new Error('login refresh') : new Refused('The server didn’t accept this photo.'))
      else fail(new Error(`upload ${x.status}`))
    }
    x.onerror = x.ontimeout = () => fail(new Error('network'))
    x.send(blob)
  })
}

export const useOutbox = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => list)
