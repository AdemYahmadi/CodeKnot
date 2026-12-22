"""Local web server for the web page and the graph JSON."""

from pathlib import Path

HOST = "127.0.0.1"
WEB_DIR = Path(__file__).parent / "web"


def serve(graph: dict, port: int = 8000) -> None:
    """Serve WEB_DIR and the graph at /graph.json."""
    raise NotImplementedError
