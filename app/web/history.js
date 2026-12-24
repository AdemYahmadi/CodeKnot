// Goes through the commits of the project, from the oldest to the newest.

const slider = byId("history-slider");
const PLAY_PAUSE = 1000;
// The shortest time between two changes while the slider is dragged.
const MIN_PAUSE = 120;
const KEPT_GRAPHS = 100;
// How many commits Play loads ahead.
const LOAD_AHEAD = 3;
// Bars that are narrower are hard to see.
const MIN_BAR_SPACE = 4;
// A few commits do not fill the timeline, or their bars would become huge blocks.
const MAX_BAR_SPACE = 10;
// The title that GitHub gives to merge commits, with number and branch.
const MERGED = /^Merge pull request (#\d+) from [^/]+\/(.+)$/;

const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

function startHistory(currentGraph, show) {
  let commits = null;
  // All files that ever existed, and the other names of renamed ones.
  let history;
  // The graphs of the commits that were loaded last.
  const graphs = new Map();
  let shown = null;
  let isUsed = false;
  let isLoading = false;
  let playing = null;
  // Commits whose links are not compared yet, and the number of graphs on their way.
  let unread = [];
  let waiting = 0;
  let isFinding = false;
  // One bar for each commit, or for several neighbors if there are too many.
  let bars = [];
  let mostFiles = 1;
  let lastChange = 0;

  const isOpen = () => page.dataset.mode === "history";
  // The slider moves smoothly between the commits, "target" is where it goes to.
  let target = 0;
  let gliding = null;
  const position = () => target;
  const placeSlider = (value) => {
    slider.value = value;
    const bar = bars.find(({ end }) => Math.round(value) < end);
    if (!bar) return;
    const isGroup = bar.end - bar.start > 1;
    const center = isGroup ? (bar.start + bar.end) / 2 : Number(value) + 0.5;
    slider.parentElement.style.setProperty("--center", center / commits.length);
    byId("bar-current").setAttribute("d", drawBar(bar));
  };
  const glide = () => {
    cancelAnimationFrame(gliding);
    const from = Number(slider.value);
    const start = performance.now();
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = (now) => {
      const time = isStill ? 1 : Math.min(Math.max((now - start) / CHANGE_TIME, 0), 1);
      placeSlider(from + (target - from) * (time < 0.5 ? 2 * time ** 2 : 1 - 2 * (1 - time) ** 2));
      if (time < 1) gliding = requestAnimationFrame(move);
    };
    gliding = requestAnimationFrame(move);
  };

  const loadGraph = ({ id }) => {
    if (!graphs.has(id)) {
      waiting += 1;
      const graph = readGraph(`?commit=${id}`).finally(() => {
        waiting -= 1;
      });
      graphs.set(id, graph);
      graph.catch(() => graphs.delete(id));
    }
    if (graphs.size > KEPT_GRAPHS) graphs.delete(graphs.keys().next().value);
    return graphs.get(id);
  };

  // Describes the commit at the slider at once. Its graph follows.
  const describe = () => {
    const commit = commits[position()];
    byId("commit-title").textContent = commit.title.replace(MERGED, "$1 $2");
    byId("commit-message").textContent = [commit.title, commit.body].filter(Boolean).join("\n\n");
    byId("commit-note").textContent = joined(commit.date, commit.author);
    byId("commit-hash").textContent = shortId(commit.id);
    byId("history-position").textContent = `${position() + 1} of ${commits.length}`;
    slider.setAttribute("aria-valuetext", joined(commit.title, commit.date));
    byId("older-commit").disabled = position() === 0;
    byId("newer-commit").disabled = position() === commits.length - 1;
  };

  // Only one graph loads at a time. If the slider moved on in the meantime, the
  // commits in between are left out.
  const update = async () => {
    describe();
    if (isLoading) return;
    isLoading = true;
    try {
      while (isOpen() && shown !== commits[position()].id) {
        const commit = commits[position()];
        const graph = await loadGraph(commit);
        // Changing the graph too often would slow down the slider.
        await wait(lastChange + MIN_PAUSE - performance.now());
        if (!isOpen() || commit !== commits[position()]) continue;
        shown = commit.id;
        showMessage();
        show(graph, history);
        lastChange = performance.now();
      }
      loadNeighbors();
    } catch (error) {
      stop();
      showMessage(element("h1", "The commit could not be loaded"), element("p", error.message));
    }
    isLoading = false;
  };

  // What Play or the arrow keys need next.
  const loadNeighbors = () => {
    const next = position() === commits.length - 1 ? 0 : position() + 1;
    for (const index of [next, position() - 1]) {
      if (commits[index]) loadGraph(commits[index]).catch(() => {});
    }
  };

  const moveTo = async (index) => {
    target = index;
    await update();
    glide();
  };
  const step = (direction) => {
    stop();
    if (!commits?.length) return;
    moveTo(Math.max(0, Math.min(position() + direction, commits.length - 1)));
  };

  const stop = () => {
    playing = null;
    byId("play-history").classList.remove("playing");
    byId("play-history").setAttribute("aria-label", "Play");
  };
  const play = async () => {
    const isLast = position() === commits.length - 1;
    // Pausing or leaving changes "playing", which ends this loop.
    const turn = (playing = {});
    byId("play-history").classList.add("playing");
    byId("play-history").setAttribute("aria-label", "Pause");
    if (isLast) await moveTo(0);
    let pause = isLast ? wait(PLAY_PAUSE) : null;
    while (playing === turn && position() < commits.length - 1) {
      const next = position() + 1;
      loadAhead(next, turn);
      try {
        // The slider moves on when the graph is ready.
        await Promise.all([loadGraph(commits[next]), pause]);
      } catch {
        // Moving there shows the error.
      }
      if (playing !== turn) return;
      await moveTo(next);
      pause = wait(PLAY_PAUSE);
    }
    if (playing === turn) stop();
  };
  // Loads one after the other, because the server only builds one graph at a time.
  const loadAhead = async (from, turn) => {
    for (const commit of commits.slice(from, from + LOAD_AHEAD)) {
      if (playing !== turn) return;
      await loadGraph(commit).catch(() => {});
    }
  };

  const groupCommits = (width) => {
    const size = Math.max(Math.ceil((MIN_BAR_SPACE * commits.length) / width), 1);
    bars = [];
    // Starts at the newest commit, so only the oldest bar can have fewer commits.
    for (let end = commits.length; end > 0; end -= size) {
      const bar = { start: Math.max(end - size, 0), end, count: 0, added: 0, removed: 0 };
      for (const { files } of commits.slice(bar.start, end)) {
        bar.count += files.added + files.changed + files.removed + files.renamed;
        bar.added += files.added;
        bar.removed += files.removed;
      }
      bars.unshift(bar);
    }
    mostFiles = Math.max(...bars.map(({ count }) => count), 1);
  };
  // Returns the outline of a bar, or of a part of it. The edges are on whole pixels
  // of the screen, or they would look blurry.
  const drawBar = (bar, from = 0, to = 1) => {
    const { left, width, height } = byId("activity").getBoundingClientRect();
    const space = width / commits.length;
    const snap = (value) => Math.round(value * devicePixelRatio) / devicePixelRatio;
    const gap = Math.min((bar.end - bar.start) * space * 0.3, 3);
    const start = snap(left + bar.start * space + gap / 2) - left;
    const end = Math.max(snap(left + bar.end * space - gap / 2) - left, start + 1 / devicePixelRatio);
    // The root keeps a few huge commits from making all others tiny.
    const size = Math.max(Math.sqrt(bar.count / mostFiles) * height, 4);
    return `M${start} ${snap(height - size * from)}H${end}V${snap(height - size * to)}H${start}Z`;
  };
  const drawBars = () => {
    const width = byId("activity").clientWidth;
    if (!commits?.length || !width) return;
    groupCommits(width);
    const paths = { other: "", added: "", removed: "" };
    for (const bar of bars) {
      const { added, removed } = bar;
      if (!added && !removed) paths.other += drawBar(bar);
      // Both colors stay visible, even with many more files of one kind.
      const share = added && removed ? Math.min(Math.max(removed / (added + removed), 0.25), 0.75) : removed && 1;
      if (removed) paths.removed += drawBar(bar, 0, share);
      if (added) paths.added += drawBar(bar, share, 1);
    }
    for (const [name, path] of Object.entries(paths)) byId(`bars-${name}`).setAttribute("d", path);
    const space = width / commits.length;
    slider.parentElement.style.setProperty("--space", `${space}px`);
    slider.parentElement.style.setProperty("--bar", `${space * (bars.at(-1).end - bars.at(-1).start)}px`);
    placeSlider(slider.value);
  };
  new ResizeObserver(drawBars).observe(slider);
  // Finding links takes longer, so the tooltips get them step by step while nothing
  // else loads.
  const findLinks = async () => {
    if (isFinding) return;
    isFinding = true;
    while (isOpen() && unread.length) {
      if (isLoading || waiting) {
        await wait(200);
        continue;
      }
      const part = unread.splice(-10);
      try {
        const changes = await load(`links.json?commits=${part.map(({ id }) => id)}`);
        for (const commit of part) commit.links = changes[commit.id];
      } catch {
        // This is only an extra. The next step shows what is wrong.
        break;
      }
    }
    isFinding = false;
  };

  // Describes the commit of the bar below the pointer.
  const showTip = ({ clientX }) => {
    const tip = byId("mark-tip");
    const { left, width } = slider.getBoundingClientRect();
    const space = width / (commits?.length || 1);
    const index = Math.floor((clientX - left) / space);
    tip.hidden = !commits?.[index];
    if (tip.hidden) return;
    const { title, files, links } = commits[index];
    const bar = bars.find(({ end }) => index < end);
    const size = bar.end - bar.start;
    const counts = element("p", "Files: ");
    for (const change of ["added", "changed", "removed", "renamed"]) {
      if (change === "renamed" && !files.renamed) continue;
      if (change !== "added") counts.append(", ");
      counts.append(element("span", `${files[change]} ${change}`, files[change] ? change : ""));
    }
    const linkChanges = ["added", "removed"].filter((change) => links?.[change]).join(" and ");
    tip.replaceChildren(title, counts, ...(linkChanges ? [element("p", `Links ${linkChanges}`)] : []),
      ...(size > 1 ? [element("p", `This bar: ${size} commits, ${bar.count} files`)] : []));
    // Stays above the timeline, or on the canvas if the timeline is too short.
    const canvas = byId("graph").getBoundingClientRect();
    const isShort = tip.offsetWidth > width;
    const first = isShort ? canvas.left + 8 - left : 0;
    const last = (isShort ? canvas.right - 8 - left : width) - tip.offsetWidth;
    tip.style.left = `${Math.max(Math.min((index + 0.5) * space - tip.offsetWidth / 2, last), first)}px`;
  };

  const open = async () => {
    try {
      if (!commits) {
        const data = await load("history.json");
        const { files, renames } = data;
        const otherNames = new Map();
        for (const [from, to] of [...renames, ...renames.map(([from, to]) => [to, from])]) {
          if (!otherNames.has(from)) otherNames.set(from, new Set());
          otherNames.get(from).add(to);
        }
        history = { files, renames: otherNames };
        commits = data.commits;
        unread = [...commits];
      }
    } catch (error) {
      if (!isOpen()) return;
      showMessage(element("h1", "The history could not be loaded"), element("p", error.message));
      return;
    }
    if (!isOpen()) return;
    // With a single commit, there is nothing to play.
    byId("history").dataset.commits = ["none", "one"][commits.length] || "many";
    slider.parentElement.style.setProperty("--width", `${commits.length * MAX_BAR_SPACE}px`);
    byId("play-history").disabled = slider.disabled = commits.length < 2;
    if (!commits.length) {
      showDetails(element("p", "No commit has changed this folder yet."));
      return;
    }
    slider.max = commits.length - 1;
    // The history starts at the newest commit.
    if (!isUsed) target = commits.length - 1;
    isUsed = true;
    slider.value = target;
    drawBars();
    await update();
    findLinks();
  };

  document.addEventListener("modechange", () => {
    stop();
    if (isOpen()) {
      open();
    } else if (shown) {
      shown = null;
      showMessage();
      show(currentGraph);
    }
  });
  slider.addEventListener("pointerdown", () => {
    stop();
    cancelAnimationFrame(gliding);
  });
  slider.addEventListener("input", () => {
    stop();
    cancelAnimationFrame(gliding);
    placeSlider(slider.value);
    target = Math.round(slider.value);
    update();
  });
  slider.addEventListener("pointermove", showTip);
  slider.addEventListener("pointerleave", () => {
    byId("mark-tip").hidden = true;
  });
  // Between two commits, the slider goes to the closer one.
  slider.addEventListener("change", glide);
  byId("older-commit").addEventListener("click", () => step(-1));
  byId("newer-commit").addEventListener("click", () => step(1));
  byId("play-history").addEventListener("click", () => (playing === null ? play() : stop()));
  let usesTab = false;
  document.addEventListener("pointerdown", () => {
    usesTab = false;
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Tab") usesTab = true;
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const isSpace = event.key === " ";
    if (!(direction || isSpace) || !isOpen() || event.target.matches("input[type=text]")) return;
    // Buttons that were reached with Tab keep their own use of the space bar.
    if (isSpace && usesTab && event.target.matches("button, input[type=checkbox]")) return;
    event.preventDefault();
    // Otherwise the space bar would also press a button that was clicked before,
    // and Safari would draw a frame around the slider.
    if (!usesTab) event.target.blur();
    if (direction) step(direction);
    else if (!event.repeat) byId("play-history").click();
  });
  if (isOpen()) open();
}
