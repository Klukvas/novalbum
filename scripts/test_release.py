#!/usr/bin/env python3
"""Exercise the release protocol on local, disposable installations."""
import json
import os
import re
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch
from pathlib import Path

sys.dont_write_bytecode = True
from test_env_render import ROOT, SCRIPTS, CREEM_PRODUCTS, GENERATED, Case, fake, required_secrets, write_executable


BRAND = set("NEXT_PUBLIC_BRAND_" + k for k in "NAME DOMAIN SUPPORT_EMAIL ABUSE_EMAIL LEGAL_ENTITY".split())
COMMON = set("""NODE_ENV DATABASE_URL REDIS_URL APP_URL MEDIA_URL FACES_URL FACES_TOKEN FACE_THRESHOLD FACES_ENABLED FACES_EU_ENABLED
BILLING_DRIVER CREEM_API_KEY CREEM_LIVE CREEM_PRODUCTS GOOGLE_API_KEY CLOUDFLARE_ZONE_ID CLOUDFLARE_API_TOKEN
SENTRY_DSN APP_RELEASE LOG_LEVEL S3_ENDPOINT S3_PUBLIC_ENDPOINT S3_REGION S3_ACCESS_KEY S3_SECRET_KEY S3_PATH_STYLE
S3_BUCKET_ORIGINALS S3_BUCKET_MEDIA S3_BUCKET_ARCHIVE MEDIA_S3_ENDPOINT MEDIA_S3_REGION MEDIA_S3_ACCESS_KEY
MEDIA_S3_SECRET_KEY""".split())
API = COMMON | BRAND | set("""PORT APP_SECRET TRUST_PROXY METRICS_TOKEN TURNSTILE_SECRET
CREEM_WEBHOOK_SECRET YEARLY_BILLING LEGAL_PUBLISHED LEGAL_DATE""".split())
WORKER = COMMON | set("""NEXT_PUBLIC_BRAND_NAME WORKER_PORT MAIL_DRIVER MAIL_FROM SMTP_URL BREVO_API_KEY
IMAGE_CONCURRENCY VIDEO_CONCURRENCY IMPORT_MAX_GB ARCHIVE_DRIVER ARCHIVE_MONTHS""".split())
INPUTS = {
    "api": API, "worker": WORKER,
    "web": BRAND | set("""NODE_ENV PORT HOSTNAME API_URL APP_URL MEDIA_URL S3_PUBLIC_ENDPOINT S3_PATH_STYLE
        SENTRY_DSN_WEB APP_RELEASE TURNSTILE_SITE_KEY YEARLY_BILLING BILLING_DRIVER FACES_ENABLED FACES_EU_ENABLED ARCHIVE_MONTHS
        LEGAL_PUBLISHED LEGAL_ADDRESS LEGAL_DATE DEMO_ALBUM_TOKEN GOOGLE_SITE_VERIFICATION
        BING_SITE_VERIFICATION INDEXNOW_KEY METRILARK_KEY""".split()),
    "faces": {"FACES_TOKEN", "SENTRY_DSN", "APP_RELEASE", "FACE_MIN_SCORE", "FACE_MIN_SIZE", "ORT_THREADS"},
    "migrate": {"DATABASE_URL", "NODE_ENV"}, "caddy": {"APP_HOST", "ACME_EMAIL"},
    "products": {"CREEM_API_KEY", "NEXT_PUBLIC_BRAND_NAME", "YEARLY_BILLING"},
    "preflight": API | WORKER | set("""APP_HOST POSTGRES_PASSWORD BACKUP_PASSPHRASE BACKUP_PING_URL
        BACKUP_S3_ENDPOINT BACKUP_S3_REGION BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY BACKUP_S3_SECRET_KEY
        TURNSTILE_SITE_KEY LEGAL_PUBLISHED LEGAL_ADDRESS LEGAL_DATE""".split()),
}
FIXED = dict(NODE_ENV="production", FACES_URL="http://faces:8100", WORKER_PORT="4001",
             HOSTNAME="0.0.0.0", API_URL="http://api:4000", FACE_MIN_SCORE="0.8", FACE_MIN_SIZE="32", ORT_THREADS="1",
             APP_RELEASE="abcdef123456")


