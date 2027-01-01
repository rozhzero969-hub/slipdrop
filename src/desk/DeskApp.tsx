import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Profile } from '../lib/auth'
import { clock, dayKey, dayTitle, fromKey, groupByDay, longDate } from '../lib/dates'
import { photoBlob, useImage } from '../lib/images'
import { fileNameFor, receiptName } from '../lib/naming'
import { isOffline, loadBack, markEntered, removeReceipt, searchServer, useDaysWithReceipts, useReceipts, type Receipt } from '../lib/receipts'
import { AccountRows, StorageRow } from '../ui/Account'
import { Icon, Spinner } from '../ui/icons'
import { Dialog, MonthPicker, Search, Sheet, soft, spring, Switch, toast } from '../ui/kit'
import { Mark } from '../ui/Mark'
import { RenameSheet } from '../ui/Rename'
import { ZoomImage } from '../ui/ZoomImage'
import { shell, type ShellSettings } from './bridge'
import { ensureFile, startSync, syncNow, useSync } from './sync'

type Pile = 'todo' | 'all' | 'done'
const PILES: { id: Pile; label: string; icon: string }[] = [
  { id: 'todo', label: 'To enter', icon: 'slip' },
  { id: 'done', label: 'Entered', icon: 'done' },
  { id: 'all', label: 'All receipts', icon: 'stack' },
]

