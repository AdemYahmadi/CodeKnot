// How the graph looks and where its nodes are placed.

const FONT = "Inter, system-ui, sans-serif";
const LANGUAGE_COLORS = 5;
// These share one color. Any other language gets a color of its own.
const CONFIG_LANGUAGES = new Set(["yaml", "dockerfile", "docker compose"]);
const OWN_COLORS = new Set([...CONFIG_LANGUAGES, "javascript", "python"]);
// Share of the canvas that the graph covers.
const FIT_SHARE = 0.85;
const FOLDER_OPACITY = 0.042;
// Below this zoom, nodes are plain dots.
const ICONS_FROM = 0.4;
// Below this zoom, only the names of important nodes are visible.
const NAMES_FROM = 0.75;
const FADE_TIME = 150;
// The largest size of names in folders. The columns have room for it.
const LIST_FONT = 17;
// Below this zoom, names in folders would be too small to read.
const LIST_NAMES_FROM = 7 / LIST_FONT;
// Up to this number of nodes, all names are visible at once.
const NAMES_FIT = 130;
// From this number of elements, moving the graph skips parts of a pixel.
const LARGE_GRAPH = 1000;
const MAX_BUNDLE_WIDTH = 6;
// Removed files have a dashed ring. This is the part of it that is drawn.
const DASH_SHARE = 0.6;
// Length of the dashes and gaps of removed links, compared to their width.
const LINE_DASHES = [2, 1.25];
const ringDashes = (size) => Math.round((Math.PI * size) / 6);

// Tells whether a comparison found no difference.
function isIdentical({ nodes, links }) {
  return ![...nodes, ...links].some(({ change }) => change);
}

// Java always has the first color, the others follow by number of files.
function rankLanguages(nodes) {
  const languages = countBy(nodes.map((node) => node.language)
    .filter((language) => language && !OWN_COLORS.has(language)));
  return Object.keys(languages).sort((a, b) =>
    (b === "java") - (a === "java") || languages[b] - languages[a]);
}

function toElements(graph) {
  const ranking = rankLanguages(graph.nodes);
  const sameName = {};
  for (const node of graph.nodes) (sameName[shortName(node)] ||= []).push(node.id);
  const degrees = countBy(graph.links.flatMap((link) => [link.from, link.to]));
  const keyDegree = Object.values(degrees).sort((a, b) => b - a)[Math.min(11, Math.ceil(graph.nodes.length / 10))];

  const hasChanges = Boolean(graph.commit || (graph.compare && !isIdentical(graph)));

  const nodes = graph.nodes.map((node) => {
    const name = shortName(node);
    const path = node.meta.name ? name : distinctPath(node.id, sameName[name]);
    const degree = degrees[node.id] || 0;
    return {
      data: {
        id: node.id,
        name: shorten(name),
        title: path,
        label: path === name ? shorten(name) : path,
        // Comparisons and commits need the colors for the changes.
        color: hasChanges ? node.change || "unchanged" : colorName(node, ranking),
        icon: iconName(node),
        lightIcon: lightIconName(node),
        size: degree ? Math.min(17 + 5 * Math.sqrt(degree), 36) : 16,
        folder: node.kind === "file"
          ? node.id.split("/").slice(0, -1).join("/") || "Project folder"
          : `${node.kind[0].toUpperCase()}${node.kind.slice(1)}s`,
        node,
      },
      classes: [
        "file",
        degree >= Math.max(keyDegree || 0, 3) || node.change ? "key" : "",
        degree || node.change ? "" : "loose",
        node.change || (hasChanges ? "unchanged" : ""),
      ].join(" "),
    };
  });
  const edges = graph.links.map((link) => ({
    data: {
      id: linkId(link.type, link.from, link.to),
      source: link.from,
      target: link.to,
      type: link.type,
      change: link.change,
    },
    classes: link.change || (hasChanges ? "unchanged" : ""),
  }));
  return { nodes, edges };
}

// Picks an icon like VS Code does: by name, then by the longest known ending,
// then by language. The light mapping only lists icons that differ.
function iconName(node, mapping = MATERIAL_ICONS) {
  if (node.kind !== "file") return mapping.fileNames.dockerfile;
  const parts = node.id.toLowerCase().split("/");
  const names = parts.map((_, index) => parts.slice(index).join("/"));
  const endings = parts.at(-1).split(".").map((_, index, all) => all.slice(index + 1).join("."));
  const find = (icons, keys) => icons[keys.find((key) => Object.hasOwn(icons, key))];
  return find(mapping.fileNames, names)
    || find(mapping.fileExtensions, endings)
    || find(mapping.languageIds, [node.language])
    || mapping.file;
}

function linkId(type, from, to) {
  return `link:${type}:${from}>${to}`;
}

function lightIconName(node) {
  return iconName(node, MATERIAL_ICONS.light) || iconName(node);
}

const darkenedIcons = new Map();
function lightIconUrl(name) {
  return darkenedIcons.get(name) || iconUrl(name);
}

// Prepares icons for the light theme, where yellow and other pale colors would
// be hard to see.
async function darkenIcons(nodes) {
  const names = new Set(nodes.map(lightIconName).filter((name) => !darkenedIcons.has(name)));
  await Promise.all([...names].map(async (name) => {
    try {
      const response = await fetch(iconUrl(name));
      if (!response.ok) return;
      const svg = darkenColors(await response.text());
      darkenedIcons.set(name, `data:image/svg+xml,${encodeURIComponent(svg)}`);
    } catch {
      // The original icon is still there.
    }
  }));
}