class ServiceTest(Case):
    def test_reads(self):
        def names(file, pattern=r"\b(?:env|process\.env)\.([A-Z][A-Z_0-9]*)"):
            return set(re.findall(pattern, file.read_text()))

        self.assertEqual(names(ROOT / "config/brand.ts", r"env\('([A-Z_]+)'"), BRAND)
        self.assertEqual(names(ROOT / "config/plans.ts"), {"YEARLY_BILLING", "ARCHIVE_MONTHS"})
        web = set().union(*(names(f) for f in (ROOT / "apps/web/src").rglob("*.ts*")), names(ROOT / "apps/web/next.config.ts"))
        self.assertEqual(web | BRAND | {"PORT", "HOSTNAME", "ARCHIVE_MONTHS"}, INPUTS["web"])
        faces = set().union(*(names(f, r'os\.(?:environ(?:\.get)?|getenv)[(\[]["\']([A-Z_]+)') for f in (ROOT / "services/faces").glob("*.py")))
        self.assertEqual(faces, INPUTS["faces"])
        self.assertEqual(names(ROOT / "infra/Caddyfile", r"\{\$([A-Z_]+)"), INPUTS["caddy"])
        self.assertEqual(names(SCRIPTS / "creem-products.mjs") - {"CREEM_URL"} | {"NEXT_PUBLIC_BRAND_NAME", "YEARLY_BILLING"}, INPUTS["products"])
        src = ROOT / "apps/api/src"
        self.assertNotIn("core/db", (src / "seed.ts").read_text())
        self.assertEqual(names(src / "seed.ts") | names(src.parent / "prisma.config.ts") | {"NODE_ENV"}, INPUTS["migrate"])
        # Shared providers are used by both Nest modules. HTTP handlers sign requests
        # and verify webhooks. Only background jobs send mail and download imports.
        reads = {"api": set(BRAND), "worker": {"ARCHIVE_MONTHS", "NEXT_PUBLIC_BRAND_NAME"}}
        for f in src.rglob("*.ts"):
            if f.name.endswith(".test.ts") or f.name in ("seed.ts", "env.ts", "preflight.ts"):
                continue
            keys = names(f) - {"GOOGLE_DRIVE_URL", "IMPORT_ALLOW_LOCAL"}
            if f.name.endswith(".controller.ts") or f.name in ("main.ts", "http.ts", "http-app.ts", "crypto.ts"):
                reads["api"].update(keys)
            elif f.parent.name == "jobs" or f.name in ("worker.ts", "archive.ts", "mail.ts", "import-source.ts"):
                reads["worker"].update(keys)
            else:
                reads["api"].update(keys)
                reads["worker"].update(keys - ({"CREEM_WEBHOOK_SECRET", "PORT"} if f.name in ("creem.ts", "fake.ts") else set()))
        self.assertEqual(reads, {"api": API, "worker": WORKER})
        self.assertFalse(names(src / "preflight.ts", r"\b(?:env|e|process\.env)\.([A-Z_0-9]+)") - INPUTS["preflight"] - {"REHEARSAL", "CREEM_URL"})
        from release_checks import OFFLINE_KEYS
        schema = names(src / "core/env.ts", r"(?m)^  ([A-Z_0-9]+):")
        self.assertFalse(schema - API - WORKER - {"IMPORT_ALLOW_LOCAL", "GOOGLE_DRIVE_URL"})
        self.assertFalse(schema - OFFLINE_KEYS)

    def test_offline_messages(self):
        from release_checks import Stop, offline_failure
        for line, expected in (("Invalid environment:\n  CREEM_PRODUCTS.FAKESECRET: wrong type", "CREEM_PRODUCTS"),
                               ("offline: CREEM_PRODUCTS:FAKESECRET", "CREEM_PRODUCTS"),
                               ("offline: FAKESECRET", "Docker"),
                               ("Docker error FAKESECRET", "Docker")):
            with self.assertRaisesRegex(Stop, expected) as caught:
                offline_failure(line.encode())
            self.assertNotIn("FAKESECRET", str(caught.exception))
            self.assertIn("retry", str(caught.exception))

    def test_service_settings(self):
        from release_checks import Stop, environment, required_settings, settings, tool_service
        path = self.tmp / "settings"
        for extra in ({}, {"LEGAL_ADDRESS": "Kyiv 1 $word", "CREEM_PRODUCTS": CREEM_PRODUCTS, "FACES_ENABLED": "true",
                           "ARCHIVE_MONTHS": "18", "IMPORT_MAX_GB": "0.5", "VIDEO_CONCURRENCY": "3"}):
            self.assertEqual(self.render("--out", str(path), secrets=dict(secrets(), SMTP_URL=fake("a$$b$c")),
                                         variables={**variables("local.test"), **extra}).returncode, 0)
            values = settings(path.read_bytes())
            cmd = ["docker", "compose", "--env-file", str(path), "-f", ROOT / "infra/docker-compose.prod.yml",
                   "--profile", "tools", "config", "--format", "json"]
            def render():
                return subprocess.run(cmd, capture_output=True, env=dict(PATH=os.environ["PATH"], HOME=os.environ["HOME"], APP_ENV_FILE=str(path), TAG=FIXED["APP_RELEASE"]))
            result = render()
            self.assertEqual(result.returncode, 0)
            services = json.loads(result.stdout)["services"]
            for name, keys in INPUTS.items():
                with self.subTest(service=name):
                    actual = environment(services[name], values)
                    self.assertEqual(set(actual), keys)
                    for key in keys:
                        wanted = ("3000" if name == "web" else "4000") if key == "PORT" else FIXED.get(key, values.get(key))
                        self.assertTrue(actual[key] == wanted, name + " " + key)
            self.assertEqual(tool_service("offline", services, values), "preflight")
            self.assertEqual(tool_service("products", services, values), "products")
            for key in ("IMAGE_CONCURRENCY", "ARCHIVE_DRIVER", "MAIL_DRIVER", "BREVO_API_KEY"):
                worker = services["worker"]["environment"]
                original = worker.pop(key)
                with self.assertRaisesRegex(Stop, key):
                    tool_service("offline", services, values)
                worker[key] = fake("swapped")
                with self.assertRaisesRegex(Stop, key):
                    tool_service("offline", services, values)
                worker[key] = original
            for key in ("CLOUDFLARE_ZONE_ID", "CREEM_PRODUCTS", "MEDIA_S3_SECRET_KEY"):
                with self.assertRaisesRegex(Stop, key):
                    tool_service("offline", services, {**values, key: ""})
            with self.assertRaisesRegex(Stop, "LEGAL_PUBLISHED"):
                tool_service("offline", services, {**values, "CREEM_LIVE": "true", "LEGAL_PUBLISHED": ""})
            with self.assertRaisesRegex(Stop, "FACES_TOKEN"):
                required_settings(ROOT / "infra/docker-compose.prod.yml", {**values, "FACES_TOKEN": ""})
            path.write_text(re.sub(r"(?m)^FACES_TOKEN=.*$", "FACES_TOKEN=", path.read_text()))
            result = render()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"FACES_TOKEN", result.stderr)
            self.assertNotIn(b"FAKESECRET", result.stderr)

    def test_release_variable_both_ways(self):
        # The image tag reaches the apps at run time. A generation from before it has none, and each
        # generation checks its containers against its own Compose file, so a rollout and a rollback pass.
        import runpy
        import types
        from release_checks import environment, settings, tool_service
        driver = runpy.run_path(str(SCRIPTS / "release-driver.py"))
        Stop = driver["Stop"]
        path = self.tmp / "settings"
        self.assertEqual(self.render("--out", str(path), secrets=secrets(), variables=variables("local.test")).returncode, 0)
        values = settings(path.read_bytes())
        new_text = (ROOT / "infra/docker-compose.prod.yml").read_text()
        old_text = "".join(line for line in new_text.splitlines(True) if "APP_RELEASE" not in line)
        self.assertEqual(new_text.count("APP_RELEASE: ${TAG:-}"), 3)

        def render(text, tag):
            file = self.tmp / ("compose-" + tag + ".yml")
            file.write_text(text)
            result = subprocess.run(["docker", "compose", "--project-directory", ROOT / "infra", "--env-file", str(path), "-f", file,
                                     "--profile", "tools", "config", "--format", "json"], capture_output=True,
                                    env=dict(PATH=os.environ["PATH"], HOME=os.environ["HOME"], APP_ENV_FILE=str(path), TAG=tag,
                                             IMAGE_PREFIX=PREFIX, PG_TAG=PG))
            self.assertEqual(result.returncode, 0)
            return json.loads(result.stdout)

        new, old = render(new_text, TAG), render(old_text, OLD)
        for name in ("api", "worker", "web", "faces", "preflight"):
            self.assertEqual(environment(new["services"][name], values)["APP_RELEASE"], TAG)
            self.assertNotIn("APP_RELEASE", environment(old["services"][name], values))
        for name in (*INFRA, "caddy", "migrate", "products"):
            self.assertNotIn("APP_RELEASE", new["services"][name].get("environment") or {})
        for config in (new, old):
            self.assertEqual(tool_service("offline", config["services"], values), "preflight")

        def verify(config, tag, service, env):
            refs = driver["references"](dict(TAG=tag, IMAGE_PREFIX=PREFIX, PG_TAG=PG))
            gen = types.SimpleNamespace(config=config, refs=refs, values=values, imported=False, caddy=None,
                                        ids={s: "id-" + r for s, r in refs.items()},
                                        images={r: {"Config": {"Env": ["DEFAULT=ok"]}} for r in refs.values()})
            item = dict(Id=service, Image=gen.ids[service], Mounts=[], State=dict(Running=True, Health=dict(Status="healthy")),
                        Config=dict(Image=refs[service], Env=["DEFAULT=ok"] + [k + "=" + v for k, v in env.items()]))
            with patch.dict(driver["checks"], effective=lambda *a: None, mounts=lambda *a: None):
                driver["Generation"].verify_container(gen, service, item)

        for service in APPS:
            fresh = environment(new["services"][service], values)
            before = environment(old["services"][service], values)
            verify(new, TAG, service, fresh)
            verify(old, OLD, service, before)
            # A container of the other generation is recreated, never taken for this one.
            with self.assertRaisesRegex(Stop, service + " environment differs: APP_RELEASE"):
                verify(new, TAG, service, before)
            with self.assertRaisesRegex(Stop, service + " environment differs: APP_RELEASE"):
                verify(old, OLD, service, dict(before, APP_RELEASE=TAG))
            with self.assertRaisesRegex(Stop, service + " environment differs: APP_RELEASE"):
                verify(new, TAG, service, dict(fresh, APP_RELEASE=OLD))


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

    def test_owner_execute_bit(self):
        import runpy
        driver = runpy.run_path(str(SCRIPTS / "release-driver.py"))
        for folder in ("scripts", "infra"):
            (self.tmp / folder).mkdir()
        for name in ("Caddyfile", "docker-compose.prod.yml"):
            (self.tmp / "infra" / name).touch()
        data = self.tmp / "scripts/data"
        data.touch(mode=0o600)
        digest = driver["checks"]["script_digest"]
        with patch("os.access", return_value=False):
            expected = digest(self.tmp, driver["check"])
        with patch("os.access", return_value=True):
            self.assertEqual(digest(self.tmp, driver["check"]), expected)
            driver["snapshot"](self.tmp, self.tmp / "copy", b"")
            self.assertEqual((self.tmp / "copy/scripts/data").stat().st_mode & 0o777, 0o600)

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
        dest = root / str(uuid.uuid4())
        driver["snapshot"](root, dest, path.read_bytes())
        # Exercise both formats even in a shallow checkout. Full SSH rehearsal
        # uses the historical Compose, scripts, driver and images themselves.
        compose = root / "infra/docker-compose.prod.yml"
        text = compose.read_text().replace("x-app: &app", "x-app: &app\n  env_file: ${APP_ENV_FILE}")
        compose.write_text(text[:text.index("  preflight:")] + text[text.index("  postgres:\n"):])
        legacy = driver["Generation"](root, meta, legacy=True)
        target = driver["Generation"](dest, driver["metadata"](TAG, PREFIX, PG))
        target.compatible(legacy)
        legacy.compatible(target)
        tool = driver["checks"]["tool_service"]
        self.assertEqual(tool("offline", legacy.config["services"], legacy.values), "api")
        self.assertEqual(tool("products", legacy.config["services"], legacy.values), "migrate")
        self.assertIn("BACKUP_PASSPHRASE", set(legacy.config["services"]["web"]["environment"]))
        self.assertNotIn("BACKUP_PASSPHRASE", set(target.config["services"]["web"]["environment"]))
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
        if "preflight" in args:
            print(fake("preflight"), flush=True)
            event("preflight")
        elif "products" in args:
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
            sys.stderr.buffer.write(result.stderr)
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
    # Model server-init's private deploy group on hosts with a shared default group.
    checks = driver.__globals__["checks"]
    if "legacy_permissions" in checks:
        checks["legacy_permissions"].__globals__["private_group"] = lambda path, gid: None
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


