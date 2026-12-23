// Goes through the commits of the project, from the oldest to the newest.

const slider = byId("history-slider");
const PLAY_PAUSE = 1000;
const KEPT_GRAPHS = 100;
// How many commits Play loads ahead.
const LOAD_AHEAD = 3;

const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

function startHistory(currentGraph, show) {
  let commits = null;
  let allFiles;
  // The graphs of the commits that were loaded last.
  const graphs = new Map();
  let shown = null;
  let isLoading = false;
  let playing = null;
  // Commits whose links are not compared yet, and the number of graphs on their way.
  let unread = [];
  let waiting = 0;
  let isFinding = false;

  const isOpen = () => page.dataset.mode === "history";
  const position = () => Number(slider.value);

  const loadGraph = ({ id }) => {
    if (!graphs.has(id)) {
      waiting += 1;
      const graph = load(`graph.json?commit=${id}`).finally(() => {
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
    byId("commit-title").textContent = byId("commit-title").title = commit.title;
    byId("commit-note").textContent = joined(commit.date, commit.author);
    byId("commit-hash").textContent = shortId(commit.id);
    byId("history-position").textContent = `${position() + 1} of ${commits.length}`;
    slider.setAttribute("aria-valuetext", joined(commit.title, commit.date));
    slider.style.setProperty("--done", `${(position() / (commits.length - 1 || 1)) * 100}%`);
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
        if (!isOpen() || commit !== commits[position()]) continue;
        shown = commit.id;
        showMessage();
        show(graph, allFiles);
      }
    } catch (error) {
      stop();
      showMessage(element("h1", "The commit could not be loaded"), element("p", error.message));
    }
    isLoading = false;
  };

  const moveTo = (index) => {
    slider.value = index;
    return update();
  };
  const step = (direction) => {
    stop();
    if (commits?.length) moveTo(position() + direction);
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

  // Marks the commits that added or removed files or links.
  const drawMarks = () => {
    for (const change of ["added", "removed"]) {
      const path = commits.map((commit, index) => (commit[change] ? `M${index} 0V1` : "")).join("");
      byId(`marks-${change}`).setAttribute("d", path);
    }
    byId("history-marks").setAttribute("viewBox", `0 0 ${commits.length - 1 || 1} 1`);
  };
  // Finding links takes longer, so these marks follow step by step while nothing else loads.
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
        for (const commit of part) {
          commit.added ||= changes[commit.id].added;
          commit.removed ||= changes[commit.id].removed;
        }
        drawMarks();
      } catch {
        // The marks are only an extra. The next step shows what is wrong.
        break;
      }
    }
    isFinding = false;
  };

  const open = async () => {
    try {
      if (!commits) {
        ({ commits, files: allFiles } = await load("history.json"));
        unread = commits.filter((commit) => !commit.added || !commit.removed);
        drawMarks();
      }
    } catch (error) {
      showMessage(element("h1", "The history could not be loaded"), element("p", error.message));
      return;
    }
    if (!isOpen()) return;
    byId("play-history").disabled = slider.disabled = commits.length < 2;
    if (!commits.length) {
      byId("older-commit").disabled = byId("newer-commit").disabled = true;
      showDetails(element("p", "No commit has changed this folder yet."));
      return;
    }
    slider.max = commits.length - 1;
    // The history starts at the newest commit.
    if (!slider.dataset.used) slider.value = slider.max;
    slider.dataset.used = true;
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
  slider.addEventListener("input", () => {
    stop();
    update();
  });
  byId("older-commit").addEventListener("click", () => step(-1));
  byId("newer-commit").addEventListener("click", () => step(1));
  byId("play-history").addEventListener("click", () => (playing === null ? play() : stop()));
  document.addEventListener("keydown", (event) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    // Text fields and the slider itself have their own use for these keys.
    if (!direction || !isOpen() || event.target.matches("input:not([type=checkbox])")) return;
    event.preventDefault();
    slider.focus({ focusVisible: false });
    step(direction);
  });
  if (isOpen()) open();
}
