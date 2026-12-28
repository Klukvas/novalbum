#!/usr/bin/env python3
"""Single-server release protocol. The installed copy outlives individual generations."""
import base64
import json
import os
import re
import runpy
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

ROOT = Path("/opt/qr-album")
PROJECT = "qr-album"
TOOLS = ".release.tools"
OVERLAY = None
PATH = "/usr/local/bin:/usr/bin:/bin"
APPS = ("web", "api", "worker", "faces")
INFRA = ("postgres", "redis", "backup")
SERVICES = (*APPS, "caddy", *INFRA)
UP = ("up", "-d", "--no-build", "--pull", "never", "--no-deps")
SAVED_WARNING = "warning: restoring a saved generation without new candidate checks"
DEADLINE = float("inf")
# Recovery allows 180s for apps, 30 for Caddy, 29 for readiness, 40 for smoke,
# and 13 three-second Docker probes (including the final check after smoke).
RECOVERY = 330
PROBE_TIMEOUT = 60


def load_checks():
    here = Path(__file__).absolute().parent
    if Path(__file__).name == "release":
        here = here / TOOLS
    path = here / "release_checks.py"
    for item in (here, path):
        info = item.lstat()
        if item.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o022:
            sys.exit("unsafe release checks")
    return runpy.run_path(str(path))


checks = load_checks()
Stop, require = checks["Stop"], checks["require"]
settings, guard = checks["settings"], checks["guard"]


def check(path, directory=False, mode=None):
    info = path.lstat()
    require(not path.is_symlink() and info.st_uid == os.getuid(), "unsafe owner or link")
    require(path.is_dir() if directory else path.is_file(), "wrong file type")
    require(not info.st_mode & 0o022 and (mode is None or info.st_mode & 0o777 == mode),
            "unsafe permissions: verify ownership, then chmod " + (f"{mode:o}" if mode else "go-w") + " " + str(path))
    return path


sync = checks["sync"]


def atomic(path, data, mode=0o600):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        try:
            tmp.write(data)
            tmp.flush()
            os.fchmod(tmp.fileno(), mode)
            os.fsync(tmp.fileno())
            os.replace(tmp.name, path)
            sync(path.parent)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def save(path, data):
    atomic(path, json.dumps(data).encode())


def run(*cmd, env=None, data=b"", timeout=None, label="Docker"):
    remaining = min(timeout or PROBE_TIMEOUT, DEADLINE - time.monotonic())
    require(remaining > 0, "release timeout")
    stderr = subprocess.PIPE if label == "offline" else subprocess.DEVNULL
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr, env=env or BASE) as proc:
        try:
            out, errors = proc.communicate(data, timeout=remaining)
        except BaseException:
            proc.kill()
            raise
    if proc.returncode and label == "offline":
        checks["offline_failure"](errors)
    require(proc.returncode == 0, label + " failed")
    return out


def volumes():
    return run("docker", "volume", "ls", "--format", "{{.Name}}", label="volume inventory").decode().splitlines()


def install(stage, baseline, data, *, standalone=False):
    check(stage, True, 0o700)
    require(re.fullmatch(r"\.incoming\.[A-Za-z0-9_-]+", stage.name), "private staging required")
    target = check(stage / "infra", True) / ".env.prod"
    new = settings(data)
    if standalone:
        checks["database_names"](new)
    present = PROJECT + "_pg" in volumes()
    if present or os.path.lexists(baseline):
        require(baseline.is_file(), "missing guarded baseline")
        guard(new, settings(check(baseline, mode=0o600).read_bytes()))
    atomic(target, data)


def metadata(tag, prefix, pg):
    require(re.fullmatch(r"[a-f0-9]{12}|rehearsal", tag) and (OVERLAY or tag != "rehearsal"), "invalid tag")
    require(re.fullmatch(r"ghcr\.io/[a-z0-9._-]+/", prefix) or (OVERLAY and prefix in ("", PROJECT + "/")), "invalid prefix")
    require(pg == "17-0d6616c95a70" or (OVERLAY and pg == "17"), "PG_TAG differs")
    return dict(TAG=tag, IMAGE_PREFIX=prefix, PG_TAG=pg)


