# CodeKnot

CodeKnot is a local, open source tool that shows a project as an interactive
graph. Each file or resource is a node and each dependency is an arrow.
Everything runs on your machine, on macOS and Linux.

## Setup

Requires Python 3.10 or newer.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Run

```sh
python -m app examples/sample_python   # prints an empty graph for now
python -m pytest
```

## Roadmap

- [ ] 1. Python analyzer and clickable graph (structure and stubs are done)
- [ ] 2. JavaScript, Java, C and C++
- [ ] 3. YAML, Dockerfile and Docker Compose
- [ ] 4. Folder grouping, search and focus on one file
- [ ] 5. Compare two branches or commits
- [ ] 6. History slider
- [ ] 7. Desktop app
- [ ] 8. More languages and file types

## Next step

Finish step 1: scan the folder, find Python imports with Tree-sitter, serve
the page locally and draw the graph.
