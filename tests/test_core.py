import subprocess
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


def test_javascript_imports(tmp_path):
    files = {
        "main.mjs": 'import React from "react";\nimport "./style.css";\n'
        'import { a } from "./lib";\nexport * from "./lib/b.js";\n',
        "style.css": "",
        "lib/index.js": 'const b = require("./b");\nconst fs = require("fs");\n'
        'const load = () => import("../view");\n// require("../main.mjs")\n',
        "lib/b.js": 'require("..");\nrequire(name);\nother("../view");\n',
        "view.jsx": 'import a from "./lib/";\nexport default () => <a.B />;\n',
        "index.js": 'import "../outside.js";\nimport "./missing";\n',
    }
    for name, text in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    graph = build_graph(tmp_path)
    assert {(link["from"], link["to"]) for link in graph["links"]} == {
        ("main.mjs", "style.css"),
        ("main.mjs", "lib/index.js"),
        ("main.mjs", "lib/b.js"),
        ("lib/index.js", "lib/b.js"),
        ("lib/index.js", "view.jsx"),
        ("lib/b.js", "index.js"),
        ("view.jsx", "lib/index.js"),
    }


def test_gitignored_files_are_left_out(tmp_path):
    subprocess.run(["git", "init", "-q", tmp_path], check=True)
    (tmp_path / ".gitignore").write_text("cache/\n")
    (tmp_path / "cache").mkdir()
    (tmp_path / "cache" / "data.sqlite").write_text("")
    (tmp_path / "notes.txt").write_text("")

    graph = build_graph(tmp_path)
    assert {node["id"] for node in graph["nodes"]} == {".gitignore", "notes.txt"}
