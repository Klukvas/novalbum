#!/usr/bin/env python3
"""Exercise the release protocol on local, disposable installations."""
import json
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
from test_env_render import ROOT, SCRIPTS, CREEM_PRODUCTS, GENERATED, Case, fake, required_secrets, write_executable


class ContextTest(Case):
    def test_contexts(self):
        for folder in (ROOT, ROOT / "services/faces"):
            with self.subTest(folder=folder.name):
                context = self.tmp / folder.name
                context.mkdir()
                if (folder / ".dockerignore").exists():
                    shutil.copy(folder / ".dockerignore", context)
                for name in (".env.example", ".env", "infra/.env.prod", "a/b/.env.example",
                             "a/.env.rehearsal", ".releases/id/settings", "x/.incoming.temp/token",
                             "y/.release.lock", "z/.releases/state.json", "public"):
                    path = context / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text("synthetic")
                dest = self.tmp / ("out-" + folder.name)
                subprocess.run(["docker", "build", "--no-cache", "-o", str(dest), "-f", "-", context],
                               input=b"FROM scratch\nCOPY . /\n", check=True, env=dict(os.environ, BUILDX_CONFIG=str(self.tmp / "buildx")), stdout=subprocess.PIPE)
                expected = {"public", ".env.example"} if folder == ROOT else {"public"}
                self.assertEqual({str(f.relative_to(dest)) for f in dest.rglob("*") if f.is_file()}, expected)

    def test_dollars(self):
        from release_checks import environment
        value = "synthetic$$a$$$b"
        for key, source in (("PGBACKREST_REPO1_CIPHER_PASS", "BACKUP_PASSPHRASE"),
                            ("PGBACKREST_REPO1_S3_KEY_SECRET", "BACKUP_S3_SECRET_KEY"),
                            ("APP_SECRET", "APP_SECRET")):
            for rendered in (value, value.replace("$", "$$")):
                self.assertEqual(environment({"environment": {key: rendered}}, {source: value}), {key: value})

    def test_generation_config(self):
        import runpy
        import uuid
        driver = runpy.run_path(str(SCRIPTS / "release-driver.py"))
        root = self.tmp.resolve()
        project = "rehearsal-" + uuid.uuid4().hex[:16]
        driver["Generation"].dc.__globals__.update(ROOT=root, PROJECT=project,
                                                   BASE={k: os.environ[k] for k in ("PATH", "HOME")})
        (root / "scripts").mkdir()
        (root / "infra").mkdir()
        for name in ("_prod", "smoke", "preflight", "creem-products"):
            shutil.copy2(SCRIPTS / (name + ".sh"), root / "scripts")
        for name in ("Caddyfile", "docker-compose.prod.yml"):
            shutil.copy2(ROOT / "infra" / name, root / "infra")
        path = root / "infra/.env.prod"
        result = self.render("--out", str(path), secrets=required_secrets(), variables={"APP_URL": "https://local.test"})
        self.assertEqual(result.returncode, 0)
        meta = driver["metadata"](OLD, PREFIX, PG)
        legacy = driver["Generation"](root, meta, legacy=True)
        dest = root / str(uuid.uuid4())
        driver["snapshot"](root, dest, path.read_bytes())
        target = driver["Generation"](dest, driver["metadata"](TAG, PREFIX, PG))
        target.compatible(legacy)
        services = target.config["services"]
        self.assertEqual(services["postgres"]["build"]["context"], str(root / "infra/backup"))
        bind = next(m for m in services["caddy"]["volumes"] if m["type"] == "bind")
        self.assertEqual(bind["source"], str(dest / "infra/Caddyfile"))
        self.assertTrue(bind["read_only"])
        for group in ("volumes", "networks"):
            self.assertEqual(target.config[group], legacy.config[group])
        for name in INFRA:
            self.assertTrue(services[name] == legacy.config["services"][name], name + " differs")
        changed = dest / "infra/.env.prod"
        changed.write_text(changed.read_text().replace("BACKUP_PING_URL=\n", "BACKUP_PING_URL='https://monitor.test'\n"))
        with self.assertRaisesRegex(driver["Stop"], "backup differs"):
            driver["Generation"](dest, target.meta).compatible(legacy)


class RollbackTest(Case):
    def test_rollback_uses_saved_generation(self):
        for name in ("scripts", "infra", "bin"):
            (self.tmp / name).mkdir()
        for name in ("rollback.sh", "_prod.sh"):
            shutil.copy2(SCRIPTS / name, self.tmp / "scripts")
        write_executable(self.tmp / "scripts/smoke.sh", '#!/bin/bash\nexit 0\n')
        write_executable(self.tmp / "bin/docker", '#!/bin/bash\necho "$*" >> calls\n')
        (self.tmp / "infra/.previous").write_text("0123456789ab")
        (self.tmp / "infra/.env.prod").write_text("APP_URL=https://current.test\n")
        result = subprocess.run(["scripts/rollback.sh"], cwd=self.tmp, capture_output=True,
                                env=dict(os.environ, PATH=f"{self.tmp}/bin:{os.environ['PATH']}"))
        self.assertNotEqual(result.returncode, 0, "accepted a tag without saved settings")
        self.assertFalse((self.tmp / "calls").exists())

# These shims run in the temporary server root. Files persist across CLI invocations.
TAG = "abcdef123456"
OLD = "0123456789ab"
PG = "17-0d6616c95a70"
PREFIX = "ghcr.io/test/"
APPS = ("web", "api", "worker", "faces")
INFRA = ("postgres", "redis", "backup")
ALL = (*INFRA, *APPS, "caddy")


def secrets():
    return dict(required_secrets(), **{key: fake(key).ljust(48, "x") for key in GENERATED},
                CREEM_API_KEY="creem_test_" + fake("api"))


def variables(host, **extra):
    return dict(APP_HOST=host, APP_URL="https://" + host, CREEM_PRODUCTS=CREEM_PRODUCTS,
                MEDIA_URL="https://media.test", CLOUDFLARE_ZONE_ID="local", **extra)


def event(name):
    with open("events", "a") as out:
        print(name, file=out)
    faults = Path("faults")
    if faults.exists() and faults.read_text().splitlines():
        first, *rest = faults.read_text().splitlines()
        action, phase = first.split()
        if phase == name:
            faults.write_text("\n".join(rest))
            if action == "kill":
                os.kill(os.getpid() if sys.argv[1] == "server" else os.getppid(), 9)
            if action == "pause":
                import time
                time.sleep(1)
                return
            sys.exit(1)


def model(tag, settings, caddy):
    services = {}
    for service in (*ALL, "migrate"):
        name = {"worker": "api", "backup": "postgres"}.get(service, service)
        ref = PREFIX + "qr-album-" + name + ":" + (PG if name == "postgres" else tag)
        cfg = {"image": {"redis": "redis:7-alpine", "caddy": "caddy:2-alpine"}.get(name, ref)}
        if service in (*APPS, "migrate"):
            cfg.update(environment=settings, healthcheck={"test": ["CMD", "true"]})
        if name == "postgres":
            cfg["environment"] = {"PGBACKREST_REPO1_CIPHER_PASS": settings["BACKUP_PASSPHRASE"]}
            cfg["volumes"] = [dict(type="volume", source="pg", target="/pg"),
                              dict(type="volume", source="pgsocket", target="/socket")]
            if service == "postgres":
                cfg.update(command=["postgres", "-c", "archive_mode=on"], shm_size="268435456",
                           healthcheck=dict(test=["CMD-SHELL", "pg_isready -U app -d app"], interval="5s", retries=24))
            else:
                cfg["entrypoint"] = ["backup.sh"]
            cfg["mem_limit"] = settings.get("POSTGRES_MEMORY") or "2g"
        if service == "caddy":
            cfg["volumes"] = [dict(type="bind", source=str(caddy), target="/etc/caddy/Caddyfile", read_only=True)]
        services[service] = cfg
    return dict(services=services, volumes={k: {"name": "qr-album_" + k} for k in ("pg", "pgsocket")}, networks={"default": {}})


