// Loads the graph and connects it with the side panel.

const byId = (id) => document.getElementById(id);
const details = byId("details");

// The only place that fetches data, so the desktop app can replace it later.
async function load(name) {
  const response = await fetch(name);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function drawGraph(graph) {
  preferSmoothEdges();
  const cy = cytoscape({
    container: byId("graph"),
    elements: toElements(graph),
    layout: { name: "preset" },
    minZoom: 0.05,
    maxZoom: 3,
    style: [],
  });
  cy.style(graphStyle(cy));
  followZoom(cy);
  drawSharply(cy);

  const nodes = cy.nodes();
  const unconnected = nodes.filter((node) => node.degree() === 0);
  const hideUnconnected = byId("hide-unconnected");
  const onlyChanges = byId("only-changes");
  const changedLinks = cy.edges("[change]");
  const changes = nodes.filter((node) => node.data("node").change).union(changedLinks.connectedNodes());
  const groupByFolder = byId("group-by-folder");
  const search = byId("search");
  const focusChoices = {
    all: { label: "All", title: "Show all files" },
    direct: { label: "Direct", title: "Only direct links", find: (node) => node.neighborhood() },
    affected: { label: "Affected", title: "Everything a change may affect", find: (node) => node.predecessors() },
  };
  // Unless this is "all", only the selected node and what find() returns are visible.
  let focus = "all";
  let selected = null;

  const update = () => {
    let hidden = hideUnconnected.checked ? unconnected : cy.collection();
    if (onlyChanges.checked) hidden = hidden.union(nodes.not(changes)).not(changes);
    if (focus !== "all") {
      hidden = nodes.not(selected).not(focusChoices[focus].find(selected));
    }
    nodes.removeClass("hidden");
    hidden.addClass("hidden");
    // Folders without visible files would stay behind as empty boxes.
    cy.nodes(".folder").forEach((folder) => {
      folder.toggleClass("hidden", folder.children().not(".hidden").empty());
    });
    arrange(cy, groupByFolder.checked);
  };

  // What is highlighted while the pointer is not on a node.
  let resting = { active: null, shown: null };
  const highlight = ({ active, shown }) => {
    cy.batch(() => {
      cy.elements().removeClass("faded near legible active lit");
      if (shown) {
        cy.elements().not(".folder").not(shown).addClass("faded");
        // Too many large names would cover each other.
        shown.nodes().addClass(shown.nodes().length > 24 ? "near" : "near legible");
      }
      if (active) {
        active.addClass("active");
        active.connectedEdges().addClass("lit");
      }
    });
  };
  const rest = (active, shown) => {
    resting = { active, shown };
    highlight(resting);
  };
  const clear = () => {
    search.value = "";
    selected = null;
    if (focus !== "all") {
      focus = "all";
      update();
    }
    rest(null, null);
    showOverview(graph, nodes, open);
  };
  const select = (node) => {
    search.value = "";
    selected = node;
    if (node.hasClass("hidden")) {
      if (focus === "all") hideUnconnected.checked = onlyChanges.checked = false;
      update();
    }
    // Everything in the "affected" view belongs to the answer.
    rest(node, focus === "affected" ? cy.elements() : node.closedNeighborhood());
    showNode(node, { open, focus, focusChoices, setFocus });
  };
  const setFocus = (choice) => {
    focus = choice;
    update();
    select(selected);
  };
  const open = (node) => {
    select(node);
    cy.animate({ center: { eles: node }, duration: 250 });
  };

  cy.on("tap", (event) => {
    if (event.target === cy || event.target.hasClass("folder")) clear();
    else if (event.target.isNode()) select(event.target);
  });
  cy.on("mouseover", ".file", ({ target }) => {
    byId("graph").style.cursor = "pointer";
    highlight({ active: target, shown: target.closedNeighborhood() });
  });
  cy.on("mouseout", ".file", () => {
    byId("graph").style.cursor = "";
    highlight(resting);
  });
  for (const toggle of [hideUnconnected, onlyChanges]) {
    toggle.addEventListener("change", () => {
      focus = "all";
      clear();
      update();
    });
  }
  groupByFolder.addEventListener("change", () => {
    sessionStorage.setItem("folders", groupByFolder.checked ? "on" : "");
    setFolders(cy, nodes, groupByFolder.checked);
    update();
  });

  search.addEventListener("input", () => {
    const text = search.value.trim().toLowerCase();
    if (!text) {
      clear();
      return;
    }
    const matches = nodes.filter((node) => fullName(node).toLowerCase().includes(text));
    rest(null, matches);
    showMatches(matches, open);
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") details.querySelector(".item")?.click();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") clear();
    if (event.key === "/" && document.activeElement !== search) {
      event.preventDefault();
      if (document.documentElement.classList.contains("collapsed")) setCollapsed(false);
      search.focus();
    }
  });

  const zoomBy = (factor) => cy.zoom({
    level: cy.zoom() * factor,
    renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
  });
  byId("zoom-in").addEventListener("click", () => zoomBy(1.3));
  byId("zoom-out").addEventListener("click", () => zoomBy(1 / 1.3));
  byId("zoom-fit").addEventListener("click", () => fit(cy));
  byId("theme").addEventListener("click", () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", root.dataset.theme);
    cy.style(graphStyle(cy));
  });
  const setCollapsed = (collapsed) => {
    document.documentElement.classList.toggle("collapsed", collapsed);
    localStorage.setItem("sidebar", collapsed ? "collapsed" : "open");
    cy.resize();
    byId(collapsed ? "expand" : "collapse").focus({ focusVisible: false });
  };
  byId("collapse").addEventListener("click", () => setCollapsed(true));
  byId("expand").addEventListener("click", () => setCollapsed(false));

  byId("unconnected-count").textContent = unconnected.length;
  byId("only-changes-row").hidden = !graph.compare;
  // Browsers may keep the switches on after a reload.
  if (!graph.compare) onlyChanges.checked = false;
  showLegend(nodes);
  clear();
  // Choosing other versions loads the page again.
  groupByFolder.checked = Boolean(sessionStorage.getItem("folders"));
  setFolders(cy, nodes, groupByFolder.checked);
  update();
}

