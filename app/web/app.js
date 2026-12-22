// Loads the graph JSON and draws it with Cytoscape.js.

const COLORS = ["#2f6fd0", "#d9822b", "#2b9a66", "#8e4ec6", "#c93c5a", "#1797a6"];
const UNKNOWN_COLOR = "#9aa5b1";
// Files are circles, every other kind gets the next shape.
const SHAPES = ["round-rectangle", "diamond", "hexagon", "triangle"];

const LAYOUT = {
  name: "cose",
  animate: false,
  nodeDimensionsIncludeLabels: true,
  nodeRepulsion: () => 20000,
  idealEdgeLength: () => 70,
  componentSpacing: 110,
  padding: 40,
};

// The layout gets slow with many nodes, so large projects start grouped by folder.
const LARGE_PROJECT = 500;

const details = document.getElementById("details");

// The only place that fetches data, so the desktop app can replace it later.
async function loadGraph() {
  const response = await fetch("graph.json");
  if (!response.ok) throw new Error(`Server answered ${response.status}`);
  return response.json();
}

function drawGraph(graph) {
  const cy = cytoscape({
    container: document.getElementById("graph"),
    elements: toElements(graph),
    layout: { name: "preset" },
    maxZoom: 3,
    style: [
      {
        selector: "node[shape]",
        style: {
          label: "data(label)",
          shape: "data(shape)",
          "background-color": "data(color)",
          color: "#1f2933",
          "font-size": 12,
          "text-valign": "bottom",
          "text-margin-y": 5,
          width: 26,
          height: 26,
        },
      },
      {
        selector: ".folder",
        style: {
          label: "data(label)",
          shape: "round-rectangle",
          "background-color": "#e4e8ee",
          "background-opacity": 0.6,
          "border-width": 1,
          "border-color": "#c5ccd6",
          color: "#52606d",
          "font-size": 13,
          "text-valign": "top",
          padding: 16,
        },
      },
      {
        selector: "edge",
        style: {
          width: 1.5,
          "line-color": "#b3bcc8",
          "target-arrow-color": "#b3bcc8",
          "target-arrow-shape": "triangle",
          "curve-style": "bezier",
        },
      },
      {
        selector: ".curved",
        style: {
          "curve-style": "unbundled-bezier",
          "control-point-distances": "data(curve)",
          "control-point-weights": 0.5,
        },
      },
      { selector: ".hidden", style: { display: "none" } },
      { selector: ".faded", style: { opacity: 0.15 } },
      { selector: ".selected", style: { "border-width": 4, "border-color": "#1f2933" } },
    ],
  });

  const nodes = cy.nodes();
  const unconnected = nodes.filter((node) => node.degree() === 0);
  const hideUnconnected = document.getElementById("hide-unconnected");
  const groupByFolder = document.getElementById("group-by-folder");
  const search = document.getElementById("search");
  // While set, only this node and the nodes that find() returns are visible.
  let focus = null;

  const arrange = () => {
    let hidden = hideUnconnected.checked ? unconnected : cy.collection();
    if (focus) hidden = nodes.not(focus.node).not(focus.find(focus.node));
    nodes.removeClass("hidden");
    hidden.addClass("hidden");
    // Folders without visible files would stay behind as empty boxes.
    cy.nodes(".folder").forEach((folder) => {
      folder.toggleClass("hidden", folder.children().not(".hidden").empty());
    });
    if (groupByFolder.checked) arrangeFolders(cy);
    else {
      const visible = cy.elements(":visible");
      const numIter = visible.nodes().length > LARGE_PROJECT ? 100 : 1000;
      visible.layout({ ...LAYOUT, numIter }).run();
    }
  };

  const clear = () => {
    search.value = "";
    cy.elements().removeClass("faded selected");
    showSummary(graph, focus && leaveFocus);
  };
  const select = (node) => {
    search.value = "";
    if (node.hasClass("hidden")) {
      if (focus) focus.node = node;
      else hideUnconnected.checked = false;
      arrange();
    }
    const shown = node.closedNeighborhood();
    cy.elements().not(".folder").removeClass("selected").addClass("faded");
    shown.removeClass("faded");
    node.addClass("selected");
    showNode(node, select, { setFocus, leaveFocus: focus && leaveFocus });
  };
  const setFocus = (node, find) => {
    focus = { node, find };
    arrange();
    select(node);
  };
  const leaveFocus = () => {
    focus = null;
    arrange();
    clear();
  };

  cy.on("tap", (event) => {
    if (event.target === cy || event.target.hasClass("folder")) clear();
    else if (event.target.isNode()) select(event.target);
  });
  hideUnconnected.addEventListener("change", () => {
    focus = null;
    arrange();
    clear();
  });
  groupByFolder.addEventListener("change", () => {
    setFolders(cy, nodes, groupByFolder.checked);
    arrange();
  });
  search.addEventListener("input", () => {
    const text = search.value.trim().toLowerCase();
    if (!text) {
      clear();
      return;
    }
    const matches = nodes.filter((node) => displayName(node).toLowerCase().includes(text));
    cy.elements().not(".folder").removeClass("selected").addClass("faded");
    matches.removeClass("faded");
    showMatches(matches, (node) => {
      select(node);
      cy.animate({ center: { eles: node }, duration: 200 });
    });
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") details.querySelector("button")?.click();
    if (event.key === "Escape") clear();
  });

  document.getElementById("unconnected-count").textContent = unconnected.length;
  clear();
  // Browsers may keep the boxes checked after a reload.
  if (nodes.length > LARGE_PROJECT) groupByFolder.checked = true;
  setFolders(cy, nodes, groupByFolder.checked);
  arrange();
}

