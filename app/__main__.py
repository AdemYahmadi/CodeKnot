"""Command line entry point: python -m app <folder>"""

import argparse
from pathlib import Path

from app.server import serve, serve_desktop


def main() -> None:
    parser = argparse.ArgumentParser(prog="codeknot")
    parser.add_argument("folder", type=Path, help="project folder to scan")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--desktop", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not args.folder.is_dir():
        parser.error(f"not a folder: {args.folder}")

    if args.desktop:
        serve_desktop(args.folder)
        return
    try:
        serve(args.folder, args.port)
    except OSError as error:
        parser.error(f"cannot use port {args.port}, try --port: {error}")


if __name__ == "__main__":
    main()
