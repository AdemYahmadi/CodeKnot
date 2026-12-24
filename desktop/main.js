// The desktop app: a window for the web page, and the Python server behind it.

const { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, screen, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createMenu } = require("./menu");
const { WEB_DIR, startServer } = require("./server");
const { readState, saveState } = require("./state");
const { fitBounds, usualBounds } = require("./bounds");

// The port of the server is different every time. With an address that stays the
// same, the page finds the theme and the layouts it has stored.
const ORIGIN = "codeknot://app";
const WELCOME_DIR = path.join(__dirname, "welcome");
const BACKGROUND = { dark: "#0e0e11", light: "#fafafa" };
const MIN_SIZE = { width: 640, height: 480 };
const MAX_RECENT = 8;
// Nothing from other servers. The page has a small inline script and inline styles.
const CONTENT_POLICY = "default-src 'self' 'unsafe-inline' data: blob:; object-src 'none'; base-uri 'none'";

protocol.registerSchemesAsPrivileged([
  { scheme: "codeknot", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let window = null;
let server = null;
let isOpening = false;

// The data comes from the server, and the files of the page directly from their folder.
async function answer(request) {
  const { host, pathname, search } = new URL(request.url);
  if (host !== "app" || request.method !== "GET") return new Response(null, { status: 404 });
  let response;
  if (pathname.endsWith(".json")) {
    if (!server) return Response.json({ error: "No folder is open." }, { status: 400 });
    response = await net.fetch(server.url + pathname + search);
  } else {
    const file = findFile(decodeURIComponent(pathname));
    if (!file) return new Response(null, { status: 404 });
    response = await net.fetch(pathToFileURL(file).href);
  }
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CONTENT_POLICY);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

function findFile(pathname) {
  const isWelcome = pathname.startsWith("/welcome/");
  const folder = isWelcome ? WELCOME_DIR : WEB_DIR;
  const name = isWelcome ? pathname.slice("/welcome".length) : pathname;
  const file = path.join(folder, name.endsWith("/") ? `${name}index.html` : name);
  return file.startsWith(folder + path.sep) && fs.existsSync(file) ? file : null;
}

function createWindow() {
  const { bounds, isMaximized, theme = "dark" } = readState();
  nativeTheme.themeSource = theme;
  const display = bounds ? screen.getDisplayMatching(bounds) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  window = new BrowserWindow({
    ...(bounds ? fitBounds(bounds, display.workArea) : usualBounds(display.workArea)),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: "CodeKnot",
    backgroundColor: BACKGROUND[theme],
    // The top bar of the page is the title bar. It gets the place of the window
    // buttons from the overlay, also in full screen.
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hidden", titleBarOverlay: true, trafficLightPosition: { x: 16, y: 17 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (isMaximized) window.maximize();
  window.on("close", () => {
    saveState({ bounds: window.getNormalBounds(), isMaximized: window.isMaximized() });
  });
  window.on("closed", () => { window = null; });
}

async function showPage(address) {
  if (!window) createWindow();
  // What the page remembers for this session belongs to the last project.
  if (window.webContents.getURL().startsWith(ORIGIN)) {
    await window.webContents.executeJavaScript("sessionStorage.clear()");
  }
  await window.loadURL(ORIGIN + address);
  window.webContents.navigationHistory.clear();
}

async function openFolder(folder) {
  if (isOpening) return;
  isOpening = true;
  try {
    if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`This folder does not exist anymore:\n${folder}`);
    }
    const next = await startServer(folder);
    server?.stop();
    server = next;
    setRecent([folder, ...recentFolders().filter((other) => other !== folder)].slice(0, MAX_RECENT));
    await showPage("/");
  } catch (error) {
    setRecent(recentFolders().filter((other) => other !== folder || fs.existsSync(folder)));
    dialog.showErrorBox("The folder could not be opened", error.message);
    if (!server) await showPage("/welcome/");
  }
  isOpening = false;
}

async function chooseFolder() {
  const options = { properties: ["openDirectory"], buttonLabel: "Open" };
  const { filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  if (filePaths.length) await openFolder(filePaths[0]);
}

async function closeProject() {
  server?.stop();
  server = null;
  updateMenu();
  await showPage("/welcome/");
}

function recentFolders() {
  return readState().recent || [];
}

function setRecent(recent) {
  saveState({ recent });
  updateMenu();
}

function updateMenu() {
  createMenu({
    recent: recentFolders(),
    hasProject: Boolean(server),
    chooseFolder,
    openFolder,
    closeProject,
    clearRecent: () => {
      setRecent([]);
      if (!server) window?.reload();
    },
  });
}

const isOwnPage = (event) => event.sender === window?.webContents;
ipcMain.on("theme", (event, theme) => {
  if (!isOwnPage(event) || !BACKGROUND[theme]) return;
  nativeTheme.themeSource = theme;
  window.setBackgroundColor(BACKGROUND[theme]);
  saveState({ theme });
});
ipcMain.handle("recent", (event) => (isOwnPage(event)
  ? recentFolders().map((folder) => ({
    folder,
    name: path.basename(folder) || folder,
    place: path.dirname(folder).replace(app.getPath("home"), "~"),
  })) : []));
ipcMain.on("choose-folder", (event) => isOwnPage(event) && chooseFolder());
// The page can only open what the user has chosen before.
ipcMain.on("open-recent", (event, folder) => {
  if (isOwnPage(event) && recentFolders().includes(folder)) openFolder(folder);
});

app.on("web-contents-created", (event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (navigation) => {
    if (!navigation.url.startsWith(`${ORIGIN}/`)) navigation.preventDefault();
  });
});
app.on("window-all-closed", () => app.quit());
app.on("quit", () => server?.stop());

app.whenReady().then(async () => {
  app.setAboutPanelOptions({
    applicationName: "CodeKnot",
    applicationVersion: app.getVersion(),
    version: "",
    copyright: "Copyright © 2026 Adem Yahmadi, MIT License",
  });
  protocol.handle("codeknot", answer);
  session.defaultSession.setPermissionRequestHandler((contents, permission, allow) => allow(false));
  updateMenu();
  const folder = process.argv.slice(app.isPackaged ? 1 : 2).find((argument) => !argument.startsWith("-"));
  if (folder) await openFolder(path.resolve(folder));
  else await showPage("/welcome/");
});