export default function DeskApp({ profile }: { profile: Profile }) {
  const { rows, ready, live } = useReceipts()
  const sync = useSync()
  const [pile, setPile] = useState<Pile>('todo')
  const [day, setDay] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [prefs, setPrefs] = useState<ShellSettings | null>(null)
  const [settings, setSettings] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [update, setUpdate] = useState<string | null>(null)
  const days = useDaysWithReceipts(rows, dayKey)
  const query = text.trim().replace(/^#/, '').toLowerCase()
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => { void shell?.settings().then(setPrefs); return shell?.onUpdateReady(setUpdate) }, [])
  useEffect(startSync, [])
  useEffect(() => shell?.onOpen((id) => { setText(''); setDay(null); setPile('all'); setPicked(id) }), [])
  useEffect(() => {
    if (!query) return
    const t = setTimeout(() => void searchServer(query), 250)
    return () => clearTimeout(t)
  }, [query])

  const counts = { todo: rows.filter((r) => !r.entered_at).length, done: 0, all: 0 }
  const shown = useMemo(() => rows.filter((r) =>
    (query ? r.invoice_number.toLowerCase().includes(query) : pile === 'all' || (pile === 'done') === Boolean(r.entered_at)) && (!day || dayKey(r.taken_at) === day)), [rows, query, pile, day])
  const groups = useMemo(() => groupByDay(shown), [shown])
  const current = shown.find((r) => r.id === picked) ?? (picked ? rows.find((r) => r.id === picked) : undefined) ?? shown[0]

  const step = useCallback((by: number) => {
    const at = shown.findIndex((r) => r.id === current?.id)
    const next = shown[Math.min(shown.length - 1, Math.max(0, at + by))]
    if (next) { setPicked(next.id); list.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' }) }
  }, [shown, current])

  const enter = useCallback((r: Receipt) => {
    const at = shown.findIndex((x) => x.id === r.id)
    const next = shown[at + 1] ?? shown[at - 1]
    const done = !r.entered_at
    if (done && pile === 'todo' && !query) setPicked(next?.id ?? null)   // straight on to the next one
    markEntered(r, done).catch((e) => toast(isOffline(e) ? 'You’re offline, so that wasn’t saved. Try again in a moment.' : 'That wasn’t saved. Try again.', true))
  }, [shown, pile, query])

  const copyPicture = useCallback(async (r: Receipt) => {
    try {
      if (shell) { if (!(await ensureFile(r.id)) || !(await shell.copyPicture(r.id))) throw new Error() }
      else {
        const bmp = await createImageBitmap(await photoBlob(r.photo_path))
        const c = new OffscreenCanvas(bmp.width, bmp.height)
        c.getContext('2d')!.drawImage(bmp, 0, 0)
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': await c.convertToBlob() })])
      }
      toast('Picture copied')
    } catch { toast('The picture wasn’t copied. Try again.', true) }
  }, [])

  const reveal = async (r: Receipt) => {
    if (!prefs?.folder) return setSettings(true)
    if (!(await ensureFile(r.id)) || !(await shell!.reveal(r.id))) toast('The file couldn’t be found or downloaded. Check your internet.', true)
  }
  const download = async (r: Receipt) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await photoBlob(r.photo_path))
    a.download = fileNameFor(r)
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }

  const busyElsewhere = settings || renaming || deleting || Boolean(prefs && !prefs.folder)
  useEffect(() => {
    if (busyElsewhere) return
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); document.querySelector<HTMLInputElement>('.desk .search input')?.focus(); return }
      if (typing) { if (e.key === 'ArrowDown') { (e.target as HTMLInputElement).blur(); step(0) } return }
      if (!current) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); step(1) }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
      else if (e.key === 'Enter' && !(e.target as Element).matches?.('button:not(.slip)')) { e.preventDefault(); enter(current) }   // a button reached with Tab keeps Enter
      else if (e.key === 'Delete') setDeleting(true)
      else if ((e.ctrlKey || e.metaKey) && e.key === 'c' && !getSelection()?.toString()) void copyPicture(current)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [busyElsewhere, current, step, enter, copyPicture])

  if (shell && !prefs) return null
  if (prefs && !prefs.folder) return <FolderSetup prefs={prefs} onDone={(p) => { setPrefs(p); void syncNow() }} />

  return (
    // a mouse click lets go of the button again, so Enter and the arrows keep working on the receipt
    <div className={`desk ${shell ? 'in-shell' : ''}`} onClick={(e) => { if (e.detail) (e.target as Element).closest('button')?.blur() }}>
      <aside className="side">
        <div className="side-brand"><Mark size={30} /><span className="head">SlipDrop</span></div>
        <nav>
          {PILES.map((p) => (
            <button key={p.id} className="side-row" aria-current={pile === p.id && !query} onClick={() => { setPile(p.id); setText(''); setPicked(null) }}>
              {pile === p.id && !query && <motion.span className="side-on" layoutId="pile" transition={spring} />}
              <Icon name={p.icon} size={20} /><span className="grow">{p.label}</span>
              {p.id === 'todo' && counts.todo > 0 && <span className="badge num">{counts.todo}</span>}
            </button>
          ))}
        </nav>
        <div className="side-month">
          <MonthPicker value={day} days={days} onPick={(k) => { setDay(k); setPicked(null); if (k) { setPile('all'); void loadBack(fromKey(k)).catch(() => {}) } }} onMonth={(d) => void loadBack(d).catch(() => {})} />
        </div>
        <div className="side-end">
          {update && <button className="btn main small" onClick={() => shell!.restartToUpdate()}>Restart to update</button>}
          {prefs && (
            <button className={`side-folder ${sync.problem ? 'bad' : ''}`} title={prefs.folder ?? ''} onClick={() => void shell!.openFolder()}>
              <Icon name={sync.problem ? 'alert' : 'folder'} size={20} />
              <span className="grow"><b>{sync.busy ? `Saving ${sync.busy}…` : sync.problem ? 'Not saving' : folderName(prefs.folder!)}</b><small>{sync.problem ?? (live ? 'Receipts save here' : 'Reconnecting…')}</small></span>
            </button>
          )}
          <button className="side-row" onClick={() => setSettings(true)}><Icon name="gear" size={20} /><span className="grow">Settings</span></button>
        </div>
      </aside>

      <section className="pile">
        <header className="pile-bar"><Search value={text} onChange={(v) => { setText(v); setPicked(null) }} /></header>
        <div className="pile-scroll" ref={list}>
          <div className="pile-title">
            <h1 className="title-1">{query ? 'Results' : day ? dayTitle(day) : PILES.find((p) => p.id === pile)!.label}</h1>
            {day && <button className="link" onClick={() => setDay(null)}>Show all days</button>}
          </div>
          {groups.map((g) => (
            <div key={g.key} className="pile-day">
              {!day && <div className="day-head"><h2 className="title-3">{dayTitle(g.key)}</h2><span className="foot num">{g.rows.length}</span></div>}
              <div className="slips">
                <AnimatePresence initial={false} mode="popLayout">
                  {g.rows.map((r) => <Slip key={r.id} r={r} on={r.id === current?.id} landed={sync.landed.has(r.id)} onPick={() => setPicked(r.id)} onDrag={shell && (() => shell!.drag(r.id))} />)}
                </AnimatePresence>
              </div>
            </div>
          ))}
          {ready && !shown.length && (
            <div className="empty">
              <Icon name={pile === 'todo' && !query && !day ? 'done' : 'slip'} size={44} weight={1.3} />
              <div className="title-3">{query ? `No receipt matches “${text.trim()}”` : day ? 'No receipts on this day' : pile === 'todo' ? 'Nothing left to enter' : pile === 'done' ? 'Nothing entered yet' : 'No receipts yet'}</div>
              <p>{query ? 'Check the invoice number and try again.' : day ? 'Pick another day in the calendar.' : pile === 'done' ? 'Receipts you mark as entered are kept here.' : 'New receipts land here the moment you send them from your phone.'}</p>
            </div>
          )}
          {!ready && <div className="empty"><Spinner size={26} /></div>}
        </div>
      </section>

      <main className="view">
        <header className="view-bar">
          {current && (
            <>
              <button className="view-number num" title="Copy the invoice number" onClick={() => void navigator.clipboard.writeText(current.invoice_number).then(() => toast(`Copied ${current.invoice_number}`))}>
                {receiptName(current)}<Icon name="copy" size={18} />
              </button>
              <span className="foot view-when">{longDate(current.taken_at)}, {clock(current.taken_at)}</span>
            </>
          )}
          <span className="grow" />
          {prefs && <button className={`tool ${prefs.onTop ? 'on' : ''}`} title={prefs.onTop ? 'Stop keeping on top' : 'Keep on top of other windows'} aria-label="Keep on top of other windows" aria-pressed={prefs.onTop} onClick={() => void shell!.change({ onTop: !prefs.onTop }).then(setPrefs)}><Icon name="pin" size={20} /></button>}
        </header>
        {current ? (
          <>
            <Viewer key={current.photo_path} r={current} onDragOut={shell && (() => shell!.drag(current.id))} />
            <footer className="view-foot">
              <div className="tools">
                <button className="tool" title="Change the invoice number" aria-label="Change the invoice number" onClick={() => setRenaming(true)}><Icon name="pencil" size={20} /></button>
                <button className="tool" title="Copy picture (Ctrl+C)" aria-label="Copy picture" onClick={() => void copyPicture(current)}><Icon name="copy" size={20} /></button>
                {shell
                  ? <button className="tool" title="Show in folder" aria-label="Show in folder" onClick={() => void reveal(current)}><Icon name="folder" size={20} /></button>
                  : <button className="tool" title="Download" aria-label="Download" onClick={() => void download(current)}><Icon name="drag" size={20} /></button>}
                <button className="tool" title="Delete" aria-label="Delete" onClick={() => setDeleting(true)}><Icon name="trash" size={20} /></button>
              </div>
              {shell && <p className="foot view-tip">Drag it into your upload box</p>}
              <button className={`btn ${current.entered_at ? '' : 'main'}`} title="Enter" onClick={() => enter(current)}><Icon name={current.entered_at ? 'back' : 'check'} size={20} weight={2.4} />{current.entered_at ? 'Move back to To enter' : 'Mark as entered'}</button>
            </footer>
          </>
        ) : <div className="view-none" />}
      </main>

      <RenameSheet receipt={renaming && current ? current : null} onClose={() => setRenaming(false)} />
      <Dialog open={deleting && Boolean(current)} title={`Delete ${current ? receiptName(current) : ''}?`} onClose={() => setDeleting(false)}
        choices={[{ label: 'Delete receipt', kind: 'danger', run: () => current && void removeReceipt(current).then(() => toast('Receipt deleted'), (e) => toast(isOffline(e) ? 'You’re offline. Delete it once you’re back online.' : 'The receipt wasn’t deleted. Try again.', true)) }, { label: 'Keep it' }]}>
        It disappears from the phone and the PC app. {shell && 'The file in your folder stays there.'}
      </Dialog>
      <Sheet open={settings} onClose={() => setSettings(false)} title="Settings" right={<button className="link" onClick={() => setSettings(false)}>Done</button>}>
        <div className="stack desk-settings">
          <div className="group"><div className="row" style={{ minHeight: 68 }}><span className="face"><Icon name="person" size={24} /></span><span className="grow"><div className="head">{profile.display_name}</div><div className="foot">{profile.username}, receives receipts</div></span></div></div>
          {prefs && (
            <div>
              <div className="group">
                <div className="row"><Icon name="folder" size={22} /><span className="grow"><div>Save receipts in</div><div className="foot clip">{prefs.folder}</div></span><button className="link" onClick={() => void shell!.chooseFolder().then((p) => { setPrefs(p); void syncNow() })}>Change</button></div>
                <div className="row"><span className="grow">Make a folder for each day</span><Switch label="Make a folder for each day" on={prefs.byDay} onChange={(byDay) => void shell!.change({ byDay }).then(setPrefs)} /></div>
                <div className="row"><span className="grow">Notify me when a receipt arrives</span><Switch label="Notify me when a receipt arrives" on={prefs.notify} onChange={(notify) => void shell!.change({ notify }).then(setPrefs)} /></div>
                <div className="row"><span className="grow">Start with Windows</span><Switch label="Start with Windows" on={prefs.startWithWindows} onChange={(startWithWindows) => void shell!.change({ startWithWindows }).then(setPrefs)} /></div>
              </div>
              <p className="foot group-note">A new folder is used from the next receipt on. Files already saved stay where they are.</p>
            </div>
          )}
          <div className="group"><StorageRow /></div>
          <AccountRows profile={profile} />
        </div>
      </Sheet>
    </div>
  )
}

