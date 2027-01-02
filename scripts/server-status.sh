#!/usr/bin/env bash
# What is with the server, in about 25 lines. Read only: it changes nothing and prints no settings, keys or guest data.
# On the server as deploy: scripts/server-status.sh. From your computer: ssh deploy@<server> bash -s < scripts/server-status.sh
# Lines starting with "!" need attention. Each part that cannot be read says so, and the rest goes on.
exec python3 -I - "$@" <<'PY'
import json, os, re, subprocess, sys, time
from collections import Counter

ROOT = os.environ.get("STATUS_ROOT", "/opt/qr-album")
PROJECT = os.environ.get("STATUS_PROJECT", "qr-album")
PROC = os.environ.get("STATUS_PROC", "/proc")
LIMIT = float(os.environ.get("STATUS_TIMEOUT", "10"))
APPS = ("web", "api", "worker", "faces")
SERVICES = (*APPS, "caddy", "postgres", "redis", "backup")
QUEUES = ("images", "video", "voice", "imports", "exports", "mail", "cleanup", "cron")
BACKUP_MAX_HOURS, DISK_MAX = 36, 80
# Only these shapes are printed; anything else becomes "?".
TAG = re.compile(r"[0-9a-f]{12}|rehearsal")
REF = re.compile(r"[2-9A-HJKMNP-Z]{8}")
TYPE = re.compile(r"[A-Za-z_$][\w$.]{0,60}")
ROUTE = re.compile(r"/[\w/:.\[\]()@*-]{0,100}")
NAME = re.compile(r"[a-z]{1,20}")
QUERY = re.compile(r"[A-Z]\w{0,60}\.\$?\w{1,40}|raw")
WANTED = re.compile(r'"level":\s?[56]\d|"slow query"')
problems = []
now = time.time()


def out(line, bad=False):
    if bad:
        problems.append(line)
    print(("! " if bad else "  ") + line, flush=True)


def safe(value, pattern):
    return value if isinstance(value, str) and pattern.fullmatch(value) else "?"


def docker(*args, limit=LIMIT):
    """Read-only docker calls only; stdin is closed, so a script piped through ssh is never read by them."""
    assert args[0] in ("ps", "logs", "exec")
    r = subprocess.run(["docker", *args], stdin=subprocess.DEVNULL, capture_output=True, timeout=limit)
    if r.returncode:
        raise RuntimeError("exit %d" % r.returncode)
    return r.stdout.decode(errors="replace") + r.stderr.decode(errors="replace") if args[0] == "logs" else r.stdout.decode(errors="replace")


def why(error):
    return "timed out" if isinstance(error, subprocess.TimeoutExpired) else "not found" if isinstance(error, FileNotFoundError) else str(error) if isinstance(error, RuntimeError) else type(error).__name__


def part(label, fn):
    try:
        fn()
    except Exception as error:  # noqa: BLE001 - one unreadable part must not hide the others
        out(label + ": unavailable (" + why(error) + ")", True)


def versions():
    store = os.path.join(ROOT, ".releases")
    with open(os.path.join(store, "state.json")) as f:
        state = json.load(f)
    def tag(key):
        if not state.get(key):
            return "none"
        with open(os.path.join(store, os.path.basename(str(state[key])), "images.json")) as f:
            return safe(json.load(f).get("TAG"), TAG)
    current, previous = tag("current"), tag("previous")
    running = sorted({safe(c["image"].rsplit(":", 1)[-1], TAG) for c in box.values() if c["service"] in APPS}) if box else []
    differs = bool(running) and running != [current]
    out("version: running " + (",".join(running) or "?") + ", recorded " + current + ", previous " + previous + (", pending release" if state.get("pending") else ""), differs)


box = {}


def containers():
    lines = docker("ps", "-a", "--filter", "label=com.docker.compose.project=" + PROJECT, "--format",
                   '{{.ID}}\t{{.Label "com.docker.compose.service"}}\t{{.Label "com.docker.compose.oneoff"}}\t{{.State}}\t{{.Status}}\t{{.Image}}').splitlines()
    for line in lines:
        cid, service, oneoff, state, status, image = (line.split("\t") + [""] * 6)[:6]
        if oneoff.lower() != "true" and service in SERVICES:
            box[service] = dict(id=cid, service=service, state=state, status=status, image=image)
    ok, bad = [], []
    for s in SERVICES:
        c = box.get(s)
        health = "unhealthy" if c and "unhealthy" in c["status"] else "starting" if c and "health: starting" in c["status"] else ""
        if not c or c["state"] != "running" or health:
            bad.append(s + " " + (health or (c["state"] if c else "missing")))
        else:
            ok.append(s)
    out("containers: " + (" ".join(ok) + " up" if ok else "none up") + ("; " + ", ".join(bad) if bad else ""), bool(bad))