function fullName(node) {
  return node.data("node").meta.name || node.id();
}

function showDetails(...content) {
  details.replaceChildren(...content);
  details.scrollTop = 0;
}

function showOverview(graph, nodes, open) {
  if (!graph.nodes.length) {
    showDetails(
      element("h1", "This folder is empty"),
      element("p", "Start CodeKnot with a folder that contains your project."),
    );
    return;
  }
  if (graph.compare) {
    showDetails(...comparison(graph, nodes, open));
    return;
  }
  const users = (node) => node.incomers("node").length;
  const top = nodes.filter((node) => users(node) > 1).sort((a, b) => users(b) - users(a));
  showDetails(
    element("h1", `${graph.nodes.length} nodes, ${graph.links.length} links`),
    element("p", "Select a file to see its links."),
    ...(top.length ? [heading("Most used")] : []),
    ...top.slice(0, 10).map((node) => item(node, users(node), open)),
  );
}

const CHANGES = { added: "A", changed: "M", removed: "D" };

function comparison({ links, compare }, nodes, open) {
  const changed = nodes.filter((node) => node.data("node").change).sort((a, b) => a.id().localeCompare(b.id()));
  const chips = element("div", "", "chips");
  for (const change of Object.keys(CHANGES)) {
    const chip = element("span", ` ${change}`, `chip ${change}`);
    chip.prepend(element("b", changed.filter(`.${change}`).length));
    chips.append(chip);
  }
  const count = (change) => links.filter((link) => link.change === change).length;
  const shown = changed.slice(0, 300);
  const note = element("p", "Base is newer than Compare. ", "notice");
  const swap = element("button", "Swap", "link");
  swap.addEventListener("click", () => byId("swap-versions").click());
  note.append(swap);
  return [
    ...(compare.reversed ? [note] : []),
    chips,
    element("p", `Links: ${count("added")} added, ${count("removed")} removed`),
    ...(changed.length ? [heading("Files", "", changed.length)] : [element("p", "No file is different.")]),
    ...shown.map((node) => {
      const { change, untracked } = node.data("node");
      const button = item(node, untracked ? "untracked" : "", open);
      const badge = element("span", CHANGES[change], `badge ${change}`);
      badge.title = change;
      button.append(badge);
      return button;
    }),
    ...(changed.length > shown.length ? [element("p", "Search to find the other files.")] : []),
  ];
}

function showMatches(matches, open) {
  const shown = matches.slice(0, 50);
  showDetails(
    element("h1", matches.length ? `${matches.length} found` : "Nothing found"),
    ...(matches.length ? [] : [element("p", "Try a shorter part of the name or path.")]),
    ...shown.map((node) => item(node, "", open)),
    ...(matches.length > shown.length ? [element("p", "Type more to narrow this down.")] : []),
  );
}

