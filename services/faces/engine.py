"""YuNet detection and SFace embeddings on ONNX Runtime, CPU only."""
import hashlib
import os
from pathlib import Path

import cv2
import numpy as np
import onnx
import onnxruntime as ort

MODELS = Path(__file__).parent / "models"
YUNET = ("face_detection_yunet_2023mar.onnx", "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4")
SFACE = ("face_recognition_sface_2021dec.onnx", "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79")
VERSION = "yunet-2023mar+sface-2021dec"
MIN_SCORE = float(os.environ.get("FACE_MIN_SCORE", "0.8"))
MIN_SIZE = int(os.environ.get("FACE_MIN_SIZE", "32"))
NMS_IOU = 0.3
STRIDES = (8, 16, 32)
# Landmark positions SFace was trained on: right eye, left eye, nose, mouth corners in a 112 px square.
TEMPLATE = np.array([[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], np.float32)


def _session(model: tuple[str, str], any_size: bool = False) -> ort.InferenceSession:
    data = (MODELS / model[0]).read_bytes()
    if hashlib.sha256(data).hexdigest() != model[1]:
        raise RuntimeError(f"hash mismatch for {model[0]}")
    if any_size:
        # The network is fully convolutional, only the declared 640x640 shape is fixed. Weights stay untouched.
        graph = onnx.load_from_string(data)
        for value in (*graph.graph.input, *graph.graph.output):
            for axis, dim in enumerate(value.type.tensor_type.shape.dim):
                if axis > 0 and (value.name != "input" or axis > 1):
                    dim.dim_param = f"{value.name}_{axis}"
        del graph.graph.value_info[:]
        data = graph.SerializeToString()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = int(os.environ.get("ORT_THREADS", "1"))
    opts.inter_op_num_threads = 1
    # The exported graphs list initializers as inputs, which only produces log noise.
    opts.log_severity_level = 3
    return ort.InferenceSession(data, opts, providers=["CPUExecutionProvider"])


class Engine:
    def __init__(self) -> None:
        self.det = _session(YUNET, any_size=True)
        self.rec = _session(SFACE)
        self.det_input = self.det.get_inputs()[0].name
        self.det_outputs = [o.name for o in self.det.get_outputs()]
        self.rec_input = self.rec.get_inputs()[0].name

    def _raw(self, img: np.ndarray) -> np.ndarray:
        """Rows of x, y, w, h, five landmarks (x, y) and score for one image."""
        h, w = img.shape[:2]
        size = ((h - 1) // 32 + 1) * 32, ((w - 1) // 32 + 1) * 32
        padded = np.zeros((size[0], size[1], 3), np.uint8)
        padded[:h, :w] = img
        out = dict(zip(self.det_outputs, self.det.run(None, {self.det_input: padded.transpose(2, 0, 1)[None].astype(np.float32)})))
        rows = []
        for s in STRIDES:
            cols = size[1] // s
            cls, obj = out[f"cls_{s}"].reshape(-1), out[f"obj_{s}"].reshape(-1)
            score = np.sqrt(np.clip(cls, 0, 1) * np.clip(obj, 0, 1))
            keep = np.flatnonzero(score >= MIN_SCORE)
            if not keep.size:
                continue
            box, kps = out[f"bbox_{s}"].reshape(-1, 4)[keep], out[f"kps_{s}"].reshape(-1, 10)[keep]
            gx, gy = (keep % cols).astype(np.float32), (keep // cols).astype(np.float32)
            bw, bh = np.exp(box[:, 2]) * s, np.exp(box[:, 3]) * s
            x, y = (gx + box[:, 0]) * s - bw / 2, (gy + box[:, 1]) * s - bh / 2
            pts = np.empty_like(kps)
            pts[:, 0::2] = (kps[:, 0::2] + gx[:, None]) * s
            pts[:, 1::2] = (kps[:, 1::2] + gy[:, None]) * s
            rows.append(np.column_stack([x, y, bw, bh, pts, score[keep]]))
        return np.concatenate(rows) if rows else np.zeros((0, 15), np.float32)

    def detect(self, img: np.ndarray) -> np.ndarray:
        """Faces of all sizes. Two scales: YuNet covers about 10 to 300 px, close-ups need a smaller copy."""
        h, w = img.shape[:2]
        found = []
        for target in (1600, 640):
            k = target / max(h, w)
            if k >= 1:
                if found:
                    continue
                k = 1.0
            scaled = cv2.resize(img, (max(1, round(w * k)), max(1, round(h * k))), interpolation=cv2.INTER_AREA) if k < 1 else img
            rows = self._raw(scaled)
            rows[:, :14] /= k
            found.append(rows)
        rows = np.concatenate(found)
        if not len(rows):
            return rows
        keep = cv2.dnn.NMSBoxes(rows[:, :4].tolist(), rows[:, 14].tolist(), MIN_SCORE, NMS_IOU)
        rows = rows[np.array(keep).reshape(-1)]
        return rows[np.minimum(rows[:, 2], rows[:, 3]) >= MIN_SIZE]

    def align(self, img: np.ndarray, row: np.ndarray) -> np.ndarray:
        matrix = _similarity(row[4:14].reshape(5, 2).astype(np.float64), TEMPLATE.astype(np.float64))
        return cv2.warpAffine(img, matrix, (112, 112), flags=cv2.INTER_LINEAR)

    def embed(self, img: np.ndarray, rows: np.ndarray) -> np.ndarray:
        out = np.zeros((len(rows), 128), np.float32)
        for i, row in enumerate(rows):
            # The graph normalises internally and expects RGB in 0..255.
            chip = self.align(img, row)[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32)
            v = self.rec.run(None, {self.rec_input: chip})[0].reshape(-1)
            out[i] = v / max(float(np.linalg.norm(v)), 1e-9)
        return out


def _similarity(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """Least-squares similarity transform (Umeyama), the same fit OpenCV's alignCrop uses."""
    ms, md = src.mean(0), dst.mean(0)
    s, d = src - ms, dst - md
    u, sig, vt = np.linalg.svd(d.T @ s / len(src))
    sign = np.array([1.0, -1.0 if np.linalg.det(u) * np.linalg.det(vt) < 0 else 1.0])
    r = u @ np.diag(sign) @ vt
    k = float((sig * sign).sum() / s.var(0).sum())
    return np.hstack([k * r, (md - k * r @ ms)[:, None]])


def crop(img: np.ndarray, row: np.ndarray, side: int = 160) -> bytes:
    x, y, w, h = row[:4]
    r = max(w, h) * 0.7
    cx, cy = x + w / 2, y + h / 2
    x0, y0 = max(0, int(cx - r)), max(0, int(cy - r))
    part = img[y0 : int(cy + r) + 1, x0 : int(cx + r) + 1]
    k = side / max(part.shape[:2])
    if k < 1:
        part = cv2.resize(part, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    return cv2.imencode(".jpg", part, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()
