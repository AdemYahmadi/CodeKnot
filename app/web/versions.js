// Chooses the two versions of a comparison. The address of the page holds them,
// so that reloading and going back work.

const versions = { old: "", new: "", ...Object.fromEntries(new URLSearchParams(location.search)) };
const versionButtons = { old: byId("old-version"), new: byId("new-version") };
const picker = byId("picker");
const pickerSearch = byId("picker-search");
const pickerList = byId("picker-list");
const CURRENT_FILES = { title: "Current files", note: "With changes that are not committed" };
// Hash, message and date of the chosen versions, as far as they are known.
const versionDetails = {};

// Which version is being chosen, or null while the picker is closed.
let picking = null;
// The latest request. Answers to older ones are ignored.
let request = null;
let typing;
// Why the project has no versions, for example because git is missing.
let problem = "";

async function startVersions() {
  showVersions();
  setMode(page.dataset.mode);
  try {
    await loadVersions("", 0);
  } catch (error) {
    problem = error.message;
    if (!versions.old) setMode(page.dataset.mode);
  }
}

// Instead of the graph, tells why there is nothing to compare.
function showProblem(mode) {
  const name = { compare: "Compare", history: "History" }[mode];
  page.toggleAttribute("data-problem", Boolean(name));
  byId("problem").replaceChildren(...(name ? [element("h1", `${name} is not available`), element("p", problem)] : []));
}

// Leaving the comparison keeps it for the next time, closing it does not.
function setMode(mode) {
  if (versions.old && mode !== "compare") {
    sessionStorage.setItem("comparison", location.search);
    location.search = mode === "history" ? "history" : "";
    return;
  }
  const last = sessionStorage.getItem("comparison");
  if (!versions.old && mode === "compare" && last) {
    location.search = last;
    return;
  }
  const wanted = mode;
  if (problem) {
    showProblem(mode);
    mode = "graph";
  }
  // Keeps the history open after a reload.
  if (!versions.old) history.replaceState(null, "", mode === "history" ? "?history" : location.pathname);
  page.dataset.mode = mode;
  for (const name of ["graph", "compare", "history"]) {
    byId(`show-${name}`).setAttribute("aria-pressed", wanted === name);
  }
  document.dispatchEvent(new Event("modechange"));
}

function loadVersions(search, skip) {
  return load(`versions.json?${new URLSearchParams({ search, skip })}`);
}

function showVersions(details) {
  Object.assign(versionDetails, details);
  for (const [side, button] of Object.entries(versionButtons)) {
    const version = versions[side];
    const { id, title, date } = versionDetails[side] || {};
    const isCommit = /^[0-9a-f]{40}$/.test(version);
    const name = isCommit ? "" : version || (side === "new" ? CURRENT_FILES.title : "");
    const note = side === "new" ? CURRENT_FILES.note : "Choose a version";
    const message = version ? title || "" : note;
    button.querySelector(".name").textContent = name;
    button.querySelector(".hash").textContent = version ? shortId(id || (isCommit ? version : "")) : "";
    button.querySelector(".message").textContent = message;
    button.querySelector(".date").textContent = date || "";
  }
  const { reversed, isSame } = versionDetails;
  byId("base-newer").hidden = !reversed || isSame;
  byId("same-versions").hidden = !isSame;
  byId("only-changes").disabled = !versions.old || isSame;
  // The older side of a comparison is always a branch or commit.
  byId("swap-versions").disabled = !versions.old || !versions.new;
}

function shortId(id) {
  return id.slice(0, 7);
}

function compareVersions(old, next) {
  sessionStorage.removeItem("comparison");
  const address = new URLSearchParams();
  if (old) address.set("old", old);
  if (old && next) address.set("new", next);
  location.search = address;
}

function choose(option) {
  versions[picking] = option.dataset.version;
  versionDetails[picking] = option.details;
  if (versions.old) {
    closePicker();
    compareVersions(versions.old, versions.new);
  } else {
    showVersions();
    openPicker("old");
  }
}

function openPicker(side) {
  if (picking) versionButtons[picking].setAttribute("aria-expanded", false);
  picking = side;
  const button = versionButtons[side];
  button.setAttribute("aria-expanded", true);
  picker.setAttribute("aria-label", side === "old" ? "Choose the base" : "Choose what to compare");
  picker.hidden = false;
  placePicker();
  pickerSearch.value = "";
  pickerSearch.focus();
  findVersions();
}

function placePicker() {
  const { left } = versionButtons[picking].getBoundingClientRect();
  const { bottom } = versionButtons[picking].parentElement.getBoundingClientRect();
  picker.style.left = `${Math.max(8, Math.min(left, innerWidth - picker.offsetWidth - 8))}px`;
  picker.style.top = `${Math.max(8, Math.min(bottom + 8, innerHeight - picker.offsetHeight - 8))}px`;
}

function closePicker() {
  if (!picking) return;
  versionButtons[picking].setAttribute("aria-expanded", false);
  versionButtons[picking].focus({ focusVisible: false });
  picking = request = null;
  picker.hidden = true;
}

