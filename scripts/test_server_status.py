#!/usr/bin/env python3
"""scripts/server-status.sh against a fake docker, df and /proc: what it prints, what it marks and what it never shows."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
SCRIPT = Path(__file__).resolve().parent / "server-status.sh"
TAG, OLD = "abcdef123456", "0123456789ab"
EMAIL, TOKEN, IP = "canary.person@example.test", "Qx7vN2kLm9PzR4tW", "203.0.113.77"
CANARIES = [EMAIL, "canary.person", TOKEN, IP, "FAKESECRET", "Olena", "postgresql://", "METRICS_TOKEN=", "SELECT"]
SERVICES = ("web", "api", "worker", "faces", "caddy", "postgres", "redis", "backup")

FAKE_DOCKER = r'''#!/usr/bin/env python3
import json, os, sys, time
d = os.environ["FAKE_DIR"]
with open(os.path.join(d, "calls"), "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\n")
slow = os.environ.get("FAKE_SLOW", "")
if slow and slow in sys.argv[1:]:
    time.sleep(30)
name = {"ps": "ps", "logs": "logs-" + sys.argv[-1], "exec": "exec-" + (sys.argv[-1] if sys.argv[-1] == "info" else "metrics")}.get(sys.argv[1])
path = os.path.join(d, name or "none")
if not os.path.exists(path):
    sys.stderr.write("Error: No such container FAKESECRET\n")
    sys.exit(1)
sys.stdout.write(open(path).read())
'''
FAKE_DF = r'''#!/bin/sh
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "/dev/sda1 100000000 85000000 15000000 85% /"
'''


def compact(value):
    return json.dumps(value, separators=(",", ":"))


def line(service, **fields):
    return compact({"level": 30, "time": int(time.time() * 1000) - 3600_000, "pid": 7, "hostname": "api-" + IP, **fields})


class StatusTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.bin, self.fake, self.proc, self.root = (self.tmp / n for n in ("bin", "fake", "proc", "root"))
        for p in (self.bin, self.fake, self.proc, self.root / ".releases"):
            p.mkdir(parents=True)
        for name, body in (("docker", FAKE_DOCKER), ("df", FAKE_DF)):
            (self.bin / name).write_text(body)
            (self.bin / name).chmod(0o755)
        cur, prev = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
        self.state = json.dumps(dict(version=1, current=cur, previous=prev, pending=None))
        (self.root / ".releases/state.json").write_text(self.state)
        for key, tag in ((cur, TAG), (prev, OLD)):
            (self.root / ".releases" / key).mkdir()
            (self.root / ".releases" / key / "images.json").write_text(json.dumps(dict(TAG=tag, IMAGE_PREFIX="ghcr.io/x/", PG_TAG="17", secret="FAKESECRET")))
        (self.proc / "meminfo").write_text("MemTotal: 8000000 kB\nMemFree: 1000000 kB\nMemAvailable: 4000000 kB\nSwapTotal: 1000000 kB\nSwapFree: 900000 kB\n")
        (self.proc / "loadavg").write_text("0.52 0.61 0.70 1/300 4242\n")
        rows = []
        for s in SERVICES:
            status = "Up 2 hours (unhealthy)" if s == "worker" else "Up 2 hours (healthy)" if s != "caddy" else "Up 2 hours"
            image = ("ghcr.io/x/qr-album-%s:%s" % ("api" if s == "worker" else s, TAG)) if s in ("web", "api", "worker", "faces") else s
            rows.append("\t".join(["id-" + s, s, "False", "running", status, image]))
        rows.append("\t".join(["id-preflight", "preflight", "True", "exited", "Exited (0)", "x"]))
        self.write("ps", "\n".join(rows) + "\n")
        self.write("exec-metrics", "# HELP queue_jobs Jobs\n" + "".join('queue_jobs{queue="%s",state="%s"} %d\n' % (q, st, n) for q, st, n in (
            ("images", "waiting", 12), ("images", "prioritized", 3), ("images", "active", 4), ("images", "failed", 2), ("mail", "waiting", 0),
            ("mail", "failed", 0), ("video", "active", 1))) + 'process_cpu_seconds_total 5\nsecret{v="FAKESECRET"} 1\n')
        stop = time.time() - 40 * 3600
        self.write("exec-info", json.dumps([{"name": "main", "cipher": "aes-256-cbc", "db": [{"system-id": 1}], "backup": [
            {"label": "a", "type": "full", "timestamp": {"start": stop - 900, "stop": stop - 86400 * 7}, "database": {"id": 1}},
            {"label": "b", "type": "incr", "timestamp": {"start": stop - 60, "stop": stop}, "database": {"id": 1}}]}]))
        stack = "Error: mail to %s failed\n    at send (/app/dist/x.js:1:2)" % EMAIL
        api = [line("api", msg="api ready", release=TAG)]
        for i in range(12):
            api.append(line("api", level=50, time=int(time.time() * 1000) - (12 - i) * 60_000, msg="unexpected error", ref="K7QXM4P%s" % "ABCDEFGHJKMN"[i],
                            path="/api/guest/:token/join", method="POST", err={"type": "PrismaClientKnownRequestError", "message": "email " + EMAIL, "stack": stack}))
        api += [line("api", level=40, msg="slow query", query="Photo.findMany", ms=812), line("api", level=40, msg="slow query", query="Photo.findMany", ms=1400, skipped=4),
                line("api", level=40, msg="slow query", query="SELECT * FROM x WHERE email='%s'" % EMAIL, ms=900), "plain text " + EMAIL, "{not json " + TOKEN]
        self.write("logs-id-api", "\n".join(api) + "\n")
        self.write("logs-id-worker", "\n".join([
            line("worker", level=50, time=int(time.time() * 1000) - 45_000, msg="unexpected error", ref="ZZ22YY33", queue="images", job="thumb", id="thumb-" + TOKEN, err={"type": "Error", "message": TOKEN}),
            line("worker", level=50, time=int(time.time() * 1000) - 40_000, msg="billing reconcile failed", err={"type": "TypeError %s" % EMAIL, "message": EMAIL}),
            line("worker", level=40, msg="slow query", query="raw", ms=650)]) + "\n")
        self.write("logs-id-web", compact({"level": 50, "time": int(time.time() * 1000) - 30_000, "service": "web", "msg": "unexpected error",
                                              "ref": "WEB23456", "type": "TypeError", "route": "/[locale]/a/[token]", "kind": "render"}) + "\n")

    def write(self, name, text):
        (self.fake / name).write_text(text)

    def run_status(self, stdin=False, path=None, **env):
        base = dict(PATH=path or "%s:/usr/bin:/bin" % self.bin, HOME=str(self.tmp), FAKE_DIR=str(self.fake), STATUS_ROOT=str(self.root),
                    STATUS_PROC=str(self.proc), STATUS_TIMEOUT="2", DATABASE_URL="postgresql://app:FAKESECRET@postgres/app")
        base.update(env)
        cmd = ["bash", "-s"] if stdin else ["bash", str(SCRIPT)]
        with open(SCRIPT, "rb") as f:
            r = subprocess.run(cmd, stdin=f if stdin else subprocess.DEVNULL, capture_output=True, timeout=120, env=base, cwd=self.tmp)
        self.assertEqual(r.returncode, 0, r.stderr.decode())
        self.assertEqual(r.stderr, b"")
        text = r.stdout.decode()
        for c in CANARIES:
            self.assertNotIn(c, text)
        return text

    def calls(self):
        path = self.fake / "calls"
        return [json.loads(x) for x in path.read_text().splitlines()] if path.exists() else []

    def test_report_marks_problems_and_shows_no_data(self):
        text = self.run_status()
        lines = text.splitlines()
        self.assertLessEqual(len(lines), 30, text)
        marked = [x for x in lines if x.startswith("! ")]
        self.assertIn("containers: ", text)
        self.assertTrue(any("worker unhealthy" in x for x in marked), text)
        self.assertTrue(any(x.startswith("! disk /: 85% used") for x in marked), text)
        self.assertTrue(any(x.startswith("! queues") and "images 15/4/2" in x and "video 0/1/0" in x and "mail" not in x for x in marked), text)
        self.assertTrue(any(x.startswith("! backup: last incr") and "40.0 h ago" in x for x in marked), text)
        self.assertIn("  version: running %s, recorded %s, previous %s" % (TAG, TAG, OLD), lines)
        self.assertIn("  memory: 50%% used of 7.6 GB, swap 97 MB; load 0.52 0.61 0.70 on %d cores" % os.cpu_count(), lines)
        self.assertIn("  errors in 24 h: 15, last 10:", lines)
        errors = [x for x in lines if x.startswith("    ")]
        self.assertEqual(len(errors), 10)
        self.assertIn("worker ZZ22YY33 Error images", errors[-3])
        self.assertIn("worker -        ? -", errors[-2])
        self.assertIn("web    WEB23456 TypeError /[locale]/a/[token]", errors[-1])
        self.assertTrue(all("PrismaClientKnownRequestError /api/guest/:token/join" in x for x in errors[:7]))
        self.assertIn("  slow queries in 24 h: Photo.findMany 6 (max 1400 ms), ? 1 (max 900 ms), raw 1 (max 650 ms)", lines)
        self.assertEqual(lines[-1], "! 4 to look at")
        # Read-only docker calls, each named here; nothing that would print settings.
        for call in self.calls():
            self.assertIn(call[0], ("ps", "logs", "exec"))
            if call[0] == "exec":
                self.assertIn(call[1:], (["id-api", "sh", "-c", 'curl -fsS -m 8 -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:4000/api/metrics'],
                                         ["-u", "postgres", "id-backup", "pgbackrest", "--stanza=main", "--output=json", "info"]))
            if call[0] == "logs":
                self.assertEqual(call[1:5], ["--since", "24h", "--tail", "50000"])

    def test_through_ssh_stdin(self):
        self.assertEqual(self.run_status(stdin=True).splitlines()[1:], self.run_status().splitlines()[1:])

    def test_a_hanging_docker_call_is_cut_and_the_rest_goes_on(self):
        start = time.monotonic()
        text = self.run_status(FAKE_SLOW="id-backup")
        self.assertLess(time.monotonic() - start, 25)
        self.assertIn("! backup: unavailable (timed out)", text)
        self.assertIn("errors in 24 h: 15", text)
        text = self.run_status(FAKE_SLOW="ps")
        self.assertIn("! containers: unavailable (timed out)", text)
        self.assertIn("! queues: unavailable (api not running)", text)
        self.assertIn("  memory: 50% used", text)

    def test_nothing_readable_says_so_part_by_part(self):
        (self.root / ".releases/state.json").unlink()
        for name in ("exec-info", "logs-id-web"):
            (self.fake / name).unlink()
        text = self.run_status(STATUS_PROC=str(self.tmp / "none"))
        for part in ("version", "memory", "backup"):
            self.assertIn("! %s: unavailable" % part, text)
        self.assertIn("! backup: unavailable (exit 1)", text)
        self.assertIn("! logs unavailable: web exit 1", text)
        self.assertIn("! queues", text)
        (self.root / ".releases/state.json").write_text(self.state)
        empty = self.tmp / "empty"
        empty.mkdir()
        for tool in ("bash", "python3"):
            (empty / tool).symlink_to(shutil.which(tool))
        text = self.run_status(path=str(empty))
        for part in ("containers", "disk", "queues", "backup"):
            self.assertIn("! %s: unavailable" % part, text)
        self.assertIn("  version: running ?, recorded %s, previous %s" % (TAG, OLD), text)
        self.assertIn("! logs unavailable: api, worker, web", text)
        self.assertNotIn("errors in 24 h", text)


if __name__ == "__main__":
    unittest.main()