function showNode(node, { open, focus, focusChoices, setFocus }) {
  const { kind, language, meta } = node.data("node");
  const facts = [language || kind];
  if (node.data("node").change) facts.push(node.data("node").change);
  if (node.data("node").untracked) facts.push("untracked");
  if (meta.lines !== undefined) facts.push(`${meta.lines} lines`);
  const others = Object.entries(meta).filter(([key]) => key !== "name" && key !== "lines");

  const choices = element("div", "", "choices");
  for (const [choice, { label, title }] of Object.entries(focusChoices)) {
    const button = element("button", label);
    button.title = title;
    button.setAttribute("aria-pressed", choice === focus);
    button.addEventListener("click", () => setFocus(choice));
    choices.append(button);
  }

  showDetails(
    element("h1", shortName(node.data("node"))),
    ...(kind === "file" ? [element("p", node.data("folder"))] : []),
    element("p", facts.join(", ")),
    ...others.map(([key, value]) => element("p", `${key}: ${value}`)),
    choices,
    ...linkList("Depends on", "out", node.outgoers("edge"), (edge) => edge.target(), open),
    ...linkList("Used by", "in", node.incomers("edge"), (edge) => edge.source(), open),
  );
}

function linkList(title, direction, edges, otherEnd, open) {
  const items = edges.map((edge) =>
    item(otherEnd(edge), [edge.data("type").replaceAll("_", " "), edge.data("change")]
      .filter(Boolean).join(", "), open));
  return [
    heading(title, direction, edges.length),
    ...(items.length ? items : [element("p", "Nothing found")]),
  ];
}

const ARROWS = {
  out: '<svg viewBox="0 0 16 16"><path d="M4 12 12 4M6 4h6v6"/></svg>',
  in: '<svg viewBox="0 0 16 16"><path d="M12 4 4 12M10 12H4V6"/></svg>',
};

function heading(title, direction, count) {
  const result = element("h2", "");
  if (direction) result.innerHTML = ARROWS[direction];
  result.append(title);
  if (count !== undefined) result.append(element("span", count, "count"));
  return result;
}

function item(node, note, open) {
  const button = element("button", "", "item");
  button.title = node.id();
  button.append(marker(node), element("span", node.data("title")), element("span", note, "note"));
  button.addEventListener("click", () => open(node));
  return button;
}

// The icon in a ring, as in the graph.
function marker(node) {
  const result = element("i", "", "marker");
  result.style.setProperty("--color", `var(--${node.data("color")})`);
  result.style.setProperty("--icon", `url("${iconUrl(node.data("icon"))}")`);
  result.style.setProperty("--light-icon", `url("${iconUrl(node.data("lightIcon"))}")`);
  return result;
}

// Explains the ring colors. Languages can share a color if there are many.
function showLegend(nodes) {
  const names = new Map();
  nodes.forEach((node) => {
    const color = node.data("color");
    const name = color.startsWith("language-") ? node.data("node").language : color;
    if (!names.has(color)) names.set(color, new Set());
    names.get(color).add(name);
  });
  const last = ["config", "service", "image", "other", "changed", "added", "removed", "unchanged"];
  const colors = [...names.keys()].sort((a, b) =>
    last.indexOf(a) - last.indexOf(b) || a.localeCompare(b));
  byId("legend-entries").replaceChildren(...colors.map((color) => {
    const entry = element("div", "");
    const ring = element("i", "", `ring ${color}`);
    ring.style.setProperty("--color", `var(--${color})`);
    entry.append(ring, [...names.get(color)].join(", "));
    return entry;
  }));
  const legend = byId("legend");
  legend.hidden = !colors.length;
  legend.open = localStorage.getItem("legend") !== "closed";
  legend.addEventListener("toggle", () => {
    localStorage.setItem("legend", legend.open ? "open" : "closed");
  });
}

function element(tag, text, className = "") {
  const result = document.createElement(tag);
  result.textContent = text;
  result.className = className;
  return result;
}

// Waits for versions.js.
document.addEventListener("DOMContentLoaded", () => {
  startVersions();
  showDetails(element("p", "Reading the project…"));
  // Text is measured and drawn on a canvas, which does not wait for the font.
  Promise.all([load(`graph.json${location.search}`), ...[400, 600].map((weight) => document.fonts.load(`${weight} 12px Inter`))])
    .then(([graph]) => {
      drawGraph(graph);
      if (graph.compare) showVersions(graph.compare);
    })
    .catch((error) => {
      showDetails(
        element("h1", "The graph could not be loaded"),
        element("p", error.message),
        element("p", "Check that CodeKnot is still running in the terminal, then reload this page."),
      );
    });
});