function darkenColors(svg) {
  const colors = /((?:fill|stroke|color)\s*[=:]\s*["']?#)([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  const darkest = 0.28;
  const parts = (hex) => (hex.length === 3 ? [...hex].map((digit) => digit + digit) : hex.match(/../g))
    .map((part) => (parseInt(part, 16) / 255) ** 2.2);
  const brightness = (hex) => {
    const [red, green, blue] = parts(hex);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const isWhite = (hex) => brightness(hex) > 0.85;
  // White details on a colored shape stay white.
  const hasShape = [...svg.matchAll(colors)].some(([, , hex]) => !isWhite(hex));
  return svg.replace(colors, (all, start, hex) => {
    if (brightness(hex) <= darkest || (hasShape && isWhite(hex))) return all;
    const factor = darkest / brightness(hex);
    return start + parts(hex).map((part) =>
      Math.round((part * factor) ** (1 / 2.2) * 255).toString(16).padStart(2, "0")).join("");
  });
}

function iconUrl(name) {
  return `vendor/material-icon-theme/icons/${name}.svg`;
}

// Returns the name of a CSS color.
function colorName(node, ranking) {
  if (node.kind === "service" || node.kind === "image") return node.kind;
  if (CONFIG_LANGUAGES.has(node.language)) return "config";
  if (node.language === "javascript" || node.language === "python") return node.language;
  const rank = ranking.indexOf(node.language);
  return rank < 0 ? "other" : `language-${(rank % LANGUAGE_COLORS) + 1}`;
}

function countBy(values) {
  const counts = {};
  for (const value of values) counts[value] = (counts[value] || 0) + 1;
  return counts;
}

function colorGroup(node) {
  return node.language || (node.kind === "file" ? null : node.kind);
}

function shortName(node) {
  return node.meta.name || lastParts(node.id, 1);
}

function lastParts(id, count) {
  return id.split("/").slice(-count).join("/");
}

// Returns the shortest end of the path that no other file with this name has.
const pathEnds = new WeakMap();
function distinctPath(id, sameName) {
  if (!pathEnds.has(sameName)) {
    const ends = sameName.flatMap((path) => path.split("/").map((_, index) => lastParts(path, index + 1)));
    pathEnds.set(sameName, countBy(ends));
  }
  const counts = pathEnds.get(sameName);
  const length = id.split("/").length;
  let count = 1;
  while (count < length && counts[lastParts(id, count)] > 1) count++;
  return lastParts(id, count);
}

// Keeps the end of long names, because it holds the file ending.
function shorten(name) {
  return name.length > 26 ? `${name.slice(0, 14)}…${name.slice(-11)}` : name;
}

function shortenPath(path) {
  const parts = path.split("/");
  return path.length > 34 && parts.length > 4
    ? [...parts.slice(0, 2), "…", ...parts.slice(-2)].join("/")
    : path;
}

const textMeasure = document.createElement("canvas").getContext("2d");
const textWidths = new Map();
function textWidth(text, size, weight) {
  const key = `${weight} ${size} ${text}`;
  if (!textWidths.has(key)) {
    textMeasure.font = `${weight} ${size}px ${FONT}`;
    textWidths.set(key, Math.ceil(textMeasure.measureText(text).width));
  }
  return textWidths.get(key);
}

// Important names keep a readable size on the screen when zoomed out.
function nameSize(node, zoom) {
  if (node.data("nameFont") && !node.hasClass("active")) return node.data("nameFont");
  if (node.hasClass("legible") && !node.hasClass("active")) return Math.max(12, 10 / zoom);
  if (node.hasClass("active") || node.hasClass("key")) return Math.max(12, 11 / zoom);
  return node.hasClass("near") ? Math.max(12, 9.5 / zoom) : 12;
}

function graphStyle(cy) {
  const theme = getComputedStyle(document.documentElement);
  const color = (name) => theme.getPropertyValue(`--${name}`).trim();
  const zoom = () => (cy ? cy.labelZoom : 1);
  const mix = (top, bottom, opacity) => {
    const parts = (hex) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
    const below = parts(color(bottom));
    return `rgb(${parts(color(top)).map((part, index) =>
      Math.round(part * opacity + below[index] * (1 - opacity))).join(",")})`;
  };
  const isLight = document.documentElement.dataset.theme === "light";
  const iconOf = (node) => (isLight ? lightIconUrl(node.data("lightIcon")) : iconUrl(node.data("icon")));
  const faded = isLight ? 0.55 : 0.35;
  const showsIcons = () => zoomLooks(zoom()).icons;
  const fill = (node) => (showsIcons() ? "circle" : node.data("color"));
  const folderColor = mix("text", "canvas", FOLDER_OPACITY);
  const dimmed = (name) => mix(name, "area", faded);
  // Names are either readable or gone, never half visible.
  const visibleIf = (look) => () => (zoomLooks(zoom())[look] ? 1 : 0);
  const size = (node) => nameSize(node, zoom());
  // While the graph changes to another commit, only animateChange moves things.
  // Nobody sees the others fade.
  const fadeTime = (element) => (cy?.isChanging || !isInView(element) ? 0 : FADE_TIME);
  const steadyWidth = (width) => () => width / zoomLooks(zoom()).lines;
  const listedSize = () => zoomLooks(zoom()).listed;
  const bundleWidth = (edge) =>
    steadyWidth(Math.min(1.5 * Math.sqrt(edge.data("count")), MAX_BUNDLE_WIDTH))();
  // Thicker lines have longer dashes.
  const dashes = (width) => (edge) => LINE_DASHES.map((length) => length * width(edge));
  const endpoint = (offset) => (offset ? `${offset.x}px ${offset.y}px` : "outside-to-node");
  // Lines that show a change keep its color.
  const pointedColor = (edge) => color(edge.data("color") === "edge" ? "accent" : edge.data("color"));
  return [
    {
      selector: ".file",
      style: {
        label: "data(label)",
        width: "data(size)",
        height: "data(size)",
        "background-color": (node) => color(fill(node)),
        "background-image": (node) => (showsIcons() ? iconOf(node) : "none"),
        "background-width": "65%",
        "background-height": "65%",
        "border-width": 2,
        "border-position": "inside",
        "border-color": (node) => color(node.data("color")),
        color: color("text"),
        "font-family": FONT,
        "font-size": 12,
        "text-valign": "bottom",
        "text-margin-y": 4,
        "text-outline-color": color("canvas"),
        "text-outline-width": 2,
        "text-opacity": visibleIf("names"),
        "transition-property": "opacity, text-opacity, background-color, border-color, color",
        "transition-duration": fadeTime,
      },
    },
    {
      // Only the icon, about as large as the icons of connected files.
      selector: ".loose",
      style: {
        "background-opacity": () => (showsIcons() ? 0 : 0.7),
        "background-image-opacity": isLight ? 0.9 : 0.7,
        "background-width": "90%",
        "background-height": "90%",
        "border-width": 0,
        color: color("faint"),
      },
    },
    { selector: ".above", style: { "text-valign": "top", "text-margin-y": -4 } },
    ...["left", "right"].map((side) => ({
      selector: `.${side}`,
      style: {
        "text-halign": side,
        "text-valign": "center",
        "text-margin-x": side === "left" ? -4 : 4,
        "text-margin-y": 0,
      },
    })),
    { selector: ".key", style: { "font-size": size, "text-opacity": 1, "z-index": 1 } },
    {
      selector: ".listed",
      style: {
        label: "data(name)",
        "text-halign": "right",
        "text-valign": "center",
        "text-margin-x": 6,
        "text-margin-y": 0,
        "text-outline-color": folderColor,
        "text-outline-width": 3,
        "text-wrap": "ellipsis",
        "text-max-width": (node) => (node.data("room") ? (node.data("room") * listedSize()) / LIST_FONT + 1 : 9999),
        // Reserves room for the selection ring, or the folder would grow with it.
        "outline-width": 2.5,
        "outline-offset": 4,
        "outline-opacity": 0.001,
      },
    },
    {
      // Where placeNames found room.
      selector: ".shifted",
      style: {
        "text-halign": "center",
        "text-valign": "center",
        "text-margin-x": (node) => node.data("nameShift")?.x ?? 0,
        "text-margin-y": (node) => node.data("nameShift")?.y ?? 0,
      },
    },
    {
      selector: ".folder",
      style: {
        label: "data(label)",
        shape: "round-rectangle",
        "corner-radius": 12,
        // See-through, because the lines are drawn below the folders.
        "background-color": color("text"),
        "background-opacity": FOLDER_OPACITY,
        "text-outline-color": folderColor,
        "text-outline-width": 3,
        "border-width": 0,
        color: color("secondary"),
        "font-family": FONT,
        "font-size": listedSize,
        "font-weight": 600,
        // The label ends at the left edge, so move it inside by its own width.
        "text-halign": "left",
        "text-valign": "top",
        "text-margin-x": (folder) => (folder.data("labelWidth") * listedSize()) / LIST_FONT + 16,
        "text-margin-y": 26,
        "min-width": (folder) => folder.data("minWidth") || folder.data("labelWidth"),
        "min-width-bias-left": (folder) => folder.data("space")?.left ?? 0,
        "min-width-bias-right": (folder) => folder.data("space")?.right ?? 1,
        // Leaves room for the label above the files.
        "min-height": (folder) => folder.data("minHeight") || 0,
        "min-height-bias-top": (folder) => folder.data("space")?.top ?? 1,
        "min-height-bias-bottom": (folder) => folder.data("space")?.bottom ?? 0,
        // The layout already has room for the names. Growing with them, folders
        // could cover each other.
        "compound-sizing-wrt-labels": "exclude",
        "min-zoomed-font-size": 6,
        padding: 16,
      },
    },
    {
      selector: "edge",
      style: {
        width: steadyWidth(1.5),
        "line-color": color("edge"),
        "target-arrow-color": color("edge"),
        "target-arrow-shape": "triangle",
        "arrow-scale": 0.8,
        "curve-style": "bezier",
        "transition-property": "opacity",
        "transition-duration": fadeTime,
      },
    },
    {
      selector: ".curved",
      style: {
        "curve-style": "unbundled-bezier",
        "control-point-distances": "data(curve)",
        "control-point-weights": 0.5,
        "z-compound-depth": "bottom",
        opacity: Number(color("idle-lines")),
      },
    },
    { selector: "node.unchanged", style: { "background-image-opacity": isLight ? 0.9 : 0.8, color: color("secondary") } },
    {
      selector: "node.removed",
      style: {
        "border-style": "dashed",
        // Whole dashes, so that there is no gap or lump where the circle closes.
        "border-dash-pattern": (node) => {
          const dash = (Math.PI * node.data("size")) / ringDashes(node.data("size"));
          return [dash * DASH_SHARE, dash * (1 - DASH_SHARE)];
        },
      },
    },
    ...["added", "removed"].map((change) => ({
      selector: `edge.${change}`,
      style: {
        opacity: 1,
        width: steadyWidth(2),
        "line-color": color(change),
        "line-style": change === "removed" ? "dashed" : "solid",
        "line-dash-pattern": dashes(steadyWidth(2)),
        "target-arrow-color": color(change),
      },
    })),
    // Links within a folder would hide its files if they were as strong as the others.
    { selector: ".curved.added, .curved.removed", style: { width: steadyWidth(1), opacity: isLight ? 0.45 : 0.4, "arrow-scale": 0.6 } },
    { selector: ".curved.unchanged", style: { width: steadyWidth(1), "arrow-scale": 0.6 } },
    // The line between the folders stands for these.
    { selector: ".crossing", style: { opacity: 0 } },
    {
      selector: ".bundle",
      style: {
        width: bundleWidth,
        "line-dash-pattern": dashes(bundleWidth),
        "line-color": (edge) => color(edge.data("color")),
        "line-style": (edge) => (edge.data("color") === "removed" ? "dashed" : "solid"),
        "source-arrow-color": (edge) => color(edge.data("color")),
        "target-arrow-color": (edge) => color(edge.data("color")),
        "source-arrow-shape": (edge) => (edge.data("backward") ? "triangle" : "none"),
        "target-arrow-shape": (edge) => (edge.data("forward") ? "triangle" : "none"),
        "curve-style": "unbundled-bezier",
        "control-point-distances": (edge) => edge.data("route")?.curve ?? 0,
        "control-point-weights": 0.5,
        "edge-distances": "endpoints",
        "source-endpoint": (edge) => endpoint(edge.data("route")?.source),
        "target-endpoint": (edge) => endpoint(edge.data("route")?.target),
        "z-compound-depth": "bottom",
      },
    },
    { selector: ".pointed", style: { "line-color": pointedColor, "source-arrow-color": pointedColor, "target-arrow-color": pointedColor } },
    { selector: ".hidden", style: { display: "none" } },
    { selector: ".near", style: { color: color("text"), "text-opacity": 1, "font-size": size } },
    { selector: ".legible", style: { "font-size": size } },
    { selector: ".file.faded", style: { opacity: faded } },
    {
      // Dimmed colors instead of opacity, so that names still cover the lines.
      selector: ".listed.faded",
      style: {
        opacity: 1,
        "background-color": (node) => dimmed(fill(node)),
        "background-image-opacity": faded,
        "border-color": (node) => dimmed(node.data("color")),
        color: (node) => dimmed(node.hasClass("loose") ? "faint" : "text"),
      },
    },
    { selector: "edge.faded", style: { opacity: 0.2 } },
    { selector: ".curved.faded", style: { opacity: 0 } },
    {
      selector: ".lit",
      style: {
        opacity: 1,
        width: steadyWidth(2),
        "line-color": (edge) => color(edge.data("change") || "accent"),
        "target-arrow-color": (edge) => color(edge.data("change") || "accent"),
        "arrow-scale": 1.1,
        "z-index": 1,
      },
    },
    {
      selector: ".active",
      style: {
        "outline-width": 2.5,
        "outline-offset": 4,
        "outline-color": color("accent"),
        "outline-opacity": 1,
        "background-opacity": 1,
        "background-image-opacity": 1,
        color: color("text"),
        "font-size": size,
        "text-opacity": 1,
        "z-index": 2,
      },
    },
    // Larger names would reach the next column.
    { selector: ".listed", style: { "font-size": listedSize, "text-opacity": visibleIf("listNames") } },
    { selector: ".unnamed", style: { "text-opacity": 0 } },
  ];
}

// Labels depend on the zoom. Updating in steps keeps zooming smooth.
function followZoom(cy) {
  let shown = null;
  const update = () => {
    const step = 2 ** (Math.round(Math.log2(cy.zoom()) * 6) / 6);
    if (step === cy.labelZoom) return;
    // Not in cy.scratch(), which would update the style of the whole graph.
    cy.labelZoom = step;
    const next = zoomLooks(step);
    const changes = (name) => !shown || shown[name] !== next[name];
    // Only updates what looks different, because large graphs have thousands of elements.
    let affected = cy.nodes(".key, .near, .legible, .active");
    const looks = [
      ...(changes("icons") ? ["background-color", "background-image", "background-opacity"] : []),
      ...(changes("names") ? ["text-opacity"] : []),
    ];
    if (looks.length) affected = affected.union(setLooks(cy, cy.nodes().difference(affected), looks));
    if (changes("listed") || changes("listNames")) affected = affected.union(cy.nodes(".listed, .folder"));
    if (changes("lines")) affected = affected.union(cy.edges().filter((edge) => !setLineWidth(cy, edge)));
    shown = next;
    affected.updateStyle();
    cy.emit("namesize");
  };
  cy.on("zoom", update);
  update();
}

// Updates some properties of the nodes. Doing this for thousands of nodes with
// updateStyle() takes long, above all because every node gets its own transition.
// Returns the nodes that need updateStyle() nevertheless.
function setLooks(cy, nodes, names) {
  const fades = [];
  const others = nodes.filter((node) => {
    const own = node[0]._private;
    if (own.styleDirty || own.transitioning || names.some((name) => own.style[name]?.bypass)) return true;
    for (const name of names) {
      const before = own.style[name];
      const value = before?.mapping?.value(node);
      if (value === undefined || value === before.mapping.prevFnValue) continue;
      const after = { ...cy.style().parse(name, value), mapping: { ...before.mapping, prevFnValue: value } };
      own.style[name] = after;
      own.styleCache = null;
      const canFade = name === "background-color" || name === "text-opacity";
      if (canFade && !cy.isChanging && isInView(node)) {
        own.style[name] = before;
        fades.push({ own, name, before, after, shown: before });
      }
    }
    return false;
  });
  if (fades.length) fade(cy, fades);
  return others;
}

// Does the same as the transitions of Cytoscape, but for all nodes at once.
function fade(cy, fades) {
  const mix = ({ before, after }, progress) => {
    if (progress === 1) return after;
    const between = (from, to) => from + (to - from) * progress;
    if (!Array.isArray(after.value)) {
      const value = between(before.value, after.value);
      return { ...after, value, pfValue: value, strValue: `${value}` };
    }
    const value = after.value.map((part, index) => Math.round(between(before.value[index], part)));
    return { ...after, value, strValue: `rgb(${value.join(",")})` };
  };
  const show = (progress) => {
    fades = fades.filter((item) => {
      const { own, name, shown, after } = item;
      const current = own.style[name];
      if (current !== shown) {
        // Something else changed it meanwhile, maybe only until its transition ends.
        if (current?.bypassed === shown) current.bypassed = after;
        return false;
      }
      item.shown = mix(item, progress);
      own.style[name] = item.shown;
      own.styleCache = null;
      return true;
    });
  };
  let start;
  const step = (now) => {
    if (cy.destroyed()) return;
    start ??= now;
    const progress = Math.min((now - start) / FADE_TIME, 1);
    show(progress);
    cy.renderer().redrawHint("eles", true);
    cy.renderer().redraw();
    if (progress < 1 && fades.length) requestAnimationFrame(step);
  };
  show(0);
  requestAnimationFrame(step);
}

// Updates the width of a line and what depends on it, which is much faster than
// updating its style. Returns false for lines that need more than that.
function setLineWidth(cy, edge) {
  const own = edge[0]._private;
  const { style, rscratch: line, rstyle: drawn } = own;
  const { width } = style;
  const isSimple = !own.styleDirty && width?.mapping && !width.bypass && drawn.clean
    && !style["line-dash-pattern"]?.mapping && ["straight", "multibezier"].includes(line.edgeType);
  if (!isSimple) return false;
  const value = width.mapping.value(edge);
  if (value === width.value) return true;
  style.width = {
    ...width, value, pfValue: value, strValue: `${value}px`, mapping: { ...width.mapping, prevFnValue: value },
  };
  own.styleCache = null;
  own.bbCache = null;
  const renderer = cy.renderer();
  renderer.findEndpoints(edge);
  renderer.storeAllpts(edge);
  renderer.storeEdgeProjections(edge);
  renderer.calculateArrowAngles(edge);
  Object.assign(drawn, {
    srcX: line.arrowStartX, srcY: line.arrowStartY,
    tgtX: line.arrowEndX, tgtY: line.arrowEndY,
    midX: line.midX, midY: line.midY,
  });
  return true;
}

// Everything in graphStyle that depends on the zoom, except for nameSize.
function zoomLooks(zoom) {
  return {
    icons: zoom >= ICONS_FROM,
    names: zoom >= NAMES_FROM,
    listNames: zoom >= LIST_NAMES_FROM,
    listed: Math.min(Math.max(12, 9 / zoom), LIST_FONT),
    // Links would get too thin to see.
    lines: Math.min(Math.max(zoom, 0.25), 1),
  };
}

// Chrome and Brave draw canvases on the graphics card, which leaves rough edges.
// With this option they use the processor, which draws smoother circles and text.
// It only works for canvases that are created afterwards.
function preferSmoothEdges() {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    return getContext.call(this, type, { willReadFrequently: true, ...options });
  };
}

// Cytoscape keeps bitmaps of all elements and scales them to the current zoom,
// which looks blurry. This draws the elements themselves. While the graph only
// moves, it shifts the finished picture and draws what appears at the edges.
//
// The processor draws the smoothest edges, but is too slow for zooming large graphs.
// Meanwhile, the graphics card draws them, with the same resolution.
function drawSharply(cy) {
  const renderer = cy.renderer();
  const { notify, redrawHint, render } = renderer;
  const layer = renderer.NODE;
  // The view that the canvas shows, or null if anything but the view changed.
  let drawn = null;
  let isViewOnly = false;
  let timer;
  const redraw = () => {
    renderer.redrawHint("eles", true);
    renderer.redraw();
  };
  // The canvas of the graphics card, which covers the usual one while zooming.
  let quick = null;
  let canBeQuick = hasGraphicsCard();
  let isZooming = false;
  let lastZoom = null;
  let zoomTimer;
  const createQuick = () => {
    const canvas = renderer.data.canvases[layer].cloneNode();
    quick = canvas.getContext("2d", { willReadFrequently: false });
    canvas.addEventListener("contextlost", () => {
      canBeQuick = false;
      isZooming = false;
      redraw();
    });
    renderer.data.canvases[layer].after(canvas);
  };
  const followZooming = () => {
    if (canBeQuick && isLarge(cy) && !cy.isChanging && lastZoom !== null && cy.zoom() !== lastZoom) {
      isZooming = true;
    }
    lastZoom = cy.zoom();
  };
  // Counts from the end of a frame, because a slow one can take longer than this.
  const waitForRest = () => {
    if (!isZooming || zoomTimer) return;
    zoomTimer = setTimeout(() => {
      zoomTimer = null;
      isZooming = false;
      redraw();
    }, 150);
  };
  cy.on("zoom", () => {
    clearTimeout(zoomTimer);
    zoomTimer = null;
  });
  const drawLayer = (context, elements, pixelRatio, extent) => {
    if (context !== renderer.data.contexts[layer] || (!isZooming && !quick)) {
      drawElements(context, elements, pixelRatio, extent);
      return;
    }
    if (!quick) createQuick();
    quick.canvas.style.visibility = isZooming ? "visible" : "hidden";
    if (isZooming) {
      quick.setTransform(1, 0, 0, 1, 0, 0);
      quick.clearRect(0, 0, quick.canvas.width, quick.canvas.height);
      quick.setTransform(context.getTransform());
    }
    drawElements(isZooming ? quick : context, elements, pixelRatio, extent);
  };
  const drawElements = (context, elements, pixelRatio, extent) => {
    const margin = 20 / cy.zoom();
    const area = extent
      && { x1: extent.x1 - margin, y1: extent.y1 - margin, x2: extent.x2 + margin, y2: extent.y2 + margin };
    for (const element of elements) {
      if (!area || overlaps(element.boundingBox(), area)) renderer.drawElement(context, element);
    }
  };
  renderer.drawLayeredElements = drawLayer;
  renderer.drawCachedElements = drawElements;
  // Without the bitmaps, there is no need to keep track of when they are outdated.
  renderer.onUpdateEleCalcsFns.length = 0;

  renderer.notify = (name, elements) => {
    isViewOnly = name === "viewport";
    notify.call(renderer, name, elements);
    isViewOnly = false;
  };
  renderer.redrawHint = (group, isNeeded) => {
    if (group === "eles" && isNeeded && !isViewOnly) drawn = null;
    redrawHint.call(renderer, group, isNeeded);
  };
  renderer.render = (options) => {
    const needsRedraw = renderer.data.canvasNeedsRedraw;
    if (options?.forcedContext) {
      render.call(renderer, options);
      return;
    }
    followZooming();
    if (isZooming) drawn = null;
    if (needsRedraw[layer] && drawn) needsRedraw[layer] = !shiftPicture();
    const isRedrawn = needsRedraw[layer];
    render.call(renderer, options);
    waitForRest();
    if (isRedrawn && !isZooming) drawn = { zoom: cy.zoom(), pan: { ...cy.pan() }, ratio: renderer.getPixelRatio(), boxes: null };
  };

  // How far the picture is from where it should be, in pixels of the screen.
  const distance = () => ({
    x: (cy.pan("x") - drawn.pan.x) * drawn.ratio,
    y: (cy.pan("y") - drawn.pan.y) * drawn.ratio,
  });
  // Returns false if the picture has to be drawn again.
  const shiftPicture = () => {
    const { zoom, ratio, pan } = drawn;
    if (cy.zoom() !== zoom || renderer.getPixelRatio() !== ratio) return false;
    const exact = distance();
    // Only whole pixels keep the picture sharp.
    const x = Math.round(exact.x);
    const y = Math.round(exact.y);
    const isExact = Math.hypot(exact.x - x, exact.y - y) < 0.01;
    if (!isExact && !isLarge(cy)) return false;
    const context = renderer.data.contexts[layer];
    const { canvas } = context;
    const { width, height } = canvas;
    if (Math.abs(x) >= width || Math.abs(y) >= height) return false;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = "copy";
    context.drawImage(canvas, x, y);
    context.globalCompositeOperation = "source-over";
    pan.x += x / ratio;
    pan.y += y / ratio;
    drawn.isShifted = true;
    const elements = renderer.getCachedZSortedEles().nondrag;
    drawn.boxes ||= elements.map((element) => ({ element, box: element.boundingBox() }));
    const strips = [
      { left: x > 0 ? 0 : width + x, top: 0, width: Math.abs(x), height },
      { left: Math.max(x, 0), top: y > 0 ? 0 : height + y, width: width - Math.abs(x), height: Math.abs(y) },
    ];
    for (const strip of strips) {
      if (!strip.width || !strip.height) continue;
      const scale = zoom * ratio;
      // Thick lines and arrows are a little larger than their bounding boxes.
      const margin = 20 * ratio;
      const area = {
        x1: (strip.left - margin - pan.x * ratio) / scale,
        y1: (strip.top - margin - pan.y * ratio) / scale,
        x2: (strip.left + strip.width + margin - pan.x * ratio) / scale,
        y2: (strip.top + strip.height + margin - pan.y * ratio) / scale,
      };
      context.save();
      context.beginPath();
      context.rect(strip.left, strip.top, strip.width, strip.height);
      context.clip();
      context.translate(pan.x * ratio, pan.y * ratio);
      context.scale(scale, scale);
      for (const { element, box } of drawn.boxes) {
        if (overlaps(box, area)) renderer.drawElement(context, element);
      }
      context.restore();
    }
    return true;
  };
  // Cytoscape rounds the size of its canvases down. With a page zoom like 110%,
  // the browser then stretches them a little, which blurs everything.
  const matchCanvasSize = renderer.matchCanvasSize;
  renderer.matchCanvasSize = (container) => {
    matchCanvasSize.call(renderer, container);
    for (const canvas of [...renderer.data.canvases, ...(quick ? [quick.canvas] : [])]) {
      for (const [side, length] of [["width", container.clientWidth], ["height", container.clientHeight]]) {
        const pixels = Math.round(length * devicePixelRatio);
        // Setting the size also clears the canvas.
        if (canvas[side] !== pixels) canvas[side] = pixels;
        canvas.style[side] = `${pixels / devicePixelRatio}px`;
      }
    }
  };
  // Cytoscape reuses the path of the selection ring and adds another circle to it
  // with every redraw, until its edge looks jagged. This draws without stored paths.
  renderer.usePaths = () => false;
  cy.resize();

  cy.on("viewport", () => {
    clearTimeout(timer);
    // The edges of lines can be slightly different where parts were added.
    timer = setTimeout(() => {
      if (drawn?.isShifted) redraw();
    }, 150);
  });
  // Moving the window to another screen can change the number of pixels.
  const watchScreen = () => {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => {
      cy.resize();
      redraw();
      watchScreen();
    }, { once: true });
  };
  watchScreen();
}

function hasGraphicsCard() {
  const options = { failIfMajorPerformanceCaveat: true };
  const context = document.createElement("canvas").getContext("webgl", options);
  context?.getExtension("WEBGL_lose_context")?.loseContext();
  return Boolean(context);
}

function isLarge(cy) {
  // Unlike elements(), this does not copy all of them.
  return cy.mutableElements().length >= LARGE_GRAPH;
}

function isInView(element) {
  const cy = element.cy();
  if (element.isEdge() || !isLarge(cy)) return true;
  const { x1, y1, x2, y2 } = cy.extent();
  const { x, y } = element.position();
  const margin = 300;
  return x > x1 - margin && x < x2 + margin && y > y1 - margin && y < y2 + margin;
}

function overlaps(box, area) {
  return box.x1 <= area.x2 && box.x2 >= area.x1 && box.y1 <= area.y2 && box.y2 >= area.y1;
}

function arrange(cy, grouped, covered) {
  if (grouped) arrangeFolders(cy, covered);
  else arrangeFreely(cy);
}

// Change this together with the code that arranges the graph.
const LAYOUT_VERSION = 1;

// Arranging a large graph takes long, so the browser remembers the last result for
// each view. It only stores numbers and a checksum of what they depend on.
function rememberLayout(cy, name, covered, arrangeAll) {
  if (!isLarge(cy)) {
    arrangeAll();
    return;
  }
  const files = cy.nodes(".file").not(".hidden");
  const folders = cy.nodes(".folder").not(".hidden");
  const edges = shownElements(cy).edges();
  const key = checksum([
    LAYOUT_VERSION, cy.width(), cy.height(), covered?.top, covered?.bottom,
    ...files.map((node) => [node.id(), node.degree(), ...["size", "folder", "room", "name"].map((field) => node.data(field))]),
    ...folders.map((node) => [node.id(), node.data("labelWidth"), JSON.stringify(node.data("space"))]),
    ...edges.map((edge) => edge.id()),
  ].join("\n"));
  const stored = readLayout(name);
  if (stored?.key === key) {
    cy.batch(() => {
      files.forEach((node, index) => {
        const [x, y, isAbove] = stored.files[index];
        node.position({ x, y });
        node.toggleClass("above", Boolean(isAbove));
      });
      folders.forEach((node, index) => node.data(stored.folders[index]));
      edges.forEach((edge, index) => edge.data(stored.edges[index]));
    });
    return;
  }
  arrangeAll();
  const layout = {
    key,
    files: files.map((node) => [node.position("x"), node.position("y"), node.hasClass("above") ? 1 : 0]),
    folders: folders.map((node) => ({ minWidth: node.data("minWidth"), minHeight: node.data("minHeight") })),
    edges: edges.map((edge) => ({ curve: edge.data("curve"), route: edge.data("route") })),
  };
  layouts.set(name, layout);
  try {
    localStorage.setItem(`layout-${name}`, JSON.stringify(layout));
  } catch {
    // There is not enough room. It is still in "layouts" until the page closes.
    localStorage.removeItem(`layout-${name}`);
  }
}

const layouts = new Map();
function readLayout(name) {
  if (!layouts.has(name)) layouts.set(name, JSON.parse(localStorage.getItem(`layout-${name}`)));
  return layouts.get(name);
}

// Two different texts practically never have the same checksum.
function checksum(text) {
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  return `${first >>> 0}-${second >>> 0}-${text.length}`;
}

// Cytoscape's own ":visible" lags behind while elements are fading.
function shownElements(cy) {
  const nodes = cy.nodes().not(".hidden");
  return nodes.union(nodes.edgesWith(nodes));
}

// "top" and "bottom" are the heights at the edges that something else covers.
function fit(cy, { top, bottom }) {
  const shown = shownElements(cy);
  if (shown.empty()) return;
  // The second round corrects for names that change their size with the zoom.
  for (let round = 0; round < 2; round++) {
    const box = shown.boundingBox();
    // The limit keeps a few nodes from becoming huge.
    cy.zoom(Math.min((cy.width() / box.w) * FIT_SHARE, ((cy.height() - top - bottom) / box.h) * FIT_SHARE, 1.6));
    cy.center(shown);
    cy.panBy({ x: 0, y: (top - bottom) / 2 });
  }
}

// Connected nodes find their place by forces: all nodes repel each other, links
// and folders pull together. Unconnected nodes form a loose ring around them.
function arrangeFreely(cy) {
  rememberLayout(cy, "free", null, () => findFreePlaces(cy));
}

function findFreePlaces(cy) {
  const visible = cy.nodes(".file").not(".hidden").toArray();
  const byFolder = (a, b) => a.data("folder").localeCompare(b.data("folder"));
  const connected = visible.filter((node) => node.degree() > 0).sort(byFolder);
  const alone = visible.filter((node) => node.degree() === 0).sort(byFolder);
  // Small projects show all names at once, which needs more room.
  const showsNames = visible.length <= NAMES_FIT;
  const turn = Math.PI * (3 - Math.sqrt(5));

  // Starting on a spiral gives the same picture every time.
  const points = connected.map((node, index) => ({
    x: 14 * Math.sqrt(index + 0.5) * Math.cos(index * turn),
    y: 14 * Math.sqrt(index + 0.5) * Math.sin(index * turn),
    vx: 0,
    vy: 0,
    radius: node.data("size") / 2,
    folder: node.data("folder"),
    degree: node.degree(),
  }));
  const indexes = new Map(connected.map((node, index) => [node.id(), index]));
  const springs = shownElements(cy).edges()
    .map((edge) => [points[indexes.get(edge.source().id())], points[indexes.get(edge.target().id())]])
    .filter(([from, to]) => from && to && from !== to);
  simulate(points, springs, showsNames ? 1.4 : 1);

  const canvas = { width: cy.width(), height: cy.height() };
  const half = fillCanvas(points, canvas);
  const ring = ringPlaces(alone.length, half, showsNames);
  moveCloser(ring, points, showsNames ? 100 : 45);
  const places = [...points, ...ring];
  const nodes = [...connected, ...alone];
  const move = () => cy.batch(() => {
    nodes.forEach((node, index) => node.position({ x: places[index].x, y: places[index].y }));
  });
  move();
  turnNames(cy);
  if (showsNames) {
    separateNames(places, nodes);
    move();
  }
}

// A name below its node would hide arrows that arrive from there.
function turnNames(cy) {
  cy.nodes(".file").not(".hidden").forEach((node) => {
    const { x, y } = node.position();
    let below = 0;
    node.neighborhood("node").not(".hidden").forEach((other) => {
      const dx = other.position("x") - x;
      const dy = other.position("y") - y;
      if (Math.abs(dy) > Math.abs(dx) * 0.6) below += Math.sign(dy);
    });
    node.toggleClass("above", below > 0);
  });
}

// Arranges the graph of a commit. "places" remembers where every file is, so that
// it never moves, and the area of the graph that is visible. The files of all
// commits need room as well. "links" are those of the newest commit, because they
// decide the order of the folders.
function arrangeCommit(cy, grouped, places, history, covered) {
  if (!places.area) (grouped ? reserveInFolders : reserveFreely)(cy, places, history, covered);
  const files = cy.nodes(".file");
  keepRenamed(files, grouped, places, history.renames);
  const known = files.filter((node) => places.files.has(node.id()));
  known.forEach((node) => node.position({ ...places.files.get(node.id()).position }));
  const added = files.not(known);
  if (!grouped) {
    if (added.nonempty()) placeFreely(added, known, places);
    return;
  }
  added.forEach((node) => placeInFolder(node, places));
  files.forEach((node) => node.data("room", places.files.get(node.id()).room));
}

// Returns all names that a file had or got later.
function namesOf(id, renames) {
  const names = new Set([id]);
  // This also visits the names that are added on the way.
  for (const name of names) {
    for (const other of renames.get(name) || []) names.add(other);
  }
  return names;
}

function folderOf(id) {
  return id.split("/").slice(0, -1).join("/");
}

// Gives a renamed file the place that it has under its other names. Grouped by
// folder, this only works within the same folder.
function keepRenamed(files, grouped, places, renames) {
  const present = new Set(files.map((node) => node.id()));
  const taken = new Set();
  files.filter((node) => renames.has(node.id())).forEach((node) => {
    const id = node.id();
    const others = [...namesOf(id, renames)].filter((name) => name !== id);
    if (!places.files.has(id) && !others.some((name) => present.has(name))) {
      const same = others.find((name) =>
        places.files.has(name) && (!grouped || folderOf(name) === folderOf(id)));
      if (same) places.files.set(id, places.files.get(same));
    }
    // Later, another file can get the old name.
    const place = places.files.get(id);
    if (taken.has(place)) places.files.delete(id);
    else if (place) taken.add(place);
  });
}

// Folders always have the size for the files of all commits, and arrows between
// the same files always have the same bend.
function keepFolders(cy, places) {
  cy.nodes(".folder").not(".hidden").forEach((folder) => {
    const box = places.folders.get(folder.id());
    if (!box) return;
    const files = folder.children().not(".hidden").boundingBox({ includeOverlays: false, includeLabels: false });
    folder.data({
      minWidth: box.x2 - box.x1,
      minHeight: box.y2 - box.y1,
      space: {
        left: Math.max(files.x1 - box.x1, 0),
        right: Math.max(box.x2 - files.x2, 0),
        top: Math.max(files.y1 - box.y1, 0),
        bottom: Math.max(box.y2 - files.y2, 0),
      },
    });
  });
  routeBundles(cy, places.bends, places.area);
  const edges = shownElements(cy).edges().not(".bundle");
  const known = edges.filter((edge) => places.bends.has(edge.id()));
  known.forEach((edge) => edge.data("curve", places.bends.get(edge.id())));
  const added = edges.not(known);
  if (added.empty()) return;
  bendArrows(cy, added);
  added.forEach((edge) => places.bends.set(edge.id(), edge.data("curve")));
}

function reserveFreely(cy, places, { files: allFiles }, covered) {
  arrangeFreely(cy);
  fit(cy, covered);
  const files = cy.nodes(".file");
  files.forEach((node) => places.files.set(node.id(), { position: { ...node.position() } }));
  // The margin of the canvas has room for a few more files.
  const scale = Math.max(Math.min(Math.sqrt(allFiles.length / files.length), 1.6) * FIT_SHARE, 1);
  const { x1, y1, w, h } = uncoveredArea(cy, covered);
  places.area = { x: x1 + w / 2, y: y1 + h / 2, w: w * scale, h: h * scale };
}

// Places new files near the files they are linked to, or near their folder.
function placeFreely(added, known, places) {
  const { area } = places;
  // Names need more room to the sides.
  const cell = { x: 95, y: 55 };
  const cells = new Map();
  const cellOf = ({ x, y }) => [Math.floor(x / cell.x), Math.floor(y / cell.y)];
  const take = (place) => {
    const key = cellOf(place).join();
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(place);
  };
  const isFree = (place, distance) => {
    const [column, row] = cellOf(place);
    for (let x = column - 1; x <= column + 1; x++) {
      for (let y = row - 1; y <= row + 1; y++) {
        for (const other of cells.get(`${x},${y}`) || []) {
          const apart = Math.hypot((other.x - place.x) / cell.x, (other.y - place.y) / cell.y);
          if (apart < distance) return false;
        }
      }
    }
    return true;
  };
  const isInside = ({ x, y }) =>
    Math.abs(x - area.x) < area.w * 0.46 && Math.abs(y - area.y) < area.h * 0.46;
  const findPlace = (start) => {
    // Closer together if the area is full, and outside of it as a last resort.
    for (const distance of [1, 0.75, 0.5]) {
      for (let step = 1; step < 4000; step++) {
        const angle = step * Math.PI * (3 - Math.sqrt(5));
        const place = {
          x: start.x + 18 * Math.sqrt(step) * Math.cos(angle),
          y: start.y + 18 * Math.sqrt(step) * Math.sin(angle),
        };
        if (isInside(place) && isFree(place, distance)) return place;
      }
    }
    const place = { x: start.x, y: area.y + area.h / 2 };
    while (!isFree(place, 1)) place.y += 20;
    return place;
  };

  for (const { position } of places.files.values()) take(position);
  const folders = new Map();
  const remember = (node) => {
    const folder = node.data("folder");
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder).push(node.position());
  };
  known.forEach(remember);
  const place = (node) => {
    const linked = node.neighborhood("node").filter((other) => places.files.has(other.id()));
    const near = linked.nonempty() ? linked.map((other) => other.position())
      : folders.get(node.data("folder")) || [area];
    const middle = (axis) => near.reduce((sum, point) => sum + point[axis], 0) / near.length;
    const position = findPlace({ x: middle("x"), y: middle("y") });
    take(position);
    node.position(position);
    places.files.set(node.id(), { position: { ...position } });
    remember(node);
  };
  // Files that are linked to known ones come first.
  let waiting = added.filter((node) => node.degree() > 0).toArray();
  while (waiting.length) {
    const isNext = (node) => node.neighborhood("node").some((other) => places.files.has(other.id()));
    const next = waiting.filter(isNext);
    if (!next.length) next.push(waiting[0]);
    next.forEach(place);
    waiting = waiting.filter((node) => !next.includes(node));
  }
  added.filter((node) => node.degree() === 0).forEach(place);
}