def references(meta):
    prefix = meta["IMAGE_PREFIX"] + "qr-album-"
    refs = {s: prefix + s + ":" + meta["TAG"] for s in ("web", "api", "faces", "migrate")}
    pg = prefix + "postgres:" + meta["PG_TAG"]
    return dict(refs, worker=refs["api"], postgres=pg, backup=pg, caddy="caddy:2-alpine", redis="redis:7-alpine")


def image_services(refs, selected):
    return "/".join(s for s, ref in refs.items() if ref in selected)


def image_info(refs):
    unique = sorted(set(refs.values()))
    label = "/".join(refs) + " local image inspection"
    try:
        images = json.loads(run("docker", "image", "inspect", *unique, label=label))
    except Stop:
        # Keep the normal recovery path to one probe. Diagnose a failed batch locally.
        for ref in unique:
            run("docker", "image", "inspect", ref, label=image_services(refs, [ref]) + " local image inspection")
        raise
    require(len(images) == len(unique), label + " incomplete")
    return dict(zip(unique, images, strict=True))


def pull(target, refs, token, auth):
    local = run("docker", "image", "ls", "--format", "{{.Repository}}:{{.Tag}}",
                label=image_services(target.refs, refs) + " image inventory").decode().splitlines()
    missing = set(refs) - set(local)
    if not missing:
        return
    require(not OVERLAY, image_services(target.refs, missing) + " missing rehearsal image")
    save(target.record, dict(target.meta, refs=target.refs, ids=None, pulling=sorted(missing)))
    env = dict(BASE, DOCKER_CONFIG=str(auth))
    # An explicit auth entry prevents Docker from auto-selecting a desktop credential store.
    encoded = base64.b64encode(b"github:" + token.strip()).decode("ascii")
    save(Path(auth) / "config.json", {"auths": {"ghcr.io": {"auth": encoded}}})
    for ref in sorted(missing):
        run("docker", "pull", ref, env=env, timeout=300, label=image_services(target.refs, [ref]) + " image pull")


