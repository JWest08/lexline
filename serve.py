#!/usr/bin/env python3
"""Tiny static dev server with caching disabled.

Plain `python3 -m http.server` lets the browser (and the Claude desktop Browser
pane) cache ES modules aggressively, so edits often don't show up on reload.
This sends no-store headers so every request fetches the current file.

Usage: python3 serve.py [port]   (default port 8123)
"""
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8123


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


if __name__ == "__main__":
    ThreadingHTTPServer.allow_reuse_address = True
    with ThreadingHTTPServer(("", PORT), NoCacheHandler) as httpd:
        print(f"Lexline dev server (no-cache) on http://localhost:{PORT}")
        httpd.serve_forever()