class PermissionTest(Case):
    def setUp(self):
        import grp
        import pwd
        import release_checks
        from types import SimpleNamespace
        super().setUp()
        self.root = self.tmp.resolve()
        self.infra = self.root / "infra"
        self.nested = self.root / "scripts/sub"
        self.infra.mkdir()
        self.nested.mkdir(parents=True)
        self.file = self.nested / "old"
        self.file.write_text("unchanged")
        self.env = self.infra / ".env.prod"
        self.env.write_text(fake("hidden"))
        self.env.chmod(0o600)
        self.group = SimpleNamespace(gr_mem=[pwd.getpwuid(os.getuid()).pw_name])
        self.accounts = [pwd.getpwuid(os.getuid())]
        self.enterContext(patch.object(grp, "getgrgid", return_value=self.group))
        self.enterContext(patch.object(pwd, "getpwall", return_value=self.accounts))
        self.repair = lambda: release_checks.legacy_permissions(self.root)
        self.stop = release_checks.Stop

    def test_tighten(self):
        import contextlib
        import io
        modes = {self.root: 0o770, self.infra: 0o775, self.nested: 0o775,
                 self.file: 0o664, self.env: 0o670}
        unrelated = self.root / "other"
        unrelated.touch()
        unrelated.chmod(0o666)
        for paths in [[p] for p in modes] + [list(modes)]:
            with self.subTest(paths=paths):
                for path in paths:
                    path.chmod(modes[path])
                with contextlib.redirect_stdout(io.StringIO()) as log:
                    self.repair()
                    self.repair()
                for path in paths:
                    self.assertEqual(path.stat().st_mode & 0o777, 0o600 if path == self.env else modes[path] & ~0o020)
                self.assertEqual(unrelated.stat().st_mode & 0o777, 0o666)
                self.assertEqual(self.env.read_text(), fake("hidden"))
                self.assertNotIn(".env.prod", log.getvalue())
                self.assertNotIn("FAKESECRET", log.getvalue())
                self.assertEqual(len(log.getvalue().splitlines()), len({p if p.is_dir() else p.parent for p in paths}))

    def test_refuse_before_chmod(self):
        from types import SimpleNamespace
        import contextlib
        for reason in ("member", "primary", "owner", "symlink", "hard link", "type", "writable", "readable", "combined"):
            with self.subTest(reason=reason), contextlib.ExitStack() as stack:
                self.infra.chmod(0o775)
                self.env.chmod(0o664 if reason in ("readable", "combined") else 0o660)
                self.file.chmod(0o666 if reason in ("writable", "combined") else 0o664)
                if reason in ("member", "combined"):
                    self.group.gr_mem.append("another")
                    stack.callback(self.group.gr_mem.pop)
                if reason in ("primary", "combined"):
                    self.accounts.append(SimpleNamespace(pw_gid=self.file.stat().st_gid, pw_uid=os.getuid()+1, pw_name="another"))
                    stack.callback(self.accounts.pop)
                if reason == "owner":
                    original = Path.lstat
                    def foreign(path):
                        info = original(path)
                        if path == self.file:
                            return os.stat_result((*info[:4], os.getuid()+1, *info[5:]))
                        return info
                    stack.enter_context(patch.object(Path, "lstat", foreign))
                if reason in ("symlink", "hard link", "type"):
                    extra = self.nested / "extra"
                    if reason == "symlink":
                        extra.symlink_to(self.infra)
                    elif reason == "hard link":
                        extra.hardlink_to(self.file)
                    else:
                        os.mkfifo(extra)
                    stack.callback(extra.unlink)
                chmod = stack.enter_context(patch("os.chmod"))
                with self.assertRaises(self.stop) as error:
                    self.repair()
                if reason != "combined":
                    self.assertIn(reason, str(error.exception))
                self.assertIn(str(self.root), str(error.exception))
                chmod.assert_not_called()
                self.assertEqual(self.infra.stat().st_mode & 0o777, 0o775)

    def test_retry_chmod(self):
        for path in (self.infra, self.nested, self.file):
            path.chmod(0o775)
        real, calls = os.chmod, []
        def interrupted(path, *args, **kwargs):
            calls.append(path)
            if len(calls) == 2:
                raise PermissionError
            real(path, *args, **kwargs)
        with patch("os.chmod", interrupted), self.assertRaisesRegex(self.stop, "chmod"):
            self.repair()
        self.assertEqual(len(calls), 2)
        self.repair()
        for path in (self.infra, self.nested, self.file):
            self.assertEqual(path.stat().st_mode & 0o777, 0o755)


