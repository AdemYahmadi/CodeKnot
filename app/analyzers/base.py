"""The interface every analyzer implements."""

import os
from abc import ABC, abstractmethod
from collections.abc import Set
from pathlib import Path


class Analyzer(ABC):
    @abstractmethod
    def handles(self, path: Path) -> bool:
        """Return True if this analyzer can read the file."""

    @abstractmethod
    def analyze(self, path: Path, root: Path, files: Set[str]) -> dict:
        """Return the {"nodes": [...], "links": [...]} found in the file.

        File ids are paths relative to root, with forward slashes. "files"
        holds the ids of all project files, for resolving links.
        """


def file_graph(
    file: str,
    language: str,
    source: bytes,
    targets: Set[str],
    link_type: str = "import",
) -> dict:
    """Return the result for a code file that depends on the target files."""
    node = {
        "id": file,
        "kind": "file",
        "language": language,
        "meta": {"lines": len(source.splitlines())},
    }
    links = [
        {"from": file, "to": target, "type": link_type}
        for target in sorted(targets - {file})
    ]
    return {"nodes": [node], "links": links}


def closeness(first: str, second: str) -> int:
    """Return how many leading folders two files share."""
    return len(os.path.commonprefix([first.split("/"), second.split("/")]))
