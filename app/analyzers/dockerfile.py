"""Dockerfile analyzer: finds base images and copied files."""

import io
import json
import posixpath
import re
import shlex
from collections.abc import Set
from fnmatch import fnmatchcase
from pathlib import Path

from dockerfile_parse import DockerfileParser

from app.analyzers.base import Analyzer, file_graph

VARIABLE = re.compile(r"\$(?:(\w+)|\{(\w+)(?::?-([^}]*))?\})")


class DockerfileAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        name = path.name.lower()
        return (
            name in {"dockerfile", "containerfile"}
            or name.endswith(".dockerfile")
            or (name.startswith("dockerfile.") and name != "dockerfile.dockerignore")
        )

    def read(self, source: bytes) -> tuple[set[str], set[str]]:
        return read_dockerfile(source)

    def link(self, file: str, content: tuple[set[str], set[str]], files: frozenset[str]) -> dict:
        images, copied = content
        targets = set()
        for pattern in copied:
            targets.update(find_copied(pattern, file, files))
        graph = file_graph(file, "dockerfile", targets, "copies")
        for name in sorted(images):
            image = image_node(name)
            graph["nodes"].append(image)
            graph["links"].append(
                {"from": file, "to": image["id"], "type": "uses_image"}
            )
        return graph


def read_dockerfile(source: bytes) -> tuple[set[str], set[str]]:
    """Return the images and the copied paths of a Dockerfile."""
    images, copied, stages, variables = set(), set(), set(), {}
    for line in DockerfileParser(fileobj=io.BytesIO(source)).structure:
        instruction = line["instruction"].upper()
        if instruction not in {"ARG", "FROM", "COPY", "ADD"}:
            continue
        words = split_words(line["value"])
        options = [word for word in words if word.startswith("--")]
        words = [expand(word, variables) for word in words if word not in options]

        if instruction == "ARG":
            for word in words:
                name, separator, value = word.partition("=")
                if separator:
                    variables[name] = value
        elif instruction == "FROM" and words:
            if words[0].lower() not in stages | {"scratch"}:
                images.add(words[0])
            if len(words) == 3:
                stages.add(words[2].lower())
        elif instruction in {"COPY", "ADD"}:
            origin = next((o[7:] for o in options if o.startswith("--from=")), None)
            if origin is None:
                copied.update(words[:-1])
            elif not origin.isdigit() and origin.lower() not in stages:
                images.add(expand(origin, variables))
    return images, copied


def split_words(value: str) -> list[str]:
    if value.startswith("["):
        try:
            return [str(word) for word in json.loads(value)]
        except ValueError:
            pass
    try:
        return shlex.split(value)
    except ValueError:
        return value.split()


def expand(text: str, variables: dict[str, str]) -> str:
    """Fill in variables. Unknown ones without a default stay as they are."""

    def replace(match: re.Match) -> str:
        value = variables.get(match[1] or match[2], match[3])
        return match[0] if value is None else value

    return VARIABLE.sub(replace, text)


def find_copied(pattern: str, file: str, files: Set[str]) -> list[str]:
    """Return the project files that a COPY source refers to."""
    # The build folder is unknown: try the Dockerfile's folder, then its parents.
    folder = posixpath.dirname(file)
    while True:
        path = posixpath.normpath(posixpath.join(folder, pattern.lstrip("/")))
        if path in files:
            return [path]
        if any(character in pattern for character in "*?["):
            matches = [
                candidate
                for candidate in files
                if candidate.count("/") == path.count("/")
                and fnmatchcase(candidate, path)
            ]
            if matches:
                return matches
        if not folder:
            return []
        folder = posixpath.dirname(folder)


def image_node(name: str) -> dict:
    """Return the node of a container image."""
    name = name.removesuffix(":latest")
    return {
        "id": f"image:{name}",
        "kind": "image",
        "language": None,
        "meta": {"name": name},
    }
