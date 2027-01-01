import { useSyncExternalStore } from 'react'
import { photoBlob } from '../lib/images'
import { receiptName } from '../lib/naming'
import { getReceipt, markSaved, onChange, putReceipt, unsavedReceipts, type Receipt } from '../lib/receipts'
import { shell } from './bridge'

/** Writes every receipt the phone sends into the folder, and tells the phone once it's there. */
export interface SyncState { busy: number; problem: 'folder' | string | null; landed: ReadonlySet<string> }
let state: SyncState = { busy: 0, problem: null, landed: new Set() }
const listeners = new Set<() => void>()
const set = (p: Partial<SyncState>) => { state = { ...state, ...p }; listeners.forEach((l) => l()) }

let running = false
let again = false

export async function syncNow() {
  if (!shell) return
  if (running) { again = true; return }
  running = true
  try {
    do {
      again = false
      const todo = await unsavedReceipts()
      if (todo.length) set({ busy: todo.length })
      const fresh: Receipt[] = []
      let problem: SyncState['problem'] = null
      for (const r of todo) {
        putReceipt(r)
        const res = await keep(r)
        if (res === 'folder') { problem = 'folder'; break }
        if (typeof res === 'string') problem = res
        else if (res) { fresh.push(r); set({ landed: new Set([...state.landed, r.id]) }) }
        set({ busy: Math.max(0, state.busy - 1) })
      }
      set({ busy: 0, problem })
      announce(fresh)
    } while (again)
  } catch { set({ busy: 0 }) /* offline: the next wake-up tries again */ }
  finally { running = false }
}

/** true = a new file was written, false = it was already fine, text = what went wrong */
async function keep(r: Receipt): Promise<boolean | string> {
  const ask = { id: r.id, version: r.version, invoice_number: r.invoice_number, page: r.page, taken_at: r.taken_at }
  let res = await shell!.save(ask)
  if (res.status === 'need-photo') {
    let photo: Blob
    try { photo = await photoBlob(r.photo_path) } catch { return false }
    res = await shell!.save(ask, await photo.arrayBuffer())
  }
  if (res.status === 'no-folder') return 'folder'
  if (res.status === 'failed') return res.reason
  await markSaved(r.id).catch(() => {})
  return res.status === 'saved' && res.fresh
}

function announce(fresh: Receipt[]) {
  if (!fresh.length) return
  const names = fresh.map(receiptName)
  shell!.notify({
    title: fresh.length === 1 ? `Receipt ${names[0]} arrived` : `${fresh.length} receipts arrived`,
    body: fresh.length === 1 ? 'Saved in your folder, ready to upload.' : `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}`,
    id: fresh.at(-1)!.id,
  })
}

/** Makes sure the file is on this PC, for example after moving to a new computer. */
export async function ensureFile(id: string): Promise<boolean> {
  if (!shell) return false
  if (await shell.has(id)) return true
  const r = getReceipt(id)
  if (!r) return false
  await keep(r)
  return shell.has(id)
}

export function startSync() {
  if (!shell) return () => {}
  const off = onChange(() => void syncNow())
  const timer = setInterval(() => void syncNow(), 60_000)
  void syncNow()
  return () => { off(); clearInterval(timer) }
}

export const useSync = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => state)