function setFolders(cy, nodes, grouped) {
  cy.edges().toggleClass("curved", grouped);
  if (!grouped) {
    nodes.move({ parent: null });
    cy.nodes(".folder").remove();
    return;
  }
  const folders = new Set(nodes.map((node) => node.data("folder")));
  cy.add([...folders].map((folder) => ({
    data: { id: `folder:${folder}`, label: folder },
    classes: "folder",
  })));
  nodes.forEach((node) => {
    node.move({ parent: `folder:${node.data("folder")}` });
  });
}

// Places the files of each folder in a grid and the folders in rows.
function arrangeFolders(cy) {
  const cell = { width: 150, height: 75 };
  const gap = 90;
  const boxes = cy.nodes(".folder").not(".hidden").map((folder) => {
    const files = folder.children().not(".hidden");
    const columns = Math.ceil(Math.sqrt(files.length));
    return {
      id: folder.id(),
      files,
      columns,
      // Folder names are wider than small boxes.
      width: Math.max(columns * cell.width, folder.data("label").length * 7) + gap,
      height: Math.ceil(files.length / columns) * cell.height + gap,
    };
  });
  boxes.sort((a, b) => a.id.localeCompare(b.id));

  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  const rowWidth = Math.sqrt(area * (cy.width() / cy.height()));
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  cy.batch(() => {
    for (const box of boxes) {
      if (x > 0 && x + box.width > rowWidth) {
        x = 0;
        y += rowHeight;
        rowHeight = 0;
      }
      box.files.forEach((node, index) => {
        node.position({
          x: x + (index % box.columns) * cell.width,
          y: y + Math.floor(index / box.columns) * cell.height,
        });
      });
      x += box.width;
      rowHeight = Math.max(rowHeight, box.height);
    }
  });
  bendArrows(cy);
  cy.fit(cy.elements(":visible"), LAYOUT.padding);
}

// Bends each arrow around the files between its ends, so that it does not look
// like a link to one of them.
function bendArrows(cy) {
  const size = 32;
  const square = (x, y) => `${Math.round(x / size)},${Math.round(y / size)}`;
  const occupied = new Map();
  cy.nodes(":visible").not(".folder").forEach((node) => {
    const { x, y } = node.position();
    for (const dx of [-size / 2, size / 2]) {
      for (const dy of [-size / 2, size / 2]) {
        const key = square(x + dx, y + dy);
        occupied.set(key, [...(occupied.get(key) || []), { id: node.id(), x, y }]);
      }
    }
  });

  const countHits = (edge, bend) => {
    const from = edge.source().position();
    const to = edge.target().position();
    const middle = {
      x: (from.x + to.x) / 2 - (to.y - from.y) * bend,
      y: (from.y + to.y) / 2 + (to.x - from.x) * bend,
    };
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8);
    const hits = new Set();
    for (let step = 1; step < steps; step++) {
      const t = step / steps;
      const at = (axis) =>
        (1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * middle[axis] + t ** 2 * to[axis];
      const x = at("x");
      const y = at("y");
      for (const node of occupied.get(square(x, y)) || []) {
        if (Math.hypot(node.x - x, node.y - y) < size / 2) hits.add(node.id);
      }
    }
    hits.delete(edge.source().id());
    hits.delete(edge.target().id());
    return hits.size;
  };

  cy.batch(() => {
    cy.edges(":visible").forEach((edge) => {
      let best = { hits: Infinity };
      for (const bend of [0.1, -0.1, 0.2, -0.2, 0.3, -0.3, 0.45, -0.45]) {
        const hits = countHits(edge, bend);
        if (hits < best.hits) best = { bend, hits };
        if (hits === 0) break;
      }
      const from = edge.source().position();
      const to = edge.target().position();
      edge.data("curve", Math.hypot(to.x - from.x, to.y - from.y) * best.bend);
    });
  });
}