class ReleaseTest(ReleaseFixture):
    def install_44(self):
        tools = self.tmp / ".release.tools"
        tools.mkdir(exist_ok=True)
        # Shallow CI checkouts still exercise the original two-hard-link layout.
        history = subprocess.run(["git", "cat-file", "-e", "44deb4a^{commit}"], cwd=ROOT, capture_output=True)
        for name in ("release-driver.py", "release_checks.py", "deploy.sh", "rollback.sh", "_prod.sh",
                     "clean-images.sh", "preflight.sh", "creem-products.sh", "restore-check.sh"):
            path = tools / name
            if history.returncode:
                path.write_bytes((SCRIPTS / name).read_bytes() + b"\n# previous version\n")
            else:
                path.write_bytes(subprocess.check_output(["git", "show", "44deb4a:scripts/" + name], cwd=ROOT))
            path.chmod(0o700)
        release = self.tmp / "release"
        release.unlink(missing_ok=True)
        release.hardlink_to(tools / "release-driver.py")
        return release, release.read_bytes()

    def test_upgrade_legacy(self):
        release, old = self.install_44()
        for name in ("infra", "scripts", "infra/.current", "infra/.candidate", "infra/.images", "infra/Caddyfile"):
            path = self.tmp / name
            path.chmod(0o775 if path.is_dir() else 0o664)
        (self.tmp / "scripts/leftover").touch()
        (self.tmp / "scripts/leftover").chmod(0o664)
        self.call()
        self.assertNotEqual(release.read_bytes(), old)
        self.assertTrue(self.state()["previous"])
        self.assertEqual((self.tmp / ".release.retired/scripts/leftover").stat().st_mode & 0o777, 0o644)
        (self.tmp / "infra").chmod(0o775)
        self.call(success=False)
        self.assertEqual((self.tmp / "infra").stat().st_mode & 0o777, 0o775)

    def test_incomplete_upgrade(self):
        release, old = self.install_44()
        archive = subprocess.check_output(["tar", "cf", "-", "scripts/release-driver.py", "scripts/release_checks.py"],
                                          cwd=ROOT, env=dict(os.environ, COPYFILE_DISABLE="1"))
        code = (SCRIPTS / "release_checks.py").read_text() + "\ninstall_tools()"
        proc = subprocess.run([sys.executable, "-I", "-c", code], cwd=self.tmp, input=archive,
                              capture_output=True, umask=0o077)
        self.assertNotEqual(proc.returncode, 0)
        self.assertEqual(release.read_bytes(), old)
        self.assertFalse(self.store.exists())

    def test_upgrade_published(self):
        self.call()
        before = self.state()
        release, old = self.install_44()
        self.call()
        self.assertNotEqual(release.read_bytes(), old)
        self.assertEqual(self.state(), before)

    def test_upgrade_pending(self):
        self.call()
        before = self.state()
        release, old = self.install_44()
        pending = dict(before, pending=before["previous"])
        write(self.store / "state.json", pending)
        (self.tmp / "migrating").touch()
        self.call(success=False)
        self.assertEqual(self.state(), pending)
        self.assertEqual(release.read_bytes(), old)
        (self.tmp / "migrating").unlink()
        self.assertIn("recovered", self.call())
        self.assertEqual(self.state(), before)
        self.assertNotEqual(release.read_bytes(), old)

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

    def test_archive_policy(self):
        for key, value in (("ARCHIVE_MONTHS", "6"), ("ARCHIVE_DRIVER", "delete")):
            output = self.call(success=False, VARS_JSON=json.dumps({"SKIP_PREFLIGHT": "yes", key: value}))
            self.assertIn(key, output)
            self.assertIn("maintenance", output)
            self.assertNotIn("migration", self.events())

    def test_numeric_archive_age(self):
        self.initialize(ARCHIVE_MONTHS="12")
        self.call(VARS_JSON='{"ARCHIVE_MONTHS":"12.0"}')
        self.call("rollback", VARS_JSON='{"ARCHIVE_MONTHS":"12"}')
        self.assertEqual(self.events().count("migration"), 1)

    def test_offline_schema(self):
        missing_event = json.loads(CREEM_PRODUCTS)
        del missing_event["event:once"]
        for key, value in (("METRICS_TOKEN", "short"), ("CREEM_PRODUCTS", json.dumps(missing_event)),
                           ("CREEM_PRODUCTS", json.dumps({fake("bad-key"): 42})), ("BILLING_DRIVER", "fake"),
                           ("CREEM_API_KEY", fake("wrong-mode")), ("MAIL_DRIVER", "bad"),
                           ("IMAGE_CONCURRENCY", "0"), ("MEDIA_URL", "https://media.test/"),
                           ("DATABASE_URL", fake("wrong-url")), ("YEARLY_BILLING", "true")):
            with self.subTest(key):
                opts = {"SKIP_PREFLIGHT": "yes"}
                values = secrets()
                (values if key in values or key == "DATABASE_URL" else opts)[key] = value
                output = self.call(success=False, VARS_JSON=json.dumps(opts), SECRETS_JSON=json.dumps(values))
                self.assertIn("CREEM_PRODUCTS" if key == "YEARLY_BILLING" else key, output)
                self.assertIn("retry", output)
                if key == "YEARLY_BILLING" or value == json.dumps(missing_event):
                    self.assertIn("start:year" if key == "YEARLY_BILLING" else "event:once", output)
                    self.assertIn("products", output)
                self.assertEqual(self.events()[-1], "offline")
                self.assertNotIn("migration", self.events())
        self.call(VARS_JSON='{"SKIP_PREFLIGHT":"yes"}')

    def test_legacy_modes_and_abandoned_auth(self):
        import fcntl
        source = self.tmp / "infra/Caddyfile"
        source.chmod(0o666)
        self.assertIn("writable", self.call(success=False))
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
        release, old = self.install_44()
        self.call(success=False, VARS_JSON='{"LOG_LEVEL":"warn"}')
        self.call("server", "rollback", success=False)
        self.assertEqual(self.state(), pending)
        self.call()
        self.assertEqual(self.state()["current"], pending["pending"])
        self.assertEqual(release.read_bytes(), old)
        self.call()
        self.assertNotEqual(release.read_bytes(), old)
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

    def test_saved_archive_history(self):
        # Build the two snapshots with the previous driver when history is available.
        import runpy
        from contextlib import nullcontext
        d = self.driver
        self.initialize(ARCHIVE_MONTHS="18")
        self.original = Path("infra/.env.prod").read_bytes()
        self.changed = self.original.replace(b"old.test", b"changed.test").replace(
            b"ARCHIVE_MONTHS='18'", b"ARCHIVE_MONTHS='12'")
        self.assertIn(b"ARCHIVE_MONTHS='12'", self.changed)
        history = subprocess.run(["git", "cat-file", "-e", "9d58864^{commit}"], cwd=ROOT, capture_output=True)
        if not history.returncode:
            for name in ("release-driver.py", "release_checks.py"):
                Path(name).write_bytes(subprocess.check_output(["git", "show", "9d58864:scripts/" + name], cwd=ROOT))
            old = runpy.run_path("release-driver.py")["execute"].__globals__
            old.update({key: d[key] for key in ("ROOT", "STORE", "BASE", "run")})
            acceptance = nullcontext()
        else:
            # Shallow checkout. Emulate the old driver's acceptance of a policy change.
            old = d
            acceptance = patch.dict(d["checks"]["candidate_settings"].__globals__, archive_policy=lambda *_: None)
        with acceptance:
            old["execute"](["recover"], None, None)
            (self.stage / "settings").write_bytes(self.changed)
            old["execute"](["activate", TAG, PREFIX, PG, self.stage.name], fake("token").encode(), self.tmp)
        published = self.capture()
        failed = self.step(published, ("activate", "aaaaaaaaaaaa", True), "smoke.sh")
        self.assertEqual(failed[0], published[0])
        self.assertEqual(self.trace.count("smoke.sh"), 2)
        for start in (published, failed):
            for request in (("rollback", OLD, False), ("rollback", "", False), ("activate", OLD, False)):
                with self.subTest(after_failure=start == failed, request=request):
                    restored = self.step(start, request, None)
                    self.assertEqual(restored[0][:2], published[0][1::-1])
                    self.assertFalse({"validate", "docker", "preflight.sh", "migration"} & set(self.trace))
                    self.step(start, request, "before-publish")
                    self.assertEqual(self.trace.count("smoke.sh"), 2)
                    self.assertEqual(self.step(restored, ("activate", TAG, True), None)[0], published[0])

    def test_saved_replay_precedes_candidate_checks(self):
        self.initialize(POSTGRES_DB="legacy-db")
        self.original = Path("infra/.env.prod").read_bytes()
        # A saved Compose is interpreted by Compose itself, without the candidate scanner.
        with patch.dict(self.driver["checks"], candidate_settings=lambda *_: self.fail("candidate check")):
            self.driver["execute"](["recover"], None, None)
            first = self.capture()
            self.assertEqual(self.step(first, ("activate", OLD, False), None), first)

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


