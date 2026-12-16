const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktopApp', {
  savePDF: (defaultName, bytes, fileId) => ipcRenderer.invoke('save-pdf', { defaultName, bytes, fileId }),
  openLargePDF: (file) => ipcRenderer.invoke('large-pdf:open', webUtils.getPathForFile(file)),
  readLargePDF: (id, begin, end) => ipcRenderer.invoke('large-pdf:read', id, begin, end),
  expandLargePDF: (id, options) => ipcRenderer.invoke('large-pdf:expand', id, options),
  releaseLargePDF: (id) => ipcRenderer.invoke('large-pdf:release', id),
  isDesktop: true,
});
