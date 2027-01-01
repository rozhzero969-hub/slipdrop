import { useEffect, useRef, useState } from 'react'
import { dist, isConvex, lerp } from '../scan/geometry'
import { straight, type Bends, type Pt, type Quad } from '../scan/types'

interface Box { x: number; y: number; w: number; h: number }
type Grip = { kind: 'corner' | 'side'; i: number }
const LENS = 116

/** Four corners and four sides to drag, with a magnifier above the finger. */
export function CropFrame({ box, source, long, quad, bends, onChange }: {
  box: Box; source: HTMLCanvasElement; long: number; quad: Quad; bends: Bends | null; onChange: (q: Quad, b: Bends | null) => void
}) {
  const [grip, setGrip] = useState<Grip | null>(null)
  const start = useRef<{ x: number; y: number; quad: Quad } | null>(null)
  const lens = useRef<HTMLCanvasElement>(null)
  const s = Math.max(box.w, box.h)
  const at = (p: Pt): Pt => [p[0] * s, p[1] * s]
  const maxX = box.w / s, maxY = box.h / s

  const mid = (i: number): Pt => lerp(quad[i], quad[(i + 1) % 4], 0.5)
  const focus = grip && (grip.kind === 'corner' ? quad[grip.i] : mid(grip.i))

  useEffect(() => {
    const c = lens.current
    if (!c || !focus) return
    const g = c.getContext('2d')!
    const d = window.devicePixelRatio || 1
    c.width = c.height = LENS * d
    const span = (LENS / s / 2.4) * long
    g.fillStyle = '#000'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(source, focus[0] * long - span / 2, focus[1] * long - span / 2, span, span, 0, 0, c.width, c.height)
    g.strokeStyle = '#ffd426'
    g.lineWidth = 2 * d
    g.beginPath()
    for (let i = 0; i < 4; i++) {
      const p = quad[i]
      const x = ((p[0] - focus[0]) * s * 2.4 + LENS / 2) * d, y = ((p[1] - focus[1]) * s * 2.4 + LENS / 2) * d
      if (i) g.lineTo(x, y); else g.moveTo(x, y)
    }
    g.closePath()
    g.stroke()
  }, [focus, quad, source, long, s])

  function move(e: React.PointerEvent) {
    const from = start.current
    if (!grip || !from) return
    const dx = (e.clientX - from.x) / s, dy = (e.clientY - from.y) / s
    const q = from.quad.map((p) => [...p]) as Quad
    const shift = (i: number, x: number, y: number) => { q[i] = [Math.min(maxX, Math.max(0, from.quad[i][0] + x)), Math.min(maxY, Math.max(0, from.quad[i][1] + y))] }
    if (grip.kind === 'corner') shift(grip.i, dx, dy)
    else {
      const a = from.quad[grip.i], b = from.quad[(grip.i + 1) % 4], l = dist(a, b)
      const n: Pt = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l], k = dx * n[0] + dy * n[1]
      shift(grip.i, n[0] * k, n[1] * k)
      shift((grip.i + 1) % 4, n[0] * k, n[1] * k)
    }
    if (!isConvex(q)) return
    // sides that were touched go back to straight; the others keep their curl
    const touched = grip.kind === 'corner' ? [grip.i, (grip.i + 3) % 4] : [grip.i, (grip.i + 1) % 4, (grip.i + 3) % 4]
    const b = bends && (bends.map((v, i) => (touched.includes(i) ? straight() : v)) as Bends)
    onChange(q, b)
  }

  const handlers = (g: Grip) => ({
    onPointerDown: (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, y: e.clientY, quad }; setGrip(g) },
    onPointerMove: move,
    onPointerUp: () => setGrip(null),
    onPointerCancel: () => setGrip(null),
  })
  const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'], sides = ['Top', 'Right', 'Bottom', 'Left']
  const nudge = (g: Grip) => (e: React.KeyboardEvent) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, Pt>)[e.key]
    if (!d || g.kind !== 'corner') return
    e.preventDefault()
    const q = quad.map((p, i) => (i === g.i ? [p[0] + d[0] * 0.004, p[1] + d[1] * 0.004] : p)) as Quad
    if (isConvex(q)) onChange(q, null)
  }
  const path = quad.map((p) => at(p).map((v) => v.toFixed(1)).join(' ')).join('L')
  const f = focus && at(focus)
  return (
    <div className="crop" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
      <svg width={box.w} height={box.h} aria-hidden>
        <path d={`M0 0H${box.w}V${box.h}H0ZM${path}Z`} fillRule="evenodd" fill="rgb(0 0 0 / .55)" />
        <path d={`M${path}Z`} fill="none" stroke="#ffd426" strokeWidth={2} strokeLinejoin="round" />
      </svg>
      {[0, 1, 2, 3].map((i) => {
        const p = at(mid(i)), a = at(quad[i]), b = at(quad[(i + 1) % 4])
        return <button key={`s${i}`} className="grip side" aria-label={`${sides[i]} side`} style={{ transform: `translate(${p[0]}px,${p[1]}px) rotate(${Math.atan2(b[1] - a[1], b[0] - a[0])}rad)` }} {...handlers({ kind: 'side', i })}><i /></button>
      })}
      {[0, 1, 2, 3].map((i) => {
        const p = at(quad[i])
        return <button key={i} className={`grip ${grip?.kind === 'corner' && grip.i === i ? 'held' : ''}`} aria-label={`${names[i]} corner`} style={{ transform: `translate(${p[0]}px,${p[1]}px)` }} onKeyDown={nudge({ kind: 'corner', i })} {...handlers({ kind: 'corner', i })}><i /></button>
      })}
      {f && <canvas ref={lens} className="lens" style={{ width: LENS, height: LENS, left: Math.min(box.w - LENS, Math.max(0, f[0] - LENS / 2)), top: f[1] + box.y > LENS + 90 ? f[1] - LENS - 44 : f[1] + 44 }} />}
    </div>
  )
}
