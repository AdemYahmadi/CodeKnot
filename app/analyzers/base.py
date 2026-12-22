"""The interface every analyzer implements."""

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


def file_graph(file: str, language: str, source: bytes, targets: Set[str]) -> dict:
    """Return the result for a code file that imports the target files."""
    node = {
        "id": file,
        "kind": "file",
        "language": language,
        "meta": {"lines": len(source.splitlines())},
    }
    links = [
        {"from": file, "to": target, "type": "import"}
        for target in sorted(targets - {file})
    ]
    return {"nodes": [node], "links": links}