class Generation:
    def __init__(self, path, meta=None, legacy=False, diagnostic=False):
        self.path = check(path, True, None if legacy else 0o700)
        self.infra = check(path / "infra", True)
        self.file = check(self.infra / ".env.prod", mode=0o600)
        self.values = settings(self.file.read_bytes())
        if OVERLAY:
            require(self.values.get("REHEARSAL") == "yes" and
                    self.values.get("APP_URL") == "https://localhost:8443", "synthetic settings required")
        self.caddy = check(self.infra / "Caddyfile")
        self.compose = check(self.infra / "docker-compose.prod.yml")
        check(path / "scripts", True)
        for script in ("smoke.sh", "preflight.sh", "_prod.sh", "creem-products.sh"):
            check(path / "scripts" / script)
        self.record = path / "images.json"
        saved = {} if meta else json.loads(check(self.record, mode=0o600).read_bytes())
        self.meta = meta or metadata(*[saved[k] for k in ("TAG", "IMAGE_PREFIX", "PG_TAG")])
        self.refs = references(self.meta)
        self.ids = saved.get("ids")
        self.imported = saved.get("imported", False)
        self.scripts = checks["script_digest"](path, check)
        if "source_scripts" in saved:
            require(self.scripts == saved["installed_scripts"], "imported scripts differ")
            self.scripts = saved["source_scripts"]
        self.runtime = None if legacy else path / "runtime.yml"
        if self.runtime:
            override = runtime(self.caddy)
            if meta:
                save(self.runtime, override)
            require(json.loads(check(self.runtime, mode=0o600).read_bytes()) == override, "invalid runtime")
        if not meta:
            for service, ref in self.refs.items():
                require(saved["refs"].get(service) == ref and self.ids and self.ids.get(service), service + " invalid image")
            require(saved["refs"].keys() == self.ids.keys() == self.refs.keys(), "/".join(self.refs) + " unexpected image record entries")
        if diagnostic:
            return
        self.env = dict(BASE, **self.meta, APP_ENV_FILE=str(self.file))
        self.config = json.loads(self.dc("--profile", "tools", "config", "--format", "json"))
        for service, ref in self.refs.items():
            require(self.config["services"][service]["image"] == ref, service + " image differs")

    def identity(self):
        return checks["identity"](self.path, self.meta["TAG"], self.ids, self.values, self.scripts, check)

    def dc(self, *args, **kwargs):
        files = [self.compose, OVERLAY, self.runtime]
        flags = [arg for path in files if path for arg in ("-f", path)]
        return run("docker", "compose", "-p", PROJECT, "--project-directory", ROOT / "infra",
                   "--env-file", self.file, *flags, *args, env=self.env, label="compose " + args[0], **kwargs)

    def verify_images(self):
        self.images = image_info(self.refs)
        ids = {s: self.images[ref]["Id"] for s, ref in self.refs.items()}
        if self.ids is None:
            self.ids = ids
            if self.runtime:
                save(self.record, dict(self.meta, refs=self.refs, ids=ids, source_scripts=self.scripts,
                                       installed_scripts=checks["script_digest"](self.path, check)))
        for service in ids:
            require(self.ids[service] == ids[service], service + " local image changed")

    def compatible(self, current):
        guard(self.values, current.values)
        for service in INFRA:
            require(self.config["services"][service] == current.config["services"][service], service + " differs")
        for group in ("volumes", "networks"):
            require(self.config.get(group) == current.config.get(group), group + " differ")

    def tool(self, name, *args):
        env = dict(self.env, RELEASE_PROJECT=PROJECT, RELEASE_BASE=str(ROOT / "infra"),
                   RELEASE_OVERRIDE=str(self.runtime), RELEASE_OVERLAY=str(OVERLAY or ""))
        if name == "creem-products.sh":
            checks["tool_service"]("products", self.config["services"], self.values)
        script = check(self.path / "scripts" / name)
        output = run(script, *args, env=env, label=name, timeout=150)
        if name == "creem-products.sh":
            checks["products"](output)

    def initial_tool(self, name, *args):
        # Even compose run --no-deps can create every volume in a new project.
        # Use the rendered service environment without creating project resources.
        products = name == "products"
        service = checks["tool_service"](name, self.config["services"], self.values)
        model = self.config["services"][service]
        inputs = model["environment"]
        checks["tool_inputs"](BASE, inputs)
        env = checks["environment"](model, self.values)
        flags = [arg for key in env for arg in ("-e", key)]
        if products:
            flags += ["-w", "/app"]
        script = "scripts/creem-products.mjs" if products else "dist/preflight.js"
        if name == "offline":
            flags += ["--network", "none"]
            script, args = "-e", (checks["OFFLINE"],)
        output = run("docker", "run", "--rm", "--pull", "never", *flags, "--entrypoint", "node",
            self.ids["migrate" if products else "api"], script, *args, env=dict(BASE, **env),
            label=name, timeout=150)
        if products:
            checks["products"](output)

    def validate_candidate(self, initial):
        checks["confirmation"](self.values, OVERLAY)
        hook = self.path / "scripts/validate-release.sh"
        if hook.exists() or hook.is_symlink():
            self.tool(hook.name)
        # A validation container must not create or write the site's Caddy volume.
        env = dict(BASE, **{k: self.values[k] for k in ("APP_HOST", "ACME_EMAIL")})
        run("docker", "run", "--rm", "--pull", "never", "--network", "none",
            "-v", f"{self.caddy}:/etc/caddy/Caddyfile:ro", "-e", "APP_HOST", "-e", "ACME_EMAIL",
            self.ids["caddy"], "caddy", "validate", "--config", "/etc/caddy/Caddyfile", env=env, label="caddy")
        print("preflight generation", self.path.name, flush=True)
        self.initial_tool("offline")
        if self.values.get("SKIP_PREFLIGHT") != "yes":
            if initial:
                self.initial_tool("preflight")
            else:
                self.tool("preflight.sh")

    def verify_container(self, service, container):
        cfg, state = container["Config"], container["State"]
        model = self.config["services"][service]
        require(state["Running"] and (not model.get("healthcheck") or
                state.get("Health", {}).get("Status") == "healthy"), service + " unhealthy")
        require(cfg["Image"] == self.refs[service] and container["Image"] == self.ids[service], service + " image differs")
        image = self.images[self.refs[service]]["Config"]
        checks["effective"](service, model, image, container, self.values)
        defaults = image.get("Env") or []
        expected = dict(pair.split("=", 1) for pair in defaults)
        actual = dict(pair.split("=", 1) for pair in cfg["Env"])
        expected.update(checks["environment"](model, self.values))
        for key in expected.keys() | actual.keys():
            require(expected.get(key) == actual.get(key), service + " environment differs: " + key)
        original = ROOT / "infra/Caddyfile" if self.imported else None
        checks["mounts"](service, self.config, container["Mounts"], self.caddy, original, OVERLAY)
        if service == "caddy":
            contents = run("docker", "exec", container["Id"], "cat", "/etc/caddy/Caddyfile")
            require(contents == self.caddy.read_bytes(), "caddy contents differ")

    def inspect(self, services, repair=None):
        ids = containers("--filter", "label=com.docker.compose.oneoff=False", all_states=True)
        require(ids, "no running installation")
        found = {}
        for item in json.loads(run("docker", "inspect", *ids)):
            labels = item["Config"]["Labels"]
            require(labels["com.docker.compose.project"] == PROJECT, "wrong project")
            service = labels["com.docker.compose.service"]
            if labels.get("com.docker.compose.oneoff", "").lower() == "true":
                continue
            if service in services:
                try:
                    require(service not in found, service + " duplicate")
                    self.verify_container(service, item)
                except Stop:
                    if repair is None or service in INFRA:
                        raise
                    repair.add(service)
                found[service] = (item["Id"], item["State"]["StartedAt"], sorted(item["Mounts"], key=lambda m: m["Destination"]))
        for service in services:
            if service not in found and repair is not None and service not in INFRA:
                repair.add(service)
            else:
                require(service in found, service + " missing")
        return {s: found[s] for s in INFRA}

    def start(self, before, repair=None):
        recovering = repair is not None
        apps = [s for s in APPS if not recovering or s in repair]
        if apps:
            self.dc(*UP, "--wait", "--wait-timeout", "180", *apps, timeout=180 if recovering else 240)
        if not recovering or "caddy" in repair:
            self.dc(*UP, "--force-recreate", "caddy", timeout=30 if recovering else 90)
        require(self.inspect(SERVICES) == before, "infrastructure changed")
        for attempt in range(10):
            try:
                run("curl", "-kfsS", "-m", "2", self.values["APP_URL"] + "/api/health", label="HTTPS readiness", timeout=2)
                break
            except (Stop, subprocess.TimeoutExpired):
                if attempt == 9:
                    raise
                time.sleep(1)
        legal = "true" if self.values.get("LEGAL_PUBLISHED") == "true" else ""
        run(self.path / "scripts/smoke.sh", self.values["APP_URL"], env=dict(BASE, LEGAL=legal),
            label="smoke", timeout=40 if recovering else 100)
        if recovering:
            require(self.inspect(SERVICES) == before, "infrastructure changed during recovery")


