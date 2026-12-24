"""Docker Compose analyzer: finds services and what they use."""

import posixpath
import re
from collections.abc import Iterator, Set
from pathlib import Path

import yaml

from app.analyzers.base import Analyzer, file_graph
from app.analyzers.dockerfile import expand, image_node

FILE_NAME = re.compile(r"(docker-)?(compose|stack)([.-].+)?\.ya?ml")


class ComposeLoader(yaml.SafeLoader):
    """Loads plain data and ignores tags such as !reset."""


def ignore_tag(loader: ComposeLoader, tag: str, node: yaml.Node):
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node, deep=True)
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node, deep=True)
    return loader.construct_scalar(node)


ComposeLoader.add_multi_constructor("!", ignore_tag)


class ComposeAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return is_compose_file(path)

    def read(self, source: bytes) -> dict | None:
        """Return the services, or None if the file is not valid."""
        try:
            data = yaml.load(source, ComposeLoader)
        except (yaml.YAMLError, ValueError):
            return None
        return as_dict(as_dict(data).get("services"))

    def link(self, file: str, content: dict | None, files: frozenset[str]) -> dict:
        graph = file_graph(file, "docker compose", set())
        if content is None:
            graph["nodes"][0]["meta"]["error"] = "not valid YAML"
            return graph

        services = content
        for name, service in services.items():
            service_id = f"service:{file}:{name}"
            graph["nodes"].append(
                {
                    "id": service_id,
                    "kind": "service",
                    "language": None,
                    "meta": {"name": str(name), "file": file},
                }
            )
            add_link(graph, file, service_id, "defines")
            add_service_links(graph, service_id, as_dict(service), services, file, files)
        return graph


def is_compose_file(path: Path) -> bool:
    return FILE_NAME.fullmatch(path.name.lower()) is not None


def add_service_links(
    graph: dict, service_id: str, service: dict, services: dict, file: str, files: Set[str]
) -> None:
    user = service_id
    if image := service.get("image"):
        node = image_node(expand(str(image), {}))
        graph["nodes"].append(node)
        add_link(graph, service_id, node["id"], "uses_image")
        # With both "image" and "build", the image is the result of the build.
        user = node["id"]
    if dockerfile := find_dockerfile(service.get("build"), file, files):
        add_link(graph, user, dockerfile, "built_from")

    for name in as_list(service.get("depends_on")):
        if name in services:
            add_link(graph, service_id, f"service:{file}:{name}", "depends_on")

    for entry in as_list(service.get("env_file")):
        path = entry.get("path") if isinstance(entry, dict) else entry
        if target := find_file(path, file, files):
            add_link(graph, service_id, target, "env_file")

    for path in mounted_paths(service.get("volumes")):
        if target := find_file(path, file, files):
            add_link(graph, service_id, target, "mounts")

    extends = service.get("extends")
    if isinstance(extends, dict) and extends.get("file"):
        if target := find_file(extends["file"], file, files):
            add_link(graph, service_id, target, "extends")
    else:
        name = extends.get("service") if isinstance(extends, dict) else extends
        if name in services:
            add_link(graph, service_id, f"service:{file}:{name}", "extends")


def find_dockerfile(build, file: str, files: Set[str]) -> str | None:
    if not build:
        return None
    options = build if isinstance(build, dict) else {"context": build}
    if "dockerfile_inline" in options:
        return None
    context = str(options.get("context") or ".")
    dockerfile = str(options.get("dockerfile") or "Dockerfile")
    return find_file(posixpath.join(context, dockerfile), file, files)


def mounted_paths(volumes) -> Iterator[str]:
    for volume in as_list(volumes):
        if isinstance(volume, dict):
            if volume.get("type") == "bind":
                yield volume.get("source")
        else:
            path = expand(str(volume), {}).split(":")[0]
            # Other names are volumes managed by Docker.
            if path.startswith("."):
                yield path


def find_file(path, file: str, files: Set[str]) -> str | None:
    """Return the project file that a path in the Compose file refers to."""
    path = expand(str(path), {})
    target = posixpath.normpath(posixpath.join(posixpath.dirname(file), path))
    return target if target in files else None


def add_link(graph: dict, source: str, target: str, link_type: str) -> None:
    graph["links"].append({"from": source, "to": target, "type": link_type})


def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def as_list(value) -> list:
    """Compose allows a single value, a list or a mapping in many places."""
    if value is None:
        return []
    return list(value) if isinstance(value, (list, dict)) else [value]
