"""Java analyzer: finds imports and classes of the same package with Tree-sitter."""

import os
from collections import defaultdict
from collections.abc import Set
from functools import lru_cache
from pathlib import Path

import tree_sitter_java
from tree_sitter import Language, Parser, Query, QueryCursor

from app.analyzers.base import Analyzer, file_graph

JAVA = Language(tree_sitter_java.language())
NAMES = Query(
    JAVA,
    """
    (package_declaration [(identifier) (scoped_identifier)] @package)
    (import_declaration) @import
    [(identifier) (type_identifier)] @used
    (class_declaration name: (identifier) @declared)
    (interface_declaration name: (identifier) @declared)
    (enum_declaration name: (identifier) @declared)
    (record_declaration name: (identifier) @declared)
    (annotation_type_declaration name: (identifier) @declared)
    """,
)


class JavaAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix == ".java"

    def analyze(self, path: Path, root: Path, files: Set[str]) -> dict:
        source = path.read_bytes()
        file = path.relative_to(root).as_posix()
        tree = Parser(JAVA).parse(source)
        found = QueryCursor(NAMES).captures(tree.root_node)
        classes = java_files(frozenset(files))

        targets = set()
        known = {text(node) for node in found.get("declared", [])}
        packages = [text(node).split(".") for node in found.get("package", [])]
        packages = packages or [file.split("/")[:-1]]
        for statement in found.get("import", []):
            children = statement.named_children
            name = next(text(c) for c in children if c.type.endswith("identifier"))
            parts = name.split(".")
            target = resolve_import(parts, file, classes)
            if target:
                targets.add(target)
            if children[-1].type != "asterisk":
                known.add(parts[-1])
            elif not target:
                packages.append(parts)

        # Classes of the same package or a wildcard import are used by name only.
        for name in {text(node) for node in found.get("used", [])} - known:
            for package in packages:
                if target := find_class(package, name, file, classes):
                    targets.add(target)
                    break
        return file_graph(file, "java", source, targets)


def text(node) -> str:
    return "".join(node.text.decode(errors="replace").split())


@lru_cache(maxsize=1)
def java_files(files: frozenset[str]) -> dict[str, list[str]]:
    """Return the Java files of the project, grouped by class name."""
    classes = defaultdict(list)
    for file in sorted(files):
        if file.endswith(".java"):
            classes[Path(file).stem].append(file)
    return dict(classes)


def resolve_import(
    parts: list[str], file: str, classes: dict[str, list[str]]
) -> str | None:
    # The last parts may name a nested class or a static member.
    for end in range(len(parts), 1, -1):
        if target := find_class(parts[: end - 1], parts[end - 1], file, classes):
            return target
    return None


def find_class(
    package: list[str], name: str, file: str, classes: dict[str, list[str]]
) -> str | None:
    """Return the file of a class, or None if it is not in the project."""
    matches = [
        candidate
        for candidate in classes.get(name, [])
        if candidate.split("/")[:-1][-len(package) :] == package
    ]
    # Modules may contain the same class, so prefer the closest one.
    return max(matches, key=lambda match: closeness(match, file), default=None)


def closeness(first: str, second: str) -> int:
    return len(os.path.commonprefix([first.split("/"), second.split("/")]))
