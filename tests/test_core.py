from pathlib import Path

from app.core import build_graph

SAMPLE = Path(__file__).parent.parent / "examples" / "sample_python"


def test_graph_has_nodes_and_links():
    graph = build_graph(SAMPLE)
    assert set(graph) == {"nodes", "links"}
