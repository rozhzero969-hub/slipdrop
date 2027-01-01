import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { cleanInvoice, nextInvoice, receiptName } from '../lib/naming'
import { useOutbox } from '../lib/outbox'
import { photosFor, useReceipts, type Receipt } from '../lib/receipts'
import { Icon } from '../ui/icons'
import { Segments, Sheet, spring, tick } from '../ui/kit'
import type { Job } from './PhoneApp'

const LAST = 'slipdrop-last-invoice'

export function NumberSheet({ open, onClose, onGo }: { open: boolean; onClose: () => void; onGo: (j: Job) => void }) {
  return <Sheet open={open} onClose={onClose} title="Invoice number" left={<button className="link" onClick={onClose}>Cancel</button>}><Pad onGo={onGo} /></Sheet>
}

function Pad({ onGo }: { onGo: (j: Job) => void }) {
  const [raw, setRaw] = useState('')
  const [letters, setLetters] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const invoice = cleanInvoice(raw)
  const { rows } = useReceipts()
  const outbox = useOutbox()
  const [found, setFound] = useState<{ invoice: string; photos: Receipt[] }>({ invoice: '', photos: [] })
  const [mode, setMode] = useState<'add' | 'replace'>('add')

  const suggestion = useMemo(() => { const last = localStorage.getItem(LAST); return last ? nextInvoice(last) : null }, [])

  // has this invoice been photographed before?
  useEffect(() => {
    setMode('add')
    if (!invoice) { setFound({ invoice: '', photos: [] }); return }
    const here = rows.filter((r) => r.invoice_number === invoice).sort((a, b) => a.page - b.page)
    setFound({ invoice, photos: here })
    let on = true
    const t = setTimeout(() => void photosFor(invoice).then((photos) => on && setFound({ invoice, photos })), 250)
    return () => { on = false; clearTimeout(t) }
  }, [invoice, rows])

  const photos = found.invoice === invoice ? found.photos : []
  const queued = outbox.filter((w) => w.item.invoice === invoice && !w.item.replaces).length
  const count = photos.length + queued

  function go() {
    if (!invoice) return
    tick()
    localStorage.setItem(LAST, invoice)
    input.current?.blur()
    onGo({ invoice, replaces: mode === 'replace' ? photos.at(-1) : undefined })
  }
  const press = (k: string) => { tick(); setRaw((v) => (k === 'back' ? v.slice(0, -1) : v.length < 40 ? v + k : v)) }

  useEffect(() => {
    if (letters) return
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) return
      if (e.key === 'Enter') { e.preventDefault(); go() }
      else if (e.key === 'Backspace') press('back')
      else if (e.key.length === 1 && e.key !== ' ') press(e.key)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  return (
    <div className="pad">
      <div className="pad-screen">
        {letters
          ? <input ref={input} className="pad-number" autoFocus value={raw} aria-label="Invoice number" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="go"
              onChange={(e) => setRaw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
          : <div className={`pad-number num ${raw ? '' : 'is-empty'}`} aria-live="polite" style={{ fontSize: raw.length > 9 ? Math.max(24, 500 / raw.length) : undefined }}>{raw || '0000'}<i className="caret" /></div>}
      </div>
      <div className="pad-note">
        <AnimatePresence mode="wait" initial={false}>
          {count > 0 ? (
            <motion.div key="dup" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
              {photos.length > 0
                ? <Segments label="This invoice already has a photo" value={mode} onChange={setMode} options={[{ value: 'add', label: `Add photo ${count + 1}` }, { value: 'replace', label: `Replace ${receiptName(photos.at(-1)!)}` }]} />
                : <span className="foot">{invoice} already has a photo. This will be photo {count + 1}.</span>}
            </motion.div>
          ) : !raw && suggestion ? (
            <motion.button key="next" className="btn small" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring} onClick={() => { tick(); setRaw(suggestion) }}>
              Next up: <span className="num">{suggestion}</span>
            </motion.button>
          ) : null}
        </AnimatePresence>
      </div>
      {!letters && (
        <div className="keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'ABC', '0', 'back'].map((k) => (
            <button key={k} className={k.length > 1 ? 'soft' : 'num'} aria-label={k === 'back' ? 'Delete' : k === 'ABC' ? 'Type letters' : k}
              onPointerDown={(e) => { e.preventDefault(); if (k !== 'ABC') press(k) }}
              onClick={(e) => { if (k === 'ABC') setLetters(true); else if (e.detail === 0) press(k) }}>
              {k === 'back' ? <Icon name="delete" size={27} weight={1.8} /> : k}
            </button>
          ))}
        </div>
      )}
      <button className="btn main wide" disabled={!invoice} onClick={go}><Icon name="camera" size={23} weight={2} />Open camera</button>
      {letters && <button className="btn wide" onClick={() => setLetters(false)}>Use number pad</button>}
    </div>
  )
}
