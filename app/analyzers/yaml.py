"""YAML analyzer: finds project files that are mentioned by path."""

import posixpath
from collections.abc import Iterator, Set
from pathlib import Path

import yaml

from app.analyzers.base import Analyzer, file_graph
from app.analyzers.compose import is_compose_file


class YamlAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix.lower() in {".yml", ".yaml"} and not is_compose_file(path)

    def analyze(self, path: Path, root: Path, files: Set[str]) -> dict:
        source = path.read_bytes()
        file = path.relative_to(root).as_posix()
        targets = set()
        error = None
        try:
            for document in yaml.compose_all(source, yaml.SafeLoader):
                for value in values(document):
                    targets.update(find_paths(value, file, files))
        except yaml.YAMLError:
            error = "not valid YAML"

        graph = file_graph(file, "yaml", source, targets, "references")
        if error:
            graph["nodes"][0]["meta"]["error"] = error
        return graph


def values(document: yaml.Node | None) -> Iterator[str]:
    """Yield every text value of a document, but no keys."""
    waiting, seen = [document], set()
    while waiting:
        node = waiting.pop()
        # Aliases repeat the same node.
        if node is None or id(node) in seen:
            continue
        seen.add(id(node))
        if isinstance(node, yaml.MappingNode):
            waiting += [value for _, value in node.value]
        elif isinstance(node, yaml.SequenceNode):
            waiting += node.value
        else:
            yield node.value


def find_paths(value: str, file: str, files: Set[str]) -> Iterator[str]:
    # A value may be a shell command, so check each word.
    for word in value.split():
        word = word.strip("\"'`,;()")
        # A single word such as "app" is rarely meant as a file.
        if "/" not in word and "." not in word:
            continue
        for folder in (posixpath.dirname(file), ""):
            target = posixpath.normpath(posixpath.join(folder, word))
            if target in files:
                yield target
                break
