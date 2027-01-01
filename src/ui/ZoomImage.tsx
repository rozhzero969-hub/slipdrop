import { animate } from 'motion/react'
import { useCallback, useEffect, useRef } from 'react'
import { spring } from './kit'

/** Pinch, scroll, drag and double-tap to look closely at a receipt. */
export function ZoomImage({ src, alt, onDragOut }: { src: string; alt: string; onDragOut?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const v = useRef({ s: 1, x: 0, y: 0 })
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const moved = useRef(false)
  const lastTap = useRef(0)

  const apply = useCallback(() => {
    const { s, x, y } = v.current
    img.current!.style.transform = `translate(${x}px,${y}px) scale(${s})`
    box.current!.dataset.zoomed = String(s > 1.01)
  }, [])

  const settle = useCallback((to: { s: number; x: number; y: number }, smooth: boolean) => {
    const el = img.current!, b = box.current!
    const s = Math.min(8, Math.max(1, to.s))
    const mx = Math.max(0, (el.offsetWidth * s - b.clientWidth) / 2), my = Math.max(0, (el.offsetHeight * s - b.clientHeight) / 2)
    const end = { s, x: Math.min(mx, Math.max(-mx, to.x)), y: Math.min(my, Math.max(-my, to.y)) }
    if (!smooth) { v.current = end; apply(); return }
    const from = { ...v.current }
    animate(0, 1, { ...spring, onUpdate: (p) => { v.current = { s: from.s + (end.s - from.s) * p, x: from.x + (end.x - from.x) * p, y: from.y + (end.y - from.y) * p }; apply() } })
  }, [apply])

  useEffect(() => { v.current = { s: 1, x: 0, y: 0 }; apply() }, [src, apply])

  const zoomAt = useCallback((cx: number, cy: number, s: number, smooth: boolean) => {
    const r = box.current!.getBoundingClientRect(), o = v.current
    const px = cx - r.x - r.width / 2, py = cy - r.y - r.height / 2
    const k = Math.min(8, Math.max(1, s)) / o.s
    settle({ s: o.s * k, x: px - (px - o.x) * k, y: py - (py - o.y) * k }, smooth)
  }, [settle])

  useEffect(() => {
    const b = box.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || v.current.s <= 1.01) zoomAt(e.clientX, e.clientY, v.current.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), false)
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) settle({ ...v.current, x: v.current.x - (e.deltaX || e.deltaY) }, false)
      else settle({ ...v.current, y: v.current.y - e.deltaY }, false)
    }
    b.addEventListener('wheel', wheel, { passive: false })
    return () => b.removeEventListener('wheel', wheel)
  }, [zoomAt, settle])

  return (
    <div
      ref={box} className="zoom" draggable={Boolean(onDragOut)}
      onDragStart={(e) => { e.preventDefault(); touches.current.clear(); if (v.current.s <= 1.01) onDragOut?.() }}
      onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved.current = touches.current.size > 1 }}
      onPointerMove={(e) => {
        const t = touches.current, was = t.get(e.pointerId)
        if (!was) return
        const now = { x: e.clientX, y: e.clientY }
        if (Math.hypot(now.x - was.x, now.y - was.y) > 3) moved.current = true
        if (t.size === 1) {
          if (v.current.s > 1.01) settle({ ...v.current, x: v.current.x + now.x - was.x, y: v.current.y + now.y - was.y }, false)
        } else if (t.size === 2) {
          const other = [...t].find(([id]) => id !== e.pointerId)![1]
          const a = Math.hypot(was.x - other.x, was.y - other.y), b = Math.hypot(now.x - other.x, now.y - other.y)
          v.current = { ...v.current, x: v.current.x + (now.x - was.x) / 2, y: v.current.y + (now.y - was.y) / 2 }
          zoomAt((now.x + other.x) / 2, (now.y + other.y) / 2, v.current.s * (b / (a || 1)), false)
        }
        t.set(e.pointerId, now)
      }}
      onPointerUp={(e) => {
        touches.current.delete(e.pointerId)
        if (moved.current || e.button) return
        const now = Date.now()
        if (now - lastTap.current < 320) { zoomAt(e.clientX, e.clientY, v.current.s > 1.3 ? 1 : 2.6, true); lastTap.current = 0 } else lastTap.current = now
      }}
      onPointerCancel={(e) => touches.current.delete(e.pointerId)}
    >
      <img ref={img} src={src} alt={alt} draggable={false} />
    </div>
  )
}
