import { area, dist, hull, hullToQuad, isConvex, lerp, meet, sub, upright } from './geometry'
import { STEPS, straight, type Bends, type Found, type Pixels, type Pt, type Quad } from './types'

/** The network's maps are MAP x MAP, three values per cell: paper, paper edge, paper corner. */
export const MAP = 128

interface Line { at: Pt; dir: Pt }

/** Best straight line through points, shrugging off outliers such as fingers and torn bits. */
function fitLine(points: Pt[], start: Line, scale: number): Line {
  let { at, dir } = start
  for (let round = 0; round < 8; round++) {
    const k = scale * (round < 3 ? 2.5 : 1.2)
    let sw = 0, sx = 0, sy = 0
    const w = points.map((p) => {
      const d = Math.abs((p[0] - at[0]) * dir[1] - (p[1] - at[1]) * dir[0]) / k
      return d < 1 ? (1 - d * d) ** 2 : 0
    })
    points.forEach((p, i) => { sw += w[i]; sx += w[i] * p[0]; sy += w[i] * p[1] })
    if (sw < 4) break
    const mx = sx / sw, my = sy / sw
    let xx = 0, xy = 0, yy = 0
    points.forEach((p, i) => {
      const a = p[0] - mx, b = p[1] - my
      xx += w[i] * a * a; xy += w[i] * a * b; yy += w[i] * b * b
    })
    const t = 0.5 * Math.atan2(2 * xy, xx - yy)
    let d: Pt = [Math.cos(t), Math.sin(t)]
    if (d[0] * dir[0] + d[1] * dir[1] < 0) d = [-d[0], -d[1]]
    at = [mx, my]
    dir = d
  }
  return { at, dir }
}

function overlap(quad: Quad, inside: Uint8Array, cell: Pt, count: number) {
  let both = 0, inQuad = 0
  for (let j = 0; j < MAP; j++) {
    const y = (j + 0.5) * cell[1]
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < 4; i++) {
      const a = quad[i], b = quad[(i + 1) % 4]
      if ((a[1] <= y) !== (b[1] <= y)) {
        const x = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])
        if (x < lo) lo = x
        if (x > hi) hi = x
      }
    }
    if (hi < lo) continue
    const i0 = Math.max(0, Math.ceil(lo / cell[0] - 0.5)), i1 = Math.min(MAP - 1, Math.floor(hi / cell[0] - 0.5))
    for (let i = i0; i <= i1; i++) { inQuad++; both += inside[j * MAP + i] }
  }
  return both / (inQuad + count - both || 1)
}

