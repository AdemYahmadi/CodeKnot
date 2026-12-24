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
python -m app examples/sample_python   # opens the graph in your browser
python -m pytest
```

Pass any other project folder to see its graph. Use `--port` if port 8000 is
taken. Stop with Ctrl+C.

Reload the page to read the files again.

Unchanged files are not analyzed again while CodeKnot runs. The browser remembers
the layout of graphs with 1000 or more files and links.

In a git repository, open Compare on the left and choose two branches or commits
to see what changed. History goes through all commits with a timeline, the arrow
keys or Play (space bar). The timeline has one bar per commit: the more files
changed, the higher the bar. Green means added files, red means removed files.
Point at a bar to see the commit. Changes between commits are animated. A merged
branch is one step. The project itself is not touched.

Renamed and moved files are found like git does it, by their similar content.
If a file was renamed without git, run `git add` first.

File icons come from [material-icon-theme](https://github.com/material-extensions/vscode-material-icon-theme)
(MIT) and are part of this repository, in `app/web/vendor/material-icon-theme`.

## Roadmap

- [x] 1. Python analyzer and clickable graph
- [x] 2. JavaScript, Java, C and C++
- [x] 3. YAML, Dockerfile and Docker Compose
- [x] 4. Folder grouping, search and focus on one file
- [x] Redesign of the web page
- [x] 5. Compare two branches or commits
- [x] 6. History slider
- [ ] 7. Desktop app
- [ ] 8. More languages and file types

## Next step

Step 7: desktop app that shows the page in its own window.

## Later

- Folder lines in Compare and History are dashed red even if only some of their
  links were removed. Make them solid red while some links remain, and dashed red
  only when all are gone. Update the legend to match.
