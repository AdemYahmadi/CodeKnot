"""JavaScript analyzer: finds imports and require calls with Tree-sitter."""

import posixpath
from collections.abc import Set
from pathlib import Path

import tree_sitter_javascript
from tree_sitter import Language, Parser, Query, QueryCursor

from app.analyzers.base import Analyzer, file_graph

JAVASCRIPT = Language(tree_sitter_javascript.language())
IMPORTS = Query(
    JAVASCRIPT,
    """
    (import_statement source: (string) @source)
    (export_statement source: (string) @source)
    (call_expression
      function: (import)
      arguments: (arguments . (string) @source))
    (call_expression
      function: (identifier) @function
      arguments: (arguments . (string) @source)
      (#eq? @function "require"))
    """,
)

# Imports may leave out these endings, or name a folder with an index file.
ENDINGS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".json"]


class JavaScriptAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix in {".js", ".jsx", ".mjs", ".cjs"}

    def read(self, source: bytes) -> list[str]:
        tree = Parser(JAVASCRIPT).parse(source)
        strings = QueryCursor(IMPORTS).captures(tree.root_node).get("source", [])
        return [string.text.decode(errors="replace")[1:-1] for string in strings]

    def link(self, file: str, content: list[str], files: frozenset[str]) -> dict:
        targets = {resolve(name, file, files) for name in content} - {None}
        return file_graph(file, "javascript", targets)


def resolve(name: str, file: str, files: Set[str]) -> str | None:
    """Return the imported file, or None if it is not in the project."""
    # Other names are packages or built-in modules.
    if name not in {".", ".."} and not name.startswith(("./", "../")):
        return None

    # Bundlers allow suffixes such as "./logo.svg?url".
    name = name.split("?")[0]
    target = posixpath.normpath(posixpath.join(posixpath.dirname(file), name))
    index = "index" if target == "." else f"{target}/index"
    candidates = [index + ending for ending in ENDINGS]
    if not name.endswith(("/", ".")):
        candidates = [target, *(target + ending for ending in ENDINGS), *candidates]
    return next((c for c in candidates if c in files), None)
