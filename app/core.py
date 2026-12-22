"""Language-independent core: scans a folder and builds the graph."""

import os
import subprocess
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
    known = frozenset(files)

    analyzers = load_analyzers()
    for file in files:
        path = root / file
        analyzer = next((a for a in analyzers if a.handles(path)), None)
        if analyzer is None:
            continue
        try:
            result = analyzer.analyze(path, root, known)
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
    files = git_files(root) or walk_files(root)
    return sorted(
        file
        for file in files
        if SKIPPED_FOLDERS.isdisjoint(file.split("/")[:-1])
        and file.split("/")[-1] not in SKIPPED_FILES
        and (root / file).is_file()
    )


def git_files(root: Path) -> set[str]:
    """Return the files git does not ignore, or nothing outside a repository."""
    # A scanned project must not be able to start its own fsmonitor program.
    command = ["git", "-c", "core.fsmonitor=false", "-C", str(root), "ls-files"]
    options = ["-z", "--cached", "--others", "--exclude-standard"]
    try:
        result = subprocess.run(command + options, capture_output=True)
    except FileNotFoundError:
        return set()
    return {os.fsdecode(name) for name in result.stdout.split(b"\0") if name}


def walk_files(root: Path) -> set[str]:
    files = set()
    for current, folders, names in os.walk(root):
        folders[:] = [name for name in folders if name not in SKIPPED_FOLDERS]
        files.update(Path(current, name).relative_to(root).as_posix() for name in names)
    return files
