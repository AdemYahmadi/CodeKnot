<p align="center">
  <img src="docs/logo.png" width="100" alt="CodeKnot logo">
</p>

<h1 align="center">CodeKnot</h1>

CodeKnot shows the files of a project and their dependencies as an interactive graph, so you can see how the code fits together and what a change may affect. Projects are analyzed on your computer and are not uploaded.

![CodeKnot plays through the commits of an example project](docs/history.gif)

## Download

[Download the latest version](https://github.com/AdemYahmadi/CodeKnot/releases/latest) for Macs with Apple Silicon (M1 or newer) and macOS 13 or newer. Python and all libraries are included.

1. Open the downloaded `.dmg` and drag CodeKnot onto the Applications folder.
2. Open CodeKnot from Applications. macOS blocks the first start, because the app is not signed with an Apple developer account and not notarized by Apple.
3. Close the message, then open System Settings > Privacy & Security.
4. Scroll down to Security, click **Open Anyway** and confirm. This is only needed once.

Compare and History need git, and a project that is a git repository. The graph works without git.

## Features

### Graph

Each file is a node and each dependency is an arrow. Select a file to see what it depends on, what uses it, and what a change to it may affect.

![A selected file with the files it depends on and the files that use it](docs/graph.png)

### Compare

Choose two branches or commits to see which files were added, changed, removed or renamed, and which links were added or removed.

![Two branches compared, with the changed files and links in color](docs/compare.png)

### History

Go through the commits of a project with a timeline, or play them one after the other.

![One commit in the timeline, with the files and links it changed](docs/history.png)

## Supported languages and files

Python, JavaScript, Java, C, C++, YAML, Dockerfile, Docker Compose

## Run from source

This opens the graph in your browser. It needs Python 3.11 or newer.

```sh
git clone https://github.com/AdemYahmadi/CodeKnot.git
cd CodeKnot
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m app examples/sample_python
```

Pass the path of any other project folder to see its graph. Stop with Ctrl+C.

To run the tests:

```sh
python -m pytest
```

## Build the app

This also needs Node.js 22.12 or newer. Start with the steps above, then:

```sh
cd desktop
npm install
npm start          # starts the app without packaging it
npm run dist       # builds the .app and the .dmg in desktop/dist
```

## Planned

- Support for more programming languages.
- A Linux version of the desktop app.

## License

[MIT License](LICENSE). The bundled icons, font and libraries have their own licenses, which are included in the repository or in the app.