def containers(*filters, all_states=False):
    return run("docker", "ps", "-aq" if all_states else "-q", "--filter",
               "label=com.docker.compose.project=" + PROJECT, *filters).decode().split()


def idle():
    require(not containers("--filter", "label=com.docker.compose.service=migrate"), "migration still running")


def ident(value):
    require(str(uuid.UUID(value)) == value, "invalid generation")
    return value


def generation(key):
    return Generation(STORE / ident(key))


def snapshot(source, dest, data):
    dest.mkdir(mode=0o700)
    (dest / "scripts").mkdir(mode=0o700)
    (dest / "infra").mkdir(mode=0o700)
    check(source / "scripts", True)
    check(source / "infra", True)
    for name in ("docker-compose.prod.yml", "Caddyfile"):
        atomic(dest / "infra" / name, check(source / "infra" / name).read_bytes())
    for item in (source / "scripts").iterdir():
        if item.is_file() or item.is_symlink():
            check(item)
            atomic(dest / "scripts" / item.name, item.read_bytes(), 0o700 if checks["executable"](item) else 0o600)
    atomic(dest / "infra/.env.prod", data)
    sync(dest)


def state(current=None, previous=None, pending=None):
    return dict(version=1, current=current, previous=previous, pending=pending)


def read_state():
    check(STORE, True, 0o700)
    doc = json.loads(check(STORE / "state.json", mode=0o600).read_bytes())
    require(set(doc) == set(state()) and doc["version"] == 1, "invalid state")
    for key in ("current", "previous", "pending"):
        if doc[key] is not None:
            ident(doc[key])
    if doc["current"]:
        require(doc["current"] not in (doc["previous"], doc["pending"]), "invalid pointers")
    else:
        require(not doc["previous"], "invalid initial state")
    return doc


