"""Language-independent core: scans a folder and builds the graph."""

import os
from pathlib import Path

from app.analyzers import load_analyzers

SKIPPED_FOLDERS = {
    ".git", ".hg", ".svn", ".venv", "venv", "node_modules", "__pycache__",
    ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".idea", ".vscode",
}
SKIPPED_FILES = {".DS_Store"}


def build_graph(folder: str | Path) -> dict:
    """Return the graph of a folder as {"nodes": [...], "links": [...]}."""
    root = Path(folder).resolve()
    files = find_files(root)
    nodes = {
        file: {"id": file, "kind": "file", "language": None, "meta": {}}
        for file in files
    }
    links = {}

    analyzers = load_analyzers()
    for file in files:
        path = root / file
        analyzer = next((a for a in analyzers if a.handles(path)), None)
        if analyzer is None:
            continue
        try:
            result = analyzer.analyze(path, root, nodes.keys())
        except OSError as error:
            nodes[file]["meta"]["error"] = str(error)
            continue
        for node in result["nodes"]:
            nodes[node["id"]] = node
        for link in result["links"]:
            links[link["from"], link["to"], link["type"]] = link

    return {"nodes": list(nodes.values()), "links": list(links.values())}


def find_files(root: Path) -> list[str]:
    """Return all project files relative to root, with forward slashes."""
    files = []
    for current, folders, names in os.walk(root):
        folders[:] = [name for name in folders if name not in SKIPPED_FOLDERS]
        for name in names:
            path = Path(current, name)
            if name not in SKIPPED_FILES and path.is_file():
                files.append(path.relative_to(root).as_posix())
    return sorted(files)
