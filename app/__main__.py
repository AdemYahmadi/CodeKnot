"""Command line entry point: python -m app <folder>"""

import argparse
from pathlib import Path

from app.core import build_graph
from app.server import serve


def main() -> None:
    parser = argparse.ArgumentParser(prog="codeknot")
    parser.add_argument("folder", type=Path, help="project folder to scan")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if not args.folder.is_dir():
        parser.error(f"not a folder: {args.folder}")

    graph = build_graph(args.folder)
    print(f"{len(graph['nodes'])} nodes, {len(graph['links'])} links")
    try:
        serve(graph, args.port)
    except OSError as error:
        parser.error(f"cannot use port {args.port}, try --port: {error}")


if __name__ == "__main__":
    main()