def install_helpers(dest):
    dest.mkdir(exist_ok=True)
    check(dest, True)
    source = check(ROOT / TOOLS, True)
    for name in ("deploy", "rollback", "clean-images", "_prod", "restore-check", "preflight", "creem-products"):
        file = name + ".sh"
        data = check(source / file).read_bytes()
        target = dest / file
        if not target.exists() or check(target).read_bytes() != data or not os.access(target, os.X_OK):
            atomic(target, data, 0o700)
    for name in ("env-install.sh", "release.sh"):
        if (dest / name).exists():
            atomic(dest / name, b'#!/bin/sh\necho "Use the release workflow." >&2\nexit 1\n', 0o700)


def bootstrap(inventory):
    infra = ROOT / "infra"
    infra.mkdir(exist_ok=True)
    check(infra, True)
    if STORE.exists() or STORE.is_symlink():
        return read_state()
    require(shutil.disk_usage(ROOT).free > 0, "no free disk space")
    run("docker", "compose", "version")
    doc = state()
    # The verified copy survives a crash between retiring old scripts and publishing state.
    retired = ROOT / ".release.retired"
    if os.path.lexists(retired):
        check(retired, True, 0o700)
        if not (retired / "scripts").exists():
            shutil.rmtree(retired)
    if retired.exists():
        install_helpers(check(retired / "scripts", True))
        if not (ROOT / "scripts").exists():
            os.rename(check(retired / "helpers", True), ROOT / "scripts")
        install_helpers(ROOT / "scripts")
        os.rename(check(retired / "store", True, 0o700), STORE)
        sync(ROOT)
        return read_state()
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".initial.") as tmp:
        initial = Path(tmp) / "store"
        initial.mkdir()
        if any(os.path.lexists(infra / name) for name in (".current", ".candidate", ".images", ".previous", ".env.prod")):
            meta = checks["legacy_metadata"](infra, check, metadata)
            doc = import_legacy(meta, inventory, initial)
        else:
            require(not any(v.startswith(PROJECT + "_") for v in inventory)
                    and not containers(all_states=True), "missing infra/.current: verify installation and restore metadata before retry")
        save(initial / "state.json", doc)
        if doc["current"]:
            helpers = Path(tmp) / "helpers"
            shutil.copytree(initial / doc["current"] / "scripts", helpers)
            sync(helpers)
            sync(Path(tmp))
            os.rename(tmp, retired)
            sync(ROOT)
            os.rename(ROOT / "scripts", retired / "scripts")
            sync(retired)
            sync(ROOT)
            install_helpers(retired / "scripts")
            os.rename(retired / "helpers", ROOT / "scripts")
            sync(ROOT)
            initial = retired / "store"
        os.rename(initial, STORE)
        sync(ROOT)
    return doc


def import_legacy(meta, inventory, initial):
    require(PROJECT + "_pg" in inventory, "postgres volume missing")
    current = Generation(ROOT, meta, legacy=True)
    current.verify_images()
    current.inspect(SERVICES)
    key = str(uuid.uuid4())
    dest = initial / key
    snapshot(ROOT, dest, current.file.read_bytes())
    install_helpers(dest / "scripts")
    save(dest / "images.json", dict(meta, refs=current.refs, ids=current.ids, imported=True,
                                     source_scripts=current.scripts, installed_scripts=checks["script_digest"](dest, check)))
    save(dest / "runtime.yml", runtime(STORE / key / "infra/Caddyfile"))
    return state(key)