/** Reads the sheet of paper out of the network's maps. */
export function findPaper(maps: Float32Array, width: number, height: number): Found | null {
  const long = Math.max(width, height)
  const aw = width / long, ah = height / long
  const cell: Pt = [aw / MAP, ah / MAP]
  const px = Math.max(cell[0], cell[1])

  // 1. the blob that best combines being big, sure and central
  const label = new Int32Array(MAP * MAP)
  const stack = new Int32Array(MAP * MAP)
  let best = 0, bestScore = 0, n = 0, count = 0, sure = 0
  for (let s = 0; s < MAP * MAP; s++) {
    if (label[s] || maps[s * 3] < 0.5) continue
    n++
    let top = 0, c = 0, sum = 0, weight = 0
    stack[top++] = s
    label[s] = n
    while (top) {
      const q = stack[--top]
      const x = q % MAP, y = (q / MAP) | 0
      c++
      sum += maps[q * 3]
      weight += maps[q * 3] * (1.15 - Math.hypot(x / MAP - 0.5, y / MAP - 0.5))
      if (x > 0 && !label[q - 1] && maps[q * 3 - 3] >= 0.5) { label[q - 1] = n; stack[top++] = q - 1 }
      if (x < MAP - 1 && !label[q + 1] && maps[q * 3 + 3] >= 0.5) { label[q + 1] = n; stack[top++] = q + 1 }
      if (y > 0 && !label[q - MAP] && maps[(q - MAP) * 3] >= 0.5) { label[q - MAP] = n; stack[top++] = q - MAP }
      if (y < MAP - 1 && !label[q + MAP] && maps[(q + MAP) * 3] >= 0.5) { label[q + MAP] = n; stack[top++] = q + MAP }
    }
    if (weight > bestScore) { bestScore = weight; best = n; count = c; sure = sum / c }
  }
  if (!best || count < MAP * MAP * 0.02) return null

  // 2. its outline, to a fraction of a cell
  const inside = new Uint8Array(MAP * MAP)
  for (let i = 0; i < inside.length; i++) inside[i] = label[i] === best ? 1 : 0
  const edge: Pt[] = []    // real paper edges
  const border: Pt[] = []  // where the paper leaves the picture
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      const i = y * MAP + x
      if (!inside[i]) continue
      const p = maps[i * 3]
      const step = (ok: boolean, j: number, dx: number, dy: number) => {
        if (!ok) { border.push([(x + 0.5 + dx / 2) * cell[0], (y + 0.5 + dy / 2) * cell[1]]); return }
        if (inside[j]) return
        const t = Math.min(1, Math.max(0, (p - 0.5) / Math.max(p - maps[j * 3], 1e-6)))
        edge.push([(x + 0.5 + dx * t) * cell[0], (y + 0.5 + dy * t) * cell[1]])
      }
      step(x > 0, i - 1, -1, 0)
      step(x < MAP - 1, i + 1, 1, 0)
      step(y > 0, i - MAP, 0, -1)
      step(y < MAP - 1, i + MAP, 0, 1)
    }
  }
  const h = hull([...edge, ...border])
  if (h.length < 4) return null
  const wrapped = hullToQuad(h)
  if (!wrapped) return null

  // 3. straight lines through each side's own outline points
  let quad = upright(wrapped)
  let iou = overlap(quad, inside, cell, count)
  const all = [...edge, ...border]
  for (let round = 0; round < 3; round++) {
    const sides: Line[] = [0, 1, 2, 3].map((s) => {
      const a = quad[s], b = quad[(s + 1) % 4]
      const len = dist(a, b) || 1e-6
      const dir: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
      const near = all.filter((p) => {
        const r = sub(p, a)
        const along = (r[0] * dir[0] + r[1] * dir[1]) / len
        return along > 0.05 && along < 0.95 && Math.abs(r[0] * dir[1] - r[1] * dir[0]) < Math.max(6 * px, 0.07 * len)
      })
      return near.length < 6 ? { at: a, dir } : fitLine(near, { at: lerp(a, b, 0.5), dir }, 2 * px)
    })
    const corners = [0, 1, 2, 3].map((s) => meet(sides[(s + 3) % 4].at, sides[(s + 3) % 4].dir, sides[s].at, sides[s].dir))
    if (corners.some((c) => !c)) break
    const next = corners as Quad
    if (!isConvex(next)) break
    const nextIou = overlap(next, inside, cell, count)
    if (nextIou < iou - 0.004) break
    quad = next
    iou = nextIou
  }

  // 4. pull corners onto the spots the network marked as corners
  for (let s = 0; s < 4; s++) {
    const cx = quad[s][0] / cell[0] - 0.5, cy = quad[s][1] / cell[1] - 0.5
    let w = 0, wx = 0, wy = 0, peak = 0
    for (let y = Math.max(0, Math.ceil(cy - 4)); y <= Math.min(MAP - 1, cy + 4); y++) {
      for (let x = Math.max(0, Math.ceil(cx - 4)); x <= Math.min(MAP - 1, cx + 4); x++) {
        const v = maps[(y * MAP + x) * 3 + 2]
        peak = Math.max(peak, v)
        if (v > 0.25) { w += v * v; wx += v * v * x; wy += v * v * y }
      }
    }
    if (peak > 0.45) {
      const t: Pt = [(wx / w + 0.5) * cell[0], (wy / w + 0.5) * cell[1]]
      const moved = [...quad] as Quad
      moved[s] = lerp(quad[s], t, 0.5)
      if (isConvex(moved) && overlap(moved, inside, cell, count) > iou - 0.01) quad = moved
    }
  }

  const cut = [0, 1, 2, 3].map((s) => {
    const m = [0.3, 0.5, 0.7].map((t) => lerp(quad[s], quad[(s + 1) % 4], t))
    return m.filter(([x, y]) => x < 1.6 * cell[0] || y < 1.6 * cell[1] || x > aw - 1.6 * cell[0] || y > ah - 1.6 * cell[1]).length >= 2
  }) as Found['cut']
  const clamp = (p: Pt): Pt => [Math.min(aw, Math.max(0, p[0])), Math.min(ah, Math.max(0, p[1]))]
  const spill = quad.some((p) => dist(p, clamp(p)) > 0.25)
  quad = (spill ? quad.map(clamp) : quad) as Quad

  return { quad, bends: null, score: Math.max(0, Math.min(1, (iou - 0.5) * 2)) * sure, cut, area: count / (MAP * MAP) }
}

