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
