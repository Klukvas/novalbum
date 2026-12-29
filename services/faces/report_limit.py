"""Caps error reports per process: the Sentry quota is shared by every project of the organization, a long outage must not use it up."""
import threading
import time
from collections.abc import Callable

SAME_PER_HOUR, PER_HOUR, PER_DAY = 5, 30, 50
HOUR, DAY = 3600.0, 86400.0


def report_key(event: dict) -> str:
    """Error type and the innermost frame of our code (else the innermost frame) of the scrubbed event; never a text."""
    values = (event.get("exception") or {}).get("values") or [{}]
    top = values[-1]
    frames = (top.get("stacktrace") or {}).get("frames") or []
    own = [f for f in frames if f.get("in_app") is True and f.get("filename") != "[other]"]
    f = (own or frames or [None])[-1]
    place = f"{f.get('function', '')}@{f.get('filename', '')}:{f.get('lineno', '')}" if f else ""
    return f"{top.get('type', '')}|{place}"


class ReportLimit:
    """Fixed hourly and daily windows on a monotonic clock. Only events let through are counted, so at most PER_HOUR keys are kept."""

    def __init__(self, now: Callable[[], float] = time.monotonic) -> None:
        self._now, self._lock = now, threading.Lock()
        self._hour_start = self._day_start = float("-inf")
        self._hour = self._day = 0
        self._same: dict[str, int] = {}

    def __call__(self, event: dict | None) -> dict | None:
        if event is None:
            return None
        try:
            with self._lock:
                t = self._now()
                if t - self._day_start >= DAY:
                    self._day_start, self._day = t, 0
                if t - self._hour_start >= HOUR:
                    self._hour_start, self._hour = t, 0
                    self._same.clear()
                key = report_key(event)
                n = self._same.get(key, 0)
                if n >= SAME_PER_HOUR or self._hour >= PER_HOUR or self._day >= PER_DAY:
                    return None
                self._same[key] = n + 1
                self._hour += 1
                self._day += 1
                return event
        except Exception:  # noqa: BLE001 - the cap must never fail the request it reports on
            return None

    def __len__(self) -> int:
        return len(self._same)
