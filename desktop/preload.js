const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  chooseFolder: () => ipcRenderer.send("choose-folder"),
  openRecent: (folder) => ipcRenderer.send("open-recent", folder),
  recent: () => ipcRenderer.invoke("recent"),
});

window.addEventListener("DOMContentLoaded", () => {
  const page = document.documentElement;
  const send = () => ipcRenderer.send("theme", page.dataset.theme);
  new MutationObserver(send).observe(page, { attributeFilter: ["data-theme"] });
  send();
});
