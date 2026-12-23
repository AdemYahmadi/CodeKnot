"""Compares the graphs of branches and commits."""

import os
import re
import subprocess
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory

from app.core import build_graph

PAGE_SIZE = 50
DATE_FORMAT = "format-local:%Y-%m-%d %H:%M"


def compare_graphs(folder: str | Path, old: str, new: str | None = None) -> dict:
    """Return one graph with the nodes and links of both versions.

    Without "new", the current files are compared. Current files that git does
    not know yet are "untracked".
    """
    root = Path(folder).resolve()
    versions = {"reversed": bool(new) and is_newer(root, old, new)}
    with TemporaryDirectory() as temporary:
        old_root = Path(temporary, "old").resolve()
        extract(root, old, old_root)
        new_root = root
        if new:
            new_root = Path(temporary, "new").resolve()
            extract(root, new, new_root)
        graph = mark_changes(
            build_graph(old_root), build_graph(new_root),
            lambda file: read_text(old_root / file) == read_text(new_root / file),
            find_renames(root, old, new),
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


def read_text(path: Path) -> bytes:
    # Git may convert line endings when it writes files to the project folder.
    return path.read_bytes().replace(b"\r\n", b"\n")


def extract(root: Path, revision: str, target: Path) -> dict[str, bytes]:
    """Write the files of a branch or commit to target and return their hashes.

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
        parts = os.fsdecode(path).split("/")
        if kind == b"blob" and ".." not in parts:
            (symlinks if mode == b"120000" else files)[target.joinpath(*parts)] = blob

    target.mkdir()
    contents = read_blobs(root, {*files.values(), *symlinks.values()})
    if contents is None:
        raise ValueError(f"{revision} is not completely available in {root}")
    # Symlinks come last, so that no file is written through one of them.
    for path, blob in [*files.items(), *symlinks.items()]:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path in symlinks:
            path.symlink_to(os.fsdecode(contents[blob]))
        else:
            path.write_bytes(contents[blob])
    return {path.relative_to(target).as_posix(): blob for path, blob in {**files, **symlinks}.items()}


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
