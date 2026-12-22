from pathlib import Path

from app.core import build_graph

SAMPLE = Path(__file__).parent.parent / "examples" / "sample_python"


def test_sample_project():
    graph = build_graph(SAMPLE)
    assert {node["id"] for node in graph["nodes"]} == {
        "main.py",
        "utils.py",
        "shop/__init__.py",
        "shop/cart.py",
        "shop/models.py",
    }
    assert {(link["from"], link["to"]) for link in graph["links"]} == {
        ("main.py", "shop/cart.py"),
        ("main.py", "shop/models.py"),
        ("main.py", "utils.py"),
        ("shop/cart.py", "shop/models.py"),
    }


def test_import_styles(tmp_path):
    files = {
        "pkg/__init__.py": "",
        "pkg/json.py": "",
        "pkg/a.py": "import json\nfrom . import b as other\n",
        "pkg/b.py": "def f():\n    import pkg.sub.c as c\n",
        "pkg/sub/__init__.py": "VALUE = 1\n",
        "pkg/sub/c.py": "from .. import a, json\nfrom ....outside import x\n",
        "run.py": "from pkg.sub import (c, VALUE)\nfrom pkg.a import *\n",
        "notes.txt": "import pkg",
        ".venv/lib.py": "",
    }
    for name, text in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    graph = build_graph(tmp_path)
    assert {node["id"] for node in graph["nodes"]} == set(files) - {".venv/lib.py"}
    assert {(link["from"], link["to"]) for link in graph["links"]} == {
        ("pkg/a.py", "pkg/b.py"),
        ("pkg/b.py", "pkg/sub/c.py"),
        ("pkg/sub/c.py", "pkg/a.py"),
        ("pkg/sub/c.py", "pkg/json.py"),
        ("run.py", "pkg/sub/c.py"),
        ("run.py", "pkg/sub/__init__.py"),
        ("run.py", "pkg/a.py"),
    }
