// The screen without an open project.

const byId = (id) => document.getElementById(id);
const page = document.documentElement;

byId("open-key").textContent = navigator.platform.startsWith("Mac") ? "⌘O" : "Ctrl O";
byId("open-folder").addEventListener("click", () => desktop.chooseFolder());
byId("theme").addEventListener("click", () => {
  page.dataset.theme = page.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("theme", page.dataset.theme);
});

desktop.recent().then((projects) => {
  byId("recent").hidden = !projects.length;
  byId("recent-list").append(...projects.map(({ folder, name, place }) => {
    const button = document.createElement("button");
    button.className = "item";
    button.title = folder;
    button.innerHTML = '<svg viewBox="0 0 16 16"><path d="M2 4.5v7a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1H8L6.5 3H3a1 1 0 0 0-1 1z"/></svg><span></span><span class="place"><bdi></bdi></span>';
    button.querySelector("span").textContent = name;
    button.querySelector("bdi").textContent = place;
    button.addEventListener("click", () => desktop.openRecent(folder));
    return button;
  }));
});