// Arranges the folders with the files of all commits.
function reserveInFolders(cy, places, { files: allFiles, links, renames }, { top, bottom }) {
  // Files that were renamed in the same folder only need one place.
  const reserved = new Set(cy.nodes(".file").map((node) => node.id()));
  const names = allFiles.filter((id) => {
    const isReserved = [...namesOf(id, renames)].some((name) =>
      name !== id && reserved.has(name) && folderOf(name) === folderOf(id));
    if (!isReserved) reserved.add(id);
    return !isReserved;
  });
  // Images and services are only known when their commit is loaded.
  if (allFiles.some((file) => /dockerfile|compose/i.test(file))) {
    for (const folder of ["Images", "Services"]) {
      for (let index = 0; index < 8; index++) names.push(`~${folder}/${index}`);
    }
  }
  const absent = names.filter((id) => cy.getElementById(id).empty()).map((id) => {
    const isReserved = id.startsWith("~");
    const folder = id.split("/").slice(0, -1).join("/") || "Project folder";
    return {
      data: {
        id,
        name: isReserved ? "a name of usual size" : shorten(lastParts(id, 1)),
        folder: isReserved ? folder.slice(1) : folder,
        size: 16,
      },
      classes: "file",
    };
  });
  const added = cy.add(absent);
  const isThere = (id) => cy.getElementById(id).nonempty();
  const addedLinks = cy.add(links.filter((link) => isThere(link.from) && isThere(link.to))
    .map((link) => ({ data: { source: link.from, target: link.to } })));
  // The columns need room for all names that a file has in this folder.
  cy.nodes(".file").forEach((node) => {
    const id = node.id();
    const known = [...namesOf(id, renames)].filter((name) => name !== id && folderOf(name) === folderOf(id));
    const names = [node.data("name"), ...known.map((name) => shorten(lastParts(name, 1)))];
    node.data("room", Math.max(...names.map((name) => textWidth(name, LIST_FONT, 400))));
  });
  setFolders(cy, cy.nodes(".file"), false);
  setFolders(cy, cy.nodes(".file"), true);
  arrangeFolders(cy, { top, bottom });
  const { x1, y1, w, h } = cy.nodes(".folder").boundingBox();
  const height = cy.height() - top - bottom;
  const scale = Math.max(w / cy.width(), h / height) / 0.92;
  // The limit keeps a few files from becoming huge.
  const size = Math.max(scale, 1 / 1.6);
  places.area = { x: x1 + w / 2, y: y1 + h / 2, w: cy.width() * size, h: height * size };
  places.bottom = y1 + h;
  cy.nodes(".file").forEach((node) => places.files.set(node.id(), {
    position: { ...node.position() }, room: node.data("room"),
  }));
  cy.nodes(".folder").forEach((folder) => {
    const { x1, y1, x2, y2 } = folder.boundingBox({ includeLabels: false, includeOverlays: false });
    // The padding is added again later.
    places.folders.set(folder.id(), { x1: x1 + 16, y1: y1 + 16, x2: x2 - 16, y2: y2 - 16 });
  });
  addedLinks.remove();
  added.remove();
  cy.nodes(".folder").filter((folder) => folder.children().empty()).remove();
}