async function findVersions() {
  const search = pickerSearch.value.trim();
  const current = (request = { search, skip: 0, more: false, loading: true });
  try {
    const { branches, commits, more } = await loadVersions(search, 0);
    if (request !== current) return;
    const files = picking === "new" && CURRENT_FILES.title.toLowerCase().includes(search.toLowerCase());
    pickerList.replaceChildren(
      ...(files ? [versionOption("", CURRENT_FILES.title, CURRENT_FILES.note)] : []),
      ...versionGroup("Branches", branches.map((branch) =>
        versionOption(branch.name, branch.name, joined(branch.date, branch.title), branch))),
      ...versionGroup("Commits", commits.map(commitOption)),
    );
    if (!pickerList.children.length) {
      pickerList.append(element("p", "Nothing found. Try a branch, a word from the message or a hash."));
    }
    pickerList.scrollTop = 0;
    placePicker();
    Object.assign(current, { skip: commits.length, more, loading: false });
    const options = versionOptions();
    activate((!search && options.find((option) => option.dataset.version === versions[picking])) || options[0]);
    loadMoreVersions();
  } catch (error) {
    if (request === current) pickerList.replaceChildren(element("p", error.message));
  }
}

// Loads the next page when the end of the list is nearly visible.
async function loadMoreVersions() {
  const current = request;
  const rest = pickerList.scrollHeight - pickerList.scrollTop - pickerList.clientHeight;
  if (!current?.more || current.loading || rest > 200) return;
  current.loading = true;
  try {
    const { commits, more } = await loadVersions(current.search, current.skip);
    if (request !== current) return;
    pickerList.lastElementChild.append(...commits.map(commitOption));
    Object.assign(current, { skip: current.skip + commits.length, more });
  } catch (error) {
    current.more = false;
    if (request === current) pickerList.append(element("p", error.message));
  }
  current.loading = false;
}

function versionGroup(title, options) {
  if (!options.length) return [];
  const group = element("div", "");
  const label = element("h3", title);
  label.id = `picker-${title.toLowerCase()}`;
  group.setAttribute("role", "group");
  group.setAttribute("aria-labelledby", label.id);
  group.append(label, ...options);
  return [group];
}

function commitOption(commit) {
  const option = versionOption(commit.id, commit.title, joined(commit.date, commit.author), commit);
  const { added, changed, removed, renamed } = commit.files;
  const files = element("span", "", "files");
  files.title = `Files: ${added} added, ${changed} changed, ${removed} removed, ${renamed} renamed`;
  const counts = [["+", added, "added"], ["~", changed, "changed"], ["-", removed, "removed"], ["→", renamed, "renamed"]];
  for (const [sign, count, change] of counts) {
    if (count) files.append(element("span", `${sign}${count}`, change));
  }
  const total = added + changed + removed + renamed;
  files.append(total === 1 ? "file" : total ? "files" : "no files");
  option.append(files);
  return option;
}

function joined(...parts) {
  return parts.filter(Boolean).join(", ");
}

function versionOption(version, title, note, details) {
  const option = element("div", "", "version-option");
  option.id = `version-${version || "files"}`;
  option.dataset.version = version;
  option.details = details;
  option.title = title;
  option.setAttribute("role", "option");
  option.setAttribute("aria-selected", version === versions[picking]);
  option.append(element("span", title, "name"), element("span", details ? shortId(details.id) : "", "hash"), element("span", note, "note"));
  return option;
}

function versionOptions() {
  return [...pickerList.querySelectorAll(".version-option")];
}

function activate(option) {
  pickerList.querySelector(".current")?.classList.remove("current");
  option?.classList.add("current");
  option?.scrollIntoView({ block: "nearest" });
  pickerSearch.setAttribute("aria-activedescendant", option?.id || "");
}

for (const [side, button] of Object.entries(versionButtons)) {
  button.addEventListener("click", () => (picking === side ? closePicker() : openPicker(side)));
}
byId("swap-versions").addEventListener("click", () => compareVersions(versions.new, versions.old));
byId("close-compare").addEventListener("click", () => {
  if (versions.old) compareVersions("", "");
  else setMode("graph");
});
byId("swap-newer").addEventListener("click", () => byId("swap-versions").click());
byId("show-graph").addEventListener("click", () => setMode("graph"));
for (const mode of ["compare", "history"]) {
  byId(`show-${mode}`).addEventListener("click", () => page.dataset.mode === mode || setMode(mode));
}

pickerSearch.addEventListener("input", () => {
  // Enter must not choose from the list of an earlier search.
  request = null;
  activate(null);
  clearTimeout(typing);
  typing = setTimeout(() => picking && findVersions(), 150);
});
picker.addEventListener("keydown", (event) => {
  // The page has its own use for some of these keys.
  event.stopPropagation();
  const options = versionOptions();
  const index = options.findIndex((option) => option.classList.contains("current"));
  if (event.key === "ArrowDown") activate(options[Math.min(index + 1, options.length - 1)]);
  else if (event.key === "ArrowUp") activate(options[Math.max(index - 1, 0)]);
  else if (event.key === "Enter" && !event.isComposing) index >= 0 && choose(options[index]);
  else if (event.key === "Escape" || event.key === "Tab") closePicker();
  else return;
  event.preventDefault();
});
pickerList.addEventListener("scroll", loadMoreVersions);
pickerList.addEventListener("click", (event) => {
  const option = event.target.closest(".version-option");
  if (option) choose(option);
});
document.addEventListener("pointerdown", (event) => {
  if (picking && !picker.contains(event.target) && !event.target.closest(".version")) closePicker();
}, true);
window.addEventListener("resize", closePicker);
