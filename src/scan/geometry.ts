import type { Pt, Quad } from './types'

export const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0]
export const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/** Where the line through a with direction da meets the line through b with direction db. */
export function meet(a: Pt, da: Pt, b: Pt, db: Pt): Pt | null {
  const d = cross(da, db)
  if (Math.abs(d) < 1e-9) return null
  const t = cross(sub(b, a), db) / d
  return [a[0] + da[0] * t, a[1] + da[1] * t]
}

export function area(p: Pt[]) {
  let s = 0
  for (let i = 0; i < p.length; i++) s += cross(p[i], p[(i + 1) % p.length])
  return s / 2
}

export function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: Pt[]) => {
    const h: Pt[] = []
    for (const q of list) {
      while (h.length > 1 && cross(sub(h[h.length - 1], h[h.length - 2]), sub(q, h[h.length - 1])) <= 1e-12) h.pop()
      h.push(q)
    }
    h.pop()
    return h
  }
  return [...half(p), ...half(p.reverse())]
}

/** Drops hull edges one by one, always the one that adds least area, until four sides remain. */
export function hullToQuad(h: Pt[]): Quad | null {
  let p = h
  while (p.length > 4) {
    let best = -1
    let bestAdd = Infinity
    let bestPt: Pt | null = null
    const n = p.length
    for (let i = 0; i < n; i++) {
      const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], d = p[(i + 2) % n]
      const ab = sub(b, a), dc = sub(c, d)
      if (cross(ab, sub(d, c)) <= 1e-9) continue // neighbours never meet outside this edge
      const x = meet(b, ab, c, dc)
      if (!x) continue
      const add = Math.abs(area([b, x, c]))
      if (add < bestAdd) { bestAdd = add; best = i; bestPt = x }
    }
    if (best < 0 || !bestPt) return null
    const next = (best + 1) % n
    const q: Pt[] = []
    for (let i = 0; i < n; i++) {
      if (i === best) q.push(bestPt)
      else if (i !== next) q.push(p[i])
    }
    p = q
  }
  return p.length === 4 ? (p as Quad) : null
}

/** Turns the corner list so the first side is the one that looks most like a top edge. */
export function upright(q: Quad): Quad {
  const p = area(q) > 0 ? q : ([...q].reverse() as Quad)
  let best = 0
  let bestDot = -Infinity
  for (let s = 0; s < 4; s++) {
    const top = sub(p[(s + 1) % 4], p[s])
    const bottom = sub(p[(s + 2) % 4], p[(s + 3) % 4])
    const d = top[0] / (Math.hypot(...top) || 1) + bottom[0] / (Math.hypot(...bottom) || 1)
    if (d > bestDot) { bestDot = d; best = s }
  }
  return [0, 1, 2, 3].map((i) => p[(best + i) % 4]) as Quad
}

export function isConvex(q: Quad) {
  for (let i = 0; i < 4; i++) {
    if (cross(sub(q[(i + 1) % 4], q[i]), sub(q[(i + 2) % 4], q[(i + 1) % 4])) <= 0) return false
  }
  return true
}

/** 3x3 matrix taking the unit square to the quad. */
export function squareToQuad([p0, p1, p2, p3]: Quad): number[] {
  const dx1 = p1[0] - p2[0], dx2 = p3[0] - p2[0], dx3 = p0[0] - p1[0] + p2[0] - p3[0]
  const dy1 = p1[1] - p2[1], dy2 = p3[1] - p2[1], dy3 = p0[1] - p1[1] + p2[1] - p3[1]
  const den = dx1 * dy2 - dx2 * dy1
  const g = (dx3 * dy2 - dx2 * dy3) / den
  const h = (dx1 * dy3 - dx3 * dy1) / den
  return [
    p1[0] - p0[0] + g * p1[0], p3[0] - p0[0] + h * p3[0], p0[0],
    p1[1] - p0[1] + g * p1[1], p3[1] - p0[1] + h * p3[1], p0[1],
    g, h, 1,
  ]
}

export function project(m: number[], u: number, v: number): Pt {
  const w = m[6] * u + m[7] * v + m[8]
  return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w]
}
