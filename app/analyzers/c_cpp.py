"""C and C++ analyzer: finds includes with Tree-sitter."""

import posixpath
from collections import defaultdict
from collections.abc import Set
from functools import lru_cache
from pathlib import Path

import tree_sitter_cpp
from tree_sitter import Language, Parser, Query, QueryCursor

from app.analyzers.base import Analyzer, closeness, file_graph

# The C++ grammar reads the includes of C files as well.
CPP = Language(tree_sitter_cpp.language())
INCLUDES = Query(
    CPP, "(preproc_include path: [(string_literal) (system_lib_string)] @path)"
)

CPP_SOURCES = {".cc", ".cpp", ".cxx", ".c++"}
CPP_HEADERS = {".hh", ".hpp", ".hxx", ".h++"}
CPP_ENDINGS = CPP_SOURCES | CPP_HEADERS | {".inl", ".ipp", ".tpp"}

# <string.h> means the system header, even if the project has its own string.h.
# The list holds the C standard headers and the common POSIX ones.
SYSTEM_HEADERS = {
    f"{name}.h"
    for name in (
        "assert complex ctype errno fenv float inttypes iso646 limits locale math "
        "setjmp signal stdalign stdarg stdatomic stdbit stdbool stdckdint stddef "
        "stdint stdio stdlib stdnoreturn string tgmath threads time uchar wchar wctype "
        "dirent dlfcn fcntl getopt glob grp libgen netdb poll pthread pwd regex sched "
        "semaphore spawn strings syslog termios unistd utime"
    ).split()
}


class CCppAnalyzer(Analyzer):
    def handles(self, path: Path) -> bool:
        return path.suffix in CPP_ENDINGS | {".c", ".h"}

    def analyze(self, path: Path, root: Path, files: Set[str]) -> dict:
        source = path.read_bytes()
        file = path.relative_to(root).as_posix()
        tree = Parser(CPP).parse(source)
        found = QueryCursor(INCLUDES).captures(tree.root_node).get("path", [])

        project = frozenset(files)
        targets = set()
        for node in found:
            if target := resolve(node.text.decode(errors="replace"), file, project):
                targets.add(target)

        # Both languages use .h, so headers follow the rest of the project.
        is_cpp = path.suffix in CPP_ENDINGS
        if path.suffix == ".h":
            is_cpp = is_mostly_cpp(project)
        language = "c++" if is_cpp else "c"
        graph = file_graph(file, language, source, targets, "include")

        # A source file that includes the header of the same name implements it.
        if path.suffix in CPP_SOURCES | {".c"}:
            for target in sorted(targets):
                header = Path(target)
                if header.stem == path.stem and header.suffix in CPP_HEADERS | {".h"}:
                    graph["links"].append(
                        {"from": target, "to": file, "type": "implemented_by"}
                    )
        return graph


def resolve(include: str, file: str, files: frozenset[str]) -> str | None:
    """Return the included file, or None if it is not in the project."""
    name = posixpath.normpath(include[1:-1])
    if include.startswith('"'):
        neighbour = posixpath.normpath(posixpath.join(posixpath.dirname(file), name))
        if neighbour in files:
            return neighbour
    elif name in SYSTEM_HEADERS:
        return None

    # The compiler's include folders are unknown, so prefer the closest match.
    matches = [
        candidate
        for candidate in files_by_name(files).get(posixpath.basename(name), [])
        if f"/{candidate}".endswith(f"/{name}")
    ]
    return max(matches, key=lambda m: (closeness(m, file), -len(m)), default=None)


@lru_cache(maxsize=1)
def files_by_name(files: frozenset[str]) -> dict[str, list[str]]:
    names = defaultdict(list)
    for file in sorted(files):
        names[posixpath.basename(file)].append(file)
    return dict(names)


@lru_cache(maxsize=1)
def is_mostly_cpp(files: frozenset[str]) -> bool:
    endings = [posixpath.splitext(file)[1] for file in files]
    return sum(ending in CPP_ENDINGS for ending in endings) > endings.count(".c")
