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


def test_java_dependencies(tmp_path):
    files = {
        "src/main/java/org/shop/App.java": "package org.shop;\n"
        "import java.util.List;\nimport org.shop.model.Item;\n"
        "import static org.shop.util.Text.trim;\nimport org.shop.wild.*;\n"
        "class App { List<Item> items; Helper h = Helper.of(); Card c; }\n",
        "src/main/java/org/shop/Helper.java": "package org.shop;\n"
        "// App\nclass Helper { class Card {} Card c; }\n",
        "src/main/java/org/shop/List.java": "package org.shop;\nclass List {}\n",
        "src/main/java/org/shop/Card.java": "package org.shop;\n"
        "import org.shop.model.Item.Part;\nclass Card {}\n",
        "src/main/java/org/shop/model/Item.java": "package org.shop.model;\n"
        "public class Item { public static class Part {} }\n",
        "src/main/java/org/shop/util/Text.java": "package org.shop.util;\n"
        "public class Text {}\n",
        "src/main/java/org/shop/wild/Used.java": "package org.shop.wild;\n",
        "src/test/java/org/shop/AppTest.java": "package org.shop;\n"
        "import org.shop.wild.*;\nclass AppTest { App app; Used used; }\n",
    }
    for name, text in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    links = build_graph(tmp_path)["links"]
    short = {(Path(link["from"]).stem, Path(link["to"]).stem) for link in links}
    assert short == {
        ("App", "Item"),
        ("App", "Text"),
        ("App", "Helper"),
        ("App", "Card"),
        ("Card", "Item"),
        ("AppTest", "App"),
        ("AppTest", "Used"),
    }


def test_c_and_cpp_includes(tmp_path):
    files = {
        "src/main.c": '#include <stdio.h>\n#include <string.h>\n'
        '#include "util.h"\n#include <lib/api.h>\n#ifdef X\n'
        '#include "../data/table.inc"\n#endif\n// #include "string.h"\n',
        "src/util.h": '#pragma once\n#include "missing.h"\n#include CONFIG\n',
        "src/util.c": '#include "util.h"\n#include "string.h"\n',
        "src/string.h": "",
        "old/util.h": "",
        "data/table.inc": "",
        "include/lib/api.h": 'extern "C" {\n#include "types.hpp"\n}\n',
        "include/lib/types.hpp": "",
        "tests/test.cpp": '#include "lib/api.h"\nclass T {};\n',
    }
    for name, text in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    graph = build_graph(tmp_path)
    assert {tuple(link.values()) for link in graph["links"]} == {
        ("src/main.c", "src/util.h", "include"),
        ("src/util.c", "src/util.h", "include"),
        ("src/util.c", "src/string.h", "include"),
        ("src/util.h", "src/util.c", "implemented_by"),
        ("src/main.c", "include/lib/api.h", "include"),
        ("src/main.c", "data/table.inc", "include"),
        ("include/lib/api.h", "include/lib/types.hpp", "include"),
        ("tests/test.cpp", "include/lib/api.h", "include"),
    }
