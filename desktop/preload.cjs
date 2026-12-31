const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronBridge', {
  setMenuLanguage: (language) => ipcRenderer.invoke('app:set-menu-language', language),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  cancelUpdateCheck: () => ipcRenderer.invoke('app:cancel-update-check'),
  openUpdateDownload: (downloadUrl) => ipcRenderer.invoke('app:open-update-download', downloadUrl),
  downloadUpdate: (packageType) => ipcRenderer.invoke('app:download-update', packageType),
  onUpdateDownloadProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('app:update-download-progress', listener);
    return () => ipcRenderer.removeListener('app:update-download-progress', listener);
  },
  installPacmanUpdate: () => ipcRenderer.invoke('app:install-pacman-update'),
  installAppImageUpdate: () => ipcRenderer.invoke('app:install-appimage-update'),
  restartApp: () => ipcRenderer.invoke('app:restart'),
});