const SAMPLES = 56

/**
 * Traces the true paper edge on the full picture. For each side we look across the rough edge at many
 * points, then find the smoothest path that follows the strongest light change while staying close to
 * where the network saw the edge. That path also tells us how the paper curls.
 */
export function refine(img: Pixels, maps: Float32Array, found: Found): Found {
  const { width: W, height: H, data } = img
  const long = Math.max(W, H)
  const step = long / MAP / 10                       // one search step
  const reach = 24                                   // steps to each side
  const states = reach * 2 + 1
  const q = found.quad.map((p) => [p[0] * long, p[1] * long] as Pt) as Quad

  const colour = (x: number, y: number, out: Float32Array, o: number) => {
    const fx = Math.min(W - 1.001, Math.max(0, x - 0.5)), fy = Math.min(H - 1.001, Math.max(0, y - 0.5))
    const ix = fx | 0, iy = fy | 0, a = fx - ix, b = fy - iy
    const i = (iy * W + ix) * 4, d = W * 4
    for (let c = 0; c < 3; c++) {
      out[o + c] = (data[i + c] * (1 - a) + data[i + 4 + c] * a) * (1 - b) + (data[i + d + c] * (1 - a) + data[i + d + 4 + c] * a) * b
    }
  }
  const mask = (x: number, y: number) => {
    const fx = Math.min(MAP - 1.001, Math.max(0, (x / W) * MAP - 0.5)), fy = Math.min(MAP - 1.001, Math.max(0, (y / H) * MAP - 0.5))
    const ix = fx | 0, iy = fy | 0, a = fx - ix, b = fy - iy, i = (iy * MAP + ix) * 3
    return (maps[i] * (1 - a) + maps[i + 3] * a) * (1 - b) + (maps[i + MAP * 3] * (1 - a) + maps[i + MAP * 3 + 3] * a) * b
  }

  interface Curve { poly: [number, number, number, number]; a: Pt; b: Pt; n: Pt; len: number; trusted: boolean; seen: Pt[] }
  const curves: Curve[] = [0, 1, 2, 3].map((s) => {
    const a = q[s], b = q[(s + 1) % 4]
    const len = dist(a, b)
    const dir: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
    const n: Pt = [dir[1], -dir[0]]                  // points away from the paper
    const flat: Curve = { poly: [0, 0, 0, 0], a, b, n, len, trusted: false, seen: [] }
    if (found.cut[s] || len < 20) return flat

    const cost = new Float32Array(SAMPLES * states)
    const line = new Float32Array((states + 6) * 3)
    const tmp = new Float32Array(3)
    const grads = new Float32Array(SAMPLES * states)
    const seen: number[] = []
    for (let k = 0; k < SAMPLES; k++) {
      const t = 0.03 + (0.94 * k) / (SAMPLES - 1)
      const cx = a[0] + dir[0] * len * t, cy = a[1] + dir[1] * len * t
      line.fill(0)
      for (let g = -2; g <= 2; g++) {                // average along the edge to calm noise and print
        const ox = cx + dir[0] * g * step * 1.5, oy = cy + dir[1] * g * step * 1.5
        for (let d = 0; d < states + 6; d++) {
          const r = (d - reach - 3) * step
          colour(ox + n[0] * r, oy + n[1] * r, tmp, 0)
          for (let c = 0; c < 3; c++) line[d * 3 + c] += tmp[c] / 5
        }
      }
      let peak = 0
      for (let d = 0; d < states; d++) {
        let g2 = 0, lum = 0
        for (let c = 0; c < 3; c++) {
          const inner = (line[(d + 1) * 3 + c] + line[(d + 2) * 3 + c]) / 2
          const outer = (line[(d + 4) * 3 + c] + line[(d + 5) * 3 + c]) / 2
          g2 += (inner - outer) ** 2
          lum += inner - outer
        }
        const g = Math.sqrt(g2 / 3) * (lum > 0 ? 1.2 : 0.85)   // paper is usually the brighter side
        grads[k * states + d] = g
        peak = Math.max(peak, g)
      }
      seen.push(peak)
      // where the network itself puts the edge here
      let centre = 0, bestGap = Infinity
      for (let d = -reach; d < reach; d++) {
        const r0 = mask(cx + n[0] * d * step, cy + n[1] * d * step), r1 = mask(cx + n[0] * (d + 1) * step, cy + n[1] * (d + 1) * step)
        if (r0 >= 0.5 && r1 < 0.5 && Math.abs(d) < bestGap) { bestGap = Math.abs(d); centre = d + (r0 - 0.5) / (r0 - r1 || 1) }
      }
      for (let d = 0; d < states; d++) cost[k * states + d] = ((d - reach - centre) / 11) ** 2 * 0.5
    }
    const strong = Math.max(8, [...seen].sort((x, y) => x - y)[(SAMPLES * 0.6) | 0])
    for (let i = 0; i < cost.length; i++) cost[i] -= 1.6 * Math.min(1.1, grads[i] / strong)

    // cheapest smooth path from one corner to the other
    const from = new Int16Array(SAMPLES * states)
    let prev = cost.slice(0, states)
    for (let k = 1; k < SAMPLES; k++) {
      const cur = new Float32Array(states)
      for (let d = 0; d < states; d++) {
        let v = Infinity, f = d
        for (let e = Math.max(0, d - 4); e <= Math.min(states - 1, d + 4); e++) {
          const c = prev[e] + 0.14 * Math.abs(d - e)
          if (c < v) { v = c; f = e }
        }
        cur[d] = v + cost[k * states + d]
        from[k * states + d] = f
      }
      prev = cur
    }
    const path = new Float32Array(SAMPLES)
    let d = prev.indexOf(Math.min(...prev))
    for (let k = SAMPLES - 1; k >= 0; k--) { path[k] = d - reach; d = from[k * states + d] }

    // smooth curve through the path: straight line plus a gentle, damped bow
    let poly: Curve['poly'] = [0, 0, 0, 0]
    let w: Float32Array = new Float32Array(SAMPLES).map((_, k) => 0.25 + Math.min(1, grads[k * states + path[k] + reach] / strong))
    const base = w
    for (let round = 0; round < 7; round++) {
      poly = fitCubic(path, w)
      const tol = round < 2 ? 9 : 4
      w = base.map((v, k) => {
        const r = (path[k] - cubic(poly, 0.03 + (0.94 * k) / (SAMPLES - 1))) / tol
        return Math.abs(r) < 1 ? v * (1 - r * r) ** 2 : 0
      })
    }
    const kept = w.reduce((s, v, k) => s + (v > 0.2 * base[k] ? 1 : 0), 0) / SAMPLES
    // the path itself, where there was a clear edge to follow
    const spots: Pt[] = []
    for (let k = 0; k < SAMPLES; k++) {
      if (grads[k * states + path[k] + reach] < 0.45 * strong) continue
      const t = 0.03 + (0.94 * k) / (SAMPLES - 1), o = path[k] * step
      spots.push([a[0] + dir[0] * len * t + n[0] * o, a[1] + dir[1] * len * t + n[1] * o])
    }
    return { poly: poly.map((v) => v * step) as Curve['poly'], a, b, n, len, trusted: kept > 0.45, seen: spots }
  })

  const on = (c: Curve, t: number): Pt => {
    const o = c.trusted ? cubic(c.poly, t) : 0
    return [c.a[0] + (c.b[0] - c.a[0]) * t + c.n[0] * o, c.a[1] + (c.b[1] - c.a[1]) * t + c.n[1] * o]
  }
  const corners = [0, 1, 2, 3].map((s) => {
    const before = curves[(s + 3) % 4], after = curves[s]
    const e0 = on(before, 0.94), e1 = on(before, 1), f0 = on(after, 0.06), f1 = on(after, 0)
    const x = meet(e1, sub(e1, e0), f1, sub(f1, f0))
    return x && dist(x, q[s]) < 3.4 * (long / MAP) ? x : q[s]
  }) as Quad
  if (!isConvex(corners)) return found

  let shaped = false
  const bends = [0, 1, 2, 3].map((s) => {
    const a = corners[s], b = corners[(s + 1) % 4]
    const side = straight()
    if (!curves[s].trusted) return side
    const len = dist(a, b)
    const dir: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n: Pt = [dir[1], -dir[0]]
    let most = 0
    for (let i = 1; i < STEPS - 1; i++) {
      const t = i / (STEPS - 1)
      const p = on(curves[s], t), c = lerp(a, b, t)
      side.bow[i] = ((p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1]) / long
      most = Math.max(most, Math.abs(side.bow[i]))
    }
    if (most < 0.0012) side.bow.fill(0)
    else shaped = true

    // where does paper start, seen from the line we just settled on?
    const gaps = curves[s].seen.map((p): Pt => {
      const r = sub(p, a), t = (r[0] * dir[0] + r[1] * dir[1]) / len
      const bow = side.bow[Math.round(Math.min(1, Math.max(0, t)) * (STEPS - 1))]
      return [t, bow - (r[0] * n[0] + r[1] * n[1]) / long]
    })
    if (gaps.length > 4) {
      for (let i = 0; i < STEPS; i++) {
        const t = i / (STEPS - 1)
        let deepest = 0
        for (const g of gaps) if (Math.abs(g[0] - t) < 0.032 || (t < 0.03 && g === gaps[0]) || (t > 0.97 && g === gaps.at(-1))) deepest = Math.max(deepest, g[1])
        side.rim[i] = deepest > 0.0008 ? Math.min(0.03, deepest + 0.0012) : 0
        if (side.rim[i]) shaped = true
      }
    }
    return side
  }) as Bends
  return { ...found, quad: corners.map((p) => [p[0] / long, p[1] / long]) as Quad, bends: shaped ? bends : null, area: Math.abs(area(corners)) / (W * H) }
}