def runtime(caddy):
    return {"services": {"caddy": {"volumes": [f"{caddy}:/etc/caddy/Caddyfile:ro"]}}}


def reconcile():
    global PROBE_TIMEOUT
    doc = read_state()
    if doc["pending"] and doc["current"]:
        PROBE_TIMEOUT = 3
        idle()
        require(PROJECT + "_pg" in volumes(), "postgres volume missing")
        current = generation(doc["current"])
        current.verify_images()
        print(SAVED_WARNING, flush=True)
        repair = set()
        before = current.inspect(SERVICES, repair)
        current.start(before, repair)
        PROBE_TIMEOUT = 60
        save(STORE / "state.json", dict(doc, pending=None))
        print("recovered", doc["current"], flush=True)
    return read_state()


def staged(stage, current, meta, resume, refresh):
    check(stage, True, 0o700)
    data = check(stage / "settings", mode=0o600).read_bytes()
    baseline = resume or current
    install(stage, baseline.file if baseline else ROOT / "infra/.env.prod", data)
    if resume:
        require(resume.meta == meta and resume.file.read_bytes() == data, "resume original installation only")
        resume.verify_images()
        return resume
    source = current.path if refresh else stage
    scripts = current.scripts if refresh else checks["script_digest"](source, check)
    return source, data, meta, scripts


def prepare(proposal, current, previous, token, auth):
    source, data, meta, scripts = proposal
    values = settings(data)
    for saved in (current, previous):
        if saved and meta == saved.meta:
            identity = checks["identity"](source, meta["TAG"], saved.ids, values, scripts, check)
            if identity == saved.identity():
                if saved is not current:
                    saved = generation(saved.path.name)
                    saved.verify_images()
                return saved
    path = STORE / str(uuid.uuid4())
    snapshot(source, path, data)
    checks["candidate_settings"](path, values, current)
    target = Generation(path, meta)
    target.scripts = scripts
    if current:
        target.compatible(current)
    if token:
        services = ("web", "api", "faces", "migrate") if current else target.refs
        pull(target, [target.refs[s] for s in services], token, auth)
    target.verify_images()
    return target


def choose(args, doc, current, token, auth):
    action, *rest = args
    if action == "rollback":
        require(current and len(rest) <= 2, "rollback requires a current generation")
        tag = rest[0] if rest else ""
        if tag != current.meta["TAG"]:
            require(doc["previous"], "no saved previous generation")
            target = generation(doc["previous"])
            require(not tag or tag == target.meta["TAG"], "unknown rollback tag")
            target.verify_images()
            return target, False
        require(len(rest) == 2, "refresh requires rendered settings")
        meta = current.meta
    else:
        require(action == "activate" and len(rest) == 4 and (token or OVERLAY), "staged release required")
        meta = metadata(*rest[:3])
    stage = incoming(rest[-1])
    resume = generation(doc["pending"]) if doc["pending"] else None
    return staged(stage, current, meta, resume, action == "rollback"), True


def incoming(name):
    require(re.fullmatch(r"\.incoming\.[A-Za-z0-9_-]+", name), "invalid staging directory")
    return ROOT / name