const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p

function Slip({ r, on, landed, onPick, onDrag }: { r: Receipt; on: boolean; landed: boolean; onPick: () => void; onDrag?: () => void }) {
  const { url } = useImage(r.thumb_path)
  return (
    <motion.button layout="position" data-id={r.id} className="slip" aria-pressed={on} exit={{ opacity: 0, scale: 0.85 }} transition={spring} onClick={onPick}
      draggable={Boolean(onDrag)} onDragStartCapture={(e) => { e.preventDefault(); onDrag?.() }}>
      <span className="slip-slot">
        {/* a receipt that just came in prints out of the slot */}
        {url ? <motion.img className="slip-paper" src={url} alt="" initial={landed ? { y: '-102%' } : false} animate={{ y: 0 }} transition={{ ...soft, stiffness: 120, damping: 24 }} /> : <span className="slip-paper slip-blank" />}
      </span>
      <span className="slip-name num">{receiptName(r)}</span>
      <span className={`slip-status ${r.entered_at ? 'good' : ''}`}>{r.entered_at ? <><Icon name="check" size={13} weight={2.8} />Entered</> : clock(r.taken_at)}</span>
    </motion.button>
  )
}

function Viewer({ r, onDragOut }: { r: Receipt; onDragOut?: () => void }) {
  const full = useImage(r.photo_path), thumb = useImage(r.thumb_path)
  const src = full.url ?? thumb.url
  return <div className="view-photo">{src ? <ZoomImage src={src} alt={`Receipt ${receiptName(r)}`} onDragOut={onDragOut} /> : full.failed ? <p className="foot">The photo didn’t load. It will try again once you’re back online.</p> : <Spinner size={28} />}</div>
}

function FolderSetup({ prefs, onDone }: { prefs: ShellSettings; onDone: (p: ShellSettings) => void }) {
  const done = (p: ShellSettings) => { if (p.folder) onDone(p) }
  return (
    <div className="setup">
      <div className="drag-strip" />
      <Mark />
      <h1 className="title-1">Where should receipts go?</h1>
      <p>Every receipt you send from your phone is saved here by itself, named after its invoice number.</p>
      <div className="setup-actions">
        <button className="btn main wide" onClick={() => void shell!.chooseFolder().then(done)}><Icon name="folder" size={22} />Choose a folder</button>
        <button className="btn wide" onClick={() => void shell!.change({ folder: prefs.suggested }).then(done)}>Use a Receipts folder in Documents</button>
      </div>
    </div>
  )
}