const cubic = (p: number[], t: number) => {
  const s = t * 2 - 1
  return p[0] + p[1] * s + p[2] * (s * s - 1 / 3) + p[3] * (s * s * s - 0.6 * s)
}

/** Weighted least squares on the four terms above, with the bowed terms held back a little. */
function fitCubic(y: Float32Array, w: Float32Array): [number, number, number, number] {
  const n = y.length
  const A = Array.from({ length: 4 }, () => new Float64Array(5))
  for (let k = 0; k < n; k++) {
    const s = (0.03 + (0.94 * k) / (n - 1)) * 2 - 1
    const b = [1, s, s * s - 1 / 3, s * s * s - 0.6 * s]
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) A[i][j] += w[k] * b[i] * b[j]
      A[i][4] += w[k] * b[i] * y[k]
    }
  }
  A[0][0] += 1e-3; A[1][1] += 1e-3; A[2][2] += 0.25; A[3][3] += 0.5
  for (let i = 0; i < 4; i++) {
    for (let r = 0; r < 4; r++) {
      if (r === i) continue
      const f = A[r][i] / A[i][i]
      for (let c = i; c < 5; c++) A[r][c] -= f * A[i][c]
    }
  }
  return [0, 1, 2, 3].map((i) => A[i][4] / A[i][i]) as [number, number, number, number]
}
