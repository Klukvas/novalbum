"""Compares our decoder with OpenCV's own implementation on synthetic people."""
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT))
from engine import MIN_SIZE, MODELS, Engine  # noqa: E402

PHOTOS = sorted((ROOT.parents[1] / "design" / "synthetic-photos").glob("*.jpg"))
engine = Engine()


@pytest.mark.parametrize("path", PHOTOS[:14], ids=lambda p: p.stem)
def test_matches_opencv(path: Path) -> None:
    img = cv2.imread(str(path))
    k = 640 / max(img.shape[:2])
    img = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    h, w = img.shape[:2]
    ref = cv2.FaceDetectorYN.create(str(MODELS / "face_detection_yunet_2023mar.onnx"), "", (w, h), 0.8, 0.3)
    rec = cv2.FaceRecognizerSF.create(str(MODELS / "face_recognition_sface_2021dec.onnx"), "")
    faces = ref.detect(img)[1]
    faces = np.zeros((0, 15)) if faces is None else faces
    faces = faces[np.minimum(faces[:, 2], faces[:, 3]) >= MIN_SIZE]
    ours = engine.detect(img)
    assert len(ours) == len(faces)
    for f in faces:
        i = int(np.abs(ours[:, :4] - f[:4]).sum(1).argmin())
        assert np.abs(ours[i, :14] - f[:14]).max() < 2.0
        a = rec.feature(rec.alignCrop(img, f)).reshape(-1)
        b = engine.embed(img, ours[i : i + 1])[0]
        assert float(a @ b / np.linalg.norm(a)) > 0.98


def test_full_size_portrait_and_tiny_input() -> None:
    img = cv2.imread(str(next(p for p in PHOTOS if p.stem == "found-1")))
    big = cv2.resize(img, None, fx=2.5, fy=2.5)
    for picture in (img, big, big[:, :900]):
        engine.detect(picture)
    small, large = engine.detect(img), engine.detect(big)
    assert len(small) >= 1 and len(large) >= len(small)
    a, b = engine.embed(img, small[:1])[0], engine.embed(big, large)
    assert float((b @ a).max()) > 0.9
    assert engine.detect(np.zeros((40, 30, 3), np.uint8)).shape[0] == 0
