import { readFileSync } from 'node:fs'
import { beforeAll, expect, test } from 'vitest'
import { findPaper, refine } from '../src/scan/detect'
import { Engine, INPUT } from '../src/scan/engine'
import { enhance, flatten } from '../src/scan/flatten'
import { dist } from '../src/scan/geometry'
import type { Pixels, Pt, Quad } from '../src/scan/types'

let engine: Engine
beforeAll(async () => {
  const at = (f: string) => readFileSync(new URL(`../public/scanner/${f}`, import.meta.url))
  engine = await Engine.start(at('engine.wasm'), at('model.bin'))
})

const W = 900, H = 1200
let seed = 7
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5)

/** A wooden table, with a printed receipt on it if corners are given. */
function picture(corners?: Quad): Pixels {
  const data = new Uint8ClampedArray(W * H * 4)
  const edge = (a: Pt, b: Pt, x: number, y: number) => ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / dist(a, b)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4
    const grain = Math.sin(x / 9 + Math.sin(y / 70) * 3) * 8 + noise() * 10
    let c = [112 + grain, 78 + grain, 52 + grain]
    if (corners) {
      const d = corners.map((p, i) => edge(p, corners[(i + 1) % 4], x, y))
      const into = Math.min(...d)
      if (into > 0) {
        const line = d[0] > 50 && d[2] > 60 && d[1] > 30 && d[3] > 30 && d[0] % 26 < 9 && Math.sin(Math.floor(d[3] / 9) * 12.9 + Math.floor(d[0] / 26) * 78.2) > -0.3
        c = (line ? [60, 60, 64] : [236, 234, 228]).map((v) => v + noise() * 6)
      } else if (into > -10) c = c.map((v) => v * (0.72 - into * 0.028))
    }
    data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255
  }
  return { data, width: W, height: H }
}

function scan(img: Pixels) {
  const small = new Uint8ClampedArray(INPUT * INPUT * 4)
  for (let y = 0; y < INPUT; y++) for (let x = 0; x < INPUT; x++) for (let c = 0; c < 4; c++) {
    let sum = 0
    for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) sum += img.data[((((y + j / 4) * H) / INPUT | 0) * W + (((x + i / 3) * W) / INPUT | 0)) * 4 + c]
    small[(y * INPUT + x) * 4 + c] = sum / 12
  }
  const maps = engine.run(small)
  const found = findPaper(maps, W, H)
  return found && refine(img, maps, found)
}

const tilted: Quad = [[262, 190], [610, 232], [668, 1010], [228, 968]]

test('finds a tilted receipt to within a few pixels', () => {
  const found = scan(picture(tilted))!
  expect(found).not.toBeNull()
  found.quad.forEach((p, i) => expect(dist([p[0] * H, p[1] * H], tilted[i])).toBeLessThan(8))
})

test('sees nothing on an empty table', () => {
  const found = scan(picture())
  expect(found === null || found.score < 0.5).toBe(true)
})

test('the flat picture shows paper right up to its edges, even with a folded corner', () => {
  const img = picture(tilted)
  // fold the bottom right corner away: table shows there
  const table = picture()
  for (let y = 930; y < 1020; y++) for (let x = 560; x < 700; x++) if (x + y > 1612) { const o = (y * W + x) * 4; img.data.set(table.data.subarray(o, o + 4), o) }
  const clean = enhance(flatten(img, tilted.map((p) => [p[0] / H, p[1] / H]) as Quad, null), 'clean')
  const { data, width: w, height: h } = clean
  for (const [x, y] of [[3, 3], [w - 4, 3], [w - 4, h - 4], [3, h - 4], [w - 12, h - 12], [w >> 1, 2], [w >> 1, h - 3]]) {
    const o = (y * w + x) * 4
    expect(Math.min(data[o], data[o + 1], data[o + 2]), `at ${x},${y} of ${w}x${h}`).toBeGreaterThan(205)
  }
  // and the print is still there
  let dark = 0
  for (let o = 0; o < data.length; o += 4) if (data[o] < 120) dark++
  expect(dark / (w * h)).toBeGreaterThan(0.08)
})
