// Loads the graph and connects it with the side panel.

const byId = (id) => document.getElementById(id);
const details = byId("details");
const page = document.documentElement;

// The only place that fetches data, so the desktop app can replace it later.
async function load(name) {
  const response = await fetch(name);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function readGraph(query) {
  const graph = await load(`graph.json${query}`);
  await darkenIcons(graph.nodes);
  return graph;
}

// Returns a function that draws another graph instead.
function drawGraph(graph) {
  preferSmoothEdges();
  const cy = cytoscape({
    container: byId("graph"),
    layout: { name: "preset" },
    minZoom: 0.05,
    maxZoom: 3,
    style: [],
  });
  cy.style(graphStyle(cy));
  followZoom(cy);
  drawSharply(cy);

  let nodes, unconnected, changes, mostUsed;
  // Where the files are while going through the history, see arrangeCommit.
  const places = {
    true: { files: new Map(), folders: new Map(), bends: new Map() },
    false: { files: new Map() },
  };
  const nameSides = new Map();
  // What the places need to know about the other commits.
  let otherCommits = { files: [], renames: new Map(), links: null };
  let isShowing = false;
  const hideUnconnected = byId("hide-unconnected");
  const onlyChanges = byId("only-changes");
  const groupByFolder = byId("group-by-folder");
  const search = byId("search");
  const results = byId("results");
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
    cy.nodes().removeClass("hidden");
    const keepsPlaces = graph.commit && focus === "all";
    if (keepsPlaces) arrangeCommit(cy, groupByFolder.checked, places[groupByFolder.checked], otherCommits, covered());
    hidden.addClass("hidden");
    // Folders without visible files would stay behind as empty boxes.
    cy.nodes(".folder").forEach((folder) => {
      folder.toggleClass("hidden", folder.children().not(".hidden").empty());
    });
    bundleLinks(cy);
    if (focus === "all") arranged = { width: cy.width(), height: cy.height() };
    if (!keepsPlaces) {
      arrange(cy, groupByFolder.checked, covered());
      fitGraph();
    }
    if (keepsPlaces && groupByFolder.checked) keepFolders(cy, places.true);
    updateNames();
  };
  const updateNames = () => {
    if (isShowing || !(graph.commit || (graph.compare && !isIdentical(graph)))) return;
    // The columns in folders already have room for all names.
    if (groupByFolder.checked) {
      nodes.removeClass("unnamed above left right shifted").data({ nameFont: null });
    } else {
      placeNames(cy, nameSides, visibleArea());
    }
  };
  // The heights that the compare pill, the history player and in small windows the
  // buttons in the corners take at the edges.
  const covered = () => {
    const compare = byId("compare");
    const { offsetWidth: width, offsetHeight: height } = cy.container();
    const lower = byId("history").offsetHeight ? byId("history") : width <= 620 && document.querySelector(".tools");
    return {
      top: compare.offsetHeight && compare.offsetTop + compare.offsetHeight,
      bottom: lower ? height - lower.offsetTop : 0,
    };
  };
  // Names may use all of the canvas, or more if the user zoomed in.
  const visibleArea = () => {
    const areas = [uncoveredArea(cy, covered()), ...(fittedArea ? [fittedArea] : [])];
    const left = Math.min(...areas.map((area) => area.x1));
    const top = Math.min(...areas.map((area) => area.y1));
    const right = Math.max(...areas.map((area) => area.x2));
    const bottom = Math.max(...areas.map((area) => area.y2));
    return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
  };

  // The view that shows the whole graph, until the user moves or zooms.
  let fitted = null;
  let fittedArea = null;
  let isFitting = false;
  const view = () => ({ zoom: cy.zoom(), pan: { ...cy.pan() } });
  const isFitted = () => {
    if (!fitted || isFitting) return Boolean(fitted);
    const { zoom, pan } = view();
    return Math.abs(zoom / fitted.zoom - 1) < 0.001
      && Math.hypot(pan.x - fitted.pan.x, pan.y - fitted.pan.y) < 1;
  };
  const fitGraph = () => {
    cy.stop(true);
    isFitting = false;
    if (graph.commit && focus === "all") fitArea(cy, places[groupByFolder.checked].area, covered());
    else fit(cy, covered());
    fitted = view();
    fittedArea = uncoveredArea(cy, covered());
  };
  // Glides to the new view when the side panel or a bar changes the size of the canvas.
  const refit = () => {
    const before = view();
    fitGraph();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    cy.viewport(before);
    isFitting = true;
    cy.animate({ ...fitted, duration: 200, easing: "ease-in-out", complete: () => {
      isFitting = false;
    } });
  };
  let canvas = { width: cy.width(), height: cy.height() };
  let windowSize = "";
  // The size that the places of the files were chosen for.
  let arranged = canvas;
  let rearranging;
  cy.on("resize", () => {
    const before = canvas;
    canvas = { width: cy.width(), height: cy.height() };
    const size = `${innerWidth} ${innerHeight}`;
    const isWindow = size !== windowSize;
    windowSize = size;
    if (isShowing || (canvas.width === before.width && canvas.height === before.height)) return;
    if (!isWindow) {
      if (isFitted()) refit();
      return;
    }
    // Follows the window without delay. Otherwise the middle stays in the middle.
    if (isFitted()) fitGraph();
    else cy.panBy({ x: (canvas.width - before.width) / 2, y: (canvas.height - before.height) / 2 });
    clearTimeout(rearranging);
    rearranging = setTimeout(rearrange, 250);
  });
  // Cytoscape itself waits until the window keeps its size, and shows a cut graph until then.
  new ResizeObserver(() => isLarge(cy) || cy.resize()).observe(cy.container());
  // A graph for a wide window would be tiny in a tall one, and one for a small window
  // leaves more room for names than a large one needs.
  const needsArranging = () => {
    const wider = cy.width() / arranged.width;
    const higher = cy.height() / arranged.height;
    const differs = (ratio, limit) => Math.max(ratio, 1 / ratio) > limit;
    return differs(wider / higher, 1.3) || differs(Math.sqrt(wider * higher), 1.5);
  };
  const rearrange = () => {
    if (cy.isChanging || isShowing) {
      rearranging = setTimeout(rearrange, 250);
      return;
    }
    // This takes too long for large graphs.
    if (isLarge(cy) || !isFitted() || focus !== "all" || !needsArranging()) return;
    for (const place of Object.values(places)) {
      for (const map of Object.values(place)) map?.clear?.();
      place.area = null;
    }
    // Starts like a new page, because the room for names depends on the zoom.
    isShowing = true;
    nameSides.clear();
    nodes.removeClass("unnamed above left right shifted").data({ nameFont: null, nameShift: null });
    cy.zoom(1);
    update();
    fitGraph();
    isShowing = false;
    updateNames();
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
    updateNames();
  };
  const rest = (active, shown) => {
    resting = { active, shown };
    highlight(resting);
  };
  const clear = () => {
    search.value = "";
    release();
  };
  const release = () => {
    selected = null;
    if (focus !== "all") {
      focus = "all";
      update();
      if (graph.commit) fitGraph();
    }
    rest(null, null);
    const hasPanel = graph.compare || graph.commit || page.dataset.mode === "compare";
    if (hasPanel && page.dataset.panel === "closed") showDetails();
    else if (graph.compare || graph.commit) showDetails(...comparison(graph, nodes, open));
    else if (page.dataset.mode === "compare") showDetails(element("p", "Choose a base to see what changed since then."));
    else showDetails();
    cy.resize();
  };
  const select = (node, staysPut) => {
    search.value = "";
    selected = node;
    if (node.hasClass("hidden")) {
      if (focus === "all") hideUnconnected.checked = onlyChanges.checked = false;
      update();
    }
    // Everything in the "affected" view belongs to the answer.
    rest(node, focus === "affected" ? cy.elements() : node.closedNeighborhood());
    showNode(node, { open, clear, focus, focusChoices, setFocus });
    // The panel may have taken the place of the node.
    cy.resize();
    const { x, y } = node.renderedPosition();
    if (staysPut || isFitted()) return;
    if (x < 40 || y < 40 || x > cy.width() - 40 || y > cy.height() - 40) center(node);
  };
  const center = (node) => cy.animate({ center: { eles: node }, duration: 250 });
  const setFocus = (choice) => {
    focus = choice;
    update();
    select(selected);
  };
  const open = (node) => {
    search.blur();
    select(node);
    if (!isFitted()) center(node);
  };

  cy.on("tap", (event) => {
    if (event.target === cy || event.target.hasClass("folder")) clear();
    else if (event.target.isNode()) select(event.target);
  });
  cy.on("mouseover", ".file", ({ target }) => {
    byId("graph").style.cursor = "pointer";
    highlight({ active: target, shown: target.closedNeighborhood() });
    // There may be no room for the name in the graph.
    byId("graph").title = target.numericStyle("text-opacity") < 0.5 ? fullName(target) : "";
  });
  cy.on("mouseout", ".file", () => {
    byId("graph").style.cursor = "";
    highlight(resting);
  });
  const linkTip = byId("link-tip");
  const hideLinkTip = () => {
    if (linkTip.hidden) return;
    linkTip.hidden = true;
    cy.edges(".pointed").removeClass("pointed");
  };
  cy.on("mouseover mousemove", ".bundle", ({ target, renderedPosition }) => {
    if (!target.hasClass("pointed")) {
      hideLinkTip();
      target.addClass("pointed");
      linkTip.replaceChildren(...describeBundle(target));
      linkTip.hidden = false;
    }
    const { x, y } = renderedPosition;
    linkTip.style.left = `${Math.max(8, Math.min(x + 14, cy.width() - linkTip.offsetWidth - 8))}px`;
    linkTip.style.top = `${Math.max(8, Math.min(y + 14, cy.height() - linkTip.offsetHeight - 8))}px`;
  });
  cy.on("mouseout", ".bundle", hideLinkTip);
  cy.on("remove viewport", hideLinkTip);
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
    if (graph.commit) fitGraph();
  });
  cy.on("namesize", updateNames);

  // In small windows, the graph needs the room. They have their own choice.
  const isSmall = matchMedia("(max-width: 820px)");
  const panelKey = () => (isSmall.matches ? "small-panel" : "panel");
  const showPanel = () => {
    const isOpen = (sessionStorage.getItem(panelKey()) || (isSmall.matches ? "closed" : "open")) === "open";
    page.dataset.panel = isOpen ? "open" : "closed";
    byId("toggle-panel").setAttribute("aria-label", isOpen ? "Hide files" : "Show files");
  };
  showPanel();
  isSmall.addEventListener("change", () => {
    showPanel();
    if (!selected) release();
  });
  byId("toggle-panel").hidden = Boolean(graph.compare && isIdentical(graph));
  byId("toggle-panel").addEventListener("click", () => {
    sessionStorage.setItem(panelKey(), details.hidden ? "open" : "closed");
    showPanel();
    clear();
  });

  const users = (node) => node.incomers("node").length;
  const findFiles = () => {
    const text = search.value.trim().toLowerCase();
    const matches = text ? nodes.filter((node) => fullName(node).toLowerCase().includes(text)) : null;
    results.replaceChildren(...(text ? matchList(matches, open) : [
      ...(mostUsed.length ? [heading("Most used")] : []),
      ...mostUsed.map((node) => item(node, users(node), open)),
    ]));
    results.hidden = !results.children.length;
    results.querySelector(".item")?.classList.add("current");
    return matches;
  };
  search.addEventListener("focus", findFiles);
  search.addEventListener("blur", () => {
    results.hidden = true;
  });
  // Keeps the focus in the search field, or the results would close too early.
  results.addEventListener("mousedown", (event) => event.preventDefault());
  search.addEventListener("input", () => {
    if (selected) release();
    rest(null, findFiles());
  });
  search.addEventListener("keydown", (event) => {
    const items = [...results.querySelectorAll(".item")];
    const index = items.findIndex((entry) => entry.classList.contains("current"));
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Enter") items[index]?.click();
    if (!step || !items.length) return;
    event.preventDefault();
    const next = items[Math.max(0, Math.min(index + step, items.length - 1))];
    items[index].classList.remove("current");
    next.classList.add("current");
    next.scrollIntoView({ block: "nearest" });
  });
  document.addEventListener("keydown", (event) => {
    const isShortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
    if (event.key === "Escape") {
      search.blur();
      clear();
    } else if (isShortcut || (event.key === "/" && document.activeElement !== search)) {
      event.preventDefault();
      search.focus();
      search.select();
    }
  });
  document.addEventListener("modechange", () => {
    clear();
    fitGraph();
  });

  const zoomBy = (factor) => {
    cy.stop(true);
    isFitting = false;
    cy.zoom({
      level: cy.zoom() * factor,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  };
  byId("zoom-in").addEventListener("click", () => zoomBy(1.3));
  byId("zoom-out").addEventListener("click", () => zoomBy(1 / 1.3));
  byId("zoom-fit").addEventListener("click", fitGraph);
  byId("theme").addEventListener("click", () => {
    page.dataset.theme = page.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", page.dataset.theme);
    cy.style(graphStyle(cy));
  });

  const show = (next, history) => {
    const isNextCommit = Boolean(graph.commit && next.commit);
    isShowing = true;
    if (next.commit) otherCommits = { ...history, links: otherCommits.links || next.links };
    const selectedNode = isNextCommit && selected?.data("node");
    graph = next;
    focus = "all";
    selected = null;
    const fadePanel = isNextCommit && keepPanel();
    let animateChange;
    if (isNextCommit) {
      animateChange = changeElements(cy, toElements(graph));
    } else {
      cy.isChanging = false;
      cy.elements().stop(true).remove();
      cy.add(toElements(graph));
    }
    nodes = cy.nodes(".file");
    unconnected = nodes.filter((node) => node.degree() === 0);
    changes = nodes.filter((node) => node.data("node").change).union(cy.edges("[change]").connectedNodes());
    mostUsed = nodes.filter((node) => users(node) > 1).sort((a, b) => users(b) - users(a)).slice(0, 10);

    const count = (values, name) => {
      const { length } = values.filter((value) => value.change !== "removed");
      return `${length} ${name}${length === 1 ? "" : "s"}`;
    };
    byId("project-size").textContent = `${count(graph.nodes, "node")}, ${count(graph.links, "link")}`;
    hideUnconnected.parentElement.dataset.hint = `Hide files without links (${unconnected.length})`;
    // Browsers may keep the switches on after a reload.
    if (!graph.compare || isIdentical(graph)) onlyChanges.checked = false;
    showLegend(graph.nodes);
    clear();
    setFolders(cy, nodes, groupByFolder.checked);
    update();
    if (graph.commit && !isNextCommit) fitGraph();
    const isSelected = ({ id, renamedFrom }) => id === selectedNode.id
      || renamedFrom === selectedNode.id || id === selectedNode.renamedFrom;
    const same = selectedNode ? nodes.filter((node) => isSelected(node.data("node"))).first() : cy.collection();
    if (same.nonempty() && !same.hasClass("hidden")) select(same, true);
    isShowing = false;
    updateNames();
    if (!isNextCommit) return;
    animateChange();
    fadePanel();
  };
  // Choosing other versions loads the page again.
  groupByFolder.checked = Boolean(sessionStorage.getItem("folders"));
  show(graph);
  return show;
}

function fullName(node) {
  return node.data("node").meta.name || node.id();
}

function fileGroup(change, files, open) {
  const header = element("h2", "", `group ${change}`);
  const button = element("button", "");
  const list = element("div", "", "group-files");
  list.id = `${change}-files`;
  button.innerHTML = '<svg viewBox="0 0 16 16"><path d="M6 4l4 4-4 4"/></svg>';
  button.append(change[0].toUpperCase() + change.slice(1), element("span", files.length, "count"));
  button.setAttribute("aria-controls", list.id);
  const setOpen = (isOpen) => {
    button.setAttribute("aria-expanded", isOpen);
    list.hidden = !isOpen;
    if (!isOpen || list.children.length) return;
    list.append(...files.slice(0, MAX_FILES).map((node) => changedFile(node, open)));
    if (files.length > MAX_FILES) list.append(element("p", "Search to find the other files."));
  };
  setOpen(groupChoices[change] ?? !(change === "added" && files.length > MAX_ADDED));
  button.addEventListener("click", () => {
    const above = Number(header.style.getPropertyValue("--above")) + 1;
    const start = () => list.offsetTop - header.offsetHeight * above;
    // The files are out of sight while the header sticks to an edge without them.
    const isOutOfSight = () => {
      const edge = header.getBoundingClientRect().bottom;
      const { top, bottom } = list.getBoundingClientRect();
      return bottom <= edge || top > edge + 1;
    };
    if (!list.hidden && !isOutOfSight()) {
      const place = Math.min(details.scrollTop, start());
      setOpen((groupChoices[change] = false));
      details.scrollTop = place;
      return;
    }
    if (list.hidden) setOpen((groupChoices[change] = true));
    if (isOutOfSight()) details.scrollTop = start();
  });
  header.append(button);
  return [header, list];
}

function changedFile(node, open) {
  const { kind, untracked, renamedFrom } = node.data("node");
  const path = node.id().split("/");
  const name = kind === "file" ? path.pop() : node.data("title");
  const button = item(node, untracked ? "untracked" : "", open);
  button.classList.add("changed-file");
  const folder = element("span", "", "folder");
  folder.append(element("bdi", kind === "file" ? path.join("/") : ""));
  button.children[1].textContent = name;
  button.children[1].after(folder);
  if (renamedFrom) button.append(element("span", `${renamedFrom} → ${node.id()}`, "renames"));
  return button;
}

// One line for each direction that has links.
function describeBundle(edge) {
  const { forward, backward } = edge.data();
  const names = [edge.source().data("label"), edge.target().data("label")];
  return [[forward, names], [backward, names.toReversed()]].filter(([links]) => links).map(([links, [from, to]]) => {
    const line = element("p", `${from} → ${to} `);
    line.append(element("b", `${links.count} link${links.count === 1 ? "" : "s"}`));
    for (const change of ["added", "removed"]) {
      if (links[change]) line.append(", ", element("span", `${links[change]} ${change}`, change));
    }
    return line;
  });
}

// The panel is only visible while it has content.
function showDetails(...content) {
  details.replaceChildren(...content);
  details.hidden = !content.length;
  details.scrollTop = 0;
}

// Keeps the current content of the panel. The returned function fades it out
// above the new content.
function keepPanel() {
  const layer = element("div", "", "fading");
  const content = element("div", "");
  details.querySelector(":scope > .fading")?.remove();
  const { scrollTop } = details;
  const kept = [...details.childNodes];
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  return () => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    content.append(...kept);
    layer.append(content);
    layer.style.height = `${details.clientHeight}px`;
    details.append(layer);
    layer.scrollTop = scrollTop;
    const remove = () => layer.remove();
    layer.animate({ opacity: [1, 0] }, { duration: CHANGE_TIME, easing: "ease-in-out", fill: "forwards" })
      .finished.then(remove, remove);
  };
}

