import { createStore, entries, del, get, set } from 'idb-keyval'
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// Photos never change once uploaded (a replacement gets a new path), so they are kept on the device.
const store = createStore('slipdrop-images', 'images')
interface Kept { b: ArrayBuffer; t: number }
const urls = new Map<string, string>()
const loading = new Map<string, Promise<string>>()
const KEEP = { thumb: 900, photo: 120 }

const toUrl = (path: string, b: ArrayBuffer | Blob) => {
  const u = URL.createObjectURL(b instanceof Blob ? b : new Blob([b], { type: 'image/jpeg' }))
  urls.set(path, u)
  return u
}

export async function photoBlob(path: string): Promise<Blob> {
  const kept = await get<Kept>(path, store).catch(() => undefined)
  if (kept) return new Blob([kept.b], { type: 'image/jpeg' })
  const { data, error } = await supabase.storage.from('receipts').download(path)
  if (error) throw error
  data.arrayBuffer().then((b) => set(path, { b, t: Date.now() } satisfies Kept, store)).catch(() => {})
  return data
}

export function imageUrl(path: string): Promise<string> {
  const have = urls.get(path)
  if (have) return Promise.resolve(have)
  let p = loading.get(path)
  if (!p) {
    p = photoBlob(path).then((b) => toUrl(path, b)).finally(() => loading.delete(path))
    loading.set(path, p)
  }
  return p
}

/** Puts a photo we already hold into the cache, so the phone never downloads its own picture. */
export async function seedImage(path: string, blob: Blob) {
  toUrl(path, blob)
  await set(path, { b: await blob.arrayBuffer(), t: Date.now() } satisfies Kept, store).catch(() => {})
}

export function useImage(path: string | null | undefined): { url: string | null; failed: boolean } {
  const [s, setS] = useState<{ path?: string | null; url: string | null; failed: boolean }>({ url: null, failed: false })
  useEffect(() => {
    if (!path) return
    let on = true
    const load = () => imageUrl(path).then(
      (url) => on && setS({ path, url, failed: false }),
      () => on && setS({ path, url: null, failed: true }),
    )
    load()
    window.addEventListener('online', load)
    return () => { on = false; window.removeEventListener('online', load) }
  }, [path])
  const ready = path ? urls.get(path) ?? null : null
  return { url: ready ?? (s.path === path ? s.url : null), failed: s.path === path && s.failed && !ready }
}

export async function pruneImages() {
  const all = (await entries<string, Kept>(store).catch(() => [])).sort((a, b) => b[1].t - a[1].t)
  const seen = { thumb: 0, photo: 0 }
  for (const [path] of all) {
    const kind = path.endsWith('-thumb.jpg') ? 'thumb' : 'photo'
    if (++seen[kind] > KEEP[kind]) await del(path, store)
  }
}

export async function forgetImages() {
  urls.forEach((u) => URL.revokeObjectURL(u))
  urls.clear()
  for (const [path] of await entries<string, Kept>(store).catch(() => [])) await del(path, store)
}
