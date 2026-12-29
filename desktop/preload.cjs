const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronBridge', {
  setMenuLanguage: (language) => ipcRenderer.invoke('app:set-menu-language', language),
});
