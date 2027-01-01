import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, screen, shell, Tray } from 'electron'
import updater from 'electron-updater'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { SaveRequest, ShellSettings } from '../src/desk/bridge'
import { Vault } from './vault'

if (process.env.SLIPDROP_DATA) app.setPath('userData', process.env.SLIPDROP_DATA)   // tests keep their own data
if (!app.requestSingleInstanceLock()) app.quit()
app.setAppUserModelId('app.slipdrop.desktop')
app.commandLine.appendSwitch('disable-component-update')

const PAGE = join(__dirname, 'renderer')
const ICON = join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png')

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

// ── settings ──

type Saved = Omit<ShellSettings, 'suggested'> & { bounds?: Electron.Rectangle; maximized?: boolean; toldTray?: boolean }
const file = () => join(app.getPath('userData'), 'settings.json')
let saved: Saved = { folder: null, byDay: false, startWithWindows: true, notify: true, onTop: false }
const load = () => { try { saved = { ...saved, ...(JSON.parse(readFileSync(file(), 'utf8')) as Saved) } } catch { /* first start */ } }
const store = () => { try { writeFileSync(file(), JSON.stringify(saved, null, 2)) } catch { /* keep going with what's in memory */ } }
const settings = (): ShellSettings => ({
  folder: saved.folder, suggested: join(app.getPath('documents'), 'Receipts'), byDay: saved.byDay,
  startWithWindows: saved.startWithWindows, notify: saved.notify, onTop: saved.onTop,
})
function autostart() {
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin: saved.startWithWindows, args: ['--hidden'] })
}

// ── window ──

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

const overlay = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#ffffff' : '#1c1c1e', height: 52 })

function show() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function createWindow() {
  const b = saved.bounds
  const visible = b && screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80)
  win = new BrowserWindow({
    width: 1180, height: 780, ...(visible ? b : {}), minWidth: 780, minHeight: 520,
    title: 'SlipDrop', icon: ICON, show: false, alwaysOnTop: saved.onTop,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#000000' : '#f2f2f7',
    titleBarStyle: 'hidden', titleBarOverlay: overlay(),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  })
  if (saved.maximized) win.maximize()
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) show() })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_, what, ok) => ok(what === 'clipboard-sanitized-write'))
  win.on('close', (e) => {
    if (win) { saved.maximized = win.isMaximized(); saved.bounds = win.getNormalBounds(); store() }
    if (quitting) return
    e.preventDefault()          // keep receiving in the background
    win?.hide()
    if (!saved.toldTray) {
      saved.toldTray = true
      store()
      new Notification({ title: 'SlipDrop is still running', body: 'Receipts keep arriving in your folder. Open or quit it from the icon next to the clock.', icon: ICON }).show()
    }
  })
  void win.loadURL('app://slipdrop/index.html')
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16, quality: 'best' }))
  tray.setToolTip('SlipDrop')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open SlipDrop', click: show },
    { label: 'Open receipts folder', click: () => { if (saved.folder) void shell.openPath(saved.folder) } },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit() } },
  ]))
  tray.on('click', show)
}

// ── what the page may ask for ──

const vault = new Vault(join(app.getPath('userData'), 'saved-receipts.json'), (p) => shell.trashItem(p))

const text = (v: unknown, max = 200) => { if (typeof v !== 'string' || v.length > max) throw new Error('bad value'); return v }
function request(v: unknown): SaveRequest {
  const r = v as SaveRequest
  if (!Number.isInteger(r.version) || !Number.isInteger(r.page) || Number.isNaN(Date.parse(text(r.taken_at)))) throw new Error('bad value')
  return { id: text(r.id), invoice_number: text(r.invoice_number, 40), version: r.version, page: r.page, taken_at: r.taken_at }
}

