/** What the Windows shell can do for the page. Undefined in a normal browser. */
export interface SaveRequest {
  id: string
  version: number
  invoice_number: string
  page: number
  taken_at: string
}
export type SaveResult =
  | { status: 'saved'; path: string; fresh: boolean }
  | { status: 'need-photo' }
  | { status: 'no-folder' }
  | { status: 'failed'; reason: string }

export interface ShellSettings {
  folder: string | null
  suggested: string
  byDay: boolean
  startWithWindows: boolean
  notify: boolean
  onTop: boolean
}

export interface Shell {
  settings(): Promise<ShellSettings>
  change(patch: Partial<Omit<ShellSettings, 'suggested'>>): Promise<ShellSettings>
  chooseFolder(): Promise<ShellSettings>
  openFolder(): Promise<void>
  save(r: SaveRequest, photo?: ArrayBuffer): Promise<SaveResult>
  has(id: string): Promise<boolean>
  reveal(id: string): Promise<boolean>
  copyPicture(id: string): Promise<boolean>
  drag(id: string): void
  notify(n: { title: string; body: string; id?: string }): void
  restartToUpdate(): void
  onOpen(f: (id: string) => void): () => void
  onUpdateReady(f: (version: string) => void): () => void
}

declare global {
  interface Window { shell?: Shell }
}
export const shell = window.shell
