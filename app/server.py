"""Local web server for the web page and the graph JSON."""

import json
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
WEB_DIR = Path(__file__).parent / "web"


def create_server(graph: dict, port: int) -> ThreadingHTTPServer:
    """Return a server for WEB_DIR and the graph at /graph.json."""
    graph_json = json.dumps(graph).encode()

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args):
            super().__init__(*args, directory=WEB_DIR)

        def do_GET(self):
            if self.path != "/graph.json":
                super().do_GET()
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(graph_json)))
            self.end_headers()
            self.wfile.write(graph_json)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer((HOST, port), Handler)


def serve(graph: dict, port: int = 8000) -> None:
    """Open the graph in the browser and serve it until Ctrl+C."""
    with create_server(graph, port) as server:
        url = f"http://{HOST}:{server.server_port}"
        print(f"CodeKnot is running at {url} (Ctrl+C to stop)", flush=True)
        webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print()
