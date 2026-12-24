"""The interface every analyzer implements."""

import os
from abc import ABC, abstractmethod
from collections.abc import Set
from pathlib import Path
from typing import Any


class Analyzer(ABC):
    @abstractmethod
    def handles(self, path: Path) -> bool:
        """Return True if this analyzer can read the file."""

    @abstractmethod
    def read(self, source: bytes) -> Any:
        """Return everything that link() needs to know about a file.

        This may only depend on the content, because the result is reused for
        all files and commits with the same content.
        """

    @abstractmethod
    def link(self, file: str, content: Any, files: frozenset[str]) -> dict:
        """Return the {"nodes": [...], "links": [...]} of a file.

        File ids are paths relative to the project, with forward slashes. The
        file itself is the first node. "content" is the result of read(), and
        "files" holds the ids of all project files, for resolving links.
        """


def file_graph(
    file: str,
    language: str,
    targets: Set[str],
    link_type: str = "import",
) -> dict:
    """Return the result for a code file that depends on the target files."""
    node = {
        "id": file,
        "kind": "file",
        "language": language,
        "meta": {},
    }
    links = [
        {"from": file, "to": target, "type": link_type}
        for target in sorted(targets - {file})
    ]
    return {"nodes": [node], "links": links}


def closeness(first: str, second: str) -> int:
    """Return how many leading folders two files share."""
    return len(os.path.commonprefix([first.split("/"), second.split("/")]))