function showMessage(...content) {
  byId("message").replaceChildren(...content);
}

const CHANGES = ["added", "changed", "removed", "renamed"];
// Longer lists of added files start collapsed.
const MAX_ADDED = 20;
const MAX_FILES = 300;
// The groups that the user opened or closed.
const groupChoices = {};

function comparison(graph, nodes, open) {
  // The compare pill already says so.
  if (graph.compare && isIdentical(graph)) return [];
  const { links } = graph;
  const count = (change) => links.filter((link) => link.change === change).length;
  const groups = CHANGES.map((change) => ({
    change,
    files: nodes.filter((node) => node.data("node").change === change).sort((a, b) => a.id().localeCompare(b.id())),
  })).filter(({ files }) => files.length);
  return [
    element("p", `Links: ${count("added")} added, ${count("removed")} removed`),
    ...(groups.length ? [] : [element("p", "No file is different.")]),
    ...groups.flatMap(({ change, files }, index) => {
      const [header, list] = fileGroup(change, files, open);
      // All headers stay visible, so each one leaves room for the others.
      header.style.setProperty("--above", index);
      header.style.setProperty("--below", groups.length - 1 - index);
      return [header, list];
    }),
  ];
}

function matchList(matches, open) {
  const shown = matches.slice(0, 50);
  return [
    ...(matches.length ? [heading("Found", "", matches.length)]
      : [element("p", "Nothing found. Try a shorter part of the name or path.")]),
    ...shown.map((node) => item(node, "", open)),
    ...(matches.length > shown.length ? [element("p", "Type more to narrow this down.")] : []),
  ];
}

