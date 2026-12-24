"""Compares the graphs of branches and commits."""

import os
import posixpath
import re
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

from app.core import (
    build_graph, has_git, hash_content, is_project_file, link_files, read_contents, unknown_contents,
)

PAGE_SIZE = 50
DATE_FORMAT = "format-local:%Y-%m-%d %H:%M"


def compare_graphs(folder: str | Path, old: str, new: str | None = None) -> dict:
    """Return one graph with the nodes and links of both versions.

    Without "new", the current files are compared. Current files that git does
    not know yet are "untracked".
    """
    root = Path(folder).resolve()
    versions = {"reversed": bool(new) and is_newer(root, old, new)}
    old_files = list_files(root, old)
    new_files = list_files(root, new) if new else {}

    changed = changed_files(root, old_files, new_files if new else None)
    graph = mark_changes(
        version_graph(root, old_files), version_graph(root, new_files) if new else build_graph(root),
        lambda file: file not in changed, find_renames(root, old, new),
    )

    if not new:
        untracked = untracked_files(root)
        for node in graph["nodes"]:
            if node["id"] in untracked:
                node["untracked"] = True
    versions["old"] = describe(root, old)
    versions["new"] = describe(root, new) if new else None
    return {**graph, "compare": versions}


def mark_changes(
    before: dict, after: dict, is_same_file: Callable[[str], bool], renames: dict[str, str]
) -> dict:
    """Return one graph with the nodes and links of both graphs.

    Everything that differs has a "change": "added", "removed" or, for nodes
    only, "changed" or "renamed". Renamed files have their old path in
    "renamedFrom". Their links only differ if they lead to another file.
    """
    old_ids, new_ids = ({node["id"] for node in graph["nodes"]} for graph in (before, after))
    renames = {
        new: old for new, old in renames.items()
        if old in old_ids - new_ids and new in new_ids - old_ids
    }
    before = use_new_paths(before, {old: new for new, old in renames.items()})
    old_nodes, new_nodes = ({node["id"]: node for node in graph["nodes"]} for graph in (before, after))
    nodes = mark(old_nodes, new_nodes)
    for node in nodes:
        if node["id"] not in old_nodes or node["id"] not in new_nodes:
            continue
        if node["id"] in renames:
            node.update(change="renamed", renamedFrom=renames[node["id"]])
            continue
        is_same = node == old_nodes[node["id"]]
        if is_same and node["kind"] == "file":
            is_same = is_same_file(node["id"])
        if not is_same:
            node["change"] = "changed"

    old_links, new_links = (
        {(link["from"], link["to"], link["type"]): link for link in graph["links"]}
        for graph in (before, after)
    )
    return {"nodes": nodes, "links": mark(old_links, new_links)}


def use_new_paths(graph: dict, paths: dict[str, str]) -> dict:
    """Return the graph as if its files already had their new paths."""
    ids = dict(paths)
    nodes = []
    for node in graph["nodes"]:
        meta = node["meta"]
        # Services belong to a file, which is part of their id.
        if meta.get("file") in paths:
            file = meta["file"]
            meta = {**meta, "file": paths[file]}
            ids[node["id"]] = node["id"].replace(file, paths[file], 1)
        nodes.append({**node, "id": ids.get(node["id"], node["id"]), "meta": meta})
    links = [
        {**link, "from": ids.get(link["from"], link["from"]), "to": ids.get(link["to"], link["to"])}
        for link in graph["links"]
    ]
    return {"nodes": nodes, "links": links}


def find_renames(root: Path, old: str, new: str | None = None) -> dict[str, str]:
    """Return the old paths of renamed and moved files by their new paths.

    Without "new", the current files are compared. Git only finds those that it
    already tracks.
    """
    command = ["diff-tree", "-r"] if new else ["-c", "core.fsmonitor=false", "diff-index"]
    output = git(
        root, *command, "-z", "--name-status", "--find-renames", "--diff-filter=R", "--relative",
        find_commit(root, old), *([find_commit(root, new)] if new else []), "--",
    )
    # Each one is a status, the old path and the new path.
    names = [os.fsdecode(name) for name in output.split(b"\0")]
    return dict(zip(names[2::3], names[1::3]))


