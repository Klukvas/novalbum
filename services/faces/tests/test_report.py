"""What an error report of the face service holds. Each case runs in its own process with stand-ins for OpenCV and the models."""
import gzip
import json
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]
TOKEN = "fAcEsCaNaRyToKeN0123456789abcdef"
EMAIL = "canary.person@example.test"
IP = "203.0.113.77"
COOKIE = "sid=s%3AsIdVaLuE0123.SiGn; g_Qx7vN2kLm9=gUeStVaLuE42"
CANARIES = [TOKEN, EMAIL, "canary.person", IP, "sIdVaLuE", "gUeStVaLuE", "Olena", "Kovalenko", "Qx7vN2kLm9", "studio-olena.example", "FACEBYTES"]
EVENT_KEYS = {"event_id", "timestamp", "platform", "level", "environment", "server_name", "release", "sdk", "contexts", "exception"}
HEX = "ab" * 16

CHILD = f"""
import asyncio, json, sys, types
sys.path.insert(0, {str(ROOT)!r})
cv2 = types.ModuleType("cv2"); cv2.setNumThreads = lambda n: None; cv2.IMREAD_COLOR = 1; cv2.imdecode = lambda buf, flag: object()
np = types.ModuleType("numpy"); np.uint8 = "uint8"; np.frombuffer = lambda body, dtype: body
class Engine:
    def detect(self, img):
        raise RuntimeError("cannot open /data/Olena Kovalenko.jpg for {EMAIL} from {IP}")
engine = types.ModuleType("engine"); engine.VERSION = "test"; engine.Engine = Engine; engine.crop = lambda img, r: b""
sys.modules.update(cv2=cv2, numpy=np, engine=engine)
import sentry_sdk
if sys.argv[1] == "init-fails":
    def boom(*a, **k):
        raise ValueError("bad value " + __import__("os").environ["SENTRY_DSN"])
    sentry_sdk.init = boom
import main
if sys.argv[1] in ("request", "repeat"):
    scope = {{"type": "http", "asgi": {{"version": "3.0"}}, "http_version": "1.1", "method": "POST", "scheme": "http", "path": "/detect",
             "raw_path": b"/detect", "query_string": b"crops=1&email={EMAIL}", "root_path": "", "client": ({IP!r}, 1234), "server": ("faces", 8100),
             "headers": [(b"authorization", b"Bearer {TOKEN}"), (b"cookie", {COOKIE!r}.encode()), (b"x-forwarded-for", b"{IP}"),
                         (b"x-forwarded-host", b"studio-olena.example"), (b"content-length", b"9"), (b"host", b"faces")]}}
    body = [{{"type": "http.request", "body": b"FACEBYTES", "more_body": False}}]
    sent = []
    async def receive():
        return body.pop(0) if body else {{"type": "http.disconnect"}}
    async def send(m):
        sent.append(m)
    try:
        asyncio.run(main.app(scope, receive, send))
    except RuntimeError:
        pass
    for _ in range(7 if sys.argv[1] == "repeat" else 0):
        body.append({{"type": "http.request", "body": b"FACEBYTES", "more_body": False}})
        try:
            asyncio.run(main.app(scope, receive, send))
        except RuntimeError:
            pass
    sentry_sdk.flush(5)
    print(json.dumps({{"status": sent[0]["status"]}}))
else:
    sys.exit(0 if not sentry_sdk.get_client().is_active() else 3)
"""


@pytest.fixture()
def ingest():
    bodies: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            raw = self.rfile.read(int(self.headers.get("content-length", "0")))
            bodies.append((gzip.decompress(raw) if self.headers.get("content-encoding") == "gzip" else raw).decode())
            self.send_response(200)
            self.end_headers()

        def log_message(self, *args) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://{HEX}@127.0.0.1:{server.server_address[1]}/1", bodies
    server.shutdown()


def run(mode: str, dsn: str, release: str = "") -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-c", CHILD, mode], capture_output=True, text=True, timeout=60,
                          env={"PATH": "/usr/bin:/bin", "SENTRY_DSN": dsn, "FACES_TOKEN": TOKEN, "APP_RELEASE": release})


def test_error_report_holds_the_type_and_place_only(ingest) -> None:
    dsn, bodies = ingest
    proc = run("request", dsn)
    assert proc.returncode == 0, proc.stderr
    assert json.loads(proc.stdout.strip().splitlines()[-1]) == {"status": 500}
    assert len(bodies) == 1
    for canary in CANARIES:
        assert canary not in bodies[0], canary
    lines = bodies[0].splitlines()
    items = [(json.loads(lines[i])["type"], json.loads(lines[i + 1])) for i in range(1, len(lines) - 1, 2)]
    assert [kind for kind, _ in items] == ["event"]
    event = items[0][1]
    assert set(event) <= EVENT_KEYS
    assert event["server_name"] == "faces"
    assert [v["type"] for v in event["exception"]["values"]] == ["RuntimeError"]
    assert all(set(v) == {"type", "mechanism", "stacktrace"} for v in event["exception"]["values"])
    assert "main.py" in [f["filename"] for f in event["exception"]["values"][0]["stacktrace"]["frames"]]


@pytest.mark.parametrize("dsn", ["not-a-dsn", f"https://{HEX.upper()}@o1.ingest.de.sentry.io/2", f"http://{HEX}@203.0.113.77:9999/1", f"https://{HEX}@o1.ingest.sentry.io/2 "])
def test_malformed_dsn_starts_without_reports_and_prints_nothing(dsn: str) -> None:
    proc = run("start", dsn)
    assert (proc.returncode, proc.stdout, proc.stderr) == (0, "", "")


def test_failed_init_never_stops_the_service(ingest) -> None:
    proc = run("init-fails", ingest[0])
    assert (proc.returncode, proc.stdout, proc.stderr) == (0, "", "")
    assert ingest[1] == []


def test_same_error_raised_8_times_sends_5_events(ingest) -> None:
    dsn, bodies = ingest
    proc = run("repeat", dsn)
    assert proc.returncode == 0, proc.stderr
    assert len(bodies) == 5


@pytest.mark.parametrize(("release", "expected"), [("4d1aa2a1b2c3", "4d1aa2a1b2c3"), ("", None), ("latest", None), ("4D1AA2A1B2C3", None), (f"4d1aa2a1b2c3 {EMAIL}", None)])
def test_release_is_the_image_tag_or_nothing(ingest, release: str, expected: str | None) -> None:
    dsn, bodies = ingest
    proc = run("request", dsn, release)
    assert proc.returncode == 0, proc.stderr
    assert len(bodies) == 1
    for canary in CANARIES:
        assert canary not in bodies[0], canary
    event = json.loads(bodies[0].splitlines()[2])
    assert set(event) <= EVENT_KEYS
    assert event.get("release") == expected