function showNode(node, { open, clear, focus, focusChoices, setFocus }) {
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

  const close = element("button", "", "icon-button close");
  close.innerHTML = '<svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg>';
  close.setAttribute("aria-label", "Close");
  close.title = "Close (Esc)";
  close.addEventListener("click", clear);

  showDetails(
    close,
    element("h1", shortName(node.data("node"))),
    ...(kind === "file" ? [element("p", node.data("folder"))] : []),
    element("p", facts.join(", ")),
    ...(node.data("node").renamedFrom
      ? [element("p", `${node.data("node").renamedFrom} → ${node.id()}`, "renames")] : []),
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
  result.style.setProperty("--light-icon", `url("${lightIconUrl(node.data("lightIcon"))}")`);
  return result;
}

const LEGEND_NAMES = {
  javascript: "JavaScript", config: "Docker and YAML", service: "Service", image: "Image", other: "Other",
};

// Uses the same colors and dashes as the graph.
function showLegend(nodes) {
  const names = new Map();
  const ranking = rankLanguages(nodes);
  for (const node of nodes) {
    const color = colorName(node, ranking);
    const name = LEGEND_NAMES[color] || node.language[0].toUpperCase() + node.language.slice(1);
    // Languages can share a color if there are many.
    if (!names.has(color)) names.set(color, new Set());
    names.get(color).add(name);
  }
  const last = ["config", "service", "image", "other"];
  const colors = [...names.keys()].sort((a, b) => last.indexOf(a) - last.indexOf(b) || a.localeCompare(b));
  const entry = (picture, color, text) => {
    const result = element("div", text);
    result.style.setProperty("--color", `var(--${color})`);
    result.insertAdjacentHTML("afterbegin", picture);
    return result;
  };
  const ring = (isDashed) => {
    const dashes = isDashed ? `pathLength="${ringDashes(16)}" stroke-dasharray="${DASH_SHARE} ${1 - DASH_SHARE}"` : "";
    return `<svg class="ring" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" ${dashes}/></svg>`;
  };
  const line = (isDashed) => `<svg class="link-line" viewBox="0 0 32 16">
    <path d="M1 8h25" ${isDashed ? `stroke-dasharray="${LINE_DASHES.map((length) => length * 2)}"` : ""}/><path class="arrow" d="M31 8l-7-3.5v7z"/></svg>`;
  byId("legend-changes").replaceChildren(...[...CHANGES, "unchanged"].map((change) =>
    entry(ring(change === "removed"), change, change[0].toUpperCase() + change.slice(1))));
  byId("legend-links").replaceChildren(
    entry(line(false), "added", "Added"),
    entry(line(true), "removed", "Removed"),
    entry(line(false), "changed", "Both, between folders"),
    entry(line(false), "edge", "Unchanged"),
  );
  byId("legend-types").replaceChildren(...colors.map((color) =>
    entry(ring(false), color, [...names.get(color)].join(", "))));
}

function element(tag, text, className = "") {
  const result = document.createElement(tag);
  result.textContent = text;
  result.className = className;
  return result;
}

function startLegend() {
  const legend = byId("legend");
  const button = byId("show-legend");
  const show = (isOpen) => {
    legend.hidden = !isOpen;
    button.setAttribute("aria-expanded", isOpen);
  };
  button.addEventListener("click", () => show(legend.hidden));
  // Both listen before the graph does, so that Escape closes only the legend.
  document.addEventListener("pointerdown", ({ target }) => {
    if (!legend.contains(target) && !button.contains(target)) show(false);
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || legend.hidden) return;
    event.stopPropagation();
    show(false);
  }, true);
}

