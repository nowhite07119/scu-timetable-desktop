const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("kebiaoAPI", {
  ocrClipboard: () => ipcRenderer.invoke("ocr-clipboard"),
  ocrFile: (filePath) => ipcRenderer.invoke("ocr-file", filePath),
  loadData: () => ipcRenderer.invoke("data-load"),
  saveData: (json) => ipcRenderer.invoke("data-save", json),
  backupData: () => ipcRenderer.invoke("data-backup"),
  listBackups: () => ipcRenderer.invoke("data-list-backups"),
  restoreBackup: name => ipcRenderer.invoke("data-restore-backup", name),
  deleteBackup: name => ipcRenderer.invoke("data-delete-backup", name),
  assistantLoad: () => ipcRenderer.invoke("assistant-load"),
  assistantSave: json => ipcRenderer.invoke("assistant-save", json),
  aiConfigLoad: () => ipcRenderer.invoke("ai-config-load"),
  aiConfigSave: config => ipcRenderer.invoke("ai-config-save", config),
  aiConfigClearKey: () => ipcRenderer.invoke("ai-config-clear-key"),
  aiPreview: input => ipcRenderer.invoke("ai-preview", input),
  aiChat: input => ipcRenderer.invoke("ai-chat", input),
  chooseSyncFolder: () => ipcRenderer.invoke("choose-sync-folder"),
  syncRead: folderPath => ipcRenderer.invoke("sync-read", folderPath),
  syncWrite: (folderPath, json) => ipcRenderer.invoke("sync-write", folderPath, json),
  readScheduleClipboard: () => ipcRenderer.invoke("read-schedule-clipboard"),
  openSchoolWindow: () => ipcRenderer.invoke("open-school-window"),
  openWidget: () => ipcRenderer.invoke("open-floating-widget"),
  onSchoolResult: callback => { ipcRenderer.on("school-timetable-result", (_event, data) => callback(data)); },
  widgetContext: context => ipcRenderer.send("widget-context", context),
  widgetData: () => ipcRenderer.invoke("widget-data"),
  openWidgetMenu: (x, y) => ipcRenderer.invoke("open-widget-menu", x, y),
  focusMain: () => ipcRenderer.invoke("focus-main-window"),
  onWidgetRefresh: callback => { ipcRenderer.on("widget-refresh", () => callback()); },
  getFilePath: (file) => {
    try {
      if (webUtils && webUtils.getPathForFile) return webUtils.getPathForFile(file);
    } catch (e) {}
    return file && file.path ? file.path : "";
  },
  isDesktop: true,
});
