"""Command line entry point: python -m codeknot <folder>"""

import argparse
import json
from pathlib import Path

from codeknot.core import build_graph


def main() -> None:
    parser = argparse.ArgumentParser(prog="codeknot")
    parser.add_argument("folder", type=Path, help="project folder to scan")
    args = parser.parse_args()

    # Call server.serve() here once it is implemented.
    print(json.dumps(build_graph(args.folder), indent=2))


if __name__ == "__main__":
    main()
