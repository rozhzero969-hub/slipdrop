/// <reference lib="webworker" />
import { findPaper, MAP, refine } from './detect'
import { Engine, INPUT } from './engine'
import { enhance, flatten, turn } from './flatten'
import type { Bends, Found, Look, Pixels, Quad } from './types'

export type Ask =
  | { kind: 'warm'; base: string }
  | { kind: 'track'; frame: ArrayBuffer; aspect: number }
  | { kind: 'open'; picture: ImageBitmap }
  | { kind: 'render'; quad: Quad; bends: Bends | null; look: Look; turns: number }

export interface Rendered { photo: Blob; thumb: Blob; width: number; height: number }

const scope = self as unknown as DedicatedWorkerGlobalScope
let engine: Promise<Engine> | null = null
let open: Pixels | null = null
let flat: { key: string; img: Pixels } | null = null

function warm(base: string) {
  engine ??= Promise.all([
    fetch(`${base}scanner/engine.wasm`).then((r) => r.arrayBuffer()),
    fetch(`${base}scanner/model.bin`).then((r) => r.arrayBuffer()),
  ]).then(([w, m]) => Engine.start(w, new Uint8Array(m))).catch((e) => { engine = null; throw e })
  return engine
}

const context = (w: number, h: number) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!

/** Halves the picture repeatedly so small print doesn't turn into speckle. */
function shrink(src: ImageBitmap | OffscreenCanvas, w: number, h: number) {
  let cur: ImageBitmap | OffscreenCanvas = src
  while (cur.width > w * 2 && cur.height > h * 2) {
    const c = context(cur.width >> 1, cur.height >> 1)
    c.drawImage(cur, 0, 0, cur.width >> 1, cur.height >> 1)
    cur = c.canvas
  }
  const c = context(w, h)
  c.imageSmoothingQuality = 'high'
  c.drawImage(cur, 0, 0, w, h)
  return c
}

function jpeg(img: Pixels, longest: number, quality: number) {
  const c = context(img.width, img.height)
  c.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0)
  const s = Math.min(1, longest / Math.max(img.width, img.height))
  const small = s < 1 ? shrink(c.canvas, Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s))) : c
  return small.canvas.convertToBlob({ type: 'image/jpeg', quality })
}

async function answer(a: Ask): Promise<unknown> {
  if (a.kind === 'warm') { await warm(a.base); return true }
  if (a.kind === 'track') {
    const e = await engine!
    return findPaper(e.run(new Uint8Array(a.frame)), a.aspect, 1)
  }
  if (a.kind === 'open') {
    const { width, height } = a.picture
    const s = Math.min(1, 3600 / Math.max(width, height))
    const W = Math.round(width * s), H = Math.round(height * s)
    const c = s < 1 ? shrink(a.picture, W, H) : context(W, H)
    if (s === 1) c.drawImage(a.picture, 0, 0)
    a.picture.close()
    const { data } = c.getImageData(0, 0, W, H)
    open = { data, width: W, height: H }
    flat = null
    const e = await engine
    if (!e) return null
    const maps = e.run(shrink(c.canvas, INPUT, INPUT).getImageData(0, 0, INPUT, INPUT).data)
    if (maps.length !== MAP * MAP * 3) return null
    const rough = findPaper(maps, W, H)
    return rough && rough.score > 0.25 ? (refine(open, maps, rough) satisfies Found) : null
  }
  if (!open) throw new Error('no picture')
  const key = JSON.stringify([a.quad, a.bends?.map((b) => [...b.bow, ...b.rim])])
  if (flat?.key !== key) flat = { key, img: flatten(open, a.quad, a.bends) }
  const img = turn(enhance(flat.img, a.look), a.turns)
  const [photo, thumb] = await Promise.all([jpeg(img, 1e9, 0.85), jpeg(img, 520, 0.72)])
  return { photo, thumb, width: img.width, height: img.height } satisfies Rendered
}

// strictly one after the other: "render" must see the picture the last "open" put there
let queue: Promise<unknown> = Promise.resolve()
scope.onmessage = (m: MessageEvent<{ id: number; ask: Ask }>) => {
  const { id, ask } = m.data
  queue = queue.then(() => answer(ask)).then(
    (value) => scope.postMessage({ id, value }),
    (e: unknown) => scope.postMessage({ id, error: String((e as Error)?.message ?? e) }),
  )
}
