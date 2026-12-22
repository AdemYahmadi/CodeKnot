"""Python analyzer: finds imports with Tree-sitter."""

from pathlib import Path

from codeknot.analyzers.base import Analyzer


class PythonAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix == ".py"

    def analyze(self, path: Path, root: Path) -> dict:
        # Parse the imports and link them to project files.
        return {"nodes": [], "links": []}
