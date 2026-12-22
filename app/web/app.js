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
    layout: LAYOUT,
    maxZoom: 3,
    style: [
      {
        selector: "node",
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
        selector: "edge",
        style: {
          width: 1.5,
          "line-color": "#b3bcc8",
          "target-arrow-color": "#b3bcc8",
          "target-arrow-shape": "triangle",
          "curve-style": "bezier",
        },
      },
      { selector: ".hidden", style: { display: "none" } },
      { selector: ".faded", style: { opacity: 0.15 } },
      { selector: ".selected", style: { "border-width": 4, "border-color": "#1f2933" } },
    ],
  });

  const clear = () => {
    cy.elements().removeClass("faded selected");
    showSummary(graph);
  };
  const select = (node) => {
    cy.elements().removeClass("selected").addClass("faded");
    node.closedNeighborhood().removeClass("faded");
    node.addClass("selected");
    showNode(node, select);
  };

  cy.on("tap", "node", (event) => select(event.target));
  cy.on("tap", (event) => {
    if (event.target === cy) clear();
  });
  clear();

  const unconnected = cy.nodes().filter((node) => node.degree() === 0);
  const checkbox = document.getElementById("hide-unconnected");
  const update = () => {
    unconnected.toggleClass("hidden", checkbox.checked);
    clear();
    cy.elements().not(".hidden").layout(LAYOUT).run();
  };
  document.getElementById("unconnected-count").textContent = unconnected.length;
  checkbox.addEventListener("change", update);
  // Browsers may keep the box checked after a reload.
  if (checkbox.checked) update();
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

function showSummary(graph) {
  details.replaceChildren(
    element("h1", "CodeKnot"),
    element("p", `${graph.nodes.length} nodes, ${graph.links.length} links`),
    element("p", "Click a node to see its dependencies."),
  );
}

function showNode(node, select) {
  const { id, kind, language, meta } = node.data("node");
  details.replaceChildren(
    element("h1", meta.name || id),
    element("p", [kind, language].filter(Boolean).join(", ")),
    ...Object.entries(meta)
      .filter(([key]) => key !== "name")
      .map(([key, value]) => element("p", `${key}: ${value}`)),
    ...linkList("Depends on", node.outgoers("edge"), (edge) => edge.target(), select),
    ...linkList("Used by", node.incomers("edge"), (edge) => edge.source(), select),
  );
}

function linkList(title, edges, otherEnd, select) {
  const items = edges.map((edge) => {
    const node = otherEnd(edge);
    const button = element("button", node.data("node").meta.name || node.id());
    button.append(element("small", edge.data("type").replaceAll("_", " ")));
    button.addEventListener("click", () => select(node));
    return button;
  });
  return [element("h2", title), ...(items.length ? items : [element("p", "Nothing")])];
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