def rehearsal_settings(root, project):
    """Check all eleven services against independent lists without printing values."""
    import runpy
    assert re.fullmatch("rehearsal-[a-f0-9]{16}", project)
    assert root.is_absolute() and root != Path("/opt/qr-album") and (root / "overlay.yml").is_file()
    driver = runpy.run_path(str(SCRIPTS / "release-driver.py"))["generation"].__globals__
    driver.update(ROOT=root, PROJECT=project, STORE=root / ".releases", OVERLAY=root / "overlay.yml",
                  BASE={k: os.environ[k] for k in ("PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT") if k in os.environ})
    current = driver["generation"](driver["read_state"]()["current"])
    current.verify_images()
    current.inspect(ALL)
    services = current.config["services"]
    pg = {"PGDATA"} | {"PGBACKREST_" + suffix for suffix in """
        PG1_PATH PG1_USER PG1_DATABASE REPO1_TYPE REPO1_PATH REPO1_S3_BUCKET REPO1_S3_ENDPOINT REPO1_S3_REGION
        REPO1_S3_KEY REPO1_S3_KEY_SECRET REPO1_S3_URI_STYLE REPO1_STORAGE_VERIFY_TLS REPO1_CIPHER_TYPE
        REPO1_CIPHER_PASS REPO1_RETENTION_FULL REPO1_RETENTION_FULL_TYPE COMPRESS_TYPE START_FAST
        LOG_LEVEL_CONSOLE LOG_LEVEL_FILE""".split()}
    expected = dict(INPUTS, postgres=pg | {"POSTGRES_USER", "POSTGRES_DB", "POSTGRES_PASSWORD"},
                    backup=pg | {"BACKUP_HOUR", "BACKUP_PING_URL"}, redis=set())
    for name in ("api", "worker", "preflight"):
        expected[name] = expected[name] | {"REHEARSAL"}
    for name, keys in expected.items():
        actual = set(services[name].get("environment", {}))
        assert actual == keys, (name, keys ^ actual)
        image = current.images[services[name]["image"]]["Config"]
        defaults = {pair.split("=", 1)[0] for pair in image.get("Env") or []}
        if name not in ALL:
            output = current.dc("--profile", "tools", "run", "--rm", "--no-deps", "-T", "--entrypoint", "node",
                                name, "-e", "console.log(JSON.stringify(Object.keys(process.env)))")
            actual = set(json.loads(output))
            wanted = keys | defaults | {"HOSTNAME", "HOME"}
            assert actual == wanted, (name, actual ^ wanted)
        print(name, "settings verified")


