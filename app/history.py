"""Goes through the commits of a project."""

import os
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory

from app.compare import (
    DATE_FORMAT, count_changes, extract, find_commit, find_renames, git, mark_changes, read_blobs,
)
from app.core import build_graph, find_analyzer, is_project_file


def list_history(folder: str | Path) -> dict:
    """Return the commits of the project, oldest first.

    If the folder is only a part of a repository, commits that did not change it
    are left out.

    The "files" of a commit are the numbers of files that it changed. The other
    "files" are all that ever existed, and "renames" are their old and new paths.

    Merged branches count as one commit. Otherwise files would appear and
    disappear between the commits of branches that were worked on in parallel.
    """
    root = Path(folder).resolve()
    # Even with the path of the whole repository, git would leave out empty commits.
    paths = ["--", "."] if git(root, "rev-parse", "--show-prefix").strip() else []
    output = git(
        root, "-c", "core.quotePath=false", "-c", "log.showRoot=true",
        "log", "--no-show-signature", "--first-parent", "--reverse",
        "--name-status", "--find-renames", "--diff-merges=first-parent", "--relative",
        f"--date={DATE_FORMAT}", "--format=%x00%H%x09%ad%x09%an%x09%s%x00%b%x00", "HEAD", *paths,
    )
    commits, files, renames = [], set(), []
    entries = output.decode(errors="replace").split("\0")[1:]
    for header, body, changes in zip(entries[::3], entries[1::3], entries[2::3]):
        commit = dict(zip(("id", "date", "author", "title"), header.split("\t", 3)))
        commit["body"] = body.strip()
        statuses = []
        for line in filter(None, changes.split("\n")):
            status, *paths = line.split("\t")
            known = [path for path in paths if is_project_file(path)]
            files.update(known)
            if len(known) == 2:
                renames.append(known)
            if len(known) == len(paths):
                statuses.append(status[0])
            elif known:
                # Only one of the two paths belongs to the project.
                statuses.append("D" if known[0] == paths[0] else "A")
        commit["files"] = count_changes(statuses)
        commits.append(commit)
    return {"commits": commits, "files": sorted(files), "renames": renames}


def commit_graph(folder: str | Path, commit: str) -> dict:
    """Return the graph of a commit, with the changes since the commit before."""
    root = Path(folder).resolve()
    parent = find_commit(root, f"{commit}^")
    before, old_files = read_commit(root, parent) if parent else ({"nodes": [], "links": []}, {})
    after, new_files = read_commit(root, commit)
    graph = mark_changes(
        before, after, lambda file: old_files.get(file) == new_files.get(file),
        find_renames(root, parent, commit) if parent else {},
    )
    return {**graph, "commit": commit}


# Going from commit to commit needs each of them twice.
@lru_cache(maxsize=8)
def read_commit(root: Path, commit: str) -> tuple[dict, dict[str, bytes]]:
    """Return the graph of a commit without changes, and the hashes of its files."""
    with TemporaryDirectory() as temporary:
        target = Path(temporary, "files").resolve()
        files = extract(root, commit, target)
        return build_graph(target), files


def link_changes(folder: str | Path, commit: str) -> dict:
    """Tell whether a commit added or removed links.

    This only reads the files that the commit changed, which is much faster than
    two complete graphs. Links of other files only change if files were added,
    removed or renamed as well.
    """
    root = Path(folder).resolve()
    result = {"added": False, "removed": False}
    parent = find_commit(root, f"{commit}^")
    if not parent:
        return result
    if find_renames(root, parent, commit):
        changes = {link.get("change") for link in commit_graph(root, commit)["links"]}
        return {change: change in changes for change in result}

    # Each change is ":<old mode> <new mode> <old hash> <new hash> <status>" and a path.
    fields = git(
        root, "diff-tree", "-r", "-z", "--no-renames", "--no-abbrev", "--relative", parent, commit
    ).split(b"\0")
    changes = []
    for info, path in zip(fields[::2], fields[1::2]):
        file = os.fsdecode(path)
        modes, blobs, status = info[1:].split()[:2], info.split()[2:4], info.split()[4]
        if is_project_file(file):
            changes.append((file, modes, blobs, status))
    readable = [change for change in changes if find_analyzer(root / change[0])]
    if not readable:
        return result

    after = frozenset(filter(is_project_file, (
        os.fsdecode(name)
        for name in git(root, "ls-tree", "-r", "-z", "--name-only", commit).split(b"\0") if name
    )))
    added = {file for file, *_, status in changes if status == b"A"}
    removed = {file for file, *_, status in changes if status == b"D"}
    before = (after - added) | removed if added or removed else after

    regular = (b"100644", b"100755")
    wanted = [
        (side, file, blobs[side])
        for file, modes, blobs, _ in readable for side in (0, 1) if modes[side] in regular
    ]
    contents = read_blobs(root, {blob for *_, blob in wanted}) or {}
    links = set(), set()
    with TemporaryDirectory() as temporary:
        for side, file, blob in wanted:
            if blob not in contents:
                continue
            side_root = Path(temporary, str(side)).resolve()
            path = side_root / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(contents[blob])
            graph = find_analyzer(path).analyze(path, side_root, (before, after)[side])
            links[side].update((link["from"], link["to"], link["type"]) for link in graph["links"])
    return {"added": bool(links[1] - links[0]), "removed": bool(links[0] - links[1])}
