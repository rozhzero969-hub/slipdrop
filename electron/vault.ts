import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { SaveRequest, SaveResult } from '../src/desk/bridge'
import { dayKey } from '../src/lib/dates'
import { fileNameFor } from '../src/lib/naming'

interface Kept { path: string; version: number }

const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)

/**
 * Puts receipts in the chosen folder and remembers which file belongs to which receipt, so a changed
 * invoice number renames the file and a retaken photo replaces it. Files SlipDrop didn't make are never touched.
 */
export class Vault {
  private kept: Record<string, Kept> = {}
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private ledger: string, private toBin: (path: string) => Promise<void>) {}

  async open() {
    try { this.kept = JSON.parse(await readFile(this.ledger, 'utf8')) as Record<string, Kept> } catch { this.kept = {} }
  }

  path(id: string): string | null {
    const k = this.kept[id]
    return k && existsSync(k.path) ? k.path : null
  }

  save(folder: string | null, byDay: boolean, r: SaveRequest, photo?: Uint8Array): Promise<SaveResult> {
    const job = this.queue.then(() => this.store(folder, byDay, r, photo)).catch((e: NodeJS.ErrnoException): SaveResult => ({
      status: 'failed',
      reason: e.code === 'ENOSPC' ? 'The disk is full.' : e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES' ? 'Windows wouldn’t let SlipDrop write there. Is the file open in another program?' : 'The folder can’t be reached.',
    }))
    this.queue = job
    return job
  }

  private async store(folder: string | null, byDay: boolean, r: SaveRequest, photo?: Uint8Array): Promise<SaveResult> {
    const mine = this.path(r.id)
    const name = fileNameFor(r)
    if (mine && this.kept[r.id].version === r.version) {
      if (!this.named(mine, name)) {
        const to = await this.clear(join(dirname(mine), name), r.id)
        await rename(mine, to)
        await this.remember(r.id, { path: to, version: r.version })
        return { status: 'saved', path: to, fresh: false }
      }
      return { status: 'saved', path: mine, fresh: false }
    }
    if (!folder) return { status: 'no-folder' }
    if (!photo) return { status: 'need-photo' }

    if (!existsSync(folder)) await mkdir(folder, { recursive: true })
    const dir = mine ? dirname(mine) : byDay ? join(folder, dayKey(r.taken_at)) : folder
    await mkdir(dir, { recursive: true })
    const to = mine && this.named(mine, name) ? mine : await this.clear(join(dir, name), r.id)
    // write beside it, then swap in one go: an upload box never sees half a picture
    const draft = join(dir, `.${r.id}.part`)
    await writeFile(draft, photo)
    if ((await stat(draft)).size !== photo.byteLength) throw new Error('short write')
    await rename(draft, to)
    if (mine && !same(mine, to)) await unlink(mine).catch(() => {})
    await this.remember(r.id, { path: to, version: r.version })
    return { status: 'saved', path: to, fresh: !mine }
  }

  /** "0088.jpg", or "0088 copy.jpg" when 0088.jpg was someone else's. */
  private named(path: string, name: string) {
    const stem = basename(name, extname(name))
    const have = basename(path, extname(path))
    return same(have, stem) || (have.toLowerCase().startsWith(`${stem.toLowerCase()} copy`) && /^ copy( \d+)?$/i.test(have.slice(stem.length)))
  }

  /** Makes room for a file name without losing anything that's already there. */
  private async clear(want: string, id: string): Promise<string> {
    if (!existsSync(want)) return want
    const owner = Object.keys(this.kept).find((k) => same(this.kept[k].path, want))
    if (owner === id) return want
    if (owner) {
      // ours, but that receipt has since been deleted or renumbered: the name belongs to this one now
      await this.toBin(want)
      delete this.kept[owner]
      if (!existsSync(want)) return want
    }
    const ext = extname(want), stem = want.slice(0, -ext.length)
    for (let n = 1; ; n++) {
      const p = `${stem} copy${n > 1 ? ` ${n}` : ''}${ext}`
      if (!existsSync(p)) return p
    }
  }

  private async remember(id: string, k: Kept) {
    this.kept[id] = k
    await mkdir(dirname(this.ledger), { recursive: true })
    await writeFile(`${this.ledger}.new`, JSON.stringify(this.kept))
    await rename(`${this.ledger}.new`, this.ledger)
  }
}
