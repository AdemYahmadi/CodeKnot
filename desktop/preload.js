// The page has no access to Node or Electron, only to these few functions.

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  chooseFolder: () => ipcRenderer.send("choose-folder"),
  openRecent: (folder) => ipcRenderer.send("open-recent", folder),
  recent: () => ipcRenderer.invoke("recent"),
});

// Tells the window which theme the page has.
window.addEventListener("DOMContentLoaded", () => {
  const page = document.documentElement;
  const send = () => ipcRenderer.send("theme", page.dataset.theme);
  new MutationObserver(send).observe(page, { attributeFilter: ["data-theme"] });
  send();
});