// Waits for versions.js and history.js.
document.addEventListener("DOMContentLoaded", () => {
  startVersions();
  startLegend();
  byId("search-key").textContent = navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K";
  showMessage(element("p", "Reading the project…"));
  // Text is measured and drawn on a canvas, which does not wait for the font.
  Promise.all([readGraph(location.search), ...[400, 600].map((weight) => document.fonts.load(`${weight} 12px Inter`))])
    .then(([graph]) => {
      if (!graph.project) throw new Error("CodeKnot was updated. Stop it with Ctrl+C and start it again.");
      byId("project-name").textContent = byId("project-name").title = document.title = graph.project;
      showMessage(...(graph.nodes.length ? [] : [
        element("h1", "This folder is empty"),
        element("p", window.desktop
          ? "Open a folder that contains your project." : "Start CodeKnot with a folder that contains your project."),
      ]));
      // Comes first, because the graph leaves room for what this shows.
      if (graph.compare) showVersions({ ...graph.compare, isSame: isIdentical(graph) });
      startHistory(graph, drawGraph(graph));
    })
    .catch((error) => {
      showMessage(
        element("h1", "The graph could not be loaded"),
        element("p", error.message),
        element("p", window.desktop
          ? "Open the folder again." : "Check that CodeKnot is still running in the terminal, then reload this page."),
      );
    });
});