def publish(args, doc, current, token, auth):
    deploy = args[0] == "activate"
    before = current.inspect(INFRA) if current else None
    target, candidate = choose(args, doc, current, token, auth)
    previous = None
    if doc["previous"]:
        try:
            previous = Generation(STORE / doc["previous"], diagnostic=True)
        except (OSError, Stop, ValueError, KeyError):
            if not deploy:
                raise
            print("warning: previous generation unavailable", flush=True)
    checks["distinct"]((current, previous))
    if candidate and not isinstance(target, Generation):
        target = prepare(target, current, previous, token, auth)
    if target is current:
        current.inspect(SERVICES)
        print("already published", current.path.name, flush=True)
        return
    checks["distinct"]((current, previous, target))
    if previous and target.path == previous.path:
        candidate = deploy = False
    if candidate:
        target.validate_candidate(current is None)
    else:
        target.compatible(current)
        print(SAVED_WARNING, flush=True)
    if current and deploy:
        current.dc("exec", "-T", "-u", "postgres", "backup", "pgbackrest", "--stanza=main",
                   "--type=incr", "backup", timeout=240)
    save(STORE / "state.json", dict(doc, pending=target.path.name))
    if not current:
        target.dc(*UP, "--no-recreate", "--wait", *INFRA, timeout=180)
        before = target.inspect(INFRA)
    if deploy:
        target.dc("--profile", "tools", "run", "--rm", "--no-deps", "-T", "migrate", timeout=300)
    target.start(before)
    save(STORE / "state.json", state(target.path.name, doc["current"]))
    print("published", target.path.name, target.meta["TAG"], flush=True)
    try:
        cleanup()
        if deploy and target.values.get("INDEXNOW_KEY") and not OVERLAY:
            run(target.path / "scripts/indexnow.sh", target.values["APP_URL"], target.values["INDEXNOW_KEY"])
    except Exception:
        print("post-publication task failed", flush=True)


def cleanup():
    doc = read_state()
    keep = [Generation(STORE / key, diagnostic=True) for key in
            {doc["current"], doc["previous"], doc["pending"]} if key]
    require(keep, "nothing published")
    checks["distinct"](keep)
    for saved in keep:
        saved.verify_images()
    refs = {ref for g in keep for ref in g.refs.values()}
    local = None
    for path in STORE.iterdir():
        if not path.is_dir() or path in [g.path for g in keep]:
            continue
        ident(path.name)
        check(path, True, 0o700)
        if (path / "images.json").exists() and not OVERLAY:
            saved = json.loads(check(path / "images.json", mode=0o600).read_bytes())
            images = references(metadata(saved["TAG"], saved["IMAGE_PREFIX"], saved["PG_TAG"]))
            if local is None:
                local = set(run("docker", "image", "ls", "--format", "{{.Repository}}:{{.Tag}}").decode().splitlines())
            candidates = {images[s] for s in (*APPS, "migrate")}
            if saved.get("ids") is None:
                candidates.intersection_update(saved["pulling"])
            for ref in (candidates - refs) & local:
                run("docker", "image", "rm", "--no-prune", ref)
                local.remove(ref)
        shutil.rmtree(path)


def execute(args, token, auth):
    inventory = volumes()
    doc = bootstrap(inventory)
    if doc["pending"] and doc["current"]:
        doc = reconcile()
    install_helpers(ROOT / "scripts")
    action = args[0]
    if action in ("recover", "status"):
        for key in ("current", "previous", "pending"):
            if doc[key]:
                try:
                    saved = Generation(STORE / doc[key], diagnostic=key == "previous" and action == "recover")
                    if key == "previous" and action == "status":
                        saved.verify_images()
                    print(key, doc[key], saved.meta["TAG"], flush=True)
                except Exception as error:
                    if key != "previous":
                        raise
                    if isinstance(error, Stop):
                        report(error)
                    print("warning: previous generation unavailable", doc[key], flush=True)
        return
    idle()
    current = generation(doc["current"]) if doc["current"] else None
    if current:
        require(PROJECT + "_pg" in inventory, "postgres volume missing")
        current.verify_images()
    elif not doc["pending"]:
        require(not any(v.startswith(PROJECT + "_") for v in inventory)
                and not containers(all_states=True), "unexpected existing installation")
    if action in ("products", "preflight"):
        require(not doc["pending"] and len(args) in (2, 3), "staged generation required")
        target = generation(args[1])
        target.verify_images()
        if args[1] not in (doc["current"], doc["previous"]):
            checks["candidate_settings"](target.path, target.values, current)
        if current:
            target.compatible(current)
        require(args[2:] in ([], ["--live"]) and (action == "products" or len(args) == 2), "invalid arguments")
        if action == "preflight":
            target.initial_tool("offline")
        if current:
            target.tool("creem-products.sh" if action == "products" else "preflight.sh", *args[2:])
        else:
            target.initial_tool(action, *args[2:])
        print(action, "completed", flush=True)
        return
    publish(args, doc, current, token, auth)


