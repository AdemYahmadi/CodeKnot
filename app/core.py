"""Language-independent core: scans a folder and builds the graph."""

import hashlib
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.analyzers import load_analyzers
from app.analyzers.base import Analyzer

SKIPPED_FOLDERS = {
    ".git", ".hg", ".svn", ".venv", "venv", "node_modules", "__pycache__",
    ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".idea", ".vscode",
}
SKIPPED_FILES = {".DS_Store"}
ANALYZERS = load_analyzers()


def build_graph(folder: str | Path) -> dict:
    """Return the graph of a folder as {"nodes": [...], "links": [...]}."""
    root = Path(folder).resolve()
    hashes = dict.fromkeys(find_files(root))
    sources, errors = {}, {}
    for file in hashes:
        if find_analyzer(file):
            try:
                source = (root / file).read_bytes()
            except OSError as error:
                errors[file] = str(error)
                continue
            hashes[file] = hash_content(source)
            sources[hashes[file]] = source
    read_contents(hashes, sources)
    graph = link_files(hashes)
    for node in graph["nodes"]:
        if node["id"] in errors:
            node["meta"]["error"] = errors[node["id"]]
    return graph


def link_files(hashes: dict[str, bytes | None]) -> dict:
    """Return the graph of files, given the hashes of their contents.

    The contents must be known from read_contents(). Files without a known
    content become nodes without links.
    """
    known = frozenset(hashes)
    nodes = {
        file: {"id": file, "kind": "file", "language": None, "meta": {}}
        for file in hashes
    }
    links = {}
    results = known_results(known)
    for file, content_hash in hashes.items():
        analyzer = find_analyzer(file)
        if (analyzer, content_hash) not in contents:
            continue
        result = results.get((file, content_hash))
        if result is None:
            lines, content = contents[analyzer, content_hash]
            result = analyzer.link(file, content, known)
            result["nodes"][0]["meta"] = {"lines": lines, **result["nodes"][0]["meta"]}
            results[file, content_hash] = result
        for node in result["nodes"]:
            nodes[node["id"]] = node
        for link in result["links"]:
            links[link["from"], link["to"], link["type"]] = link

    return {"nodes": list(nodes.values()), "links": list(links.values())}


# The number of lines and what the analyzer found, by analyzer and content hash.
contents: dict[tuple[Analyzer, bytes], tuple[int, Any]] = {}


# Most commits change files without adding or removing any. Then the links of all
# other files stay the same.
@lru_cache(maxsize=4)
def known_results(files: frozenset[str]) -> dict[tuple[str, bytes], dict]:
    """Return the results of link() so far for a project with these files."""
    return {}


def read_contents(hashes: dict[str, bytes | None], sources: dict[bytes, bytes]) -> None:
    """Analyze the contents that are not known yet."""
    wanted = list(unknown_contents(hashes))

    def read(key: tuple[Analyzer, bytes]) -> tuple[int, Any]:
        analyzer, content_hash = key
        source = sources[content_hash]
        return len(source.splitlines()), analyzer.read(source)

    # The parsers can run at the same time.
    with ThreadPoolExecutor(4) as executor:
        contents.update(zip(wanted, executor.map(read, wanted)))


def unknown_contents(hashes: dict[str, bytes | None]) -> set[tuple[Analyzer, bytes]]:
    keys = {(find_analyzer(file), content_hash) for file, content_hash in hashes.items() if content_hash}
    return {key for key in keys if key[0] and key not in contents}


def hash_content(source: bytes) -> bytes:
    """Return the same hash as git, so that commits can reuse the results."""
    header = b"blob %d\0" % len(source)
    return hashlib.sha1(header + source, usedforsecurity=False).hexdigest().encode()


@lru_cache(maxsize=None)
def find_analyzer(file: str) -> Analyzer | None:
    return next((analyzer for analyzer in ANALYZERS if analyzer.handles(Path(file))), None)


def is_project_file(file: str) -> bool:
    *folders, name = file.split("/")
    return SKIPPED_FOLDERS.isdisjoint(folders) and name not in SKIPPED_FILES


def find_files(root: Path) -> list[str]:
    """Return all project files relative to root, with forward slashes."""
    files = git_files(root) or walk_files(root)
    return sorted(
        file
        for file in files
        if is_project_file(file) and (root / file).is_file()
    )


def has_git() -> bool:
    git = shutil.which("git")
    if sys.platform == "darwin" and git == "/usr/bin/git":
        # Without Apple's developer tools, this git only asks to install them.
        return subprocess.run(["xcode-select", "-p"], capture_output=True).returncode == 0
    return git is not None


def git_files(root: Path) -> set[str]:
    """Return the files git does not ignore, or nothing outside a repository."""
    # A scanned project must not be able to start its own fsmonitor program.
    if not has_git():
        return set()
    command = ["git", "-c", "core.fsmonitor=false", "-C", str(root), "ls-files"]
    options = ["-z", "--cached", "--others", "--exclude-standard"]
    result = subprocess.run(command + options, capture_output=True)
    return {os.fsdecode(name) for name in result.stdout.split(b"\0") if name}


def walk_files(root: Path) -> set[str]:
    files = set()
    for current, folders, names in os.walk(root):
        folders[:] = [name for name in folders if name not in SKIPPED_FOLDERS]
        files.update(Path(current, name).relative_to(root).as_posix() for name in names)
    return files