LEGACY_SSH = r"""
set -euo pipefail
root=$1 project=$2
# Use native Linux ownership for repeated GNU tar extractions. Docker Desktop
# resolves the Caddy and TLS binds against the identical host paths and bytes.
mkdir -p "$root"
cp -a /fixture/. "$root/"
owner=$(stat -c '%u:%g' /fixture)
useradd -m -U -s /bin/bash deploy
groupadd docker
usermod -aG docker deploy
# Docker Desktop's socket can be owner-only. Forward it to a disposable group socket.
ssh -fNT -o ExitOnForwardFailure=yes -L /tmp/rehearsal.sock:/var/run/docker.sock 127.0.0.1
chgrp docker /tmp/rehearsal.sock
chmod 660 /tmp/rehearsal.sock
install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
install -o deploy -g deploy -m 600 /root/.ssh/id_ed25519.pub /home/deploy/.ssh/authorized_keys
mkdir "$root/local"
mv "$root"/{infra,scripts,.release.tools} "$root/local/"
chown -R deploy:deploy "$root"
chmod 750 "$root"
printf '%s\n' "$root" > /tmp/root
printf '%s\n' "$project" > /tmp/project
# Keep the historical tar, installer, deploy and metadata writers intact. Substitute
# synthetic settings, local image aliases, project isolation and loopback ports.
cat > /usr/local/bin/git <<'SH'
#!/bin/bash
[ "$*" = "archive HEAD infra scripts .env.example" ] || exit 1
cat "$(cat /tmp/root)/legacy.tar"
SH
cat > /usr/local/bin/ssh <<'SH'
#!/bin/bash
set -eu
root=$(cat /tmp/root)
cmd=${!#}
cmd=${cmd//\/opt\/qr-album/$root}
if [[ "$cmd" = "tar x -C $root" ]]; then
  cmd="$cmd && cat '$root/local/infra/docker-compose.prod.yml' > '$root/infra/docker-compose.prod.yml'"
fi
exec /usr/bin/ssh "${@:1:$#-1}" "umask 0002; export DOCKER_HOST=unix:///tmp/rehearsal.sock COMPOSE_EXTRA='-f $root/overlay.yml' PREFLIGHT_ARGS='-e S3_PUBLIC_ENDPOINT=https://tls:9443 -e MEDIA_URL=https://tls:9444/media -e NODE_TLS_REJECT_UNAUTHORIZED=0'; $cmd"
SH
cat > /usr/local/bin/docker <<'SH'
#!/bin/bash
set -eu
project=$(cat /tmp/project)
case "$*" in
  "login ghcr.io "*) cat >/dev/null; exit 0 ;;
  "logout ghcr.io"|"images "*|"image prune -f") exit 0 ;;
  "volume inspect qr-album_pg") exec /usr/bin/docker volume inspect "${project}_pg" ;;
  "compose --env-file "*)
    [[ "$*" != *" pull "* ]] || exit 0
    [[ "$*" != *" build "* ]] || exit 1
    shift
    exec /usr/bin/docker compose -p "$project" "$@" ;;
  "compose -p $project "*|"compose version"|"volume ls "*|"image inspect "*|"inspect "*|"exec "*|"ps "*) ;;
  *) exit 1 ;;
esac
exec /usr/bin/docker "$@"
SH
mv /usr/local/bin/python3 /usr/local/bin/python-real
cat > /usr/local/bin/python3 <<'SH'
#!/bin/bash
set -eu
root=$(cat /tmp/root)
if [[ "$1" = */env-render.py && "$2" = --out ]]; then
  cp "$root/local/infra/.env.prod" "$3"
  exit
fi
if [[ "$1" = ./release ]]; then
  shift
  exec python-real -c '
import runpy, sys
from pathlib import Path
main = runpy.run_path("release")["main"]
main.__globals__.update(ROOT=Path.cwd(), PROJECT=Path("/tmp/project").read_text().strip(),
                        OVERLAY=Path.cwd() / "overlay.yml")
sys.exit(main(sys.argv[1:]))' "$@"
fi
exec python-real "$@"
SH
chmod +x /usr/local/bin/{git,ssh,docker,python3,curl}
export HOST=127.0.0.1 TOKEN=local SECRETS_JSON='{}' VARS_JSON='{}'
export SSH_KEY="$(cat /root/.ssh/id_ed25519)" HOST_KEY="$(cat /root/.ssh/known_hosts)"
export IMAGE_PREFIX="$3" PG_TAG="$4"
mkdir /tmp/old /tmp/first
tar xf "$root/legacy.tar" -C /tmp/old
tar xf "$root/first.tar" -C /tmp/first
infra_ids() {
  for service in postgres redis backup; do
    id=$(/usr/bin/docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service")
    /usr/bin/docker inspect -f '{{.Id}} {{.State.StartedAt}}{{println}}{{range .Mounts}}{{println .}}{{end}}' "$id" | sort
  done
}
cd /tmp/old
TAG=$5 scripts/release.sh
infra_ids > /tmp/infra
for _ in $(seq 120); do
  if /usr/bin/docker exec "$id" pgbackrest --stanza=main --output=json info | grep -q '"type":"full"'; then break; fi
  sleep 2
done
/usr/bin/docker exec "$id" pgbackrest --stanza=main --output=json info | grep -q '"type":"full"'
su deploy -s /bin/sh -c "umask 0002; mkdir '$root/scripts/earlier'; touch '$root/scripts/earlier/file'"
TAG=$6 scripts/release.sh
test "$(cat "$root/infra/.previous")" = "$5"
test "$(cat "$root/infra/.current")" = "$6"
test "$(stat -c %a "$root/infra")" = 775
test "$(stat -c %a "$root/infra/.current")" = 664
test "$(stat -c %a "$root/infra/.env.prod")" = 600
cp -a "$root/scripts" "$root/replay"
cd /tmp/first
if TAG=$6 scripts/release.sh > /tmp/first.log 2>&1; then exit 1; fi
grep -F "unsafe permissions: verify ownership, then chmod go-w $root/infra" /tmp/first.log
test "$root/release" -ef "$root/.release.tools/release-driver.py"
test ! -e "$root/.releases"
infra_ids | cmp /tmp/infra -
# Empty rollback imports L, then stops because no earlier generation has been verified.
cd /
mkdir -p /tmp/new/scripts
tar xf "$root/base.tar" -C /tmp/new scripts
cd /tmp/new
if TAG= scripts/release.sh rollback > /tmp/new.log 2>&1; then exit 1; fi
cat /tmp/new.log
grep -q 'no saved previous generation' /tmp/new.log
test ! "$root/release" -ef "$root/.release.tools/release-driver.py"
test "$(stat -c %a "$root/.release.retired/scripts/earlier/file")" = 644
test "$(stat -c %a "$root/infra/.previous")" = 644
infra_ids | cmp /tmp/infra -
cmp "$root/infra/Caddyfile" /fixture/infra/Caddyfile
chown -R "$owner" "$root"
chmod 700 "$root"
cp -a "$root/." /fixture/
echo "SSH legacy import passed, infrastructure unchanged"
"""


