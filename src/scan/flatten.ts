import { dist, project, squareToQuad } from './geometry'
import { STEPS, type Bends, type Look, type Pixels, type Pt, type Quad } from './types'

const LONGEST = 2400

/** Size of the flat receipt: keeps the sharpness of the photo without inventing pixels. */
export function flatSize(quad: Quad, pictureLong: number, longest = LONGEST) {
  const [a, b, c, d] = quad
  const w = Math.max(dist(a, b), dist(d, c)) * pictureLong
  const h = Math.max(dist(b, c), dist(a, d)) * pictureLong
  const s = Math.min(1, longest / Math.max(w, h))
  return { width: Math.max(16, Math.round(w * s)), height: Math.max(16, Math.round(h * s)) }
}

function at(b: Float32Array, t: number) {
  const x = Math.min(0.99999, Math.max(0, t)) * (STEPS - 1)
  const i = x | 0
  return b[i] + (b[i + 1] - b[i]) * (x - i)
}

/**
 * Straightens the receipt: undoes the camera angle, pushes curled sides back into place, and where the
 * paper is torn or notched carries on the paper's own colour instead of showing the table.
 */
export function flatten(img: Pixels, quad: Quad, bends: Bends | null, longest = LONGEST): Pixels {
  const long = Math.max(img.width, img.height)
  const { width, height } = flatSize(quad, long, longest)
  const trim = 0.0035   // a hair inside the edge, so no sliver of the table shows
  const m = squareToQuad(quad.map((p) => [p[0] * long - 0.5, p[1] * long - 0.5] as Pt) as Quad)
  const out = new Uint8ClampedArray(width * height * 4)
  const src = img.data
  const W = img.width, H = img.height, stride = W * 4
  const us = Float32Array.from({ length: width }, (_, x) => trim + ((x + 0.5) / width) * (1 - 2 * trim))
  const vs = Float32Array.from({ length: height }, (_, y) => trim + ((y + 0.5) / height) * (1 - 2 * trim))

  // For each output column and row: how the sides it ends on are bowed (picture pixels) and where paper begins
  const len = quad.map((p, s) => dist(p, quad[(s + 1) % 4]))
  const normals = quad.map((a, s): Pt => { const b = quad[(s + 1) % 4]; return [((b[1] - a[1]) / len[s]) * long, (-(b[0] - a[0]) / len[s]) * long] })
  const along = (s: number, u: number, v: number) => {
    const p = project(m, u, v)
    return dist([(p[0] + 0.5) / long, (p[1] + 0.5) / long], quad[s]) / len[s]
  }
  const edge = (ts: Float32Array, s: number, spot: (t: number) => Pt, across: (t: number) => number) => {
    const bow = new Float32Array(ts.length), rim = new Float32Array(ts.length)
    if (bends) ts.forEach((t, i) => {
      const a = along(s, ...spot(t))
      bow[i] = at(bends[s].bow, a)
      rim[i] = (at(bends[s].rim, a) * 1.25) / across(t)
    })
    return { bow, rim }
  }
  const tall = (u: number) => len[3] + (len[1] - len[3]) * u, broad = (v: number) => len[0] + (len[2] - len[0]) * v
  const top = edge(us, 0, (u) => [u, 0], tall), bottom = edge(us, 2, (u) => [u, 1], tall)
  const right = edge(vs, 1, (v) => [1, v], broad), left = edge(vs, 3, (v) => [0, v], broad)

  for (let y = 0; y < height; y++) {
    const u0 = left.rim[y], u1 = 1 - right.rim[y]
    let o = y * width * 4
    for (let x = 0; x < width; x++, o += 4) {
      let u = us[x], v = vs[y]
      if (u < u0) u = u0; else if (u > u1) u = u1
      if (v < top.rim[x]) v = top.rim[x]; else if (v > 1 - bottom.rim[x]) v = 1 - bottom.rim[x]
      const w = m[6] * u + m[7] * v + 1
      let sx = (m[0] * u + m[1] * v + m[2]) / w
      let sy = (m[3] * u + m[4] * v + m[5]) / w
      if (bends) {
        const t = top.bow[x] * (1 - v), b = bottom.bow[x] * v, r = right.bow[y] * u, l = left.bow[y] * (1 - u)
        sx += t * normals[0][0] + r * normals[1][0] + b * normals[2][0] + l * normals[3][0]
        sy += t * normals[0][1] + r * normals[1][1] + b * normals[2][1] + l * normals[3][1]
      }
      if (sx < 0) sx = 0; else if (sx > W - 1.001) sx = W - 1.001
      if (sy < 0) sy = 0; else if (sy > H - 1.001) sy = H - 1.001
      const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy
      const i = iy * stride + ix * 4, j = i + stride
      const k00 = (1 - fx) * (1 - fy), k10 = fx * (1 - fy), k01 = (1 - fx) * fy, k11 = fx * fy
      out[o] = src[i] * k00 + src[i + 4] * k10 + src[j] * k01 + src[j + 4] * k11
      out[o + 1] = src[i + 1] * k00 + src[i + 5] * k10 + src[j + 1] * k01 + src[j + 5] * k11
      out[o + 2] = src[i + 2] * k00 + src[i + 6] * k10 + src[j + 2] * k01 + src[j + 6] * k11
      out[o + 3] = 255
    }
  }
  const flat = { data: out, width, height }
  tidy(flat, img, quad)
  return flat
}

