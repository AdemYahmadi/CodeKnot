"""Python analyzer: finds imports with Tree-sitter."""

from collections.abc import Iterator, Set
from pathlib import Path, PurePosixPath

import tree_sitter_python
from tree_sitter import Language, Node, Parser, Query, QueryCursor

from app.analyzers.base import Analyzer

PYTHON = Language(tree_sitter_python.language())
IMPORTS = Query(PYTHON, "[(import_statement) (import_from_statement)] @import")


class PythonAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix == ".py"

    def analyze(self, path: Path, root: Path, files: Set[str]) -> dict:
        source = path.read_bytes()
        file = path.relative_to(root).as_posix()
        tree = Parser(PYTHON).parse(source)
        statements = QueryCursor(IMPORTS).captures(tree.root_node).get("import", [])

        targets = set()
        for statement in statements:
            targets.update(find_targets(statement, file, files))
        targets.discard(file)

        node = {
            "id": file,
            "kind": "file",
            "language": "python",
            "meta": {"lines": len(source.splitlines())},
        }
        links = [
            {"from": file, "to": target, "type": "import"}
            for target in sorted(targets)
        ]
        return {"nodes": [node], "links": links}


def find_targets(statement: Node, file: str, files: Set[str]) -> Iterator[str]:
    """Yield the project files that one import statement refers to."""
    names = [
        module_parts(name.child_by_field_name("name") or name)
        for name in statement.children_by_field_name("name")
    ]

    if statement.type == "import_statement":
        folders = import_folders(file, files)
        for name in names:
            if target := resolve(folders, name, files):
                yield target
        return

    module = statement.child_by_field_name("module_name")
    if module.type == "relative_import":
        level = module.children[0].text.count(b".")
        parents = PurePosixPath(file).parents
        if level > len(parents):
            return
        folders = [parents[level - 1]]
        dotted = module.named_children[1:]
        parts = module_parts(dotted[0]) if dotted else []
    else:
        folders = import_folders(file, files)
        parts = module_parts(module)

    # An imported name is either a submodule or something inside the module.
    for name in names or [[]]:
        target = resolve(folders, parts + name, files) or resolve(folders, parts, files)
        if target:
            yield target


def module_parts(name: Node) -> list[str]:
    return [part.strip() for part in name.text.decode(errors="replace").split(".")]


def import_folders(file: str, files: Set[str]) -> list[PurePosixPath]:
    """Return the folders where absolute imports of a file may start."""
    # Folders inside a package are not import roots, the project root always is.
    folders = [
        folder
        for folder in PurePosixPath(file).parents
        if folder.name == "" or str(folder / "__init__.py") not in files
    ]
    return folders + [PurePosixPath("src")]


def resolve(
    folders: list[PurePosixPath], parts: list[str], files: Set[str]
) -> str | None:
    """Return the file of a module, or None if it is not in the project."""
    for folder in folders:
        module = folder.joinpath(*parts)
        candidates = [str(module / "__init__.py")]
        if parts:
            candidates.append(f"{module}.py")
        for candidate in candidates:
            if candidate in files:
                return candidate
    return None
