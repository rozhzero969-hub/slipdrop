import { AnimatePresence, animate, motion, useDragControls, useMotionValue, useTransform } from 'motion/react'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { addDays, dayKey, fromKey } from '../lib/dates'
import { Icon } from './icons'

export const spring = { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 } as const
export const soft = { type: 'spring', stiffness: 260, damping: 32 } as const

/** A tap you can feel: iPhones give a tick when a native switch flips, nothing else works on the web. */
let ticker: HTMLLabelElement | null = null
export function tick() {
  if (navigator.vibrate) { navigator.vibrate(8); return }
  if (!ticker) {
    ticker = document.createElement('label')
    ticker.ariaHidden = 'true'
    ticker.style.display = 'none'
    const i = document.createElement('input')
    i.type = 'checkbox'
    i.setAttribute('switch', '')
    ticker.append(i)
    document.head.append(ticker)
  }
  ticker.click()
}

// ── sheet ──

export function Sheet({ open, onClose, title, left, right, children }: {
  open: boolean; onClose: () => void; title?: ReactNode; left?: ReactNode; right?: ReactNode; children: ReactNode
}) {
  return createPortal(<AnimatePresence>{open && <SheetPanel {...{ onClose, title, left, right, children }} />}</AnimatePresence>, document.body)
}

function SheetPanel({ onClose, title, left, right, children }: { onClose: () => void; title?: ReactNode; left?: ReactNode; right?: ReactNode; children: ReactNode }) {
  const y = useMotionValue(0)
  const drag = useDragControls()
  const ref = useRef<HTMLDivElement>(null)
  const dim = useTransform(y, [0, 500], [1, 0])
  const label = useId()
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true })
    return () => { window.removeEventListener('keydown', esc); before?.focus?.({ preventScroll: true }) }
  }, [onClose])
  return (
    <>
      <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} style={{ opacity: dim }} onClick={onClose} />
      <motion.div
        ref={ref} className="sheet" role="dialog" aria-modal tabIndex={-1} aria-labelledby={label}
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={spring} style={{ y }}
        drag="y" dragControls={drag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.04, bottom: 1 }}
        onDragEnd={(_, i) => { if (i.offset.y > 110 || i.velocity.y > 550) onClose(); else animate(y, 0, spring) }}
      >
        <div onPointerDown={(e) => drag.start(e)} style={{ touchAction: 'none' }}>
          <div className="grabber" />
          <div className="sheet-bar"><div>{left}</div><div className="head" id={label}>{title}</div><div>{right}</div></div>
        </div>
        <div className="sheet-body">{children}</div>
      </motion.div>
    </>
  )
}

// ── dialog ──

export interface Choice { label: string; kind?: 'main' | 'danger'; run?: () => void }
export function Dialog({ open, title, children, choices, onClose }: { open: boolean; title: string; children?: ReactNode; choices: Choice[]; onClose: () => void }) {
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="scrim" className="scrim" style={{ zIndex: 60 }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      )}
      {open && (
        <motion.div key="box" className="dialog" role="alertdialog" aria-modal aria-label={title}
          initial={{ opacity: 0, scale: 1.12, x: '-50%', y: '-50%' }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={spring}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}>
          <div className="title-3">{title}</div>
          {children && <div style={{ color: 'var(--label-2)', fontSize: 15, lineHeight: 1.35 }}>{children}</div>}
          <div className="actions">
            {choices.map((c, i) => (
              <button key={c.label} autoFocus={i === choices.length - 1} className={`btn ${c.kind ?? ''}`} onClick={() => { onClose(); c.run?.() }}>{c.label}</button>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>, document.body)
}

// ── toast ──

type ToastMsg = { id: number; text: string; bad?: boolean }
let current: ToastMsg | null = null
const hearing = new Set<() => void>()
let gone: ReturnType<typeof setTimeout>
export function toast(text: string, bad = false) {
  current = { id: Date.now(), text, bad }
  hearing.forEach((l) => l())
  clearTimeout(gone)
  gone = setTimeout(() => { current = null; hearing.forEach((l) => l()) }, bad ? 4600 : 2200)
}
export function Toasts() {
  const t = useSyncExternalStore((l) => { hearing.add(l); return () => hearing.delete(l) }, () => current)
  return (
    <div role="status">
      <AnimatePresence>
        {t && (
          <motion.div key={t.id} className="toast" initial={{ y: -70, x: '-50%', opacity: 0, scale: 0.9 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: -70, opacity: 0, scale: 0.9 }} transition={spring}>
            <span className={t.bad ? 'bad' : 'ok'}><Icon name={t.bad ? 'alert' : 'done'} size={21} /></span>{t.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ── small controls ──

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => { tick(); onChange(!on) }} />
}

export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  const id = useId()
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={o.value === value} onClick={() => { if (o.value !== value) { tick(); onChange(o.value) } }}>
          {o.value === value && <motion.span className="thumb" layoutId={id} transition={spring} />}
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Search({ value, onChange, placeholder = 'Invoice number' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="search">
      <Icon name="search" size={18} weight={2.2} />
      <input type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder={placeholder} aria-label="Search by invoice number"
        value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      {value && <button aria-label="Clear search" onClick={(e) => { e.preventDefault(); onChange('') }}><Icon name="x" size={17} weight={2.6} /></button>}
    </label>
  )
}

/** A month at a time; days that hold receipts carry a dot. */
export function MonthPicker({ value, onPick, days, onMonth }: { value: string | null; onPick: (key: string | null) => void; days: Set<string>; onMonth?: (first: Date) => void }) {
  const today = new Date()
  const [first, setFirst] = useState(() => { const d = value ? fromKey(value) : today; return new Date(d.getFullYear(), d.getMonth(), 1) })
  const move = (n: number) => { const d = new Date(first.getFullYear(), first.getMonth() + n, 1); setFirst(d); onMonth?.(d) }
  const lead = first.getDay()
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const last = first.getFullYear() === today.getFullYear() && first.getMonth() === today.getMonth()
  return (
    <div>
      <div className="month-bar">
        <button className="round" aria-label="Earlier month" onClick={() => move(-1)}><Icon name="left" size={18} weight={2.4} /></button>
        <div className="head">{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</div>
        <button className="round" aria-label="Later month" disabled={last} style={{ opacity: last ? 0.3 : 1 }} onClick={() => move(1)}><Icon name="right" size={18} weight={2.4} /></button>
      </div>
      <div className="month">
        {Array.from({ length: 7 }, (_, i) => <div key={i} className="dow">{addDays(new Date(2023, 0, 1), i).toLocaleDateString(undefined, { weekday: 'narrow' })}</div>)}
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const d = new Date(first.getFullYear(), first.getMonth(), i + 1)
          const key = dayKey(d)
          const cls = [days.has(key) && 'has', key === dayKey(today) && 'today', key === value && 'on'].filter(Boolean).join(' ')
          return (
            <button key={key} className={cls} disabled={d > today} aria-pressed={key === value}
              aria-label={`${d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}${days.has(key) ? ', has receipts' : ''}`}
              onClick={() => { tick(); onPick(key === value ? null : key) }}>{i + 1}</button>
          )
        })}
      </div>
    </div>
  )
}
