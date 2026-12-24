"""Local web server for the web page and its data."""

import json
import sys
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock, Thread
from urllib.parse import parse_qsl, urlsplit

from app.compare import check_repository, compare_graphs, list_versions
from app.core import build_graph
from app.history import commit_graph, link_changes, list_history

HOST = "127.0.0.1"
WEB_DIR = Path(__file__).parent / "web"


def code_time() -> float:
    return max(path.stat().st_mtime for path in Path(__file__).parent.rglob("*.py"))


CODE_TIME = code_time()


def create_server(folder: Path, port: int) -> ThreadingHTTPServer:
    """Return a server for WEB_DIR and the data of a project folder.

    /graph.json is the current graph, a comparison with ?old=...&new=... or the
    changes of one commit with ?commit=...
    /history.json lists the commits from the oldest to the newest.
    /links.json?commits=...,... tells which commits added or removed links.
    /versions.json?search=...&skip=... lists the versions that can be compared.
    """
    project = folder.resolve().name or str(folder.resolve())
    # Building a graph uses all of one processor, so do one at a time.
    lock = Lock()

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args):
            super().__init__(*args, directory=WEB_DIR)

        def do_GET(self):
            url = urlsplit(self.path)
            query = dict(parse_qsl(url.query))
            try:
                # The page is always the newest one and would not fit to old code.
                if url.path.endswith(".json") and code_time() != CODE_TIME:
                    raise ValueError("CodeKnot was updated. Stop it with Ctrl+C and start it again.")
                if url.path in ("/versions.json", "/history.json") or "old" in query or "commit" in query:
                    check_repository(folder)
                if url.path == "/graph.json":
                    with lock:
                        if "old" in query:
                            graph = compare_graphs(folder, query["old"], query.get("new"))
                        elif "commit" in query:
                            graph = commit_graph(folder, query["commit"])
                        else:
                            graph = build_graph(folder)
                    self.send_json({"project": project, **graph})
                elif url.path == "/history.json":
                    self.send_json(list_history(folder))
                elif url.path == "/links.json":
                    with lock:
                        commits = query.get("commits", "").split(",")
                        self.send_json({commit: link_changes(folder, commit) for commit in commits})
                elif url.path == "/versions.json":
                    skip = int(query.get("skip", 0))
                    self.send_json(list_versions(folder, query.get("search", ""), skip))
                else:
                    super().do_GET()
            except ValueError as error:
                self.send_json({"error": str(error)}, 400)

        def send_json(self, data: dict, status: int = 200):
            content = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer((HOST, port), Handler)


def serve(folder: Path, port: int = 8000) -> None:
    """Open the graph in the browser and serve it until Ctrl+C."""
    with create_server(folder, port) as server:
        url = f"http://{HOST}:{server.server_port}"
        print(f"CodeKnot is running at {url} (Ctrl+C to stop)", flush=True)
        webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print()


def serve_desktop(folder: Path) -> None:
    """Serve the desktop app on a free port, which is printed, until it closes stdin."""
    with create_server(folder, 0) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        print(server.server_port, flush=True)
        # Also ends if the desktop app crashes, so that no server is left behind.
        sys.stdin.read()
