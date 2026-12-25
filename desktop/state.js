const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const file = () => path.join(app.getPath("userData"), "state.json");

function readState() {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    return {};
  }
}

function saveState(changes) {
  fs.writeFileSync(file(), JSON.stringify({ ...readState(), ...changes }));
}

module.exports = { readState, saveState };