def list_versions(folder: str | Path, search: str = "", skip: int = 0) -> dict:
    """Return the branches and one page of commits, both newest first.

    "search" finds branch names, commit messages and the start of hashes.
    "more" tells whether there are commits after this page.
    """
    root = Path(folder).resolve()
    branches = []
    if not skip:
        output = git(
            root, "for-each-ref", "--sort=-committerdate", "refs/heads", "refs/remotes",
            "--format=%(symref)%09%(refname:short)%09%(objectname)"
            f"%09%(committerdate:{DATE_FORMAT})%09%(contents:subject)",
        )
        for line in output.decode(errors="replace").splitlines():
            target, name, commit, date, title = line.split("\t", 4)
            # Entries like origin/HEAD only point to another branch.
            if not target and (search.lower() in name.lower() or commit.startswith(search.lower())):
                branches.append({"name": name, "id": commit, "date": date, "title": title})

    commits = []
    if re.fullmatch("[0-9a-fA-F]{4,40}", search) and not skip:
        if commit := find_commit(root, search):
            commits = read_commits(root, "--no-walk", commit)
    page = read_commits(
        root, "--branches", "--remotes", "HEAD", f"--skip={skip}",
        f"--max-count={PAGE_SIZE + 1}", "--regexp-ignore-case", "--fixed-strings",
        *([f"--grep={search}"] if search else []),
    )
    if skip or not commits:
        commits = page[:PAGE_SIZE]
    return {"branches": branches, "commits": commits, "more": len(page) > PAGE_SIZE}


def read_commits(root: Path, *options: str) -> list[dict]:
    """Return commits with the number of files that each one changed in root."""
    output = git(
        root, "-c", "log.showRoot=true", "log", "--no-show-signature",
        "--name-status", "--find-renames", "--diff-merges=first-parent", "--relative",
        f"--date={DATE_FORMAT}", "--format=%x00%H%x09%ad%x09%an%x09%s", *options,
    )
    commits = []
    for entry in output.decode(errors="replace").split("\0")[1:]:
        header, _, files = entry.partition("\n")
        commit = dict(zip(("id", "date", "author", "title"), header.split("\t", 3)))
        statuses = [line[0] for line in files.splitlines() if line]
        commit["files"] = count_changes(statuses)
        commits.append(commit)
    return commits


def count_changes(statuses: list[str]) -> dict[str, int]:
    """Count the files by the letter that git uses for their change."""
    counts = {"added": statuses.count("A"), "removed": statuses.count("D"), "renamed": statuses.count("R")}
    return {**counts, "changed": len(statuses) - sum(counts.values())}


def untracked_files(root: Path) -> set[str]:
    """Return the files that git neither tracks nor ignores."""
    output = git(
        root, "-c", "core.fsmonitor=false", "ls-files", "-z", "--others", "--exclude-standard"
    )
    return {os.fsdecode(name) for name in output.split(b"\0") if name}


def find_commit(root: Path, revision: str) -> str:
    """Return the full hash of a branch or commit, or "" if it does not exist."""
    name = f"{revision}^{{commit}}"
    output = git(root, "rev-parse", "--verify", "--quiet", "--end-of-options", name)
    return output.decode().strip()


def is_newer(root: Path, revision: str, other: str) -> bool:
    """Tell whether revision only has commits on top of other."""
    commits = find_commit(root, revision), find_commit(root, other)
    return commits[0] != commits[1] and git(root, "merge-base", *commits).decode().strip() == commits[1]


def describe(root: Path, revision: str) -> dict:
    return read_commits(root, "--no-walk", find_commit(root, revision))[0]


def mark(old: dict, new: dict) -> list[dict]:
    """Return copies of the values of both, with the added and removed ones marked."""
    return [
        {**value} if key in old else {**value, "change": "added"}
        for key, value in new.items()
    ] + [
        {**value, "change": "removed"} for key, value in old.items() if key not in new
    ]


def changed_files(
    root: Path, old_files: dict[str, bytes], new_files: dict[str, bytes] | None
) -> set[str]:
    """Return the files with another content, out of those in both versions.

    Without "new_files", the old ones are compared with the current files.
    """
    current = {}
    if new_files is None:
        current = {file: (root / file).read_bytes() for file in old_files if (root / file).is_file()}
        new_files = {file: hash_content(source) for file, source in current.items()}
    changed = {file for file in old_files if file in new_files and old_files[file] != new_files[file]}
    blobs = {old_files[file] for file in changed} | {new_files[file] for file in changed - current.keys()}
    sources = read_blobs(root, blobs) or {} if blobs else {}

    def text(file: str, files: dict[str, bytes]) -> bytes:
        source = current[file] if files is new_files and file in current else sources.get(files[file], b"")
        # Git may convert line endings when it writes files to the project folder.
        return source.replace(b"\r\n", b"\n")

    return {file for file in changed if not sources or text(file, old_files) != text(file, new_files)}


