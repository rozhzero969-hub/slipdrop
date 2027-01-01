import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { clock, longDate } from '../lib/dates'
import { useImage } from '../lib/images'
import { receiptName } from '../lib/naming'
import { isOffline, removeReceipt, useReceipts, type Receipt } from '../lib/receipts'
import { Icon, Spinner } from '../ui/icons'
import { Dialog, spring, toast } from '../ui/kit'
import { RenameSheet } from '../ui/Rename'
import { ZoomImage } from '../ui/ZoomImage'
import type { Job } from './PhoneApp'

export function Detail({ id, canSend, onClose, onRetake }: { id: string | null; canSend: boolean; onClose: () => void; onRetake: (j: Job) => void }) {
  const r = useReceipts().rows.find((x) => x.id === id)
  useEffect(() => { if (id && !r) onClose() }, [id, r, onClose])   // deleted from the other side
  return <AnimatePresence>{r && <Page key={r.id} r={r} {...{ canSend, onClose, onRetake }} />}</AnimatePresence>
}

function Page({ r, canSend, onClose, onRetake }: { r: Receipt; canSend: boolean; onClose: () => void; onRetake: (j: Job) => void }) {
  const full = useImage(r.photo_path), thumb = useImage(r.thumb_path)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const src = full.url ?? thumb.url

  return (
    <motion.div className="detail" role="dialog" aria-label={`Receipt ${receiptName(r)}`} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={spring}>
      <header className="detail-bar">
        <button className="round" aria-label="Back" onClick={onClose}><Icon name="left" size={22} weight={2.3} /></button>
        <div><div className="head num">{receiptName(r)}</div><div className="foot">{longDate(r.taken_at)}, {clock(r.taken_at)}</div></div>
        <button className="round" aria-label="Delete" onClick={() => setDeleting(true)}><Icon name="trash" size={21} /></button>
      </header>
      <div className="detail-photo">
        {src ? <ZoomImage src={src} alt={`Receipt ${receiptName(r)}`} /> : full.failed ? <p className="foot">The photo didn’t load. It will try again once you’re back online.</p> : <Spinner size={28} />}
      </div>
      <footer className="detail-foot">
        <div className={`detail-state ${r.saved_at ? 'good' : ''}`}>
          <Icon name={r.entered_at ? 'done' : r.saved_at ? 'pc' : 'cloud'} size={19} weight={2.1} />
          {r.entered_at ? 'Entered' : r.saved_at ? `Saved on your PC at ${clock(r.saved_at)}` : 'Sent. Your PC saves it when SlipDrop is open there'}
        </div>
        <div className="detail-actions">
          <button className="btn" onClick={() => setRenaming(true)}><Icon name="pencil" size={20} />Edit number</button>
          {canSend && <button className="btn" onClick={() => onRetake({ invoice: r.invoice_number, replaces: r })}><Icon name="camera" size={21} />Retake</button>}
        </div>
      </footer>
      <RenameSheet receipt={renaming ? r : null} onClose={() => setRenaming(false)} />
      <Dialog open={deleting} title={`Delete ${receiptName(r)}?`} onClose={() => setDeleting(false)}
        choices={[{ label: 'Delete receipt', kind: 'danger', run: () => void removeReceipt(r).then(() => toast('Receipt deleted'), (e) => toast(isOffline(e) ? 'You’re offline. Delete it once you’re back online.' : 'The receipt wasn’t deleted. Try again.', true)) }, { label: 'Keep it' }]}>
        It disappears from the phone and the PC app. {r.saved_at && 'The file already saved in your PC folder stays there.'}
      </Dialog>
    </motion.div>
  )
}