// Uses a reserved place, or a new one below everything else.
function placeInFolder(node, places) {
  const reserved = [...places.files.keys()].find((id) => id.startsWith(`~${node.data("folder")}/`));
  const place = reserved ? places.files.get(reserved)
    : { position: { x: places.area.x, y: places.bottom + 60 } };
  if (reserved) places.files.delete(reserved);
  else places.bottom += 100;
  places.files.set(node.id(), place);
  node.position({ ...place.position });
}

function fitArea(cy, { x, y, w, h }, { top, bottom }) {
  const height = cy.height() - top - bottom;
  const zoom = Math.min(cy.width() / w, height / h);
  cy.viewport({ zoom, pan: { x: cy.width() / 2 - x * zoom, y: top + height / 2 - y * zoom } });
}

// Returns the part of the graph that is visible and not covered.
function uncoveredArea(cy, { top, bottom }) {
  const { x1, y1, x2, y2 } = cy.extent();
  const upper = y1 + top / cy.zoom();
  const lower = y2 - bottom / cy.zoom();
  return { x1, x2, y1: upper, y2: lower, w: x2 - x1, h: lower - upper };
}

// Shows as many names as fit without covering other names or nodes, the most
// important ones first. Names keep their side of the node if possible. Changed files
// may also have their name at another angle or smaller. "area" is the part of
// the graph that is visible.
function placeNames(cy, sides, area) {
  const zoom = cy.labelZoom;
  const nodes = cy.nodes(".file").not(".hidden").toArray();
  const size = 60;
  const areas = new Map();
  const cellsOf = function* ({ left, right, top, bottom }) {
    for (let x = Math.floor(left / size); x <= right / size; x++) {
      for (let y = Math.floor(top / size); y <= bottom / size; y++) yield `${x},${y}`;
    }
  };
  const addArea = (area) => {
    for (const key of cellsOf(area)) {
      if (!areas.has(key)) areas.set(key, []);
      areas.get(key).push(area);
    }
  };
  const isFree = (area, id) => {
    for (const key of cellsOf(area)) {
      for (const other of areas.get(key) || []) {
        if (other.id !== id && area.left < other.right && area.right > other.left
          && area.top < other.bottom && area.bottom > other.top) return false;
      }
    }
    return true;
  };
  const radius = (node) => node.data("size") / 2 + (node.hasClass("active") ? 6.5 : 0);
  for (const node of nodes) {
    const { x, y } = node.position();
    const r = radius(node) + 1;
    addArea({ id: node.id(), left: x - r, right: x + r, top: y - r, bottom: y + r });
  }

  const rank = (node) => ["active", "near", "added", "removed", "renamed", "changed", "key"]
    .findIndex((name) => node.hasClass(name)) + 1 || 8;
  const wanted = nodes
    .filter((node) => zoom >= NAMES_FROM || ["active", "near", "key"].some((name) => node.hasClass(name)))
    .sort((a, b) => rank(a) - rank(b) || b.data("size") - a.data("size"));
  const chosen = new Map();
  for (const node of wanted) {
    const place = findNamePlace(node, zoom, sides.get(node.id()), (box) =>
      isFree(box, node.id()) && (!node.data("node").change || isInside(box, area)));
    if (!place) continue;
    addArea({ id: node.id(), ...place.box });
    chosen.set(node.id(), place);
    sides.set(node.id(), place.side);
  }
  cy.batch(() => nodes.forEach((node) => {
    const place = chosen.get(node.id());
    node.data({ nameFont: place?.font ?? null, nameShift: place?.shift ?? null });
    node.toggleClass("unnamed", !place);
    for (const name of ["above", "left", "right"]) node.toggleClass(name, place?.side === name);
    node.toggleClass("shifted", Boolean(place?.shift));
  }));
}

