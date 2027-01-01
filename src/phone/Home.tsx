import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { clock, dayKey, dayTitle, fromKey, groupByDay } from '../lib/dates'
import { useImage } from '../lib/images'
import { receiptName } from '../lib/naming'
import { discard, kick, useOutbox, type Waiting } from '../lib/outbox'
import { loadBack, searchServer, useDaysWithReceipts, useReceipts, type Receipt } from '../lib/receipts'
import { Icon, Spinner } from '../ui/icons'
import { Dialog, MonthPicker, Search, Sheet, spring } from '../ui/kit'

interface Item { key: string; taken_at: string; name: string; receipt?: Receipt; waiting?: Waiting }

export function Home({ canSend, onNew, onOpen, onSettings }: { canSend: boolean; onNew: () => void; onOpen: (id: string) => void; onSettings: () => void }) {
  const { rows, ready, from } = useReceipts()
  const waiting = useOutbox()
  const [text, setText] = useState('')
  const [day, setDay] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [stuck, setStuck] = useState<Waiting | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const days = useDaysWithReceipts(rows, dayKey)
  const query = text.trim().replace(/^#/, '').toLowerCase()

  useEffect(() => {
    if (!query) return
    const t = setTimeout(() => void searchServer(query), 280)
    return () => clearTimeout(t)
  }, [query])

  const groups = useMemo(() => {
    const pending = new Set(waiting.map((w) => w.item.id))
    const all: Item[] = [
      ...waiting.map((w) => ({ key: w.item.id, taken_at: w.item.takenAt, name: w.item.invoice, waiting: w })),
      ...rows.filter((r) => !pending.has(r.id)).map((r) => ({ key: r.id, taken_at: r.taken_at, name: receiptName(r), receipt: r })),
    ]
    const shown = all.filter((i) => (query ? i.name.toLowerCase().includes(query) : i.receipt && !day ? Date.parse(i.taken_at) >= from || !Number.isFinite(from) : true) && (!day || dayKey(i.taken_at) === day))
    return groupByDay(shown.sort((a, b) => (a.taken_at < b.taken_at ? 1 : -1)))
  }, [rows, waiting, query, day, from])

  const empty = ready && !groups.length
  return (
    <div className="home">
      <header className={`home-bar ${scrolled ? 'is-scrolled' : ''}`}>
        <button className="round" aria-label="Pick a day" aria-pressed={Boolean(day)} onClick={() => setPicking(true)}><Icon name="calendar" size={22} /></button>
        <span className="head home-small" aria-hidden>Receipts</span>
        <button className="round" aria-label="Settings" onClick={onSettings}><Icon name="person" size={22} /></button>
      </header>
      <div className="home-scroll" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 44)}>
        <h1 className="title-1">Receipts</h1>
        <Search value={text} onChange={setText} />
        {day && (
          <button className="day-chip" onClick={() => setDay(null)} aria-label={`Showing ${dayTitle(day)}. Show all days`}>
            {dayTitle(day)} <Icon name="x" size={15} weight={2.8} />
          </button>
        )}
        {groups.map((g) => (
          <section key={g.key}>
            <div className="day-head"><h2 className="title-3">{dayTitle(g.key)}</h2><span className="foot num">{g.rows.length}</span></div>
            <div className="slips">
              <AnimatePresence initial={false} mode="popLayout">
                {g.rows.map((i) => (
                  <motion.button key={i.key} layout="position" className="slip" initial={{ opacity: 0, scale: 0.8, y: -24 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.8 }} transition={spring}
                    onClick={() => { if (i.receipt) onOpen(i.key); else if (i.waiting!.state === 'stuck') setStuck(i.waiting!); else kick() }}>
                    {i.waiting ? <img className="slip-paper" src={i.waiting.thumbUrl} alt="" /> : <Thumb r={i.receipt!} />}
                    <span className="slip-name num">{i.name}</span>
                    <Status item={i} />
                  </motion.button>
                ))}
              </AnimatePresence>
            </div>
          </section>
        ))}
        {!ready && !groups.length && <div className="empty"><Spinner size={28} /></div>}
        {empty && (
          <div className="empty">
            <Icon name="slip" size={46} weight={1.3} />
            <div className="title-3">{query ? `No receipt matches “${text.trim()}”` : day ? 'No receipts on this day' : 'No receipts yet'}</div>
            <p>{query ? 'Check the invoice number and try again.' : day ? 'Pick another day in the calendar.' : canSend ? 'Tap New receipt, enter the invoice number and take the photo. It shows up on your PC by itself.' : 'Receipts sent from the phone show up here.'}</p>
          </div>
        )}
      </div>
      {canSend && (
        <div className="home-foot">
          <button className="btn main new" onClick={onNew}><Icon name="camera" size={25} weight={2} />New receipt</button>
        </div>
      )}
      <Sheet open={picking} onClose={() => setPicking(false)} title="Pick a day" left={day && <button className="link" onClick={() => { setDay(null); setPicking(false) }}>Show all</button>}
        right={<button className="link" onClick={() => setPicking(false)}>Done</button>}>
        <div className="group" style={{ padding: 14 }}>
          <MonthPicker value={day} days={days} onMonth={(d) => void loadBack(d).catch(() => {})} onPick={(k) => { setDay(k); if (k) void loadBack(fromKey(k)).catch(() => {}); setPicking(false) }} />
        </div>
      </Sheet>
      <Dialog open={Boolean(stuck)} title={`${stuck?.item.invoice} wasn’t sent`} onClose={() => setStuck(null)}
        choices={[{ label: 'Try again', kind: 'main', run: kick }, { label: 'Delete photo', kind: 'danger', run: () => stuck && void discard(stuck.item.id) }, { label: 'Keep for later' }]}>
        {stuck?.problem} The photo is still safe on this phone.
      </Dialog>
    </div>
  )
}

function Thumb({ r }: { r: Receipt }) {
  const { url } = useImage(r.thumb_path)
  return url ? <img className="slip-paper" src={url} alt="" /> : <span className="slip-paper slip-blank" />
}

function Status({ item }: { item: Item }) {
  const w = item.waiting
  if (w?.state === 'sending') {
    return <span className="slip-status"><svg width="14" height="14" viewBox="0 0 20 20" aria-hidden><circle cx="10" cy="10" r="8" fill="none" stroke="var(--fill-2)" strokeWidth="3.400" /><circle cx="10" cy="10" r="8" fill="none" stroke="var(--tint)" strokeWidth="3.400" strokeLinecap="round" pathLength={1} strokeDasharray={`${w.progress} 1`} transform="rotate(-90 10 10)" style={{ transition: 'stroke-dasharray .3s' }} /></svg>Sending</span>
  }
  if (w?.state === 'stuck') return <span className="slip-status bad"><Icon name="alert" size={14} weight={2.3} />Not sent</span>
  if (w) return <span className="slip-status"><Icon name="clock" size={14} weight={2.3} />Waiting</span>
  if (item.receipt!.saved_at) return <span className="slip-status good"><Icon name="pc" size={14} weight={2.3} />On your PC</span>
  return <span className="slip-status"><Icon name="check" size={14} weight={2.6} />Sent {clock(item.taken_at)}</span>
}
