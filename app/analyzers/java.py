"""Java analyzer: finds imports and classes of the same package with Tree-sitter."""

from collections import defaultdict
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple

import tree_sitter_java
from tree_sitter import Language, Parser, Query, QueryCursor

from app.analyzers.base import Analyzer, closeness, file_graph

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


class JavaNames(NamedTuple):
    packages: list[list[str]]
    # Each one with whether it ends with a wildcard.
    imports: list[tuple[list[str], bool]]
    declared: set[str]
    used: set[str]


class JavaAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix == ".java"

    def read(self, source: bytes) -> JavaNames:
        tree = Parser(JAVA).parse(source)
        found = QueryCursor(NAMES).captures(tree.root_node)
        imports = []
        for statement in found.get("import", []):
            children = statement.named_children
            name = next(text(c) for c in children if c.type.endswith("identifier"))
            imports.append((name.split("."), children[-1].type == "asterisk"))
        return JavaNames(
            packages=[text(node).split(".") for node in found.get("package", [])],
            imports=imports,
            declared={text(node) for node in found.get("declared", [])},
            used={text(node) for node in found.get("used", [])},
        )

    def link(self, file: str, content: JavaNames, files: frozenset[str]) -> dict:
        classes = java_files(files)
        targets = set()
        known = set(content.declared)
        packages = content.packages or [file.split("/")[:-1]]
        for parts, is_wildcard in content.imports:
            target = resolve_import(parts, file, classes)
            if target:
                targets.add(target)
            if not is_wildcard:
                known.add(parts[-1])
            elif not target:
                packages = [*packages, parts]

        # Classes of the same package or a wildcard import are used by name only.
        for name in content.used - known:
            for package in packages:
                if target := find_class(package, name, file, classes):
                    targets.add(target)
                    break
        return file_graph(file, "java", targets)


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