function isInside(box, { x, y, w, h }) {
  return box.left > x - w / 2 && box.right < x + w / 2 && box.top > y - h / 2 && box.bottom < y + h / 2;
}

// Returns the first place for the name of a node that is free, or nothing.
function findNamePlace(node, zoom, before, isFree) {
  const { x, y } = node.position();
  const isChanged = Boolean(node.data("node").change);
  const usual = nameSize(node.data({ nameFont: null }), zoom);
  const sizes = isChanged ? [usual, usual * 0.85, usual * 0.72] : [usual];
  const usualWidth = textWidth(node.data("label"), 100, 400) / 100;
  const gap = node.data("size") / 2 + 3;
  const box = (font, middleX, middleY) => {
    const width = usualWidth * font + 6;
    const height = font * 1.3 + 4;
    return {
      left: middleX - width / 2, right: middleX + width / 2, top: middleY - height / 2, bottom: middleY + height / 2,
    };
  };
  for (const [index, font] of sizes.entries()) {
    const halfWidth = (usualWidth * font + 6) / 2;
    const halfHeight = (font * 1.3 + 4) / 2;
    const result = (place) => ({ ...place, ...(index && { font }) });
    const options = {
      below: box(font, x, y + gap + halfHeight),
      above: box(font, x, y - gap - halfHeight),
      right: box(font, x + gap + halfWidth, y),
      left: box(font, x - gap - halfWidth, y),
    };
    const sides = [...(before ? [before] : []), ...Object.keys(options)];
    const side = sides.find((name) => isFree(options[name]));
    if (side) return result({ side, box: options[side] });
    if (!isChanged) continue;
    // Further away, a name could belong to another file.
    for (const distance of index < sizes.length - 1 ? [0, 4, 8] : [0, 4, 8, 12, 16]) {
      for (let step = 0; step < 16; step++) {
        const angle = (step * Math.PI) / 8;
        const shift = {
          x: Math.cos(angle) * (gap + distance + halfWidth),
          y: Math.sin(angle) * (gap + distance + halfHeight),
        };
        const place = box(font, x + shift.x, y + shift.y);
        if (isFree(place)) return result({ shift, box: place });
      }
    }
  }
}

const CHANGE_TIME = 400;
// What changes gradually from one commit to the next.
const NODE_LOOKS = [
  "opacity", "text-opacity", "color", "font-size", "width", "height", "border-width", "border-color",
  "background-color", "background-opacity", "background-image-opacity",
];
const NAME_LOOKS = ["text-opacity", "color", "font-size"];
const EDGE_LOOKS = ["opacity", "width", "line-color", "target-arrow-color", "source-arrow-color", "arrow-scale"];

function readLooks(cy) {
  const looks = new Map();
  cy.elements().forEach((element) => {
    const names = element.isEdge() ? EDGE_LOOKS : NODE_LOOKS;
    const look = {};
    // A folder follows its files.
    for (const name of element.hasClass("folder") ? ["opacity"] : names) look[name] = element.style(name);
    looks.set(element.id(), look);
  });
  return looks;
}

// Changes the graph to other elements without touching those that stay. Returns
// a function that animates the difference, to be called when everything is placed.
function changeElements(cy, { nodes, edges }) {
  const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const before = readLooks(cy);
  const wanted = new Set([...nodes, ...edges].map(({ data }) => data.id));
  const folders = new Set(nodes.map(({ data }) => `folder:${data.folder}`));
  const folderOfNode = new Map(nodes.map(({ data }) => [data.id, data.folder]));
  for (const { data } of edges) wanted.add(bundleId(folderOfNode.get(data.source), folderOfNode.get(data.target)));
  const leaving = cy.elements().filter((element) =>
    !(element.hasClass("folder") ? folders : wanted).has(element.id()));
  const oldIds = findRenamed(cy, nodes, edges);
  const renamed = new Set(oldIds.values());
  if (!isStill) fadeOut(cy, leaving.filter((element) => !renamed.has(element.id())));

  cy.isChanging = true;
  cy.elements().stop(true).filter(hasOwnStyle).removeStyle();
  leaving.not(".folder").remove();
  const isNew = ({ data }) => cy.getElementById(data.id).empty();
  const added = { nodes: nodes.filter(isNew), edges: edges.filter(isNew) };
  cy.batch(() => {
    for (const { data, classes } of [...nodes, ...edges]) {
      const element = cy.getElementById(data.id);
      if (element.nonempty()) element.data(data).classes(classes);
    }
  });
  cy.add(added);

  return () => {
    const after = readLooks(cy);
    const changing = cy.collection();
    const animations = [];
    cy.elements().not(".hidden").forEach((element) => {
      const look = after.get(element.id());
      if (element.hasClass("crossing") && Number(look.opacity) === 0) return;
      let start = before.get(element.id()) || before.get(oldIds.get(element.id()));
      if (!start) {
        start = { ...look, opacity: 0 };
        if (element.isEdge()) Object.assign(start, { width: 0, "arrow-scale": 0.1 });
        else if (!element.hasClass("folder")) {
          Object.assign(start, { width: element.width() * 0.3, height: element.height() * 0.3 });
        }
      }
      // Names that are not shown would only slow down large commits.
      const hasName = !element.hasClass("unnamed") || start["text-opacity"] > 0;
      const names = Object.keys(look).filter((name) =>
        look[name] !== start[name] && (hasName || !NAME_LOOKS.includes(name)));
      if (isStill || !names.length) return;
      const pick = (from) => Object.fromEntries(names.map((name) => [name, from[name]]));
      element.style(pick(start));
      changing.merge(element);
      animations.push(element.animation({
        style: pick(look), duration: CHANGE_TIME, easing: "ease-in-out", queue: false,
      }));
    });
    const done = () => {
      changing.removeStyle();
      cy.isChanging = false;
    };
    // The next change stops these animations, so that "done" is never called.
    if (animations.length) Promise.all(animations.map((animation) => animation.play().promise())).then(done);
    else done();
  };
}