function toElements(graph) {
  const groups = [...new Set(graph.nodes.map(colorGroup).filter(Boolean))];
  const kinds = [...new Set(graph.nodes.map((node) => node.kind))].filter((kind) => kind !== "file");
  const nameCounts = {};
  for (const node of graph.nodes) {
    const name = node.meta.name || lastParts(node.id, 1);
    nameCounts[name] = (nameCounts[name] || 0) + 1;
  }

  const nodes = graph.nodes.map((node) => {
    const name = node.meta.name || lastParts(node.id, 1);
    const isRepeatedFile = !node.meta.name && nameCounts[name] > 1;
    const group = colorGroup(node);
    return {
      data: {
        id: node.id,
        // Files that share a name also show their folder.
        label: shorten(isRepeatedFile ? lastParts(node.id, 2) : name),
        color: group ? COLORS[groups.indexOf(group) % COLORS.length] : UNKNOWN_COLOR,
        shape: node.kind === "file"
          ? "ellipse"
          : SHAPES[kinds.indexOf(node.kind) % SHAPES.length],
        folder: node.kind === "file"
          ? node.id.split("/").slice(0, -1).join("/") || "project folder"
          : `${node.kind}s`,
        node,
      },
    };
  });
  const edges = graph.links.map((link) => ({
    data: { source: link.from, target: link.to, type: link.type },
  }));
  return { nodes, edges };
}

function colorGroup(node) {
  return node.language || (node.kind === "file" ? null : node.kind);
}

function lastParts(id, count) {
  return id.split("/").slice(-count).join("/");
}

// Keeps the end of long names, because it holds the file ending.
function shorten(name) {
  return name.length > 22 ? `${name.slice(0, 11)}…${name.slice(-10)}` : name;
}

function displayName(node) {
  return node.data("node").meta.name || node.id();
}

function showSummary(graph, leaveFocus) {
  details.replaceChildren(
    element("h1", "CodeKnot"),
    element("p", `${graph.nodes.length} nodes, ${graph.links.length} links`),
    element("p", "Click a node to see its dependencies."),
    ...(leaveFocus ? [action("Show all files", leaveFocus)] : []),
  );
}

function showMatches(matches, open) {
  const shown = matches.slice(0, 50);
  details.replaceChildren(
    element("h1", `${matches.length} found`),
    ...shown.map((node) => action(displayName(node), () => open(node))),
    ...(matches.length > shown.length ? [element("p", "Type more to narrow this down.")] : []),
  );
}

function showNode(node, select, { setFocus, leaveFocus }) {
  const { kind, language, meta } = node.data("node");
  details.replaceChildren(
    element("h1", displayName(node)),
    element("p", [kind, language].filter(Boolean).join(", ")),
    ...Object.entries(meta)
      .filter(([key]) => key !== "name")
      .map(([key, value]) => element("p", `${key}: ${value}`)),
    element("h2", "Focus"),
    action("Only direct links", () => setFocus(node, (n) => n.neighborhood())),
    action("Everything a change may affect", () => setFocus(node, (n) => n.predecessors())),
    ...(leaveFocus ? [action("Show all files", leaveFocus)] : []),
    ...linkList("Depends on", node.outgoers("edge"), (edge) => edge.target(), select),
    ...linkList("Used by", node.incomers("edge"), (edge) => edge.source(), select),
  );
}

function linkList(title, edges, otherEnd, select) {
  const items = edges.map((edge) => {
    const node = otherEnd(edge);
    const button = action(displayName(node), () => select(node));
    button.append(element("small", edge.data("type").replaceAll("_", " ")));
    return button;
  });
  return [element("h2", title), ...(items.length ? items : [element("p", "Nothing")])];
}

function action(text, run) {
  const button = element("button", text);
  button.addEventListener("click", run);
  return button;
}

function element(tag, text) {
  const result = document.createElement(tag);
  result.textContent = text;
  return result;
}

loadGraph()
  .then(drawGraph)
  .catch((error) => {
    details.replaceChildren(element("h1", "Could not load the graph"), element("p", error.message));
  });