def container(name, tag, settings, caddy):
    # Independent inspect fixture, including image defaults and nanosecond durations.
    labels = {"com.docker.compose.project": "qr-album", "com.docker.compose.service": name,
              "com.docker.compose.oneoff": "False"}
    repo = {"worker": "api", "backup": "postgres"}.get(name, name)
    image = {"redis": "redis:7-alpine", "caddy": "caddy:2-alpine"}.get(name,
             PREFIX + "qr-album-" + repo + ":" + (PG if repo == "postgres" else tag))
    config = dict(Image=image, Env=["DEFAULT=ok"], Labels=labels, Cmd=["default"], Entrypoint=["init"])
    host = dict(Memory=0, CpuShares=0, ShmSize=67108864)
    mounts = []
    if name in APPS:
        config["Env"] += [k + "=" + v for k, v in settings.items()]
        config["Healthcheck"] = dict(Test=["CMD", "true"])
    if name in ("postgres", "backup"):
        config["Env"].append("PGBACKREST_REPO1_CIPHER_PASS=" + settings["BACKUP_PASSPHRASE"])
        host["Memory"] = 2147483648
        mounts = [dict(Type="volume", Name="qr-album_" + k, Destination=d, RW=True)
                  for k, d in (("pg", "/pg"), ("pgsocket", "/socket"))]
        if name == "postgres":
            host["ShmSize"] = 268435456
            config.update(Cmd=["postgres", "-c", "archive_mode=on"],
                          Healthcheck=dict(Test=["CMD-SHELL", "pg_isready -U app -d app"], Interval=5000000000, Retries=24))
        else:
            config.update(Entrypoint=["backup.sh"], Cmd=None)
    if name == "caddy":
        mounts = [dict(Type="bind", Source=str(caddy), Destination="/etc/caddy/Caddyfile", RW=False)]
    return dict(Id=name, Image="id-" + image, Config=config, HostConfig=host,
                State=dict(Running=True, StartedAt="before", Health=dict(Status="healthy")), Mounts=mounts)


def read(name):
    return json.loads(Path(name).read_text())


def write(name, data):
    Path(name).write_text(json.dumps(data))


def compose(args, live):
    from test_env_render import file_values
    assert args[:4] == ["-p", "qr-album", "--project-directory", str(Path.cwd() / "infra")]
    env = Path(args[5])
    assert str(env) == os.environ["APP_ENV_FILE"] and env.is_absolute()
    assert not {"COMPOSE_FILE", "REHEARSAL", "APP_SECRET", "PREFLIGHT_ARGS"} & os.environ.keys()
    cfg = model(os.environ["TAG"], file_values(env.read_text()), env.parent / "Caddyfile")
    args = args[6:]
    while args[0] in ("-f", "--profile"):
        args = args[2:]
    if args[0] == "config":
        print(json.dumps(cfg))
    elif args[0] == "exec":
        assert args[1:] == ["-T", "-u", "postgres", "backup", "pgbackrest", "--stanza=main", "--type=incr", "backup"]
        event("backup-" + os.environ["TAG"])
    elif args[0] == "run":
        assert "--no-deps" in args
        if "dist/preflight.js" in args:
            print(fake("preflight"), flush=True)
            event("preflight")
        elif "scripts/creem-products.mjs" in args:
            if Path("faults").exists() and Path("faults").read_text():
                print(fake("products"), flush=True)
            print('CREEM_PRODUCTS={"event:once":"prod_123"}', flush=True)
            event("products")
        else:
            assert args == ["run", "--rm", "--no-deps", "-T", "migrate"]
            assert read(".releases/state.json")["pending"]
            event("migration")
    elif args[0] == "up":
        assert args[:6] == ["up", "-d", "--no-build", "--pull", "never", "--no-deps"]
        doc = read(".releases/state.json")
        assert doc["pending"]
        if args[6] == "--no-recreate":
            assert not doc["current"]
            names = INFRA
        elif args[6] == "--force-recreate":
            names = ("caddy",)
        else:
            assert args[6:9] == ["--wait", "--wait-timeout", "180"]
            names = tuple(args[9:])
            assert names and set(names) <= set(APPS)
        assert args[-len(names):] == list(names)
        for name in names:
            if name in INFRA and name in live:
                continue
            live[name] = container(name, os.environ["TAG"], file_values(env.read_text()), env.parent / "Caddyfile")
            write("live", live)
            event(name)
    else:
        raise AssertionError(args[0])


def docker(args):
    live, images = read("live"), read("images")
    if args[0] == "volume":
        event("volume")
        if "postgres" in live:
            print("qr-album_pg")
    elif args[0] == "ps":
        if "label=com.docker.compose.service=migrate" in args:
            if Path("migrating").exists():
                print("busy")
        else:
            print(*live)
    elif args[0] == "inspect":
        if Path("shuffle").exists() and Path(".releases/state.json").exists() and read(".releases/state.json")["pending"]:
            live["postgres"]["Mounts"].reverse()
        print(json.dumps(list(live.values())))
        if Path(".releases/state.json").exists() and read(".releases/state.json")["pending"]:
            event("health")
    elif args[0] == "exec":
        sys.stdout.buffer.write(Path(live["caddy"]["Mounts"][0]["Source"]).read_bytes())
    elif args[0] == "run":
        assert "--pull" in args and "never" in args
        if "validate" in args:
            assert "--network" in args
            event("validate")
        elif "--network" in args:
            assert args[args.index("--network") + 1] == "none"
            assert "wantedProducts" in args[-1]
            event("offline")
            # Same node command and compiled production schema as the network-disabled container.
            inputs = {args[i+1]: os.environ[args[i+1]] for i, flag in enumerate(args) if flag == "-e" and i < len(args)-2}
            result = subprocess.run(["node", *args[-2:]], cwd=ROOT / "apps/api",
                                    env=dict(inputs, PATH=os.environ["PATH"]), capture_output=True)
            if result.returncode:
                sys.exit(1)
        else:
            assert not live or not read(".releases/state.json")["current"]
            if "dist/preflight.js" in args:
                event("preflight")
            else:
                print('CREEM_PRODUCTS={"event:once":"prod_123"}', flush=True)
                event("products")
    elif args[0] == "pull":
        import base64
        auth = Path(os.environ["DOCKER_CONFIG"])
        assert auth.stat().st_mode & 0o777 == 0o700
        assert read(auth / "config.json") == {"auths": {"ghcr.io": {
            "auth": base64.b64encode(("github:" + fake("token")).encode()).decode()}}}
        if not (auth / "checked").exists():
            (auth / "checked").touch()
            event("auth")
        assert args[1] in ("redis:7-alpine", "caddy:2-alpine", PREFIX + "qr-album-postgres:" + PG) or args[1].endswith((":" + TAG, ":" + OLD, ":aaaaaaaaaaaa"))
        assert not args[1].endswith(":" + PG) or not live
        images[args[1]] = "id-" + args[1]
        write("images", images)
        event("pull-" + args[1].split(":")[0].split("-")[-1])
    elif args[:2] == ["image", "ls"]:
        print("\n".join(images))
    elif args[:2] == ["image", "inspect"]:
        print(json.dumps([dict(Id=images[r], Config={"Env": ["DEFAULT=ok"], "Cmd": ["default"], "Entrypoint": ["init"]}) for r in args[2:]]))
    elif args[:2] == ["image", "rm"]:
        del images[args[-1]]
        write("images", images)
        event("cleanup")
    elif args == ["compose", "version"]:
        print("compose")
    elif args[0] == "compose":
        compose(args[1:], live)
    else:
        raise AssertionError(args[0])