// Returns what the renamed files and their links were called before the change, so
// that they do not disappear and appear again.
function findRenamed(cy, nodes, edges) {
  const isGrouped = cy.nodes(".folder").nonempty();
  const isThere = (id) => cy.getElementById(id).nonempty();
  const next = new Map(nodes.map(({ data }) => [data.id, data]));
  const oldIds = new Map();
  const add = (id, oldId) => {
    if (!next.has(id) || next.has(oldId) || isThere(id) || !isThere(oldId)) return;
    // In another folder, the file also has another place.
    if (isGrouped && next.get(id).folder !== cy.getElementById(oldId).data("folder")) return;
    oldIds.set(id, oldId);
  };
  nodes.forEach(({ data }) => add(data.id, data.node.renamedFrom));
  // Going back in time, the files get their old names again.
  cy.nodes(".file").forEach((node) => add(node.data("node").renamedFrom, node.id()));
  if (!oldIds.size) return oldIds;
  for (const { data } of edges) {
    const oldId = linkId(data.type, oldIds.get(data.source) || data.source, oldIds.get(data.target) || data.target);
    if (oldId !== data.id && !isThere(data.id) && isThere(oldId)) oldIds.set(data.id, oldId);
  }
  return oldIds;
}

// Draws elements on a canvas of their own, which fades out above the graph.
function fadeOut(cy, elements) {
  if (elements.empty()) return;
  const [, , canvas] = cy.renderer().data.canvases;
  const picture = document.createElement("canvas");
  picture.className = "fading";
  picture.width = canvas.width;
  picture.height = canvas.height;
  picture.style.width = canvas.style.width;
  picture.style.height = canvas.style.height;
  const context = picture.getContext("2d");
  context.translate(cy.pan("x") * devicePixelRatio, cy.pan("y") * devicePixelRatio);
  context.scale(cy.zoom() * devicePixelRatio, cy.zoom() * devicePixelRatio);
  for (const element of [...elements.filter(".folder"), ...elements.edges(), ...elements.nodes(".file")]) {
    if (!element.hasClass("hidden")) cy.renderer().drawElement(context, element);
  }
  document.getElementById("graph").after(picture);
  const remove = () => picture.remove();
  picture.animate({ opacity: [1, 0] }, { duration: CHANGE_TIME, easing: "ease-in-out", fill: "forwards" })
    .finished.then(remove, remove);
  // The picture cannot follow when the graph is moved.
  cy.one("viewport", remove);
}

