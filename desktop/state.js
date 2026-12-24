// Remembers the window and the theme in a file of the user.

const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const file = () => path.join(app.getPath("userData"), "state.json");

function readState() {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    // The first start, or the file is damaged.
    return {};
  }
}

function saveState(changes) {
  fs.writeFileSync(file(), JSON.stringify({ ...readState(), ...changes }));
}

module.exports = { readState, saveState };