def host():
    with open(os.path.join(PROC, "meminfo")) as f:
        mem = {k: int(v.split()[0]) for k, v in (line.split(":", 1) for line in f if ":" in line)}
    with open(os.path.join(PROC, "loadavg")) as f:
        load = f.read().split()[:3]
    total, free = mem["MemTotal"], mem["MemAvailable"]
    swap = mem.get("SwapTotal", 0) - mem.get("SwapFree", 0)
    used = 100 * (total - free) // total
    cores = os.cpu_count() or 1
    out("memory: %d%% used of %.1f GB, swap %d MB; load %s on %d cores" % (used, total / 1048576, swap // 1024, " ".join(load), cores),
        used > 90 or float(load[1]) > 2 * cores)


def disk():
    paths = [p for p in ("/", "/var/lib/docker") if os.path.exists(p)]
    r = subprocess.run(["df", "-P", *paths], stdin=subprocess.DEVNULL, capture_output=True, timeout=LIMIT)
    seen = {}
    for line in r.stdout.decode().splitlines()[1:]:
        cells = line.split()
        if len(cells) >= 6 and cells[4].endswith("%"):
            seen.setdefault(cells[0], (cells[5], int(cells[4][:-1]), int(cells[3]) // 1048576))
    if not seen:
        raise RuntimeError("no df output")
    for mount, pct, gb in seen.values():
        out("disk %s: %d%% used, %d GB free" % (mount if mount in ("/", "/var/lib/docker") else "?", pct, gb), pct > DISK_MAX)


def queues():
    api = box.get("api")
    if not api:
        raise RuntimeError("api not running")
    # The token stays inside the container; only the queue lines are read back.
    text = docker("exec", api["id"], "sh", "-c", 'curl -fsS -m 8 -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:4000/api/metrics')
    counts = {}
    for m in re.finditer(r'^queue_jobs\{queue="([a-z]+)",state="([a-z]+)"\} (\d+)', text, re.M):
        counts.setdefault(m[1], Counter())[m[2]] += int(m[3])
    if not counts:
        raise RuntimeError("no queue lines")
    busy = [q for q in QUEUES if q in counts and (counts[q]["waiting"] + counts[q]["prioritized"] + counts[q]["active"] + counts[q]["failed"])]
    failed = sum(c["failed"] for c in counts.values())
    shown = " ".join("%s %d/%d/%d" % (q, counts[q]["waiting"] + counts[q]["prioritized"], counts[q]["active"], counts[q]["failed"]) for q in busy)
    out("queues waiting/active/failed: " + (shown or "all empty"), failed > 0)


def backup():
    b = box.get("backup")
    if not b:
        raise RuntimeError("backup not running")
    info = json.loads(docker("exec", "-u", "postgres", b["id"], "pgbackrest", "--stanza=main", "--output=json", "info", limit=3 * LIMIT))
    done = [x for stanza in info for x in stanza.get("backup", []) if x.get("timestamp", {}).get("stop")]
    if not done:
        out("backup: none finished yet", True)
        return
    last = max(done, key=lambda x: x["timestamp"]["stop"])
    hours = (now - last["timestamp"]["stop"]) / 3600
    kind = last.get("type") if last.get("type") in ("full", "diff", "incr") else "?"
    out("backup: last %s %s UTC, %.1f h ago" % (kind, time.strftime("%d.%m %H:%M", time.gmtime(last["timestamp"]["stop"])), hours), hours > BACKUP_MAX_HOURS)


def logs():
    errors, slow, missing = [], Counter(), []
    worst = {}
    for service in ("api", "worker", "web"):
        c = box.get(service)
        if not c:
            missing.append(service)
            continue
        try:
            text = docker("logs", "--since", "24h", "--tail", "50000", c["id"], limit=2 * LIMIT)
        except Exception as error:  # noqa: BLE001
            missing.append(service + " " + why(error))
            continue
        for line in text.splitlines():
            if not line.startswith("{") or not WANTED.search(line):
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if not isinstance(e, dict):
                continue
            if e.get("msg") == "slow query":
                name = safe(e.get("query"), QUERY)
                slow[name] += 1 + (e.get("skipped") if isinstance(e.get("skipped"), int) else 0)
                worst[name] = max(worst.get(name, 0), e.get("ms") if isinstance(e.get("ms"), (int, float)) else 0)
            elif isinstance(e.get("level"), int) and e["level"] >= 50 and isinstance(e.get("time"), (int, float)):
                err = e.get("err") if isinstance(e.get("err"), dict) else {}
                where = safe(e.get("path") or e.get("route"), ROUTE) if (e.get("path") or e.get("route")) else safe(e.get("queue"), NAME) if e.get("queue") else "-"
                ref = safe(e.get("ref"), REF) if e.get("ref") else "-"
                errors.append((e["time"], service, ref, safe(err.get("type") or e.get("type") or "Error", TYPE), where))
    if missing:
        out("logs unavailable: " + ", ".join(missing), True)
        if len(missing) == 3:
            return
    errors.sort()
    out("errors in 24 h: %d%s" % (len(errors), ", last 10:" if len(errors) > 10 else ":" if errors else ""))
    for t, service, ref, kind, where in errors[-10:]:
        print("    %s  %-6s %-8s %s %s" % (time.strftime("%d.%m %H:%M:%S", time.gmtime(t / 1000)), service, ref, kind, where))
    out("slow queries in 24 h: " + (", ".join("%s %d (max %d ms)" % (n, k, worst[n]) for n, k in slow.most_common(6)) if slow else "none"))


print("server status %s UTC" % time.strftime("%Y-%m-%d %H:%M", time.gmtime(now)))
part("containers", containers)
part("version", versions)
part("memory", host)
part("disk", disk)
part("queues", queues)
part("backup", backup)
part("logs", logs)
print(("! %d to look at" % len(problems)) if problems else "  all clear")
PY