// Centers the points and stretches them towards the shape of the canvas.
// Returns half of the size they cover.
function fillCanvas(points, canvas) {
  if (!points.length) return { width: 0, height: 0 };
  const range = (axis) => {
    const values = points.map((point) => point[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [left, right] = range("x");
  const [top, bottom] = range("y");
  const width = right - left + 80;
  const height = bottom - top + 80;
  const missing = canvas.width / canvas.height / (width / height);
  const stretchX = Math.min(Math.max(missing, 1), 1.7);
  const stretchY = Math.min(Math.max(1 / missing, 1), 1.7);
  for (const point of points) {
    point.x = (point.x - (left + right) / 2) * stretchX;
    point.y = (point.y - (top + bottom) / 2) * stretchY;
  }
  return { width: ((right - left) * stretchX) / 2, height: ((bottom - top) * stretchY) / 2 };
}

// Returns places on rings with the shape of a rounded rectangle.
function ringPlaces(count, half, showsNames) {
  const places = [];
  const spacing = showsNames ? 130 : 30;
  for (let ring = 0; places.length < count; ring++) {
    const width = half.width + 70 + ring * (showsNames ? 52 : 30);
    const height = half.height + 60 + ring * (showsNames ? 52 : 30);
    const room = Math.max(Math.floor((4 * (width + height)) / spacing), 6);
    const amount = Math.min(room, count - places.length);
    for (let index = 0; index < amount; index++) {
      const angle = ((index + ring / 2) / amount) * 2 * Math.PI;
      const scatter = Math.abs(Math.sin((index + 1) * 12.9898 + ring * 78.233) * 43758.5453) % 1;
      const loose = 1 + (scatter - 0.5) * 0.05;
      const x = Math.cos(angle) * width;
      const y = Math.sin(angle) * height;
      const corner = ((x / width) ** 4 + (y / height) ** 4) ** -0.25;
      places.push({ x: x * corner * loose, y: y * corner * loose });
    }
  }
  return places;
}

// Moves the places towards the middle until something is in the way, so that the
// ring follows the outline of the clusters.
function moveCloser(places, points, distance) {
  const taken = points.map(({ x, y }) => ({ x, y, space: distance ** 2 }));
  for (const place of places) {
    let scale = 1;
    const isFree = (next) => taken.every((other) =>
      (place.x * next - other.x) ** 2 + (place.y * next - other.y) ** 2 > other.space);
    while (scale > 0.55 && isFree(scale - 0.03)) scale -= 0.03;
    place.x *= scale;
    place.y *= scale;
    taken.push({ x: place.x, y: place.y, space: (distance * 0.6) ** 2 });
  }
}

// Pushes nodes apart until their names no longer cover each other.
function separateNames(places, nodes) {
  const sizes = nodes.map((node) => ({
    width: Math.max(textWidth(node.data("label"), 13, 400), node.data("size")) + 14,
    height: node.data("size") + 30,
    // The middle of node and name together.
    offset: node.hasClass("above") ? -10 : 10,
  }));
  for (let round = 0; round < 120; round++) {
    let moved = false;
    for (let i = 0; i < places.length; i++) {
      for (let j = i + 1; j < places.length; j++) {
        const dx = places[j].x - places[i].x;
        const dy = places[j].y + sizes[j].offset - places[i].y - sizes[i].offset;
        const overlapX = (sizes[i].width + sizes[j].width) / 2 - Math.abs(dx);
        const overlapY = (sizes[i].height + sizes[j].height) / 2 - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;
        const axis = overlapX < overlapY ? "x" : "y";
        const push = (Math.min(overlapX, overlapY) / 2 + 0.5) * ((axis === "x" ? dx : dy) < 0 ? -1 : 1);
        places[i][axis] -= push;
        places[j][axis] += push;
      }
    }
    if (!moved) return;
  }
}

function simulate(points, springs, room) {
  const count = points.length;
  // Fewer rounds for large projects, so that the page stays responsive.
  const rounds = Math.round(Math.min(Math.max(8e8 / (count * count + 1), 40), 400));
  // Distant nodes ignore each other, which keeps separate groups close.
  const reach = (240 * room) ** 2;
  // Plain arrays of numbers are several times faster than objects.
  const x = Float64Array.from(points, (point) => point.x);
  const y = Float64Array.from(points, (point) => point.y);
  const vx = new Float64Array(count);
  const vy = new Float64Array(count);
  const radius = Float64Array.from(points, (point) => point.radius);
  const degree = Float64Array.from(points, (point) => point.degree);
  const indexes = new Map(points.map((point, index) => [point, index]));
  const from = Int32Array.from(springs, ([start]) => indexes.get(start));
  const to = Int32Array.from(springs, ([, end]) => indexes.get(end));
  const folderIndexes = new Map();
  const folder = Int32Array.from(points, (point) => {
    if (!folderIndexes.has(point.folder)) folderIndexes.set(point.folder, folderIndexes.size);
    return folderIndexes.get(point.folder);
  });
  const centerX = new Float64Array(folderIndexes.size);
  const centerY = new Float64Array(folderIndexes.size);
  const members = new Float64Array(folderIndexes.size);
  for (const index of folder) members[index] += 1;
  // Whole blocks of nodes are often too far away. The nodes are sorted by folder,
  // so those of a block are close together.
  const size = 32;
  const blockCount = Math.ceil(count / size);
  const [left, right, top, bottom] = [0, 0, 0, 0].map(() => new Float64Array(blockCount));

  for (let round = 0; round < rounds; round++) {
    const heat = (1 - round / rounds) ** 1.5;
    for (let block = 0; block < blockCount; block++) {
      left[block] = top[block] = Infinity;
      right[block] = bottom[block] = -Infinity;
      for (let i = block * size; i < Math.min((block + 1) * size, count); i++) {
        left[block] = Math.min(left[block], x[i]);
        right[block] = Math.max(right[block], x[i]);
        top[block] = Math.min(top[block], y[i]);
        bottom[block] = Math.max(bottom[block], y[i]);
      }
    }

    for (let i = 0; i < count; i++) {
      const ax = x[i];
      const ay = y[i];
      let avx = vx[i];
      let avy = vy[i];
      for (let block = Math.floor((i + 1) / size); block < blockCount; block++) {
        const farX = Math.max(left[block] - ax, ax - right[block], 0);
        const farY = Math.max(top[block] - ay, ay - bottom[block], 0);
        if (farX * farX + farY * farY > reach) continue;
        const end = Math.min((block + 1) * size, count);
        for (let j = Math.max(i + 1, block * size); j < end; j++) {
          const dx = x[j] - ax;
          const dy = y[j] - ay;
          const squared = dx * dx + dy * dy + 1;
          if (squared > reach) continue;
          let force = (520 * room * room * heat) / squared;
          const space = radius[i] + radius[j] + 18 * room;
          if (squared < space * space) force += 0.35 * (space / Math.sqrt(squared) - 1);
          avx -= dx * force;
          avy -= dy * force;
          vx[j] += dx * force;
          vy[j] += dy * force;
        }
      }
      vx[i] = avx;
      vy[i] = avy;
    }

    for (let spring = 0; spring < from.length; spring++) {
      const a = from[spring];
      const b = to[spring];
      const dx = x[b] - x[a];
      const dy = y[b] - y[a];
      const length = Math.hypot(dx, dy) + 0.01;
      const wanted = 44 * room + radius[a] + radius[b];
      const force = ((length - wanted) / length) * heat / Math.min(degree[a], degree[b]);
      // The better connected end moves less.
      const share = degree[a] / (degree[a] + degree[b]);
      vx[a] += dx * force * (1 - share);
      vy[a] += dy * force * (1 - share);
      vx[b] -= dx * force * share;
      vy[b] -= dy * force * share;
    }

    centerX.fill(0);
    centerY.fill(0);
    for (let i = 0; i < count; i++) {
      centerX[folder[i]] += x[i];
      centerY[folder[i]] += y[i];
    }
    for (let i = 0; i < count; i++) {
      const center = folder[i];
      vx[i] += ((centerX[center] / members[center] - x[i]) * 0.06 - x[i] * 0.1) * heat;
      vy[i] += ((centerY[center] / members[center] - y[i]) * 0.06 - y[i] * 0.1) * heat;
      vx[i] *= 0.6;
      vy[i] *= 0.6;
      x[i] += vx[i];
      y[i] += vy[i];
    }
  }
  points.forEach((point, index) => Object.assign(point, { x: x[index], y: y[index] }));
}

// Tells whether an element has a style besides that of graphStyle, from an animation.
function hasOwnStyle(element) {
  return Object.values(element[0]._private.style).some((property) => property?.bypass);
}

function moveIntoFolders(cy, nodes) {
  const parentOf = (node) => `folder:${node.data("folder")}`;
  const moving = nodes.filter((node) => node.data("parent") !== parentOf(node));
  if (moving.length < nodes.length) {
    moving.forEach((node) => node.move({ parent: parentOf(node) }));
    return;
  }
  // Moving all files of a folder at once is much faster.
  const files = new Map();
  moving.forEach((node) => {
    if (!files.has(parentOf(node))) files.set(parentOf(node), cy.collection());
    files.get(parentOf(node)).merge(node);
  });
  for (const [parent, children] of files) children.move({ parent });
  // The layout depends on the order of the links, which is that of the other files.
  const order = new Map(nodes.map((node, index) => [node.id(), index]));
  nodes.forEach((node) => {
    const other = ({ _private: { data } }) =>
      (data.source === data.target ? -1 : order.get(data.source === node.id() ? data.target : data.source));
    node[0]._private.edges.sort((a, b) => other(a) - other(b));
  });
}

function setFolders(cy, nodes, grouped) {
  nodes.toggleClass("listed", grouped);
  cy.edges().not(".bundle").forEach((edge) => {
    edge.toggleClass("curved", grouped);
    edge.toggleClass("crossing", grouped && edge.source().data("folder") !== edge.target().data("folder"));
  });
  // Moving a node to another parent would leave a running fade unfinished forever.
  nodes.stop(true).filter(hasOwnStyle).removeStyle();
  if (!grouped) {
    nodes.move({ parent: null });
    cy.nodes(".folder").remove();
    return;
  }
  const folders = new Set(nodes.map((node) => node.data("folder")));
  const labelCounts = countBy([...folders].map(shortenPath));
  const added = [...folders].filter((folder) => cy.getElementById(`folder:${folder}`).empty());
  cy.add(added.map((folder) => {
    const label = labelCounts[shortenPath(folder)] > 1 ? folder : shortenPath(folder);
    return {
      data: { id: `folder:${folder}`, label, labelWidth: textWidth(label, LIST_FONT, 600) },
      classes: "folder",
    };
  }));
  moveIntoFolders(cy, nodes);
  cy.nodes(".folder").filter((folder) => folder.children().empty()).remove();
}

// Lists the files of each folder in columns and places the folders.
function arrangeFolders(cy, covered) {
  rememberLayout(cy, "folders", covered, () => findFolderPlaces(cy, covered));
}

function findFolderPlaces(cy, { top, bottom }) {
  const rowPitch = 32;
  const columnGap = 32;
  const border = 16;
  const titleHeight = 40;
  const gap = 40;
  // A higher shape puts more files below each other.
  const measure = (shape) => cy.nodes(".folder").not(".hidden").map((folder) => {
    const files = folder.children().not(".hidden").toArray().sort((a, b) => (a.id() < b.id() ? -1 : 1));
    const columnCount = files.length > 4 ? Math.ceil(Math.sqrt(files.length / shape)) : 1;
    const rows = Math.ceil(files.length / columnCount);
    const columns = [];
    for (let start = 0; start < files.length; start += rows) {
      const column = files.slice(start, start + rows);
      const widths = column.map((node) => Math.max(node.data("room") || 0, textWidth(node.data("name"), LIST_FONT, 400)));
      columns.push({ files: column, width: Math.max(...widths) + 40 });
    }
    const width = columns.reduce((sum, column) => sum + column.width + columnGap, -columnGap);
    return {
      id: folder.id(),
      minHeight: rows * rowPitch - 12 + titleHeight,
      minWidth: Math.max(width, folder.data("labelWidth")),
      columns,
      width: Math.max(width, folder.data("labelWidth")) + 2 * border + gap,
      height: rows * rowPitch + titleHeight + 2 * border + gap - 12,
    };
  });
  let boxes = [];
  let bestSize = Infinity;
  for (const shape of [2.5, 6, 15, 40]) {
    const candidate = measure(shape);
    const size = placeFolders(candidate, folderLinks(cy, candidate), cy.width() / (cy.height() - top - bottom));
    if (size < bestSize * 0.95) {
      bestSize = size;
      boxes = candidate;
    }
  }
  cy.batch(() => {
    for (const box of boxes) {
      cy.getElementById(box.id).data({ minHeight: box.minHeight, minWidth: box.minWidth });
      let x = box.x;
      for (const column of box.columns) {
        column.files.forEach((node, index) => node.position({ x, y: box.y + index * rowPitch }));
        x += column.width + columnGap;
      }
    }
  });
  bendArrows(cy);
  routeBundles(cy);
}

function bundleId(from, to) {
  return `bundle:${[from, to].sort().join("\n")}`;
}

// Draws one line for all links between two folders.
function bundleLinks(cy) {
  if (cy.nodes(".folder").empty()) return;
  const bundles = new Map();
  shownElements(cy).edges(".crossing").forEach((edge) => {
    const [from, to] = [edge.source(), edge.target()].map((node) => node.data("folder"));
    const id = bundleId(from, to);
    const [source, target] = [from, to].sort().map((folder) => `folder:${folder}`);
    if (!bundles.has(id)) bundles.set(id, { id, source, target, count: 0, forward: null, backward: null });
    const bundle = bundles.get(id);
    const direction = source === `folder:${from}` ? "forward" : "backward";
    bundle[direction] ||= { count: 0, added: 0, removed: 0 };
    bundle.count += 1;
    bundle[direction].count += 1;
    if (edge.data("change")) bundle[direction][edge.data("change")] += 1;
  });
  cy.edges(".bundle").filter((edge) => !bundles.has(edge.id())).remove();
  for (const bundle of bundles.values()) {
    const has = (change) => Boolean(bundle.forward?.[change] || bundle.backward?.[change]);
    bundle.color = has("added") && has("removed") ? "changed"
      : ["added", "removed"].find(has) || "edge";
    const edge = cy.getElementById(bundle.id);
    if (edge.nonempty()) edge.data(bundle);
    else cy.add({ data: bundle, classes: "bundle" });
  }
}

const NOTHING = [];
// Finds things by their place without going through all of them.
class Grid {
  constructor(size) {
    this.size = size;
    this.cells = new Map();
  }

  // Small whole numbers are the fastest keys. Places that are very far apart can
  // share a cell, which only means that there is more to look at.
  key(column, row) {
    return ((column & 0x7fff) << 15) | (row & 0x7fff);
  }

  add(item, { x1, y1, x2, y2 }) {
    for (let column = Math.floor(x1 / this.size); column <= x2 / this.size; column++) {
      for (let row = Math.floor(y1 / this.size); row <= y2 / this.size; row++) {
        const key = this.key(column, row);
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push(item);
      }
    }
  }

  // Returns everything that may be at a point.
  at(x, y) {
    return this.cells.get(this.key(Math.floor(x / this.size), Math.floor(y / this.size))) || NOTHING;
  }
}

// Returns a function that tells whether a point is in one of the boxes. It is asked
// millions of times, so squares that are completely free or covered are known.
function blockedPlaces(boxes) {
  const size = 16;
  const left = Math.min(...boxes.map((box) => box.x1));
  const top = Math.min(...boxes.map((box) => box.y1));
  const columns = Math.ceil((Math.max(...boxes.map((box) => box.x2)) - left) / size) + 1;
  const rows = Math.ceil((Math.max(...boxes.map((box) => box.y2)) - top) / size) + 1;
  const [COVERED, MIXED] = [1, 2];
  const squares = new Uint8Array(boxes.length ? columns * rows : 0);
  const grid = new Grid(200);
  for (const box of boxes) {
    grid.add(box, box);
    for (let row = Math.floor((box.y1 - top) / size); row <= (box.y2 - top) / size; row++) {
      for (let column = Math.floor((box.x1 - left) / size); column <= (box.x2 - left) / size; column++) {
        const x = left + column * size;
        const y = top + row * size;
        const isCovered = x > box.x1 && x + size < box.x2 && y > box.y1 && y + size < box.y2;
        const square = row * columns + column;
        if (squares[square] !== COVERED) squares[square] = isCovered ? COVERED : MIXED;
      }
    }
  }
  return (x, y) => {
    const column = Math.floor((x - left) / size);
    const row = Math.floor((y - top) / size);
    if (column < 0 || row < 0 || column >= columns || row >= rows) return false;
    const square = squares[row * columns + column];
    if (square !== MIXED) return square === COVERED;
    return grid.at(x, y).some((box) => x > box.x1 && x < box.x2 && y > box.y1 && y < box.y2);
  };
}

// Chooses where the lines between folders start and end, and how they bend, so that
// they cross few other folders. The history keeps this in "known" and only shows "area".
function routeBundles(cy, known = new Map(), area = null) {
  const bundles = cy.edges(".bundle").toArray();
  const boxes = cy.nodes(".folder").not(".hidden").map((folder) => {
    const { x1, y1, x2, y2 } = folder.boundingBox({ includeLabels: false, includeOverlays: false });
    return { id: folder.id(), x1, y1, x2, y2, x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  });
  const boxOf = new Map(boxes.map((box) => [box.id, box]));
  const isBlocked = blockedPlaces(boxes.map(({ x1, y1, x2, y2 }) =>
    ({ x1: x1 - 6, y1: y1 - 6, x2: x2 + 6, y2: y2 + 6 })));
  const taken = new Grid(50);
  // Points on the four sides, as close to the other folder as possible.
  const sides = (box, other, shift) => {
    const within = (value, from, to) => Math.min(Math.max(value, from + 16), Math.max(to - 16, from + 16));
    const x = within(within(other.x, box.x1, box.x2) + shift, box.x1, box.x2);
    const y = within(within(other.y, box.y1, box.y2) + shift, box.y1, box.y2);
    return [
      { x: box.x1, y, outX: -1, outY: 0 }, { x: box.x2, y, outX: 1, outY: 0 },
      { x, y: box.y1, outX: 0, outY: -1 }, { x, y: box.y2, outX: 0, outY: 1 },
    ].map((point) => ({ ...point, crowding: crowding(point) }));
  };
  const crowding = (point) =>
    taken.at(point.x, point.y).filter(({ x, y }) => Math.hypot(point.x - x, point.y - y) < 14).length * 60;
  const rate = (from, to, bend, limit) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    let cost = length / 8 + Math.abs(bend) / 4 + from.crowding + to.crowding;
    if (cost >= limit) return cost;
    const middle = { x: (from.x + to.x) / 2 - (dy / length) * bend, y: (from.y + to.y) / 2 + (dx / length) * bend };
    // Lines leave a folder to the outside.
    const leaves = (point) => (middle.x - point.x) * point.outX + (middle.y - point.y) * point.outY > 4;
    if (!leaves(from) || !leaves(to)) return Infinity;
    const steps = Math.ceil(length / 10);
    for (let step = 1; step < steps && cost < limit; step++) {
      const t = step / steps;
      const x = (1 - t) ** 2 * from.x + 2 * t * (1 - t) * middle.x + t ** 2 * to.x;
      const y = (1 - t) ** 2 * from.y + 2 * t * (1 - t) * middle.y + t ** 2 * to.y;
      if (isBlocked(x, y)
        && Math.min(Math.hypot(x - from.x, y - from.y), Math.hypot(x - to.x, y - to.y)) > 8) cost += 12;
      if (area && !isInside({ left: x - 6, right: x + 6, top: y - 6, bottom: y + 6 }, area)) cost += 50;
    }
    return cost;
  };
  const remember = (edge, route) => {
    for (const end of ["source", "target"]) {
      const { x, y } = edge[end]().position();
      const point = { x: x + route[end].x, y: y + route[end].y };
      taken.add(point, { x1: point.x - 14, y1: point.y - 14, x2: point.x + 14, y2: point.y + 14 });
    }
    known.set(edge.id(), route);
    edge.data("route", route);
  };
  for (const edge of bundles.filter((edge) => known.has(edge.id()))) remember(edge, known.get(edge.id()));
  // Short lines have the fewest ways to go.
  const distance = (edge) => {
    const [a, b] = [boxOf.get(edge.source().id()), boxOf.get(edge.target().id())];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const others = bundles.filter((edge) => !known.has(edge.id())).sort((a, b) => distance(a) - distance(b));
  for (const edge of others) {
    const [source, target] = [boxOf.get(edge.source().id()), boxOf.get(edge.target().id())];
    let best = { cost: Infinity };
    for (const shift of [0, 18, -18, 36, -36]) {
      const ends = sides(target, source, shift);
      for (const from of sides(source, target, shift)) {
        for (const to of ends) {
          for (const bend of [0, 24, -24, 60, -60, 110, -110, 180, -180, 280, -280, 400, -400]) {
            const cost = rate(from, to, bend, best.cost);
            if (cost < best.cost) best = { cost, from, to, bend };
          }
        }
      }
    }
    if (!best.from) continue;
    const offset = (node, { x, y }) => ({ x: x - node.position("x"), y: y - node.position("y") });
    remember(edge, {
      source: offset(edge.source(), best.from), target: offset(edge.target(), best.to), curve: best.bend,
    });
  }
}

// Counts the links from one folder to another.
function folderLinks(cy, boxes) {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const links = new Map();
  shownElements(cy).edges().not(".bundle").forEach((edge) => {
    const from = edge.source().parent().id();
    const to = edge.target().parent().id();
    if (from === to) return;
    const key = `${from}\n${to}`;
    if (!links.has(key)) links.set(key, { from: byId.get(from), to: byId.get(to), count: 0 });
    links.get(key).count += 1;
  });
  return [...links.values()];
}

// Folders that depend on each other go from left to right, all others into rows
// at the bottom. Tries several shapes and keeps the one that fits the canvas best.
// Returns the height that the canvas needs to show everything.
function placeFolders(boxes, links, canvasRatio) {
  boxes.sort((a, b) => a.id.localeCompare(b.id));
  const groups = linkedGroups(boxes, links);
  const linked = new Set(groups.flat());
  const others = boxes.filter((box) => !linked.has(box));
  setLayers([...linked], links);

  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  const idealHeight = Math.sqrt(area / canvasRatio);
  let best = { size: Infinity };
  for (const maxHeight of [Infinity, 2, 1.5, 1.2, 1, 0.8, 0.6].map((factor) => factor * idealHeight)) {
    const blocks = groups.map((group) => placeLayers(group, links, maxHeight));
    blocks.sort((a, b) => b.width * b.height - a.width * a.height);
    for (let factor = 0.8; factor <= 2.4; factor += 0.1) {
      const rowWidth = idealHeight * canvasRatio * factor;
      const top = placeInRows(blocks, rowWidth);
      const bottom = placeInRows(others, Math.max(rowWidth, top.width));
      const width = Math.max(top.width, bottom.width);
      const size = Math.max(width / canvasRatio, top.height + bottom.height);
      if (size < best.size * 0.98) best = { size, blocks, top, bottom };
    }
  }

  best.blocks.forEach((block, index) => {
    const corner = best.top.corners[index];
    for (const [box, { x, y }] of block.places) Object.assign(box, { x: corner.x + x, y: corner.y + y });
  });
  others.forEach((box, index) => {
    const corner = best.bottom.corners[index];
    Object.assign(box, { x: corner.x, y: best.top.height + corner.y });
  });
  return best.size;
}

// Returns the groups of folders that are linked with each other.
function linkedGroups(boxes, links) {
  const neighbors = new Map();
  for (const { from, to } of links) {
    for (const box of [from, to]) if (!neighbors.has(box)) neighbors.set(box, []);
    neighbors.get(from).push(to);
    neighbors.get(to).push(from);
  }
  const seen = new Set();
  const groups = [];
  for (const start of boxes) {
    if (seen.has(start) || !neighbors.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const box of group) {
      for (const next of neighbors.get(box)) {
        if (!seen.has(next)) group.push(next);
        seen.add(next);
      }
    }
    groups.push(group);
  }
  return groups;
}

// Gives each folder a layer to the right of all folders that depend on it.
function setLayers(boxes, links) {
  // Folders can depend on each other in circles. This order leaves as few links
  // as possible pointing backwards: it takes folders that nothing depends on
  // first, folders without dependencies last, and otherwise the one with the
  // largest surplus of outgoing links.
  const totals = new Map(boxes.map((box) => [box, { out: 0, in: 0 }]));
  const linksOf = new Map(boxes.map((box) => [box, []]));
  for (const link of links) {
    const { from, to, count } = link;
    totals.get(from).out += count;
    totals.get(to).in += count;
    linksOf.get(from).push(link);
    linksOf.get(to).push(link);
  }
  const start = [];
  const end = [];
  while (totals.size) {
    const entries = [...totals];
    const last = entries.find(([, total]) => total.out === 0);
    const next = last || entries.find(([, total]) => total.in === 0)
      || entries.reduce((a, b) => (b[1].out - b[1].in > a[1].out - a[1].in ? b : a));
    if (last) end.unshift(next[0]);
    else start.push(next[0]);
    totals.delete(next[0]);
    for (const { from, to, count } of linksOf.get(next[0])) {
      if (totals.has(from)) totals.get(from).out -= count;
      if (totals.has(to)) totals.get(to).in -= count;
    }
  }
  const order = [...start, ...end];
  const rank = new Map(order.map((box, index) => [box, index]));
  const forward = new Map(order.map((box) => [box,
    linksOf.get(box).filter(({ from, to }) => rank.get(from) < rank.get(to))]));

  for (const box of order) box.layer = 0;
  for (const box of order) {
    for (const { from, to } of forward.get(box)) {
      if (from === box) to.layer = Math.max(to.layer, box.layer + 1);
    }
  }
  // Folders that nothing depends on move next to their first dependency.
  for (const box of order) {
    const targets = forward.get(box).filter(({ from }) => from === box).map(({ to }) => to.layer);
    if (targets.length && !forward.get(box).some(({ to }) => to === box)) box.layer = Math.min(...targets) - 1;
  }
}

// Places each layer as a column. Higher columns than allowed are split.
function placeLayers(group, links, maxHeight) {
  const layerGap = 16;
  const layers = [];
  for (const box of group) (layers[box.layer] ||= []).push(box);
  const own = new Map(group.map((box) => [box, []]));
  for (const link of links) {
    own.get(link.from)?.push(link);
    if (link.to !== link.from) own.get(link.to)?.push(link);
  }
  const places = new Map();
  let width = 0;
  let height = 0;

  const place = () => {
    const columns = layers.filter(Boolean).flatMap((layer) => {
      const parts = [{ boxes: [], height: 0 }];
      for (const box of layer) {
        let part = parts.at(-1);
        if (part.height && part.height + box.height > maxHeight) {
          part = { boxes: [], height: 0 };
          parts.push(part);
        }
        part.boxes.push(box);
        part.height += box.height;
      }
      return parts;
    });
    height = Math.max(...columns.map((column) => column.height));
    width = 0;
    for (const column of columns) {
      let y = (height - column.height) / 2;
      for (const box of column.boxes) {
        places.set(box, { x: width, y });
        y += box.height;
      }
      width += Math.max(...column.boxes.map((box) => box.width)) + layerGap;
    }
  };

  place();
  // Moves each folder to the height of the folders it is linked with.
  for (let round = 0; round < 8; round++) {
    const wanted = new Map(group.map((box) => {
      let sum = 0;
      let total = 0;
      for (const { from, to, count } of own.get(box)) {
        const other = from === box ? to : from;
        sum += (places.get(other).y + other.height / 2) * count;
        total += count;
      }
      return [box, sum / total];
    }));
    for (const layer of layers) layer?.sort((a, b) => wanted.get(a) - wanted.get(b));
    place();
  }
  return { places, width, height };
}

// Returns the top left corner of each box and the size of all rows together.
function placeInRows(boxes, rowWidth) {
  let x = 0;
  let y = 0;
  let width = 0;
  let rowHeight = 0;
  const corners = boxes.map((box) => {
    if (x > 0 && x + box.width > rowWidth) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    const corner = { x, y };
    x += box.width;
    width = Math.max(width, x);
    rowHeight = Math.max(rowHeight, box.height);
    return corner;
  });
  return { corners, width, height: y + rowHeight };
}

// Bends each arrow around the files between its ends, so that it does not look
// like a link to one of them. Names and folder titles are avoided too, but matter less.
function bendArrows(cy, edges = shownElements(cy).edges().not(".bundle")) {
  const areas = new Grid(40);
  const addArea = (area) => areas.add(area, { x1: area.left, y1: area.top, x2: area.right, y2: area.bottom });
  cy.nodes(".file").not(".hidden").forEach((node) => {
    const { x, y } = node.position();
    const radius = node.data("size") / 2 + 4;
    const nameWidth = textWidth(node.data("name"), 12, 400);
    addArea({
      id: node.id(), cost: 200, left: x - radius, right: x + radius, top: y - radius, bottom: y + radius,
    });
    addArea({ cost: 1, left: x + radius, right: x + radius + nameWidth, top: y - 9, bottom: y + 9 });
  });
  cy.nodes(".folder").not(".hidden").forEach((folder) => {
    const { x1, y1 } = folder.boundingBox({ includeLabels: false });
    addArea({ cost: 8, left: x1 + 16, right: x1 + 20 + folder.data("labelWidth"), top: y1 + 8, bottom: y1 + 30 });
  });

  const rate = (from, to, ends, length, bend, limit) => {
    const middle = {
      x: (from.x + to.x) / 2 - (to.y - from.y) * bend,
      y: (from.y + to.y) / 2 + (to.x - from.x) * bend,
    };
    // Prefer gentle bends when nothing else differs.
    let cost = 5 * Math.abs(bend);
    const steps = Math.ceil(length / 8);
    for (let step = 1; step < steps && cost < limit; step++) {
      const t = step / steps;
      const x = (1 - t) ** 2 * from.x + 2 * t * (1 - t) * middle.x + t ** 2 * to.x;
      const y = (1 - t) ** 2 * from.y + 2 * t * (1 - t) * middle.y + t ** 2 * to.y;
      for (const area of areas.at(x, y)) {
        const inside = x > area.left && x < area.right && y > area.top && y < area.bottom;
        if (inside && !ends.includes(area.id)) cost += area.cost;
      }
    }
    return cost;
  };

  cy.batch(() => {
    edges.forEach((edge) => {
      const from = edge.source().position();
      const to = edge.target().position();
      const ends = [edge.source().id(), edge.target().id()];
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      let best = { cost: Infinity };
      // In pixels, so that long arrows do not swing across the whole graph.
      for (const pixels of [12, -12, 24, -24, 36, -36, 48, -48, 60, -60, 72, -72, 90, -90, 110, -110]) {
        const bend = pixels / Math.max(length, Math.abs(pixels) * 1.5);
        const cost = rate(from, to, ends, length, bend, best.cost);
        if (cost < best.cost) best = { bend, cost };
        if (cost < 1) break;
      }
      edge.data("curve", length * best.bend);
    });
  });
}
