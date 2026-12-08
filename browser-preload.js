const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("schoolAPI", {
  navigate: (action, address) => ipcRenderer.invoke("school-navigate", action, address),
  read: () => ipcRenderer.invoke("school-read-timetable"),
  onBlocked: callback => { ipcRenderer.on("school-blocked", () => callback()); },
});