def ssh_rehearsal(root, project, *legacy):
    """Exercise historical rollouts or saved rollback over loopback SSH."""
    import time
    import uuid

    assert re.fullmatch("rehearsal-[a-f0-9]{16}", project)
    assert root.is_absolute() and root != Path("/opt/qr-album") and (root / "overlay.yml").is_file()
    state = root / ".releases/state.json"
    if legacy:
        for name, revision in (("legacy", "7f6cc16"), ("first", "44deb4a"), ("base", "9d58864")):
            with (root / (name + ".tar")).open("wb") as out:
                subprocess.run(["git", "archive", revision, "infra", "scripts", ".env.example"],
                               cwd=ROOT, stdout=out, check=True)
    else:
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
"""
    session += LEGACY_SSH if legacy else r"""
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
                            "-v", f"{root}:{'/fixture' if legacy else root}", "-v", f"{SCRIPTS}:/qa:ro", image, "sleep", "590")
        if legacy:
            subprocess.run(["docker", "exec", server, "bash", "-ec", session, "test", str(root), project, *legacy],
                           timeout=550, check=True)
            doc = read(state)
            assert doc["current"] and not doc["pending"] and not doc["previous"]
            assert read(state.parent / doc["current"] / "images.json")["TAG"] == legacy[-1]
            return
        subprocess.run(["docker", "exec", server, "bash", "-ec", session, "test", str(root), project,
                        json.dumps(before)], timeout=480, check=True)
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
    if sys.argv[1:2] == ["--settings"]:
        sys.exit(rehearsal_settings(Path(sys.argv[2]), sys.argv[3]))
    if sys.argv[1:2] in (["--ssh-rollback"], ["--ssh-legacy"]):
        sys.exit(ssh_rehearsal(Path(sys.argv[2]), *sys.argv[3:]))
    if sys.argv[1:2] == ["server"]:
        sys.exit(server(sys.argv[2:]))
    if sys.argv[1:2] == ["docker"]:
        sys.exit(docker(sys.argv[2:]))
    if sys.argv[1:2] == ["smoke"]:
        event(sys.argv[2] + " " + os.environ["LEGAL"])
        sys.exit(event("smoke"))
    unittest.main()
