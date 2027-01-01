import { contextBridge, ipcRenderer } from 'electron'
import type { Shell } from '../src/desk/bridge'

const on = <T,>(channel: string) => (f: (v: T) => void) => {
  const g = (_: unknown, v: T) => f(v)
  ipcRenderer.on(channel, g)
  return () => { ipcRenderer.removeListener(channel, g) }
}

const shell: Shell = {
  settings: () => ipcRenderer.invoke('settings'),
  change: (p) => ipcRenderer.invoke('change', p),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  save: (r, photo) => ipcRenderer.invoke('save', r, photo),
  has: (id) => ipcRenderer.invoke('has', id),
  reveal: (id) => ipcRenderer.invoke('reveal', id),
  copyPicture: (id) => ipcRenderer.invoke('copy-picture', id),
  drag: (id) => ipcRenderer.send('drag', id),
  notify: (n) => ipcRenderer.send('notify', n),
  restartToUpdate: () => ipcRenderer.send('restart-to-update'),
  onOpen: on('open-receipt'),
  onUpdateReady: on('update-ready'),
}
contextBridge.exposeInMainWorld('shell', shell)
