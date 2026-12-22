"""Language-independent core: scans a folder and builds the graph."""

from pathlib import Path


def build_graph(folder: Path) -> dict:
    """Return the graph of a folder as {"nodes": [...], "links": [...]}."""
    # Scan the folder and run the matching analyzers.
    return {"nodes": [], "links": []}
