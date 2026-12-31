const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronBridge', {
  setMenuLanguage: (language) => ipcRenderer.invoke('app:set-menu-language', language),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  getUpdateStartupState: () => ipcRenderer.invoke('app:get-update-startup-state'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  cancelUpdateCheck: () => ipcRenderer.invoke('app:cancel-update-check'),
  openUpdateDownload: (downloadUrl) => ipcRenderer.invoke('app:open-update-download', downloadUrl),
  downloadUpdate: (packageType) => ipcRenderer.invoke('app:download-update', packageType),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  restartApp: () => ipcRenderer.invoke('app:restart'),
});
