"""Precision and recall of the face search over thresholds and face sizes.

  python tools/evaluate.py <folder of photos>            every face is a separate person, matches are made
                                                         by degrading each face (size, light, blur, tilt)
  python tools/evaluate.py --people <folder of folders>  one folder per person with real, consented photos

The second form is the one that decides the production threshold. Photos stay on the machine that runs it.
"""
import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).parents[1]))
from engine import Engine  # noqa: E402

GRID = [0.30, 0.34, 0.363, 0.38, 0.40, 0.42, 0.45, 0.50]
EXT = {".jpg", ".jpeg", ".png", ".webp"}
engine = Engine()


def read(p: Path) -> np.ndarray:
    img = cv2.imread(str(p))
    k = 1600 / max(img.shape[:2])
    return cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else img


def largest(img: np.ndarray) -> np.ndarray | None:
    rows = engine.detect(img)
    return engine.embed(img, rows[[int((rows[:, 2] * rows[:, 3]).argmax())]])[0] if len(rows) else None


def central(img: np.ndarray) -> np.ndarray | None:
    """Neighbours often fall into the crop, so the subject is the face in the middle."""
    rows = engine.detect(img)
    if not len(rows):
        return None
    off = np.hypot(rows[:, 0] + rows[:, 2] / 2 - img.shape[1] / 2, rows[:, 1] + rows[:, 3] / 2 - img.shape[0] / 2)
    i = int(off.argmin())
    return engine.embed(img, rows[[i]])[0] if off[i] < img.shape[0] * 0.12 else None


def table(pos: np.ndarray, neg: np.ndarray) -> None:
    print(f"{'threshold':>9} {'recall':>8} {'false match':>12}")
    for t in GRID:
        print(f"{t:>9.3f} {float((pos >= t).mean()):>8.3f} {float((neg >= t).mean()):>12.5f}")


def degraded(img: np.ndarray, row: np.ndarray, size: int, rng: np.random.Generator) -> np.ndarray | None:
    """The same face as a phone would see it from further away."""
    x, y, w, h = row[:4]
    cx, cy, r = x + w / 2, y + h / 2, max(w, h) * 1.6
    k = size / min(w, h)
    m = cv2.getRotationMatrix2D((float(cx), float(cy)), float(rng.uniform(-18, 18)), float(k))
    side = int(2 * r * k)
    m[:, 2] += side / 2 - np.array([cx, cy])
    out = cv2.warpAffine(img, m, (side, side), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)
    out = np.clip(out.astype(np.float32) * rng.uniform(0.55, 1.35) + rng.normal(0, 5, out.shape), 0, 255).astype(np.uint8)
    out = cv2.GaussianBlur(out, (0, 0), 0.7)
    return cv2.imdecode(cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 70])[1], 1)


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("folder", type=Path)
    a.add_argument("--people", action="store_true")
    o = a.parse_args()
    if o.people:
        vec, who = [], []
        for d in sorted(p for p in o.folder.iterdir() if p.is_dir()):
            for f in sorted(d.iterdir()):
                v = largest(read(f)) if f.suffix.lower() in EXT else None
                if v is not None:
                    vec.append(v)
                    who.append(d.name)
        m, w = np.array(vec) @ np.array(vec).T, np.array(who)
        i, j = np.triu_indices(len(w), 1)
        same = w[i] == w[j]
        print(f"{len(set(who))} people, {len(who)} faces")
        table(m[i, j][same], m[i, j][~same])
        return
    faces = []
    for f in sorted(p for p in o.folder.iterdir() if p.suffix.lower() in EXT):
        img = read(f)
        rows = engine.detect(img)
        faces += [(img, r, v) for r, v in zip(rows, engine.embed(img, rows))]
    V = np.array([v for *_, v in faces])
    m = V @ V.T
    neg = m[np.triu_indices(len(V), 1)]
    print(f"{len(V)} faces, {len(neg)} pairs of different people")
    rng = np.random.default_rng(1)
    all_pos = []
    print("size px   detected  recall@0.363  recall@0.40  recall@0.45")
    for size in (20, 28, 36, 48, 64, 96):
        pos, seen = [], 0
        big = [(i, r, v) for i, r, v in faces if min(r[2:4]) >= max(size, 60)]
        for img, row, v in big:
            for _ in range(4):
                got = central(degraded(img, row, size, rng))
                seen += got is not None
                pos.append(float(got @ v) if got is not None else -1.0)
        p = np.array(pos)
        all_pos.append(p)
        print(f"{size:>7} {seen / len(p):>10.2f} {(p >= 0.363).mean():>13.3f} {(p >= 0.40).mean():>12.3f} {(p >= 0.45).mean():>12.3f}")
    print("\nfaces of 36 px and more")
    table(np.concatenate(all_pos[2:]), neg)


if __name__ == "__main__":
    main()
