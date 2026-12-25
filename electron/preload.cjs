const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('cutterDesktop', {
  isDesktop: true,
  getPathForFile: (file) => webUtils.getPathForFile(file),
  checkHealth: () => ipcRenderer.invoke('cutter:health'),
  openFileDialog: () => ipcRenderer.invoke('cutter:open-dialog'),
  registerFilePath: (filePath) => ipcRenderer.invoke('cutter:register-path', filePath),
  loadSampleClip: () => ipcRenderer.invoke('cutter:load-sample'),
  getInitialFile: () => ipcRenderer.invoke('cutter:get-initial-file'),
  chooseSavePath: (payload) => ipcRenderer.invoke('cutter:save-dialog', payload),
  runExport: (payload) => ipcRenderer.invoke('cutter:export', payload),
  cancelExport: () => ipcRenderer.invoke('cutter:cancel-export'),
  onExportProgress: (callback) => {
    const listener = (_evt, data) => callback(data);
    ipcRenderer.on('cutter:export-progress', listener);
    return () => ipcRenderer.removeListener('cutter:export-progress', listener);
  },
  onOpenFileEvent: (callback) => {
    const listener = (_evt, data) => callback(data);
    ipcRenderer.on('cutter:open-file-event', listener);
    return () => ipcRenderer.removeListener('cutter:open-file-event', listener);
  },
  showInFolder: (filePath) => ipcRenderer.invoke('cutter:show-in-folder', filePath),
  openFile: (filePath) => ipcRenderer.invoke('cutter:open-file', filePath),
});
