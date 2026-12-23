"""Goes through the commits of a project."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

from app.compare import DATE_FORMAT, differences, find_commit, git, read_blobs
from app.core import find_analyzer, is_project_file


def list_history(folder: str | Path) -> dict:
    """Return the commits that changed the folder, oldest first.

    "added" and "removed" tell whether a commit added or removed files. "files"
    are all files that ever existed.

    Merged branches count as one commit. Otherwise files would appear and
    disappear between the commits of branches that were worked on in parallel.
    """
    output = git(
        Path(folder).resolve(), "-c", "core.quotePath=false", "-c", "log.showRoot=true",
        "log", "--no-show-signature", "--first-parent", "--reverse",
        "--name-status", "--no-renames", "--diff-merges=first-parent", "--relative",
        f"--date={DATE_FORMAT}", "--format=%x00%H%x09%ad%x09%an%x09%s", "HEAD", "--", ".",
    )
    commits, files = [], set()
    for entry in output.decode(errors="replace").split("\0")[1:]:
        header, _, changes = entry.partition("\n")
        commit = dict(zip(("id", "date", "author", "title"), header.split("\t", 3)))
        statuses = {}
        for line in filter(None, changes.split("\n")):
            status, file = line.split("\t", 1)
            if is_project_file(file):
                statuses[file] = status
        files.update(statuses)
        commit["added"] = "A" in statuses.values()
        commit["removed"] = "D" in statuses.values()
        commits.append(commit)
    return {"commits": commits, "files": sorted(files)}


def commit_graph(folder: str | Path, commit: str) -> dict:
    """Return the graph of a commit, with the changes since the commit before."""
    root = Path(folder).resolve()
    return {**differences(root, find_commit(root, f"{commit}^") or None, commit), "commit": commit}


def link_changes(folder: str | Path, commit: str) -> dict:
    """Tell whether a commit added or removed links.

    This only reads the files that the commit changed, which is much faster than
    two complete graphs. Links of other files only change if files were added or
    removed as well.
    """
    root = Path(folder).resolve()
    result = {"added": False, "removed": False}
    parent = find_commit(root, f"{commit}^")
    if not parent:
        return result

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