def fast_shim(real):
    # Reuse the Docker shim in the worker for the fault matrix. The other cases
    # exercise the executable shim, including its process boundary and stdin.
    import contextlib
    import io

    def command(*cmd, **kwargs):
        if cmd[0] != "docker":
            return real(*cmd, **kwargs)
        env = os.environ
        try:
            os.environ = kwargs.get("env", real.__globals__["BASE"])
            with contextlib.redirect_stdout(io.TextIOWrapper(io.BytesIO())) as output:
                docker([str(arg) for arg in cmd[1:]])
                output.flush()
                return output.buffer.getvalue()
        finally:
            os.environ = env

    return command


def server(args):
    import runpy
    driver = runpy.run_path("release")["main"]
    driver.__globals__.update(ROOT=Path.cwd(), PATH=os.environ["PATH"])
    if Path("matrix").exists():
        driver.__globals__["run"] = fast_shim(driver.__globals__["run"])
    original = os.replace

    def replace(src, dest):
        if Path(dest).name == "state.json":
            phase = "pending" if read(src)["pending"] else "publish"
            event("before-" + phase)
            original(src, dest)
            event("after-" + phase)
        else:
            original(src, dest)

    rename = os.rename

    def change(src, dest):
        rename(src, dest)
        if Path(dest).name in (".release.retired", "scripts", ".releases"):
            event("rename-" + str(Path(dest).absolute().relative_to(Path.cwd())))

    os.rename = change
    os.replace = replace
    return driver(args)


SSH = r"""#!/bin/bash
set -eu
echo "$*" >> "$SERVER/ssh"
[[ "$*" == *"StrictHostKeyChecking=yes"* ]] || exit 1
cmd=${!#}
exec /bin/bash -c "${cmd//\/opt\/qr-album/$SERVER}"
"""
GIT = r"""#!/bin/bash
set -eu
[ "$1" = archive ]
exec tar cf - -C "$SERVER/package" scripts infra
"""


class ReleaseFixture(Case):
    def setUp(self):
        super().setUp()
        self.tmp = self.tmp.resolve()
        for folder in ("infra", "scripts", "bin", "package/infra", "package/scripts"):
            (self.tmp / folder).mkdir(parents=True)
        self.env = dict(PATH=f"{self.tmp}/bin:{os.environ['PATH']}", SERVER=str(self.tmp), HOME=str(self.tmp),
                        TAG=TAG, PG_TAG=PG, IMAGE_PREFIX=PREFIX, HOST="test", TOKEN=fake("token"),
                        HOST_KEY="test ssh-ed25519 test", SSH_KEY=fake("ssh"), APP_SECRET="conflict",
                        COMPOSE_FILE="bad", REHEARSAL="yes", PREFLIGHT_ARGS="conflict",
                        VARS_JSON=json.dumps(variables("new.test")), SECRETS_JSON=json.dumps(secrets()))
        write_executable(self.tmp / "bin/ssh", SSH)
        write_executable(self.tmp / "bin/curl", '#!/bin/sh\necho ready >> events\n')
        write_executable(self.tmp / "bin/docker-credential-pass", '#!/bin/sh\ntouch helper-called\nexit 1\n')
        write_executable(self.tmp / "bin/git", GIT)
        test = f'"{sys.executable}" -S "{Path(__file__).resolve()}"'
        write_executable(self.tmp / "bin/python3", f'''#!/bin/bash
if [[ "$1" = "./release" ]]; then shift; exec {test} server "$@"; fi
exec "{sys.executable}" "$@"
''')
        write_executable(self.tmp / "bin/docker", f'#!/bin/bash\nexec {test} docker "$@"\n')
        for path in (self.tmp, self.tmp / "package"):
            for name in ("_prod.sh", "preflight.sh", "creem-products.sh"):
                shutil.copy2(SCRIPTS / name, path / "scripts")
            write_executable(path / "scripts/smoke.sh", f'#!/bin/bash\nexec {test} smoke "$1"\n')
            (path / "infra/Caddyfile").write_text(path.name)
            (path / "infra/docker-compose.prod.yml").write_text(path.name)
        self.store = self.tmp / ".releases"
        self.initialize()

    def initialize(self, **overrides):
        from test_env_render import file_values
        infra = self.tmp / "infra"
        (infra / ".images").write_text(f"IMAGE_PREFIX={PREFIX}\nPG_TAG={PG}\n")
        (infra / ".current").write_text(OLD)
        (infra / ".candidate").write_text(TAG)
        options = variables("old.test", LEGAL_PUBLISHED="true", LEGAL_ADDRESS="Kyiv", LEGAL_DATE="01.01.2030")
        proc = self.render("--out", str(infra / ".env.prod"), secrets=secrets(), variables={**options, **overrides})
        self.assertEqual(proc.returncode, 0)
        values = file_values((infra / ".env.prod").read_text())
        write(self.tmp / "live", {s: container(s, OLD, values, infra / "Caddyfile") for s in ALL})
        write(self.tmp / "images", {c["Config"]["Image"]: c["Image"] for c in (container(s, OLD, values, infra / "Caddyfile") for s in (*ALL, "migrate"))})

    def call(self, *args, success=True, **extra):
        cmd = ["./release", *args[1:]] if args and args[0] == "server" else [SCRIPTS / "release.sh", *args]
        if "VARS_JSON" in extra:
            overrides = json.loads(extra["VARS_JSON"])
            host = overrides.get("APP_URL", "https://new.test").split("://")[1]
            extra["VARS_JSON"] = json.dumps({**variables(host), **overrides})
        proc = subprocess.run(cmd, cwd=self.tmp, capture_output=True, text=True, env=dict(self.env, **extra), timeout=45)
        self.assert_clean(proc)
        self.assertEqual(proc.returncode == 0, success, proc.stdout + proc.stderr)
        self.assertNotIn("FAKESECRET", (self.tmp / "ssh").read_text())
        self.assertFalse((self.tmp / "helper-called").exists())
        self.assertFalse(list(self.tmp.glob(".release.auth.*")))
        return proc.stdout

    def state(self):
        return read(self.store / "state.json")

    def events(self):
        return (self.tmp / "events").read_text().splitlines()

    def faults(self, *steps):
        (self.tmp / "faults").write_text("\n".join(steps))


