"""Stateless face detector. Nothing received here is written to disk or logged."""
import base64
import hmac
import os
import re

import cv2
import numpy as np
import sentry_sdk
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from engine import VERSION, Engine, crop
from report_limit import ReportLimit

# The same shapes as sentryDsn() in packages/shared: any other value counts as empty.
DSN = re.compile(r"https://[0-9a-f]{32}@o\d+\.ingest(\.[a-z]{2})?\.sentry\.io/\d+|http://[0-9a-f]{32}@(127\.0\.0\.1|localhost):\d{2,5}/\d+")
# The image tag that runs, as RELEASE in packages/shared: any other value counts as none.
RELEASE = re.compile(r"[0-9a-f]{12}")


def scrub(event: dict) -> dict | None:
    """Rebuilds the event from an allow-list: no request, texts or values, only where an error of which type happened."""
    values = (event.get("exception") or {}).get("values") or []
    if not values:
        return None
    def frame(f: dict) -> dict:
        out = {k: f[k] for k in ("function", "lineno", "colno", "in_app") if k in f}
        name = f.get("filename")
        out["filename"] = name if isinstance(name, str) and re.fullmatch(r"[\w.-]+(/[\w.-]+)*", name) else "[other]"
        return out
    def exception(v: dict) -> dict:
        kind, m = v.get("type"), v.get("mechanism") or {}
        return {
            "type": kind if isinstance(kind, str) and re.fullmatch(r"[A-Za-z_][\w.]{0,99}", kind) else "Error",
            "mechanism": {k: m[k] for k in ("type", "handled") if k in m},
            "stacktrace": {"frames": [frame(f) for f in (v.get("stacktrace") or {}).get("frames") or []]},
        }
    sdk, runtime = event.get("sdk") or {}, (event.get("contexts") or {}).get("runtime") or {}
    return {
        **{k: event[k] for k in ("event_id", "timestamp", "platform", "level", "environment", "server_name") if k in event},
        **({"release": event["release"]} if isinstance(event.get("release"), str) and RELEASE.fullmatch(event["release"]) else {}),
        "sdk": {k: sdk[k] for k in ("name", "version") if k in sdk},
        "contexts": {"runtime": {k: runtime[k] for k in ("name", "version") if k in runtime}},
        "exception": {"values": [exception(v) for v in values]},
    }


limit = ReportLimit()


def before_send(event: dict, _hint: dict) -> dict | None:
    return limit(scrub(event))


if DSN.fullmatch(os.environ.get("SENTRY_DSN", "")):
    release = os.environ.get("APP_RELEASE", "")
    try:
        # Request bodies are faces: they must never reach error reports.
        sentry_sdk.init(dsn=os.environ["SENTRY_DSN"], send_default_pii=False, max_request_body_size="never", include_local_variables=False,
                        max_breadcrumbs=0, auto_session_tracking=False, send_client_reports=False, traces_sample_rate=None,
                        trace_propagation_targets=[], server_name="faces", release=release if RELEASE.fullmatch(release) else None, debug=False, spotlight=False, before_send=before_send)
    except Exception:  # noqa: BLE001 - reporting must never keep face search from starting, and the error could hold the value
        pass

TOKEN = os.environ.get("FACES_TOKEN", "dev-faces-token")
MAX_BYTES = 12_000_000
cv2.setNumThreads(1)
engine = Engine()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def analyse(body: bytes, crops: bool) -> dict:
    img = cv2.imdecode(np.frombuffer(body, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(422, "not an image")
    rows = engine.detect(img)
    vectors = engine.embed(img, rows)
    return {
        "model": VERSION,
        "faces": [
            {"box": [float(v) for v in r[:4]], "score": float(r[14]), "embedding": [float(x) for x in v], "crop": base64.b64encode(crop(img, r)).decode() if crops else ""}
            for r, v in zip(rows, vectors)
        ],
    }


@app.get("/health")
def health() -> dict:
    return {"ok": True, "model": VERSION}


@app.post("/detect")
async def detect(request: Request, crops: int = 0, authorization: str = Header("")) -> dict:
    if not hmac.compare_digest(authorization.encode(), f"Bearer {TOKEN}".encode()):
        raise HTTPException(401)
    if int(request.headers.get("content-length", "0")) > MAX_BYTES:
        raise HTTPException(413)
    body = await request.body()
    if len(body) > MAX_BYTES:
        raise HTTPException(413)
    return await run_in_threadpool(analyse, body, bool(crops))