def version_graph(root: Path, files: dict[str, bytes]) -> dict:
    """Return the graph of files, given the hashes that git has for them."""
    if not read_files(root, files):
        raise ValueError(f"not all files of this version are available in {root}")
    return link_files(files)


def read_files(root: Path, files: dict[str, bytes]) -> bool:
    """Analyze the contents that are not known yet. Tell whether git has them all."""
    wanted = {content_hash for _, content_hash in unknown_contents(files)}
    sources = read_blobs(root, wanted) if wanted else {}
    if sources is None:
        return False
    read_contents(files, sources)
    return True


def list_files(root: Path, revision: str) -> dict[str, bytes]:
    """Return the project files of a branch or commit with their hashes.

    This only reads from the repository. A checkout would change the project,
    and could start programs that the project has configured.
    """
    commit = find_commit(root, revision)
    if not commit:
        raise ValueError(f"not a branch or commit in {root}: {revision}")

    files, symlinks = {}, {}
    for entry in git(root, "ls-tree", "-r", "-z", commit).split(b"\0"):
        if not entry:
            continue
        info, path = entry.split(b"\t", 1)
        mode, kind, blob = info.split()
        if kind == b"blob":
            (symlinks if mode == b"120000" else files)[os.fsdecode(path)] = blob
    if symlinks:
        texts = read_blobs(root, set(symlinks.values())) or {}
        targets = {path: os.fsdecode(texts[blob]) for path, blob in symlinks.items() if blob in texts}
        linked = {path: files.get(follow(path, targets)) for path in targets}
        files |= {path: blob for path, blob in linked.items() if blob}
    return {path: files[path] for path in sorted(files) if is_project_file(path)}


def follow(path: str, symlinks: dict[str, str]) -> str:
    """Return the path that a path leads to after all symlinks."""
    # Links can lead in circles.
    for _ in range(40):
        parts = path.split("/")
        starts = ["/".join(parts[:end]) for end in range(1, len(parts) + 1)]
        link = next((start for start in starts if start in symlinks), None)
        if link is None:
            break
        target = posixpath.join(posixpath.dirname(link), symlinks[link])
        path = posixpath.normpath(target + path[len(link):])
    return path


def read_blobs(root: Path, blobs: set[bytes]) -> dict[bytes, bytes] | None:
    """Return the contents of files by their hashes, or None if one is missing."""
    order = list(blobs)
    output = git(root, "cat-file", "--batch", input=b"".join(blob + b"\n" for blob in order))
    contents = {}
    position = 0
    for blob in order:
        end = output.find(b"\n", position)
        header = output[position:end].split()
        if end < 0 or header[-1] == b"missing":
            return None
        position = end + 1 + int(header[2])
        contents[blob] = output[end + 1:position]
        position += 1
    return contents


def check_repository(folder: str | Path) -> None:
    """Raise an error that tells what to do if the folder has no versions."""
    if not has_git():
        install = "xcode-select --install" if sys.platform == "darwin" else "sudo apt install git"
        raise ValueError(
            f"Compare and History need git, which is not installed. Run “{install}” in a terminal, then reload CodeKnot."
        )
    result = subprocess.run(
        ["git", "-C", str(folder), "rev-parse", "--is-inside-work-tree"],
        capture_output=True, env={**os.environ, "LC_ALL": "C"},
    )
    if result.returncode == 0:
        if not git(Path(folder), "rev-list", "--all", "--max-count=1"):
            raise ValueError("This git repository has no commits yet. Compare and History need at least one.")
        return
    error = result.stderr.decode(errors="replace").strip()
    if "not a git repository" in error:
        raise ValueError(
            "This folder is not a git repository. Compare and History need the commits of a repository."
        )
    # For example, git does not trust folders of other users.
    raise ValueError(f"Git cannot read this folder. {error}")


def git(root: Path, *arguments: str, input: bytes | None = None) -> bytes:
    """Return the output of a git command, or nothing if it fails."""
    # Git must not download files that are missing in a partial clone.
    environment = {**os.environ, "GIT_NO_LAZY_FETCH": "1"}
    try:
        result = subprocess.run(
            ["git", "-C", str(root), *arguments],
            input=input, capture_output=True, env=environment,
        )
    except FileNotFoundError:
        return b""
    return result.stdout if result.returncode == 0 else b""
