"""Run the word search tool locally. Standard-library Python only; Ctrl+C stops it.

Besides serving dist/, it lets the page save a layout back into
dist/embedded/<id>.json (the "Save to embedded" button).
"""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from pathlib import Path
from urllib.parse import urlparse
import argparse
import json
import re

ROOT = Path(__file__).resolve().parent / 'dist'
EMBEDDED_DIR = ROOT / 'embedded'
EMBEDDED_PATH = re.compile(r'^/api/embedded/([a-z0-9-]{1,40})$')
MAX_BODY = 5 * 1024 * 1024
LOCAL_HOSTS = {'127.0.0.1', 'localhost'}


class Handler(SimpleHTTPRequestHandler):
    """Static files without caching, plus the embedded-puzzle save endpoint."""

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def send_json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urlparse(self.path).path == '/api/status':
            self.send_json(200, {'embeddedWritable': True})
        else:
            super().do_GET()

    def do_PUT(self):
        match = EMBEDDED_PATH.match(urlparse(self.path).path)
        if not match:
            return self.send_json(404, {'error': 'not found'})
        # Only this tool's own page may write: refuse requests from other sites.
        origin = self.headers.get('Origin')
        if origin and urlparse(origin).hostname not in LOCAL_HOSTS:
            return self.send_json(403, {'error': 'forbidden'})
        if self.headers.get('Content-Type', '').split(';')[0].strip() != 'application/json':
            return self.send_json(415, {'error': 'expected application/json'})
        target = EMBEDDED_DIR / f'{match.group(1)}.json'
        if not target.is_file():
            return self.send_json(404, {'error': 'unknown embedded puzzle'})
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0 or length > MAX_BODY:
            return self.send_json(413, {'error': 'bad size'})
        try:
            layout = json.loads(self.rfile.read(length))
            if not isinstance(layout, dict) or not isinstance(layout.get('words'), str):
                raise ValueError
        except ValueError:
            return self.send_json(400, {'error': 'not a layout'})
        target.write_text(json.dumps(layout, indent=2) + '\n', encoding='utf-8')
        self.send_json(200, {'saved': target.name})


parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=8135)
args = parser.parse_args()
server = ThreadingHTTPServer(('127.0.0.1', args.port), partial(Handler, directory=str(ROOT)))
print(f'Word search tool: http://127.0.0.1:{args.port}/', flush=True)
print('Keep this terminal open. Press Ctrl+C to stop.', flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
