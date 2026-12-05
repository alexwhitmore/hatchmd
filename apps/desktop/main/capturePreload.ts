import { contextBridge, ipcRenderer } from 'electron'

// The capture box's only surface: save one capture, put the box away, hear when it opens
contextBridge.exposeInMainWorld('hatchCapture', {
  save: (text: string) => ipcRenderer.invoke('capture:save', text),
  hide: () => ipcRenderer.send('capture:hide'),
  onOpen: (fn: (state: { text: string; section: string }) => void) => {
    const on = (_e: unknown, state: { text: string; section: string }) => fn(state)
    ipcRenderer.on('capture:open', on)
    return () => ipcRenderer.removeListener('capture:open', on)
  },
})
