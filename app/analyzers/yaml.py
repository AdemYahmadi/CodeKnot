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

    def read(self, source: bytes) -> tuple[set[str], str | None]:
        """Return the words that may be paths, and what is wrong with the file."""
        words = set()
        try:
            for document in yaml.compose_all(source, yaml.SafeLoader):
                for value in values(document):
                    words.update(possible_paths(value))
        except yaml.YAMLError:
            return words, "not valid YAML"
        return words, None

    def link(self, file: str, content: tuple[set[str], str | None], files: frozenset[str]) -> dict:
        words, error = content
        targets = {find_path(word, file, files) for word in words} - {None}
        graph = file_graph(file, "yaml", targets, "references")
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


def possible_paths(value: str) -> Iterator[str]:
    # A value may be a shell command, so check each word.
    for word in value.split():
        word = word.strip("\"'`,;()")
        # A single word such as "app" is rarely meant as a file.
        if "/" in word or "." in word:
            yield word


def find_path(word: str, file: str, files: Set[str]) -> str | None:
    for folder in (posixpath.dirname(file), ""):
        target = posixpath.normpath(posixpath.join(folder, word))
        if target in files:
            return target
    return None