def report(error):
    print("release:", str(error) if isinstance(error, Stop) else type(error).__name__, file=sys.stderr, flush=True)


def bounded(seconds, function, *args):
    global DEADLINE
    child = os.fork()
    if not child:
        os.setpgid(0, 0)
        DEADLINE = time.monotonic() + seconds
        signal.alarm(seconds)
        try:
            function(*args)
        except BaseException as error:
            report(error)
            os._exit(1)
        os._exit(0)
    _, status = os.waitpid(child, 0)
    if status:
        try:
            os.killpg(child, signal.SIGKILL)
        except ProcessLookupError:
            pass
    return status == 0


def supervise(args, token):
    fd = checks["lock"](ROOT)
    # Only the installed entry point can normalize a legacy deployment.
    if Path(__file__).name == "release" and not os.path.lexists(STORE):
        checks["legacy_permissions"](ROOT)
    check(ROOT, True)
    for abandoned in ROOT.glob(".release.auth.*"):
        shutil.rmtree(check(abandoned, True, 0o700))
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".release.auth.") as auth:
        action = args[0]
        limit = 1140 if action == "activate" else 540
        end = time.monotonic() + min(limit, float(os.environ.get("RELEASE_UNTIL", "inf")) - time.time())
        reserve = RECOVERY if action in ("activate", "rollback") else 0
        seconds = int(end - time.monotonic()) - reserve
        require(seconds > 0, "insufficient release time")
        ok = bounded(seconds, execute, args, token, auth)
        if not ok and STORE.exists() and args[0] in ("activate", "rollback"):
            remaining = min(reserve, int(end - time.monotonic()))
            if remaining > 0:
                bounded(remaining, reconcile)
        return ok


def detached(args, token):
    # The SSH process only waits. Its departure cannot close the supervisor's output.
    with tempfile.TemporaryFile() as output:
        child = os.fork()
        if not child:
            os.setsid()
            os.dup2(output.fileno(), 1)
            os.dup2(output.fileno(), 2)
            os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
            try:
                try:
                    ok = supervise(args, token)
                finally:
                    if args[0] in ("activate", "rollback") and args[-1].startswith(".incoming."):
                        shutil.rmtree(incoming(args[-1]), ignore_errors=True)
            except BaseException as error:
                report(error)
                os._exit(1)
            os._exit(0 if ok else 1)
        _, status = os.waitpid(child, 0)
        output.seek(0)
        shutil.copyfileobj(output, sys.stdout.buffer)
        return int(status != 0)


def main(args):
    global ROOT, STORE, PROJECT, OVERLAY, BASE
    os.umask(0o077)
    require(sys.version_info >= (3, 12), "Python 3.12 required")
    if args[0] == "--install" and Path(__file__).name == "release-driver.py":
        BASE = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"]}
        install(Path(args[1]).absolute(), Path(args[2]), sys.stdin.buffer.read(), standalone=True)
        return 0
    if args[0] == "--rehearsal":
        require(Path(__file__).name == "release-driver.py", "local rehearsal only")
        ROOT, PROJECT, OVERLAY = Path(args[1]).resolve(), args[2], Path(args[3]).resolve()
        require(ROOT != Path("/opt/qr-album") and re.fullmatch("rehearsal-[0-9a-f]{16}", PROJECT)
                and OVERLAY.parent == ROOT and check(ROOT, True, 0o700), "invalid rehearsal")
        args = args[4:]
    STORE = ROOT / ".releases"
    BASE = {k: os.environ[k] for k in ("HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CERT_PATH",
                                      "DOCKER_TLS_VERIFY", "XDG_RUNTIME_DIR") if k in os.environ}
    BASE["PATH"] = PATH
    os.chdir(ROOT)
    return detached(args, sys.stdin.buffer.read() if args[0] == "activate" and not OVERLAY else b"")


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception as error:
        report(error)
        sys.exit(1)