class ReleaseTest(ReleaseFixture):
    def test_recovery_before_switch(self):
        for phase in ("migration", "api"):
            with self.subTest(phase):
                self.faults("fail " + phase)
                n = len(self.events()) if (self.tmp / "events").exists() else 0
                self.call(success=False)
                events = self.events()[n:]
                self.assertIn(phase, events)
                self.assertIsNone(self.state()["pending"])
                self.assertEqual([x for x in events if x in ALL], [] if phase == "migration" else ["web", "api"] * 2)
                self.assertIn("smoke", events)

    def test_broken_previous(self):
        self.call()
        original = self.state()
        (self.store / original["previous"] / "runtime.yml").unlink()
        self.call("server", "rollback", success=False)
        self.assertEqual(self.state(), original)
        self.assertIn("warning", self.call(TAG="aaaaaaaaaaaa"))
        self.assertEqual(self.state()["previous"], original["current"])

    def test_refresh_replay(self):
        self.call()
        self.faults("kill after-publish")
        self.call("rollback", VARS_JSON='{"LOG_LEVEL":"warn"}', success=False)
        published = self.state()
        self.assertFalse((self.tmp / "faults").read_text())
        self.call("rollback", VARS_JSON='{"LOG_LEVEL":"warn"}')
        self.assertEqual(self.state(), published)
        self.assertEqual(self.events().count("web"), 2)

    def test_offline_schema(self):
        for key, value in (("METRICS_TOKEN", "short"), ("CREEM_PRODUCTS", "{}"), ("BILLING_DRIVER", "fake"),
                           ("CREEM_API_KEY", fake("wrong-mode")), ("MAIL_DRIVER", "bad")):
            with self.subTest(key):
                opts = {"SKIP_PREFLIGHT": "yes"}
                values = secrets()
                (values if key in values else opts)[key] = value
                self.call(success=False, VARS_JSON=json.dumps(opts), SECRETS_JSON=json.dumps(values))
                self.assertEqual(self.events()[-1], "offline")
                self.assertNotIn("migration", self.events())
        self.call(VARS_JSON='{"SKIP_PREFLIGHT":"yes"}')

    def test_legacy_modes_and_abandoned_auth(self):
        import fcntl
        source = self.tmp / "infra/Caddyfile"
        source.chmod(0o664)
        self.assertIn("chmod", self.call(success=False))
        source.chmod(0o644)
        auth = self.tmp / ".release.auth.abandoned"
        auth.mkdir(mode=0o700)
        (auth / "config.json").write_text(fake("abandoned"))
        with (self.tmp / ".release.lock").open() as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            proc = subprocess.run(["./release", "recover"], cwd=self.tmp, env=self.env, capture_output=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertTrue(auth.exists())
        old = os.umask(0o002)
        try:
            for path in (self.tmp / "package").rglob("*"):
                path.chmod(0o775 if os.access(path, os.X_OK) else 0o664)
            self.call()
        finally:
            os.umask(old)
        for key in ("current", "previous"):
            for path in (self.store / self.state()[key]).rglob("*"):
                self.assertEqual(path.stat().st_mode & 0o077, 0)

    def test_retry_publication(self):
        self.call(success=False, SECRETS_JSON="{}")
        original = self.state()["current"]
        self.faults("kill after-publish")
        self.call(success=False)
        doc = self.state()
        self.assertEqual(doc["previous"], original)
        images = read(self.tmp / "images")
        self.call()
        self.assertEqual(self.state(), doc)
        self.assertEqual(read(self.tmp / "images"), images)
        self.assertEqual(self.events().count("migration"), 1)
        self.call("rollback", TAG="")
        self.assertEqual(self.state()["current"], original)
        self.assertIn("https://old.test true", self.events())

    def test_effective_config(self):
        for section, key, value in (("Config", "Cmd", ["postgres"]), ("Config", "Entrypoint", []),
                                    ("HostConfig", "Memory", 0), ("HostConfig", "ShmSize", 0),
                                    ("Config", "Healthcheck", {"Test": ["NONE"]})):
            with self.subTest(key=key):
                live = read(self.tmp / "live")
                live["postgres"][section][key] = value
                write(self.tmp / "live", live)
                self.assertIn("postgres " + key, self.call(success=False))
                self.assertFalse(self.store.exists())
                self.initialize()

    def test_safety(self):
        for key in ("POSTGRES_USER", "POSTGRES_DB"):
            self.call(success=False, VARS_JSON=json.dumps({key: "x unsafe"}))
        self.call(success=False, VARS_JSON='{"SKIP_PREFLIGHT":"yes","CREEM_LIVE":"true","LEGAL_PUBLISHED":"false"}')
        self.assertNotIn("migration", self.events())

    def test_unsafe_bootstrap(self):
        marker = self.tmp / "executed"
        release = self.tmp / "release"
        write_executable(release, "#!/bin/sh\ntouch executed\n")
        release.chmod(0o777)
        self.call(success=False)
        self.assertFalse(marker.exists())
        release.unlink()
        tools = self.tmp / ".release.tools"
        tools.symlink_to(self.tmp / "scripts")
        self.call(success=False)
        self.assertFalse(release.exists())
        tools.unlink()
        self.tmp.chmod(0o777)
        self.call(success=False)
        self.assertFalse(release.exists())

    def test_bootstrap_failures(self):
        self.bootstrap_fault("fail")

    def test_bootstrap_interruptions(self):
        self.bootstrap_fault("kill")

    def bootstrap_fault(self, fault):
        for name in ("deploy", "rollback", "clean-images", "release", "env-install"):
            write_executable(self.tmp / "scripts" / (name + ".sh"), "#!/bin/sh\necho legacy\n")
        self.faults(*(fault + " rename-" + name for name in
                      (".release.retired", ".release.retired/scripts", "scripts", ".releases")))
        for remaining in (3, 2, 1, 0):
            self.call(success=False)
            self.assertEqual(len((self.tmp / "faults").read_text().splitlines()), remaining)
            if remaining == 3:
                self.assertIn("legacy", (self.tmp / "scripts/deploy.sh").read_text())
            elif remaining == 2:
                self.assertFalse((self.tmp / "scripts").exists())
            else:
                for name in ("deploy", "rollback", "clean-images", "release", "env-install"):
                    self.assertNotIn("legacy", (self.tmp / "scripts" / (name + ".sh")).read_text())
            self.assertEqual(self.store.exists(), remaining == 0)
        imported = self.state()
        self.call()
        self.assertEqual(self.state()["previous"], imported["current"])

    def test_abandoned_pull(self):
        self.faults("kill pull-faces")
        self.call(success=False)
        old = self.state()["current"]
        pulled = {ref for ref in read(self.tmp / "images") if ref.endswith(":" + TAG)}
        self.assertEqual(len(pulled), 2)
        self.call(TAG="aaaaaaaaaaaa")
        self.assertEqual(self.state()["previous"], old)
        self.assertFalse(pulled.intersection(read(self.tmp / "images")))
        self.assertEqual(self.events().count("cleanup"), len(pulled))

    def test_oneoff_mount_order_and_readiness(self):
        live = read(self.tmp / "live")
        one = live["check"] = container("backup", OLD, {"BACKUP_PASSPHRASE": "unused"}, "")
        one["Config"]["Labels"]["com.docker.compose.oneoff"] = "True"
        write(self.tmp / "live", live)
        (self.tmp / "shuffle").touch()
        write_executable(self.tmp / "bin/curl", '#!/bin/sh\necho ready >> events\n[ -f retry ] || { touch retry; exit 1; }\n')
        self.call(VARS_JSON='{"SKIP_PREFLIGHT":"yes"}')
        self.assertEqual(self.events().count("ready"), 2)
        self.assertIn("offline", self.events())
        self.assertNotIn("preflight", self.events())
        self.assertLess(self.events().index("ready"), self.events().index("smoke"))

    def test_shared_budget(self):
        import re
        import time
        for action, budget in (([], 1200), (["rollback"], 600)):
            start = int(time.time())
            self.call(*action)
            finish = int(time.time())
            ends = re.findall(r"export RELEASE_UNTIL=(\d+)", (self.tmp / "ssh").read_text())[-2:]
            self.assertEqual(len(ends), 2)
            self.assertEqual(ends[0], ends[1])
            # release.sh reads whole seconds after its interpreter has started.
            issued = int(ends[0]) - (budget - 60)
            self.assertLessEqual(start, issued)
            self.assertLessEqual(issued, finish)
        before = self.state()
        self.call("server", "rollback", RELEASE_UNTIL=str(int(time.time()) + 329), success=False)
        self.assertEqual(self.state(), before)

    def test_roundtrip(self):
        self.call()
        doc = self.state()
        self.assertEqual(doc["pending"], None)
        self.assertTrue(doc["previous"])
        self.assertEqual(read(self.store / doc["previous"] / "images.json")["TAG"], OLD)
        self.assertEqual((self.tmp / "scripts/deploy.sh").read_bytes(), (SCRIPTS / "deploy.sh").read_bytes())
        order = ["auth", "pull-api", "validate", "preflight", "backup-" + OLD, "after-pending",
                 "migration", *APPS, "caddy", "health", "smoke", "after-publish"]
        events = self.events()
        self.assertEqual([x for x in events[events.index("auth"):] if x in order], order)
        self.call("rollback", TAG="aaaaaaaaaaaa", success=False)
        self.call("rollback", TAG=TAG, SECRETS_JSON="{}", success=False)
        self.assertEqual(self.state(), doc)
        self.call("rollback", TAG=OLD, SECRETS_JSON="{}")
        self.assertEqual(self.state()["current"], doc["previous"])
        self.assertIn("https://old.test true", self.events())
        self.call("rollback", TAG="", SECRETS_JSON="{}")
        self.assertEqual(self.state(), doc)
        self.call("rollback", VARS_JSON='{"APP_URL":"https://refresh.test"}')
        self.assertEqual(self.state()["previous"], doc["current"])
        self.assertIn("https://refresh.test ", self.events())
        self.call("rollback", TAG="")
        self.assertEqual(self.state()["current"], doc["current"])
        self.assertEqual(self.events().count("migration"), 1)
        self.assertEqual(self.events().count("auth"), 1)

    def test_saved_legacy_settings(self):
        self.initialize(SKIP_PREFLIGHT="yes", CREEM_PRODUCTS="{}")
        (self.tmp / "matrix").touch()
        self.call(success=False, SECRETS_JSON="{}")
        legacy = self.state()
        self.assertTrue(legacy["current"])
        self.assertIsNone(legacy["previous"])
        self.call()
        deployed = self.state()
        self.assertEqual(deployed["previous"], legacy["current"])
        images = read(self.tmp / "images")
        start = len(self.events())
        output = self.call("rollback", TAG="", SECRETS_JSON="{}")
        self.assertIn("warning", output)
        restored = dict(legacy, previous=deployed["current"])
        self.assertEqual(self.state(), restored)
        live = read(self.tmp / "live")
        self.assertIn("CREEM_PRODUCTS={}", live["api"]["Config"]["Env"])
        self.assertIn("SKIP_PREFLIGHT=yes", live["api"]["Config"]["Env"])
        self.faults("kill caddy")
        output = self.call("server", "rollback", success=False)
        self.assertIn("recovered", output)
        self.assertGreaterEqual(output.count("warning"), 2)
        self.assertEqual(self.state(), restored)
        self.assertEqual(read(self.tmp / "live"), live)
        self.assertEqual(read(self.tmp / "images"), images)
        events = self.events()[start:]
        self.assertFalse(set(events) & {*INFRA, "validate", "offline", "preflight", "migration", "backup-" + OLD})
        self.assertEqual(events.count("https://old.test true"), 2)

    def test_legacy_database_name(self):
        self.initialize(POSTGRES_DB="legacy-db")
        self.call(success=False, SECRETS_JSON="{}")
        self.assertTrue(self.state()["current"])
        self.call("server", "recover")

    def test_saved_checks(self):
        (self.tmp / "matrix").touch()
        self.initialize(DEPLOY_CONFIRMED="no")
        write_executable(self.tmp / "scripts/validate-release.sh", "#!/bin/sh\nexit 1\n")
        self.call()
        doc = self.state()
        saved = self.store / doc["previous"] / "infra/.env.prod"
        original = saved.read_bytes()
        for key in ("APP_SECRET", "POSTGRES_PASSWORD", "BACKUP_PASSPHRASE"):
            with self.subTest(key):
                saved.write_bytes(original.replace(fake(key).encode(), fake("changed").encode()))
                self.assertIn(key + " differs", self.call("server", "rollback", success=False))
                self.assertEqual(self.state(), doc)
        saved.write_bytes(original)
        self.call("server", "rollback")
        self.assertEqual(self.state()["current"], doc["previous"])

    def test_legacy_mounts(self):
        original = read(self.tmp / "live")
        (self.tmp / "matrix").touch()
        for service in ALL:
            with self.subTest(service):
                live = read(self.tmp / "live")
                live[service]["Mounts"].append(dict(Type="bind", Source=fake("source"), Destination="/extra", RW=True))
                write(self.tmp / "live", live)
                self.assertIn(service + " mount", self.call(success=False))
                self.assertFalse(self.store.exists())
                write(self.tmp / "live", original)
        for change in ({"Type": "volume"}, {"RW": True}, {"Source": fake("other")}, {}):
            with self.subTest(field=list(change)):
                live = read(self.tmp / "live")
                mounts = live["caddy"]["Mounts"]
                if change:
                    mounts[0].update(change)
                else:
                    mounts.append(mounts[0])
                write(self.tmp / "live", live)
                self.assertIn("caddy mount", self.call(success=False))
                self.assertFalse(self.store.exists())
                write(self.tmp / "live", original)
        self.assertNotIn("auth", self.events())

    def test_legacy_metadata(self):
        infra = self.tmp / "infra"
        for name in (".current", ".candidate", ".images", ".env.prod", "Caddyfile", "docker-compose.prod.yml"):
            with self.subTest(name):
                path = infra / name
                path.rename(self.tmp / "missing")
                try:
                    output = self.call(success=False)
                finally:
                    (self.tmp / "missing").rename(path)
                self.assertIn("infra/" + name, output)
                self.assertIn("restore", output)
                self.assertFalse(self.store.exists())
        for key in ("IMAGE_PREFIX", "PG_TAG"):
            with self.subTest(key):
                (infra / ".images").write_text(f"OTHER={fake('hidden')}\n" +
                    ("PG_TAG=" + PG if key == "IMAGE_PREFIX" else "IMAGE_PREFIX=" + PREFIX))
                output = self.call(success=False)
                self.assertIn("infra/.images key " + key, output)
                self.assertIn("restore", output)
                self.assertFalse(self.store.exists())

    def test_import_mismatches(self):
        live = read(self.tmp / "live")
        for service, key in (("web", "Image"), ("worker", "Image"), ("postgres", "Image"), ("api", "Env")):
            item = live[service]
            if key == "Env":
                item["Config"]["Env"].append("UNEXPECTED=" + fake("hidden"))
            else:
                item[key] = "different"
            write(self.tmp / "live", live)
            self.assertIn(service, self.call(success=False))
            self.assertFalse(self.store.exists())
            self.initialize()
            live = read(self.tmp / "live")
        self.assertNotIn("auth", self.events())

    def test_gates(self):
        self.call(success=False, SECRETS_JSON="{}")
        original = self.state()
        self.assertTrue(original["current"])
        self.assertFalse(original["previous"])
        for vars in ({"POSTGRES_MEMORY": "3g"}, {"DEPLOY_CONFIRMED": "no"}):
            self.call(success=False, VARS_JSON=json.dumps(vars))
        self.call(success=False, SECRETS_JSON=json.dumps(dict(secrets(), APP_SECRET=fake("changed"))))
        self.call(success=False, PG_TAG="17-123456abcdef")
        self.faults("fail preflight")
        self.call(success=False)
        staged = [p for p in self.store.iterdir() if p.is_dir() and p.name != original["current"]
                  and (p / "images.json").exists()]
        self.call("server", "preflight", staged[-1].name)
        self.assertIn("prod_123", self.call("server", "products", staged[-1].name, "--live"))
        self.faults("fail products")
        self.call("server", "products", staged[-1].name, success=False)
        write_executable(self.tmp / "package/scripts/validate-release.sh", "#!/bin/bash\nexit 1\n")
        self.call(success=False, VARS_JSON='{"SKIP_PREFLIGHT":"yes"}')
        self.assertEqual(self.state(), original)
        self.assertNotIn("migration", self.events())
        self.assertNotIn("web", self.events())
        self.assertIn("products", self.events())
        self.assertNotIn("backup-" + OLD, self.events())

    def test_before_activation(self):
        self.call(success=False, SECRETS_JSON="{}")
        original = self.state()
        self.call("server", "rollback", success=False)
        for phase in ("volume", "auth", "pull-api", "pull-faces", "pull-migrate", "pull-web", "validate"):
            with self.subTest(phase):
                self.faults("fail " + phase)
                self.call(success=False)
                self.assertFalse((self.tmp / "faults").read_text())
                self.assertEqual(self.state(), original)
                self.assertNotIn("web", self.events())
        self.call()
        self.assertEqual(self.state()["previous"], original["current"])

    def test_corrupt_state(self):
        self.call(success=False, SECRETS_JSON="{}")
        original = self.state()
        path = self.store / "state.json"
        for change in (dict(version=2), dict(current="../bad"), dict(previous=original["current"])):
            write(path, dict(original, **change))
            self.call("server", "recover", success=False)
        write(path, original)
        path.chmod(0o644)
        self.call("server", "recover", success=False)
        path.chmod(0o600)
        path.rename(self.tmp / "outside")
        path.symlink_to(self.tmp / "outside")
        self.call("server", "recover", success=False)
        self.assertNotIn("web", self.events())

    def test_missing_image_and_lock(self):
        import fcntl
        self.call()
        original = self.state()
        with (self.tmp / ".release.lock").open() as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.call("server", "rollback", success=False)
        images = read(self.tmp / "images")
        images[PREFIX + "qr-album-web:" + OLD] = "changed"
        write(self.tmp / "images", images)
        self.assertIn("web local image changed", self.call("server", "rollback", success=False))
        del images[PREFIX + "qr-album-web:" + OLD]
        write(self.tmp / "images", images)
        self.assertIn("web local image inspection failed", self.call("server", "rollback", success=False))
        self.assertEqual(self.state(), original)
        self.assertEqual(self.events().count("web"), 1)

    def test_pending_recovery(self):
        self.call()
        doc = self.state()
        images = read(self.tmp / "images")
        self.faults("kill caddy", "fail web")
        self.call("server", "rollback", success=False)
        pending = dict(doc, pending=doc["previous"])
        self.assertEqual(self.state(), pending)
        (self.tmp / "migrating").touch()
        self.call("server", "recover", success=False)
        self.assertEqual(self.state(), pending)
        (self.tmp / "migrating").unlink()
        live = read(self.tmp / "live")
        del live["worker"]
        write(self.tmp / "live", live)
        self.call(success=False, SECRETS_JSON="{}")
        self.assertEqual(self.state(), doc)
        self.call("server", "recover")
        self.assertEqual(self.state(), doc)
        self.assertEqual(images, read(self.tmp / "images"))

    def test_empty_resume(self):
        for name in (".current", ".candidate", ".images", ".env.prod"):
            (self.tmp / "infra" / name).unlink()
        write(self.tmp / "live", {})
        write(self.tmp / "images", {})
        self.faults("fail preflight")
        self.call(success=False)
        self.assertIsNone(self.state()["pending"])
        self.assertTrue({"pull-postgres", "pull-redis", "pull-caddy"} <= set(self.events()))
        self.assertEqual(read(self.tmp / "live"), {})
        staged = next(p.name for p in self.store.iterdir() if p.is_dir())
        self.call("server", "products", staged)
        self.assertIn("products", self.events())
        self.faults("kill postgres")
        self.call(success=False)
        pending = self.state()
        self.assertIsNone(pending["current"])
        self.assertTrue(pending["pending"])
        self.call(success=False, VARS_JSON='{"LOG_LEVEL":"warn"}')
        self.call("server", "rollback", success=False)
        self.assertEqual(self.state(), pending)
        self.call()
        self.assertEqual(self.state()["current"], pending["pending"])
        for service in INFRA:
            self.assertEqual(self.events().count(service), 1)

    def test_initial_interruptions(self):
        self.initial_mutations("kill")

    def test_initial_failures(self):
        self.initial_mutations("fail")

    def initial_mutations(self, fault):
        for name in (".current", ".candidate", ".images", ".env.prod"):
            (self.tmp / "infra" / name).unlink()
        write(self.tmp / "live", {})
        write(self.tmp / "images", {})
        (self.tmp / "matrix").touch()
        for phase in ("pull-caddy", "pull-api", "pull-faces", "pull-migrate", "pull-postgres",
                      "pull-web", "pull-redis", "before-pending", "after-pending", *INFRA):
            with self.subTest(phase):
                self.faults(fault + " " + phase)
                self.call(success=False)
                self.assertFalse((self.tmp / "faults").read_text())
                self.assertIsNone(self.state()["current"])
                if phase in INFRA:
                    self.assertTrue(self.state()["pending"])
                    self.assertIn(phase, read(self.tmp / "live"))
        self.call()
        self.assertIsNone(self.state()["previous"])
        for service in INFRA:
            self.assertEqual(self.events().count(service), 1)

    def test_cleanup_failure(self):
        self.cleanup_fault("fail")

    def test_cleanup_interruption(self):
        self.cleanup_fault("kill")

    def cleanup_fault(self, fault):
        self.call()
        before = self.state()
        self.faults(fault + " cleanup")
        self.call(TAG="aaaaaaaaaaaa", success=fault == "fail")
        after = self.state()
        self.assertEqual(after["previous"], before["current"])
        self.assertIsNone(after["pending"])
        self.call(TAG="aaaaaaaaaaaa")
        self.assertEqual(self.state(), after)
        self.call("server", "rollback")
        self.assertEqual(self.state()["current"], before["current"])
        self.assertFalse(any(ref.endswith(":" + OLD) for ref in read(self.tmp / "images")))

    def test_disconnect(self):
        import time
        self.call()
        previous = self.state()["previous"]
        self.faults("pause caddy")
        with subprocess.Popen(["./release", "rollback"], env=self.env, cwd=self.tmp,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as client:
            for _ in range(250):
                if not (self.tmp / "faults").read_text():
                    break
                time.sleep(.05)
            client.kill()
        for _ in range(250):
            if self.state()["current"] == previous:
                return
            time.sleep(.05)
        self.fail("detached rollback did not finish")

    def test_mutations(self):
        self.call()
        (self.tmp / "matrix").touch()
        before = self.state()
        images = read(self.tmp / "images")
        live = read(self.tmp / "live")
        phases = ("before-pending", "after-pending", *APPS, "caddy", "health", "smoke", "before-publish", "after-publish")
        for action in ("rollback", "refresh", "deploy"):
            for phase in ((*phases, "migration", "backup-" + TAG) if action == "deploy" else phases):
                for fault in ("fail", "kill"):
                    with self.subTest(action=action, phase=phase, fault=fault):
                        self.faults(fault + " " + phase)
                        # A saved match would intentionally skip backup and migration.
                        host = f"{action}-{phase}-{fault}.test"
                        self.attempt(action, host)
                        self.assertFalse((self.tmp / "faults").read_text(), "phase not reached")
                        if phase == "after-publish":
                            self.assertEqual(self.state()["previous"], before["current"])
                            self.assertIsNone(self.state()["pending"])
                            published = self.state()
                            if action in ("deploy", "refresh"):
                                self.attempt(action, host, success=True)
                                self.assertEqual(self.state(), published)
                            self.assertEqual(read(self.tmp / "images"), images)
                            self.call("server", "rollback")
                            before = self.state()
                            retained = {ref for key in ("current", "previous")
                                        for ref in read(self.store / before[key] / "images.json")["refs"].values()}
                            images = {ref: images[ref] for ref in retained}
                            self.assertEqual(read(self.tmp / "live"), live)
                        else:
                            self.assertEqual(self.state(), before)
                            self.assertEqual(read(self.tmp / "live"), live)
                        self.assertEqual(read(self.tmp / "images"), images)
                        self.assertFalse(set(INFRA) & set(self.events()))

    def attempt(self, action, host, success=False):
        if action == "rollback":
            return self.call("server", "rollback", success=False)
        stage = self.tmp / ".incoming.attempt"
        shutil.copytree(self.tmp / "package", stage)
        stage.chmod(0o700)
        proc = self.render("--out", str(stage / "settings"), secrets=secrets(),
                           variables=variables(host))
        self.assertEqual(proc.returncode, 0)
        if action == "refresh":
            return self.call("server", "rollback", TAG, stage.name, success=success)
        proc = subprocess.run(["./release", "activate", TAG, PREFIX, PG, stage.name], cwd=self.tmp,
                              input=fake("token"), env=self.env, text=True, capture_output=True, timeout=30)
        self.assert_clean(proc)
        self.assertEqual(proc.returncode == 0, success, proc.stdout)


class MachineTest(ReleaseFixture):
    """Run each distinct state/input edge once, then walk all words over those edges."""
    def setUp(self):
        import contextlib
        import io
        import runpy
        from unittest.mock import patch
        super().setUp()
        self.enterContext(contextlib.chdir(self.tmp))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.addCleanup(os.umask, os.umask(0o077))
        self.driver = d = runpy.run_path(str(SCRIPTS / "release-driver.py"))["execute"].__globals__
        self.trace = []
        self.failure = None
        self.enterContext(patch(__name__ + ".event", self.record))
        self.enterContext(patch("os.fsync", lambda fd: None))
        replace = os.replace

        def commit(src, dst):
            publishing = Path(dst).name == "state.json" and not read(src)["pending"]
            if publishing:
                self.record("before-publish")
            replace(src, dst)
            if publishing:
                self.record("after-publish")

        self.enterContext(patch("os.replace", commit))
        docker_command = fast_shim(d["run"])

        def command(*cmd, **kwargs):
            if cmd[0] == "docker" and not (cmd[1] == "run" and "-e" in cmd and "node" in cmd):
                return docker_command(*cmd, **kwargs)
            self.record(Path(cmd[0]).name)
            return b""

        d.update(ROOT=self.tmp, STORE=self.store, BASE={"PATH": "/bin"}, run=command)
        tools = Path(".release.tools")
        tools.mkdir()
        for name in ("deploy", "rollback", "clean-images", "_prod", "restore-check", "preflight", "creem-products"):
            shutil.copy2(SCRIPTS / (name + ".sh"), tools)
        self.stage = Path(".incoming.machine")
        self.stage.mkdir()
        for folder in ("scripts", "infra"):
            shutil.copytree(folder, self.stage / folder)
        self.original = Path("infra/.env.prod").read_bytes()
        self.changed = self.original.replace(b"old.test", b"changed.test")
        self.pool = Path("pool")
        self.pool.mkdir()
        self.fixtures = {}
        self.cache = {}

    def record(self, name):
        self.trace.append(name)
        if name == self.failure:
            self.failure = None
            raise self.driver["Stop"]("injected " + name)

    def capture(self):
        from test_env_render import file_values
        doc = self.state()
        images = read("images")
        live = read("live")
        saved = {}
        for path in self.store.iterdir():
            if path.is_dir():
                meta = read(path / "images.json")
                values = file_values((path / "infra/.env.prod").read_text())
                saved[path.name] = (meta["TAG"], values["APP_HOST"] == "changed.test", meta.get("imported", False))
                if not (self.pool / path.name).exists():
                    shutil.copytree(path, self.pool / path.name, copy_function=os.link)
        active = tuple(saved.get(doc[k]) for k in ("current", "previous", "pending"))
        # Keep abandoned candidates and extra image refs in the cache key too.
        key = (active, tuple(sorted(saved.values())), tuple(sorted(images)))
        self.fixtures.setdefault(key, (doc, tuple(saved), live, images))
        for name in doc["current"], doc["previous"], doc["pending"]:
            if name:
                meta = read(self.store / name / "images.json")
                for service, ref in meta["refs"].items():
                    self.assertEqual(images.get(ref), meta["ids"][service])
        if doc["current"]:
            current = self.driver["generation"](doc["current"])
            current.verify_images()
            current.inspect(ALL)
        if doc["previous"]:
            target, candidate = self.driver["choose"](["rollback"], doc, current, None, None)
            target.compatible(current)
            self.assertFalse(candidate)
            self.assertEqual(target.path.name, doc["previous"])
        return key

    def restore(self, key):
        doc, names, live, images = self.fixtures[key]
        for path in self.store.iterdir():
            if path.is_dir() and path.name not in names:
                shutil.rmtree(path)
        for name in names:
            if not (self.store / name).exists():
                shutil.copytree(self.pool / name, self.store / name, copy_function=os.link)
        write(self.store / "state.json", doc)
        write("live", live)
        write("images", images)
        self.trace.clear()

    def step(self, key, request, fault):
        if (key, request, fault) in self.cache:
            return self.cache[key, request, fault]
        self.restore(key)
        d = self.driver
        old = self.state()
        current, previous, pending = key[0]
        action, tag, changed = request
        deploy = action == "activate"
        rollback = not deploy and (not current or tag != current[0])
        if rollback:
            want = previous if previous and tag in ("", previous[0]) else None
            args = ["rollback", tag]
        else:
            want = (tag, changed)
            if pending and pending[:2] != want:
                want = None
            args = [action, tag, *([PREFIX, PG] if deploy else []), self.stage.name]
            (self.stage / "settings").write_bytes(self.changed if changed else self.original)
        equal = want and current and want[:2] == current[:2]
        swap = want and previous and want[:2] == previous[:2]
        self.failure = fault if want and not equal else None
        failed = False
        try:
            d["execute"](args, fake("token").encode() if deploy else None, self.tmp)
        except d["Stop"]:
            failed = True
            d["reconcile"]()
        self.assertIsNone(self.failure)
        self.assertEqual(failed, not want or bool(fault and not equal))
        result = self.state()
        if not want or equal:
            self.assertEqual(result, old)
            self.assertFalse(set(self.trace) & {*ALL, "migration", "after-publish"})
            self.assertEqual({p.name for p in self.store.iterdir() if p.is_dir()}, set(self.fixtures[key][1]))
        elif fault and fault != "after-publish":
            self.assertEqual(result["current"], old["current"])
            self.assertEqual(result["previous"], old["previous"])
            self.assertEqual(bool(result["pending"]), not current)
        else:
            self.assertEqual(result["previous"], old["current"])
            self.assertIsNone(result["pending"])
            if swap or pending:
                self.assertEqual(result["current"], old["previous" if swap else "pending"])
            self.assertEqual(self.trace.count("migration"), int(deploy and not swap))
        if current or pending:
            self.assertFalse(set(INFRA) & set(self.trace))
        after = self.capture()
        if want and (not fault or fault == "after-publish"):
            self.assertEqual(after[0][0][:2], want[:2])
        if after[0][1]:
            self.assertNotEqual(after[0][0][:2], after[0][1][:2])
        self.cache[key, request, fault] = after
        return after

    def test_cleanup_guards(self):
        import uuid
        d = self.driver
        d["execute"](["recover"], None, None)
        first = self.capture()
        second = self.step(first, ("activate", TAG, False), None)
        self.step(second, ("activate", "aaaaaaaaaaaa", False), "before-publish")
        doc = self.state()
        orphan = next(p for p in self.store.iterdir() if p.is_dir() and p.name not in doc.values())
        path = self.store / "state.json"
        write(path, dict(doc, pending=orphan.name))
        images = read("images")
        d["cleanup"]()
        self.assertEqual(read("images"), images)
        self.assertTrue(orphan.exists())
        copy = self.store / str(uuid.uuid4())
        shutil.copytree(self.store / doc["current"], copy)
        write(copy / "runtime.yml", d["runtime"](copy / "infra/Caddyfile"))
        for duplicate in ("previous", "pending"):
            write(path, dict(doc, **{duplicate: copy.name}))
            with self.assertRaisesRegex(d["Stop"], "duplicate generation content"):
                d["cleanup"]()
            self.assertTrue(orphan.exists())
            self.assertEqual(read("images"), images)
        write(path, dict(doc, previous=copy.name))
        with self.assertRaisesRegex(d["Stop"], "duplicate generation content"):
            d["execute"](["rollback"], None, None)

    def test_identity(self):
        d = self.driver
        d["execute"](["recover"], None, None)
        old = self.state()
        (self.stage / "settings").write_bytes(b"# different header\n" + self.original)
        request = ["activate", OLD, PREFIX, PG, self.stage.name]
        d["execute"](request, fake("token").encode(), self.tmp)
        self.assertEqual(self.state(), old)
        script = self.stage / "scripts/smoke.sh"
        script.write_bytes(script.read_bytes() + b"# revision\n")
        d["execute"](request, fake("token").encode(), self.tmp)
        self.assertEqual(self.state()["previous"], old["current"])
        current = d["generation"](self.state()["current"])
        baseline = current.identity()
        current.ids["web"] = "different"
        self.assertNotEqual(current.identity(), baseline)
        for name in ("Caddyfile", "docker-compose.prod.yml"):
            current = d["generation"](self.state()["current"])
            original = current.identity()
            path = current.infra / name
            path.write_bytes(path.read_bytes() + b"# revision\n")
            self.assertNotEqual(current.identity(), original)

    def test_sequences(self):
        tags = (OLD, TAG, "aaaaaaaaaaaa")
        depth = int(os.environ.get("RELEASE_DEPTH", "5"))
        self.assertIn(depth, (4, 5))
        count = 0

        def walk(key, last, path):
            nonlocal count
            current, previous, pending = key[0]
            tag, changed = current[:2] if current else ("", False)
            alternate = pending[0] if pending else tags[(tags.index(tag) + 1) % 3] if current else OLD
            deploy = ("activate", alternate, False)
            back = ("rollback", "", False)
            requests = [*(("activate", t, False) for t in tags), ("rollback", tag, changed),
                        ("rollback", tag, not changed), back, ("rollback", previous[0] if previous else TAG, False),
                        deploy, back, deploy, deploy, last]
            for i, request in enumerate(requests):
                label = path + (i,)
                fault = {7: "smoke.sh", 8: "smoke.sh", 9: "before-publish", 10: "after-publish"}.get(i)
                try:
                    after = self.step(key, request, fault)
                except AssertionError as error:
                    raise AssertionError(f"{start} {label}: {error}") from error
                count += 1
                if len(label) < depth:
                    walk(after, request, label)

        for start in ("legacy", "empty"):
            if start == "empty":
                shutil.rmtree(self.store)
                shutil.rmtree(".release.retired")
                for name in (".current", ".candidate", ".images", ".env.prod"):
                    (Path("infra") / name).unlink()
                write("live", {})
                write("images", {})
            self.driver["execute"](["recover"], None, None)
            walk(self.capture(), ("rollback", "", False), ())
        self.assertEqual(count, 2 * sum(12 ** n for n in range(1, depth + 1)))
        print(f"depth {depth}: {count} prefixes, {len(self.cache)} driver transitions", file=sys.stderr)


def ssh_rollback(root, project):
    """Exercise the saved rollback in the disposable rehearsal network over real SSH."""
    import re
    import time
    import uuid

    assert re.fullmatch("rehearsal-[a-f0-9]{16}", project)
    assert root.is_absolute() and root != Path("/opt/qr-album") and (root / "overlay.yml").is_file()
    state = root / ".releases/state.json"
    before = read(state)
    assert before["previous"] and not before["pending"]
    image = "rehearsal-sshd-" + uuid.uuid4().hex

    def docker_cli(*args, **kwargs):
        return subprocess.check_output(["docker", *args], text=True, **kwargs).strip()

    # Keys live only in this container. The server listens on its own loopback.
    build = """FROM docker:27-cli AS cli
FROM python:3.13-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends openssh-server curl && mkdir /run/sshd && rm /etc/ssh/ssh_host_*
COPY --from=cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
"""
    session = r"""
set -eu
ssh-keygen -A >/dev/null
mkdir -p /root/.ssh
ssh-keygen -q -t ed25519 -N '' -f /root/.ssh/id_ed25519
cp /root/.ssh/id_ed25519.pub /root/.ssh/authorized_keys
echo "127.0.0.1 $(cat /etc/ssh/ssh_host_ed25519_key.pub)" > /root/.ssh/known_hosts
/usr/sbin/sshd -o ListenAddress=127.0.0.1 -o PasswordAuthentication=no
cat > /usr/local/bin/curl <<'SH'
#!/bin/sh
exec /usr/bin/curl --connect-to localhost:8443:caddy:8443 "$@"
SH
mv /usr/local/bin/docker /usr/bin/docker
cat > /usr/local/bin/docker <<'SH'
#!/bin/sh
case "$*" in
  *" --force-recreate caddy")
    if [ -f /tmp/interrupt ]; then
      set -eu
      rm /tmp/interrupt
      project=$3
      worker=$(/usr/bin/docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=worker)
      old=$(/usr/bin/docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=caddy)
      # Hold the disposable worker through its full stop grace period during recovery.
      /usr/bin/docker exec "$worker" sh -ec 'read -r child rest < /proc/1/task/1/children || test -n "$child"; kill -STOP "$child"'
      shift
      /usr/local/libexec/docker/cli-plugins/docker-compose "$@" </dev/null &
      pid=$!
      /usr/bin/docker wait "$old" >/dev/null
      kill -KILL "$pid"
      wait "$pid" || test "$?" = 137
      date +%s > /tmp/interrupted
      exit 1
    fi
    [ -f /tmp/ready ] || exec /usr/bin/docker "$@"
    /usr/bin/docker "$@" </dev/null &
    pid=$!
    touch /tmp/replacing
    wait "$pid"
    exit $? ;;
esac
exec /usr/bin/docker "$@"
SH
chmod +x /usr/local/bin/curl /usr/local/bin/docker
touch /tmp/interrupt
if python3 /qa/release-driver.py --rehearsal "$1" "$2" "$1/overlay.yml" rollback; then exit 1; fi
test -s /tmp/interrupted
elapsed=$(( $(date +%s) - $(cat /tmp/interrupted) ))
test "$elapsed" -ge 120 && test "$elapsed" -lt 330 || exit 1
echo "Killed Compose during Caddy recreation, recovered in ${elapsed}s"
python3 - "$1" "$3" <<'PY'
import json, sys
from pathlib import Path
assert json.loads((Path(sys.argv[1]) / ".releases/state.json").read_bytes()) == json.loads(sys.argv[2])
PY
touch /tmp/ready
ssh -tt -o BatchMode=yes 127.0.0.1 "python3 /qa/release-driver.py --rehearsal '$1' '$2' '$1/overlay.yml' rollback" </dev/null &
client=$!
while [ ! -f /tmp/replacing ]; do kill -0 "$client"; sleep .05; done
kill -KILL "$client"
wait "$client" || true
echo "SSH disconnected during Caddy replacement"
"""
    server = None
    try:
        docker_cli("build", "-q", "-t", image, "-", input=build)
        server = docker_cli("run", "-d", "--rm", "--network", project + "_default",
                            "-v", "/var/run/docker.sock:/var/run/docker.sock",
                            "-v", f"{root}:{root}", "-v", f"{SCRIPTS}:/qa:ro", image, "sleep", "590")
        print(docker_cli("exec", server, "bash", "-ec", session, "test", str(root), project, json.dumps(before), timeout=480))
        for _ in range(270):
            after = read(state)
            if not after["pending"]:
                assert after == dict(before, current=before["previous"], previous=before["current"]), after
                print("Detached rollback published the saved generation")
                return
            time.sleep(1)
        raise AssertionError("detached rollback timed out")
    finally:
        if server:
            docker_cli("rm", "-f", server)
        docker_cli("image", "rm", "--no-prune", image)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--ssh-rollback"]:
        sys.exit(ssh_rollback(Path(sys.argv[2]), sys.argv[3]))
    if sys.argv[1:2] == ["server"]:
        sys.exit(server(sys.argv[2:]))
    if sys.argv[1:2] == ["docker"]:
        sys.exit(docker(sys.argv[2:]))
    if sys.argv[1:2] == ["smoke"]:
        event(sys.argv[2] + " " + os.environ["LEGAL"])
        sys.exit(event("smoke"))
    unittest.main()
