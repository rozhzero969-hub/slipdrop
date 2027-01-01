import type { Ask, Rendered } from './worker'
import { type Bends, type Found, type Look, type Quad } from './types'
import { INPUT } from './engine'

export type { Rendered }

let worker: Worker | null = null
let next = 1
const open = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>()

function ask<T>(a: Ask, transfer: Transferable[] = []): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (m: MessageEvent<{ id: number; value?: never; error?: string }>) => {
      const p = open.get(m.data.id)
      open.delete(m.data.id)
      if (m.data.error) p?.no(new Error(m.data.error))
      else p?.ok(m.data.value as never)
    }
    worker.onerror = () => { open.forEach((p) => p.no(new Error('scanner stopped'))); open.clear(); worker?.terminate(); worker = null }
  }
  const id = next++
  return new Promise<T>((ok, no) => {
    open.set(id, { ok: ok as never, no })
    worker!.postMessage({ id, ask: a }, transfer)
  })
}

const base = () => new URL(import.meta.env.BASE_URL, location.href).href

/** Loads the scanner ahead of time, so the camera is smart from its first frame. */
export const warmScanner = () => ask<boolean>({ kind: 'warm', base: base() })

let small: CanvasRenderingContext2D | null = null
/** Finds the receipt in a live video frame. Also reports how bright the scene is (0..255). */
export async function track(video: HTMLVideoElement): Promise<{ found: Found | null; light: number }> {
  if (!small) {
    const c = document.createElement('canvas')
    c.width = c.height = INPUT
    small = c.getContext('2d', { willReadFrequently: true })!
  }
  small.drawImage(video, 0, 0, INPUT, INPUT)
  const { data } = small.getImageData(0, 0, INPUT, INPUT)
  let light = 0
  for (let i = 1; i < data.length; i += 404) light += data[i]
  light /= data.length / 404
  const found = await ask<Found | null>({ kind: 'track', frame: data.buffer as ArrayBuffer, aspect: video.videoWidth / video.videoHeight }, [data.buffer])
  return { found, light }
}

/** Takes a full-size picture and finds the exact edges of the receipt in it. */
export async function openPicture(source: HTMLCanvasElement | ImageBitmap): Promise<Found | null> {
  const picture = source instanceof ImageBitmap ? source : await createImageBitmap(source)
  return ask<Found | null>({ kind: 'open', picture }, [picture])
}

export const render = (r: { quad: Quad; bends: Bends | null; look: Look; turns: number }) => ask<Rendered>({ kind: 'render', ...r })

/** A starting frame for when no receipt was found: a margin all round. */
export function wholePicture(width: number, height: number): Quad {
  const l = Math.max(width, height), w = width / l, h = height / l, m = 0.06
  return [[m, m], [w - m, m], [w - m, h - m], [m, h - m]]
}

/** How crisp a picture is; higher is sharper. Looks at the middle, where the receipt is. */
export function sharpness(c: HTMLCanvasElement): number {
  const n = Math.min(480, c.width, c.height)
  const { data } = c.getContext('2d')!.getImageData((c.width - n) >> 1, (c.height - n) >> 1, n, n)
  let s = 0
  for (let y = 1; y < n - 1; y += 2) for (let x = 1; x < n - 1; x += 2) {
    const i = (y * n + x) * 4 + 1
    const l = 4 * data[i] - data[i - 4] - data[i + 4] - data[i - n * 4] - data[i + n * 4]
    s += l * l
  }
  return s
}
