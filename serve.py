"""Run the word search tool locally. Standard-library Python only; Ctrl+C stops it."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from pathlib import Path
import argparse


class Handler(SimpleHTTPRequestHandler):
    """Static file handler that disables caching so edits show on reload."""

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=8135)
args = parser.parse_args()
root = Path(__file__).resolve().parent / 'dist'
server = ThreadingHTTPServer(('127.0.0.1', args.port), partial(Handler, directory=str(root)))
print(f'Word search tool: http://127.0.0.1:{args.port}/', flush=True)
print('Keep this terminal open. Press Ctrl+C to stop.', flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
