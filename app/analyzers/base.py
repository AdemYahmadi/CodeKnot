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
        """Return what link() needs to know. It may only depend on the content."""

    @abstractmethod
    def link(self, file: str, content: Any, files: frozenset[str]) -> dict:
        """Return the nodes and links of a file. The file itself is the first node."""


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
    return len(os.path.commonprefix([first.split("/"), second.split("/")]))
