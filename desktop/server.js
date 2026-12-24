// Runs the Python server of a project folder.

const { app } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

// The folder that contains the folder "app" with the Python code.
const ROOT = app.isPackaged ? process.resourcesPath : path.join(__dirname, "..");
const WEB_DIR = path.join(ROOT, "app", "web");

function findPython() {
  if (app.isPackaged) return path.join(ROOT, "python", "bin", "python3");
  const python = path.join(ROOT, ".venv", "bin", "python");
  return fs.existsSync(python) ? python : "python3";
}

// Apps that are not started from a terminal do not find a git from Homebrew.
function searchPath() {
  const folders = (process.env.PATH || "/usr/bin:/bin").split(":");
  const others = ["/opt/homebrew/bin", "/usr/local/bin"].filter((folder) => !folders.includes(folder));
  return [...others, ...folders].join(":");
}

// Resolves with the address of the server and a function that stops it.
function startServer(folder) {
  // Ignores Python settings of the user, and never writes into the app.
  const server = spawn(findPython(), ["-E", "-s", "-B", "-m", "app", "--desktop", folder], {
    cwd: ROOT,
    env: { ...process.env, PATH: searchPath() },
    stdio: ["pipe", "pipe", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let errors = "";
    server.stderr.on("data", (data) => { errors = (errors + data).slice(-2000); });
    server.on("error", reject);
    server.on("exit", () => reject(new Error(errors.trim() || "The server stopped.")));
    server.stdout.once("data", (port) => resolve({
      url: `http://127.0.0.1:${Number(port)}`,
      stop: () => server.kill(),
    }));
  });
}

module.exports = { WEB_DIR, startServer };
