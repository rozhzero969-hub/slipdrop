import { useEffect, useState } from 'react'
import { cleanInvoice, receiptName } from '../lib/naming'
import { isOffline, renumber, type Receipt } from '../lib/receipts'
import { Sheet, toast } from './kit'

export function RenameSheet({ receipt, onClose }: { receipt: Receipt | null; onClose: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (receipt) setText(receipt.invoice_number) }, [receipt])
  const clean = cleanInvoice(text)
  async function save() {
    if (!receipt || !clean || busy) return
    if (clean === receipt.invoice_number) return onClose()
    setBusy(true)
    try {
      const r = await renumber(receipt.id, clean)
      toast(`Renamed to ${receiptName(r)}`)
      onClose()
    } catch (e) { toast(isOffline(e) ? 'You’re offline. Rename it once you’re back online.' : 'The number wasn’t changed. Try again.', true) }
    setBusy(false)
  }
  return (
    <Sheet open={Boolean(receipt)} onClose={onClose} title="Invoice number" left={<button className="link" onClick={onClose}>Cancel</button>} right={<button className="link" disabled={!clean || busy} onClick={() => void save()}>Save</button>}>
      <div className="group"><div className="row">
        <input className="field num" style={{ fontSize: 22, fontWeight: 600, height: 56 }} autoFocus value={text} aria-label="Invoice number" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="done"
          onFocus={(e) => e.currentTarget.select()} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
      </div></div>
      <p className="foot" style={{ margin: '8px 18px 0' }}>The file on your PC is renamed too.</p>
    </Sheet>
  )
}