function answerPage() {
  ipcMain.handle('settings', settings)
  ipcMain.handle('change', (_, p: Partial<Saved>) => {
    if (typeof p.byDay === 'boolean') saved.byDay = p.byDay
    if (typeof p.notify === 'boolean') saved.notify = p.notify
    if (typeof p.startWithWindows === 'boolean') { saved.startWithWindows = p.startWithWindows; autostart() }
    if (typeof p.onTop === 'boolean') { saved.onTop = p.onTop; win?.setAlwaysOnTop(p.onTop) }
    if (p.folder === settings().suggested) saved.folder = p.folder   // any other folder goes through the picker
    store()
    return settings()
  })
  ipcMain.handle('choose-folder', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose where receipts are saved', defaultPath: saved.folder ?? app.getPath('documents'), buttonLabel: 'Save receipts here', properties: ['openDirectory', 'createDirectory'] })
    if (!r.canceled && r.filePaths[0]) { saved.folder = r.filePaths[0]; store() }
    return settings()
  })
  ipcMain.handle('open-folder', async () => { if (saved.folder) { await mkdir(saved.folder, { recursive: true }).catch(() => {}); await shell.openPath(saved.folder) } })
  ipcMain.handle('save', (_, r: unknown, photo?: ArrayBuffer) => vault.save(saved.folder, saved.byDay, request(r), photo && new Uint8Array(photo)))
  ipcMain.handle('has', (_, id: unknown) => vault.path(text(id)) !== null)
  ipcMain.handle('reveal', (_, id: unknown) => { const p = vault.path(text(id)); if (p) shell.showItemInFolder(p); return p !== null })
  ipcMain.handle('copy-picture', async (_, id: unknown) => {
    const p = vault.path(text(id))
    if (!p) return false
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(nativeImage.createFromPath(p).toPNG())], { type: 'image/png' }) })])
    return true
  })
  ipcMain.on('drag', (e, id: unknown) => {
    const p = vault.path(text(id))
    if (!p) return
    const picture = nativeImage.createFromPath(p)
    e.sender.startDrag({ file: p, icon: picture.isEmpty() ? nativeImage.createFromPath(ICON).resize({ width: 64 }) : picture.resize({ height: 120, quality: 'good' }) })
  })
  ipcMain.on('notify', (_, n: { title: string; body: string; id?: string }) => {
    if (!saved.notify || !Notification.isSupported()) return
    const note = new Notification({ title: text(n.title), body: text(n.body), icon: ICON })
    note.on('click', () => { show(); if (n.id) win?.webContents.send('open-receipt', n.id) })
    note.show()
  })
  ipcMain.on('restart-to-update', () => { quitting = true; updater.autoUpdater.quitAndInstall(true, true) })
}

// ── start ──

app.on('second-instance', show)
app.on('before-quit', () => { quitting = true })
app.on('window-all-closed', () => { /* lives in the tray */ })

void app.whenReady().then(async () => {
  load()
  await vault.open()
  Menu.setApplicationMenu(null)
  protocol.handle('app', async (r) => {
    const path = normalize(join(PAGE, decodeURIComponent(new URL(r.url).pathname)))
    if (!path.startsWith(PAGE + sep) || !existsSync(path)) return new Response('Not found', { status: 404 })
    const res = await net.fetch(pathToFileURL(path).href)
    const headers = new Headers(res.headers)
    headers.set('Content-Security-Policy', `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' ${process.env.SLIPDROP_API_ORIGINS ?? __API_ORIGINS__}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`)
    return new Response(res.body, { status: res.status, headers })
  })
  answerPage()
  createWindow()
  createTray()
  if (!existsSync(file())) store()
  autostart()
  nativeTheme.on('updated', () => { if (process.platform === 'win32') win?.setTitleBarOverlay(overlay()) })

  if (app.isPackaged) {
    const { autoUpdater } = updater
    autoUpdater.on('update-downloaded', (i) => win?.webContents.send('update-ready', i.version))
    autoUpdater.on('error', () => {})
    const look = () => { void autoUpdater.checkForUpdates().catch(() => {}) }
    look()
    setInterval(look, 6 * 3600_000)
  }
})

declare const __API_ORIGINS__: string
