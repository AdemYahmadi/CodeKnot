"""Python analyzer: finds imports with Tree-sitter."""

from collections.abc import Iterator, Set
from pathlib import Path
from typing import NamedTuple

import tree_sitter_python
from tree_sitter import Language, Node, Parser, Query, QueryCursor

from app.analyzers.base import Analyzer, file_graph

PYTHON = Language(tree_sitter_python.language())
IMPORTS = Query(PYTHON, "[(import_statement) (import_from_statement)] @import")


class Import(NamedTuple):
    names: list[list[str]]
    # Only for "from" imports. The level is the number of leading dots.
    module: list[str] | None = None
    level: int = 0


class PythonAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix == ".py"

    def read(self, source: bytes) -> list[Import]:
        tree = Parser(PYTHON).parse(source)
        statements = QueryCursor(IMPORTS).captures(tree.root_node).get("import", [])
        return [read_import(statement) for statement in statements]

    def link(self, file: str, content: list[Import], files: frozenset[str]) -> dict:
        targets = set()
        folders = import_folders(file, files)
        for statement in content:
            targets.update(find_targets(statement, file, folders, files))
        return file_graph(file, "python", targets)


def read_import(statement: Node) -> Import:
    names = [
        module_parts(name.child_by_field_name("name") or name)
        for name in statement.children_by_field_name("name")
    ]
    if statement.type == "import_statement":
        return Import(names)
    module = statement.child_by_field_name("module_name")
    if module.type != "relative_import":
        return Import(names, module_parts(module))
    dotted = module.named_children[1:]
    level = module.children[0].text.count(b".")
    return Import(names, module_parts(dotted[0]) if dotted else [], level)


def find_targets(
    statement: Import, file: str, folders: list[str], files: Set[str]
) -> Iterator[str]:
    """Yield the project files that one import statement refers to."""
    names, module, level = statement
    if module is None:
        for name in names:
            if target := resolve(folders, name, files):
                yield target
        return
    if level:
        parents = file.split("/")[:-1]
        if level > len(parents) + 1:
            return
        folders = ["".join(f"{folder}/" for folder in parents[: len(parents) + 1 - level])]

    # An imported name is either a submodule or something inside the module.
    for name in names or [[]]:
        target = resolve(folders, module + name, files) or resolve(folders, module, files)
        if target:
            yield target


def module_parts(name: Node) -> list[str]:
    return [part.strip() for part in name.text.decode(errors="replace").split(".")]


def import_folders(file: str, files: Set[str]) -> list[str]:
    """Return the folders where absolute imports of a file may start.

    Each one ends with a slash, except for the project itself, which is "".
    """
    parts = file.split("/")[:-1]
    folders = ["".join(f"{part}/" for part in parts[:end]) for end in range(len(parts), -1, -1)]
    # Folders inside a package are not import roots, the project root always is.
    folders = [folder for folder in folders if not folder or f"{folder}__init__.py" not in files]
    return folders + ["src/"]


def resolve(folders: list[str], parts: list[str], files: Set[str]) -> str | None:
    """Return the file of a module, or None if it is not in the project."""
    module = "/".join(filter(None, parts))
    endings = [f"{module}/__init__.py", f"{module}.py"] if module else ["__init__.py"]
    for folder in folders:
        for ending in endings:
            if folder + ending in files:
                return folder + ending
    return None
