"""
Lumos-style threaded Python HTTP API server for Testplan v20 SQLite DB.
Runs on port 8090 using Python standard library (zero external dependencies).
"""
from __future__ import annotations

import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
from urllib.parse import parse_qs, urlparse

from db import TestplanDB

if sys.platform.startswith("win"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

PORT = 8090
db = TestplanDB()


class ThreadedHTTPServer(ThreadingMixIn, HTTPServer):
    daemon_threads = True


class TestplanHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: object) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        body = self.rfile.read(length).decode("utf-8")
        return json.loads(body)

    def log_message(self, format: str, *args: object) -> None:
        # Compact access log
        sys.stdout.write(f"[testplan-api] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()

    def do_OPTIONS(self) -> None:
        self._send_json(200, {"ok": True})

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        try:
            if path == "/api/testplan/health":
                state_info = db.get_frontend_state()
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "db_path": str(db.db_path),
                        "oracle_schema": "server/schema_oracle.sql",
                        "rev_id": state_info["rev_id"],
                        "counts": state_info["counts"],
                    },
                )
                return

            if path == "/api/testplan/state":
                self._send_json(200, db.get_frontend_state())
                return

            if path == "/api/testplan/plan":
                page = int(qs.get("page", ["1"])[0])
                page_size = int(qs.get("page_size", ["50"])[0])
                dut_type = qs.get("type", [None])[0]
                meas_code = qs.get("meas_code", [None])[0]
                err_only = qs.get("err_only", ["0"])[0] in ("1", "true", "True")
                q = qs.get("q", [None])[0]
                res = db.query_plan_paginated(
                    page=page,
                    page_size=page_size,
                    dut_type=dut_type,
                    meas_code=meas_code,
                    err_only=err_only,
                    q=q,
                )
                self._send_json(200, res)
                return

            self._send_json(404, {"error": f"Not found: {path}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            if path == "/api/testplan/state/sync":
                payload = self._read_json()
                state = payload.get("state", payload)
                res = db.sync_frontend_state(state)
                self._send_json(200, res)
                return

            if path == "/api/testplan/duts/bulk":
                payload = self._read_json()
                records = payload.get("duts", [])
                res = db.bulk_insert_duts(records)
                self._send_json(200, res)
                return

            if path == "/api/testplan/reset":
                res = db.seed_from_json()
                self._send_json(200, {"ok": True, **res, **db.get_frontend_state()})
                return

            self._send_json(404, {"error": f"Not found: {path}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main() -> None:
    server = ThreadedHTTPServer(("127.0.0.1", PORT), TestplanHandler)
    print(f"Testplan v20 API Server listening on http://127.0.0.1:{PORT} (DB: {db.db_path})")
    server.serve_forever()


if __name__ == "__main__":
    main()
