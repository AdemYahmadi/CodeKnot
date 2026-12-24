const { Menu } = require("electron");
const path = require("node:path");

function createMenu({ recent, hasProject, chooseFolder, openFolder, closeProject, clearRecent }) {
  const isMac = process.platform === "darwin";
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: "appMenu" }] : []),
    {
      label: "File",
      submenu: [
        { label: "Open Folder…", accelerator: "CmdOrCtrl+O", click: chooseFolder },
        {
          label: "Open Recent",
          submenu: [
            ...recent.map((folder) => ({
              label: path.basename(folder) || folder,
              toolTip: folder,
              click: () => openFolder(folder),
            })),
            ...(recent.length ? [{ type: "separator" }] : []),
            { label: "Clear Menu", enabled: recent.length > 0, click: clearRecent },
          ],
        },
        { type: "separator" },
        { label: "Close Project", accelerator: "CmdOrCtrl+Shift+W", enabled: hasProject, click: closeProject },
        { role: isMac ? "close" : "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ]));
}

module.exports = { createMenu };
