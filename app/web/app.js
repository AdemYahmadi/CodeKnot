// Loads the graph JSON and draws it with Cytoscape.js.

// The only place that fetches data, so the desktop app can replace it later.
async function loadGraph() {
  // Fetch graph.json from the local server.
  return { nodes: [], links: [] };
}

function drawGraph(graph) {
  // Convert nodes and links to Cytoscape elements and draw them.
}

loadGraph().then(drawGraph);