type Rgb = [number, number, number]
const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1]

/**
 * Folded and torn corners leave a triangle of table in the picture. Paint those with the paper's colour.
 * Only what looks like the table right outside AND runs in from a corner or the very edge is touched, so print stays.
 */
function tidy(flat: Pixels, img: Pixels, quad: Quad) {
  const { data, width: w, height: h } = flat
  const short = Math.min(w, h)
  const long = Math.max(img.width, img.height)
  const mid = [0, 1].map((k) => quad.reduce((t, p) => t + p[k], 0) / 4) as Pt
  const px = (p: Pt): Rgb | null => {
    const x = Math.round(p[0] * long), y = Math.round(p[1] * long)
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null
    const i = (y * img.width + x) * 4
    return [img.data[i], img.data[i + 1], img.data[i + 2]]
  }
  const seen = new Uint8Array(w * h)   // 1 = looked at, 2 = table
  const reach = Math.round(short * 0.2), skin = Math.max(3, Math.round(short * 0.014))

  /** The table's colour just outside a stretch of side s, and the paper's colour just inside it. */
  const colours = (s: number, from: number, to: number): { table: Rgb; paper: Rgb } | null => {
    const a = quad[s], b = quad[(s + 1) % 4], out: Rgb[] = [], inside: Rgb[] = []
    const size = Math.min(dist(a, b), dist(b, quad[(s + 2) % 4]))
    for (let i = 0; i <= 10; i++) {
      const t = from + ((to - from) * i) / 10
      const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d = dist(p, mid) || 1
      const n: Pt = [(p[0] - mid[0]) / d, (p[1] - mid[1]) / d]
      for (const o of [0.03, 0.045, 0.06]) { const c = px([p[0] + n[0] * o * size, p[1] + n[1] * o * size]); if (c) out.push(c) }
      for (const o of [0.05, 0.08, 0.12, 0.16, 0.2]) { const c = px([p[0] - n[0] * o * size, p[1] - n[1] * o * size]); if (c) inside.push(c) }
    }
    if (out.length < 12 || inside.length < 20) return null
    inside.sort((x, y) => y[0] + y[1] + y[2] - x[0] - x[1] - x[2])
    const light = inside.slice(Math.floor(inside.length * 0.1), Math.ceil(inside.length * 0.5))
    const table = [0, 1, 2].map((k) => median(out.map((c) => c[k]))) as Rgb
    const paper = [0, 1, 2].map((k) => median(light.map((c) => c[k]))) as Rgb
    return Math.hypot(table[0] - paper[0], table[1] - paper[1], table[2] - paper[2]) > 55 ? { table, paper } : null
  }

  /** Spreads from `seeds` over table-coloured pixels. Gives them back only if they all stay `within`. */
  const spread = (seeds: number[], { table, paper }: { table: Rgb; paper: Rgb }, within: (x: number, y: number) => boolean) => {
    const d = [table[0] - paper[0], table[1] - paper[1], table[2] - paper[2]], dd = d[0] ** 2 + d[1] ** 2 + d[2] ** 2
    const isTable = (i: number) => {
      const r = [data[i * 4] - paper[0], data[i * 4 + 1] - paper[1], data[i * 4 + 2] - paper[2]]
      const t = (r[0] * d[0] + r[1] * d[1] + r[2] * d[2]) / dd
      return t > 0.42 && Math.hypot(r[0] - t * d[0], r[1] - t * d[1], r[2] - t * d[2]) < 60
    }
    const found: number[] = [], stack = seeds.filter((i) => !seen[i] && isTable(i)), touched: number[] = []
    let inBounds = true
    while (stack.length) {
      const i = stack.pop()!
      if (seen[i]) continue
      seen[i] = 1; touched.push(i)
      if (!isTable(i)) continue
      const x = i % w, y = (i / w) | 0
      if (!within(x, y)) { inBounds = false; break }
      found.push(i)
      if (x > 0) stack.push(i - 1)
      if (x < w - 1) stack.push(i + 1)
      if (y > 0) stack.push(i - w)
      if (y < h - 1) stack.push(i + w)
    }
    touched.forEach((i) => { seen[i] = 0 })
    return inBounds ? found : []
  }

  const paint = (spots: number[], paper: Rgb) => {
    if (!spots.length) return
    const grow = Math.max(2, Math.round(short / 260)), soft = grow * 2
    const near = new Map<number, number>()
    for (const i of spots) near.set(i, 0)
    // a little past the edge of the patch, fading out, so no dark rim is left
    let ring = spots
    for (let step = 1; step <= soft; step++) {
      const next: number[] = []
      for (const i of ring) {
        const x = i % w
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && !near.has(j)) { near.set(j, step); next.push(j) }
      }
      ring = next
    }
    for (const [i, step] of near) {
      const a = step <= grow ? 1 : 1 - (step - grow) / (soft - grow + 1)
      for (let k = 0; k < 3; k++) data[i * 4 + k] += (paper[k] - data[i * 4 + k]) * a
    }
  }

  // corners: top left, top right, bottom right, bottom left
  for (let c = 0; c < 4; c++) {
    const one = colours(c, 0.02, 0.14), two = colours((c + 3) % 4, 0.86, 0.98)
    const tone = one ?? two
    if (!tone) continue
    const cx = c === 1 || c === 2 ? w - 1 : 0, cy = c > 1 ? h - 1 : 0
    const seeds: number[] = []
    for (let k = 0; k < reach * 0.5; k++) { seeds.push(cy * w + Math.abs(cx - k)); seeds.push(Math.abs(cy - k) * w + cx) }
    paint(spread(seeds, tone, (x, y) => Math.abs(x - cx) + Math.abs(y - cy) < reach * 1.5), tone.paper)
  }
  // and thin slivers anywhere along the sides
  for (let s = 0; s < 4; s++) for (let part = 0; part < 6; part++) {
    const tone = colours(s, part / 6, (part + 1) / 6)
    if (!tone) continue
    const n = s % 2 ? h : w, from = Math.floor((n * part) / 6), to = Math.floor((n * (part + 1)) / 6)
    for (let k = from; k < to; k++) {
      const at = s === 0 ? k : s === 1 ? k * w + w - 1 : s === 2 ? (h - 1) * w + (w - 1 - k) : (h - 1 - k) * w
      const spots = spread([at], tone, (x, y) => (s === 0 ? y : s === 1 ? w - 1 - x : s === 2 ? h - 1 - y : x) < skin)
      paint(spots, tone.paper)
    }
  }
}

