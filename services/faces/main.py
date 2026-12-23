"""Stateless face detector. Nothing received here is written to disk or logged."""
import base64
import hmac
import os

import cv2
import numpy as np
import sentry_sdk
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from engine import VERSION, Engine, crop

if os.environ.get("SENTRY_DSN"):
    # Request bodies are faces: they must never reach error reports.
    sentry_sdk.init(dsn=os.environ["SENTRY_DSN"], send_default_pii=False, max_request_body_size="never", include_local_variables=False)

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
