"""Local calendar host. Only public app assets and filtered shift data are served."""
import json
import os
import re
import sys
import webbrowser
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import urlsplit, parse_qs
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
CACHE = Path(os.getenv("EVALENDAR_SHIFTS", ROOT.parent / "ihi_sjmc_accuity" / "amion_shifts.json"))
ASSETS = {"index.html": "text/html", "style.css": "text/css", "app.js": "text/javascript",
          "model.js": "text/javascript", "catalog.json": "application/json",
          "manifest.webmanifest": "application/manifest+json",
          "icon-192.png": "image/png", "icon-512.png": "image/png"}


def cached_month(month):
    start = datetime.strptime(month, "%Y-%m").date()
    previous = (start - timedelta(days=1)).strftime("%Y-%m")
    zone = ZoneInfo("America/Chicago")
    data = json.loads(CACHE.read_text(encoding="utf-8-sig")) if CACHE.exists() else {}
    rows = []
    for key in (previous, month):
        for name, assignment, begin, end in data.get(key, []):
            a, b = [datetime.fromtimestamp(t, zone) for t in (begin, end)]
            rows.append(dict(name=name, assignment=assignment, start=a.strftime("%Y-%m-%dT%H:%M"),
                             end=b.strftime("%Y-%m-%dT%H:%M")))
    return {"rows": rows, "available": month in data}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        # Only answer to our own address, so another site cannot reach this server by DNS rebinding.
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in ("localhost", "127.0.0.1"):
            self.send_error(403)
            return
        url = urlsplit(self.path)
        name = url.path.lstrip("/") or "index.html"
        if name == "schedule":
            try:
                month = parse_qs(url.query).get("month", [""])[0]
                if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
                    raise ValueError()
                body = json.dumps(cached_month(month)).encode()
            except (ValueError, OSError, KeyError):
                self.send_error(503, "Schedule unavailable")
                return
            mime = "application/json"
        elif name in ASSETS:
            body = (ROOT / name).read_bytes()
            mime = ASSETS[name]
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", mime + ("" if mime.startswith("image/") else "; charset=utf-8"))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    port = int(os.getenv("EVALENDAR_PORT", "8126"))
    url = f"http://localhost:{port}"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError:
        if "--open" in sys.argv:
            with urlopen(url, timeout=2) as existing:
                if b"<title>Evalendar" in existing.read(4096):
                    webbrowser.open(url)
                    sys.exit(0)
        raise
    with server:
        print(f"EVALENDAR  {url}", flush=True)
        if "--open" in sys.argv:
            webbrowser.open(url)
        server.serve_forever()