/**
 * Makes the receipt easy to read: evens out shadows and folds by estimating how bright the bare paper
 * is at every spot, then lifts that to near white. Ink, stamps and logos keep their colour.
 */
export function enhance(img: Pixels, look: Look): Pixels {
  if (look === 'original') return img
  const { width: W, height: H, data } = img
  const block = Math.max(8, Math.round(Math.max(W, H) / 90))
  const gw = Math.ceil(W / block), gh = Math.ceil(H / block)
  let grid = [new Float32Array(gw * gh), new Float32Array(gw * gh), new Float32Array(gw * gh)]
  const hist = new Uint16Array(256)

  // bare paper = the bright end of each block
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      hist.fill(0)
      let n = 0
      const x1 = Math.min(W, (gx + 1) * block), y1 = Math.min(H, (gy + 1) * block)
      for (let y = gy * block; y < y1; y += 2) for (let x = gx * block; x < x1; x += 2) {
        const i = (y * W + x) * 4
        hist[(data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8]++
        n++
      }
      let acc = 0, cut = 255
      while (cut > 0 && (acc += hist[cut]) < n * 0.3) cut--
      let r = 0, g = 0, b = 0, c = 0
      for (let y = gy * block; y < y1; y += 2) for (let x = gx * block; x < x1; x += 2) {
        const i = (y * W + x) * 4
        if (((data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8) >= cut) { r += data[i]; g += data[i + 1]; b += data[i + 2]; c++ }
      }
      const k = gy * gw + gx
      grid[0][k] = r / c; grid[1][k] = g / c; grid[2][k] = b / c
    }
  }
  // dark blocks are print, not shadow: take the brighter neighbourhood, then smooth
  const spread = (src: Float32Array[], f: (k: number, near: number[]) => number[]) => {
    const out = src.map((c) => new Float32Array(c.length))
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const near: number[] = []
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh) near.push(ny * gw + nx)
      }
      const v = f(y * gw + x, near)
      for (let c = 0; c < 3; c++) out[c][y * gw + x] = v[c]
    }
    return out
  }
  const lum = (g: Float32Array[], k: number) => g[0][k] * 0.3 + g[1][k] * 0.59 + g[2][k] * 0.11
  for (let i = 0; i < 2; i++) grid = spread(grid, (_, near) => { const b = near.reduce((a, k) => (lum(grid, k) > lum(grid, a) ? k : a)); return grid.map((c) => c[b]) })
  for (let i = 0; i < 3; i++) grid = spread(grid, (_, near) => grid.map((c) => near.reduce((s, k) => s + c[k], 0) / near.length))

  const all = Array.from({ length: gw * gh }, (_, k) => lum(grid, k)).sort((a, b) => a - b)
  const floor = Math.max(28, all[(all.length * 0.5) | 0] * 0.35)
  const curve = new Uint8ClampedArray(512)
  for (let i = 0; i < 512; i++) {
    const t = Math.min(1, i / 255)                       // 1 = bare paper
    const s = look === 'mono' ? Math.min(1, Math.max(0, (t - 0.22) / 0.66)) : Math.min(1, Math.max(0, (t - 0.06) / 0.88))
    curve[i] = 255 * (look === 'mono' ? s * s * (3 - 2 * s) : s * (0.9 + 0.1 * s))
  }
  const out = new Uint8ClampedArray(data.length)
  const row = [new Float32Array(W), new Float32Array(W), new Float32Array(W)]
  for (let y = 0; y < H; y++) {
    const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / block - 0.5)), y0 = fy | 0, y1 = Math.min(gh - 1, y0 + 1), b = fy - y0
    for (let x = 0; x < W; x++) {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / block - 0.5)), x0 = fx | 0, x1 = Math.min(gw - 1, x0 + 1), a = fx - x0
      for (let c = 0; c < 3; c++) {
        const g = grid[c]
        row[c][x] = (g[y0 * gw + x0] * (1 - a) + g[y0 * gw + x1] * a) * (1 - b) + (g[y1 * gw + x0] * (1 - a) + g[y1 * gw + x1] * a) * b
      }
    }
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const r = (data[i] / Math.max(floor, row[0][x])) * 255
      const g = (data[i + 1] / Math.max(floor, row[1][x])) * 255
      const bl = (data[i + 2] / Math.max(floor, row[2][x])) * 255
      if (look === 'mono') {
        out[i] = out[i + 1] = out[i + 2] = curve[Math.min(511, (r * 77 + g * 150 + bl * 29) >> 8)]
      } else {
        out[i] = curve[Math.min(511, r | 0)]; out[i + 1] = curve[Math.min(511, g | 0)]; out[i + 2] = curve[Math.min(511, bl | 0)]
      }
      out[i + 3] = 255
    }
  }
  return { data: out, width: W, height: H }
}

/** Quarter turns, clockwise. */
export function turn(img: Pixels, quarters: number): Pixels {
  const q = ((quarters % 4) + 4) % 4
  if (!q) return img
  const { width: W, height: H } = img
  const src = new Uint32Array(img.data.buffer, img.data.byteOffset, W * H)
  const width = q === 2 ? W : H, height = q === 2 ? H : W
  const out = new Uint32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const to = q === 1 ? x * width + (H - 1 - y) : q === 2 ? (H - 1 - y) * W + (W - 1 - x) : (W - 1 - x) * width + y
    out[to] = src[y * W + x]
  }
  return { data: new Uint8ClampedArray(out.buffer), width, height }
}
