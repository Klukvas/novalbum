"""Caps of error reports per process, on a fake clock."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from report_limit import DAY, HOUR, PER_DAY, PER_HOUR, SAME_PER_HOUR, ReportLimit, report_key  # noqa: E402


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def event(line: int, kind: str = "RuntimeError") -> dict:
    frames = [{"function": "detect", "filename": "main.py", "lineno": line, "in_app": True},
              {"function": "inner", "filename": "fastapi/routing.py", "lineno": 9, "in_app": False}]
    return {"exception": {"values": [{"type": kind, "mechanism": {}, "stacktrace": {"frames": frames}}]}}


def sent(limit: ReportLimit, events: list[dict]) -> int:
    return sum(limit(e) is not None for e in events)


def distinct(n: int, start: int = 0) -> list[dict]:
    return [event(start + i) for i in range(n)]


def test_repeats_stop_at_the_cap_and_different_errors_count_apart() -> None:
    limit = ReportLimit(Clock())
    assert sent(limit, [event(80)] * 8) == SAME_PER_HOUR
    assert sent(limit, [event(80, "ValueError")] * 8) == SAME_PER_HOUR
    assert sent(limit, [event(81)] * 8) == SAME_PER_HOUR


def test_key_is_the_type_and_innermost_own_frame() -> None:
    assert report_key(event(80)) == "RuntimeError|detect@main.py:80"
    assert report_key({"exception": {"values": [{"type": "OSError"}]}}) == "OSError|"


def test_hourly_total_resets_with_the_hour() -> None:
    clock = Clock()
    limit = ReportLimit(clock)
    assert sent(limit, distinct(PER_HOUR + 5)) == PER_HOUR
    clock.t += HOUR - 1
    assert sent(limit, distinct(1, 100)) == 0
    clock.t += 1
    assert sent(limit, [event(1)] * 8) == SAME_PER_HOUR


def test_daily_total_holds_across_hours_and_resets_with_the_day() -> None:
    clock = Clock()
    limit = ReportLimit(clock)
    total = 0
    for h in range(24):
        total += sent(limit, distinct(PER_HOUR, h * 100))
        clock.t += HOUR
    assert total == PER_DAY
    assert clock.t - 1000.0 >= DAY
    assert sent(limit, distinct(PER_HOUR, 5000)) == PER_HOUR


def test_dropped_event_is_not_counted() -> None:
    limit = ReportLimit(Clock())
    assert all(limit(None) is None for _ in range(100))
    assert sent(limit, [event(1)] * 8) == SAME_PER_HOUR


def test_memory_stays_bounded_and_a_broken_clock_never_raises() -> None:
    clock = Clock()
    limit = ReportLimit(clock)
    most = 0
    for h in range(30):
        for e in distinct(1000, h * 1000):
            limit(e)
            most = max(most, len(limit))
        clock.t += HOUR
    assert most == PER_HOUR

    def broken() -> float:
        raise OSError("clock")
    assert ReportLimit(broken)(event(1)) is None
