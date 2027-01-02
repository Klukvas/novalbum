"""Value-free validation shared by bootstrap, activation and recovery."""
import fcntl
import grp
import hashlib
import json
import os
import pwd
import re
import stat
import subprocess
import sys
import tempfile
from decimal import Decimal, InvalidOperation
from pathlib import Path


class Stop(Exception):
    """Only public, value-free diagnostics belong here."""


def require(ok, message):
    if not ok:
        raise Stop(message)


def private_group(path, gid):
    try:
        user = pwd.getpwuid(os.getuid()).pw_name
        members = grp.getgrgid(gid).gr_mem
        accounts = pwd.getpwall()
    except (KeyError, OSError):
        raise Stop(f"{path}: cannot verify private group") from None
    require(all(name == user for name in members), f"{path}: another group member")
    require(all(a.pw_name == user or a.pw_gid != gid for a in accounts), f"{path}: another primary group user")


def legacy_permissions(root):
    """Validate the entire legacy tree, including remnants of earlier archives, before changing modes."""
    changes, groups, folders = [], set(), set()
    secret = root / "infra/.env.prod"

    def visit(path, directory=False):
        try:
            info = path.lstat()
            mode = stat.S_IMODE(info.st_mode)
            folder = stat.S_ISDIR(info.st_mode)
            require(not stat.S_ISLNK(info.st_mode), f"{path}: symlink")
            require(folder or (not directory and stat.S_ISREG(info.st_mode)), f"{path}: wrong type")
            require(folder or info.st_nlink == 1, f"{path}: hard link")
            require(info.st_uid == os.getuid(), f"{path}: wrong owner")
            require(not mode & 0o002, f"{path}: writable by others")
            if path == secret:
                require(not folder, f"{path}: wrong type")
                require(not mode & 0o004, f"{path}: readable by others")
            if info.st_gid not in groups:
                private_group(path, info.st_gid)
                groups.add(info.st_gid)
            target = mode & ~(0o070 if path == secret else 0o020)
            if path == secret:
                require(target == 0o600, f"{path}: expected owner read/write only")
            if target != mode:
                changes.append((path, target))
                folders.add(path if folder else path.parent)
            if folder and path != root:
                for child in path.iterdir():
                    visit(child)
        except OSError:
            raise Stop(f"{path}: cannot inspect permissions") from None

    visit(root, True)
    for path in (root / "infra", root / "scripts"):
        if os.path.lexists(path):
            visit(path, True)
    for path, target in changes:
        try:
            os.chmod(path, target, follow_symlinks=False)
        except OSError:
            raise Stop(f"{path}: chmod failed") from None
    for folder in sorted(folders):
        print("tightened permissions:", folder, flush=True)


def lock(root):
    info = root.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid(), f"{root}: wrong owner or type")
    require(not info.st_mode & 0o002, f"{root}: writable by others")
    if info.st_mode & 0o020:
        require(not os.path.lexists(root / ".releases"), f"{root}: unsafe permissions")
        private_group(root, info.st_gid)
    path = root / ".release.lock"
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
            and info.st_mode & 0o777 == 0o600, f"{path}: unsafe lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return fd


def sync(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def install_tools():
    """Publish a complete immutable bundle by replacing only its entry point."""
    require(sys.version_info >= (3, 12), "Python 3.12 required")
    root = Path.cwd()
    fd = lock(root)
    release, store = root / "release", root / ".releases"

    def safe(path, directory=False, mode=None):
        info = path.lstat()
        valid = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
        require(valid and info.st_uid == os.getuid() and not info.st_mode & 0o022 and
                (mode is None or stat.S_IMODE(info.st_mode) == mode), f"{path}: unsafe installation")
        return path

    for path in (release, root / ".release.tools"):
        if os.path.lexists(path):
            safe(path, path != release)
    if os.path.lexists(store):
        def pending():
            file = safe(store, True, 0o700) / "state.json"
            doc = json.loads(safe(file, mode=0o600).read_bytes())
            return doc["pending"], doc["current"]
        target, current = pending()
        if target:
            safe(release)
            if not current:
                # Resume initial provisioning with the original protocol.
                sys.stdin.buffer.read()
                return
            os.close(fd)
            subprocess.run(["./release", "recover"], stdin=subprocess.DEVNULL, check=True)
            fd = lock(root)
            require(pending()[0] is None, "recovery pending")

    with tempfile.TemporaryDirectory(dir=root, prefix=".incoming.") as tmp:
        subprocess.run(["tar", "xf", "-", "-C", tmp], check=True)
        source = safe(Path(tmp) / "scripts", True)
        files = {p.name: safe(p).read_bytes() for p in source.iterdir()}
        required = {"release-driver.py", "release_checks.py", "deploy.sh", "rollback.sh", "clean-images.sh",
                    "_prod.sh", "restore-check.sh", "preflight.sh", "creem-products.sh"}
        require(files.keys() == required and all(files.values()), "incomplete release bundle")
        for name in ("release-driver.py", "release_checks.py"):
            compile(files[name], name, "exec")
        digest = hashlib.sha256()
        for name, data in sorted(files.items()):
            digest.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
        bundle = root / (".release.tools." + digest.hexdigest())
        if not os.path.lexists(bundle):
            for path in source.iterdir():
                sync(path)
            sync(source)
            os.rename(source, bundle)
            sync(root)
        safe(bundle, True)
        for name, data in files.items():
            require(safe(bundle / name).read_bytes() == data, "installed tools differ")
        driver = files["release-driver.py"]
        marker = b'TOOLS = ".release.tools"'
        require(driver.count(marker) == 1, "invalid release bundle")
        driver = driver.replace(marker, f'TOOLS = "{bundle.name}"'.encode())
        if release.exists() and release.read_bytes() == driver and os.access(release, os.X_OK):
            return
        entry = Path(tmp) / "release"
        entry.write_bytes(driver)
        entry.chmod(0o700)
        sync(entry)
        os.replace(entry, release)
        sync(root)


# Compose versions differ in whether config JSON escapes literal dollar signs.
SOURCES = {"PGBACKREST_PG1_USER": "POSTGRES_USER", "PGBACKREST_PG1_DATABASE": "POSTGRES_DB",
           "PGBACKREST_REPO1_CIPHER_PASS": "BACKUP_PASSPHRASE", "PGBACKREST_REPO1_STORAGE_VERIFY_TLS": "BACKUP_S3_VERIFY_TLS",
           **{"PGBACKREST_REPO1_S3_" + key: "BACKUP_S3_" + source for key, source in
              (("KEY", "ACCESS_KEY"), ("KEY_SECRET", "SECRET_KEY"), ("BUCKET", "BUCKET"),
               ("REGION", "REGION"), ("ENDPOINT", "ENDPOINT"), ("URI_STYLE", "URI_STYLE"))}}


def environment(model, values):
    result = {}
    for key, value in model.get("environment", {}).items():
        source = values.get(SOURCES.get(key, key))
        result[key] = source if source and source.replace("$", "$$") == value else value
    return result


RETRY = ". Correct the setting in production and retry Roll out"


def database_names(values):
    for key in ("POSTGRES_USER", "POSTGRES_DB"):
        require(re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]{0,62}", values.get(key) or "app"), "invalid " + key + RETRY)


def required_settings(compose, values):
    # Compose diagnostics are private. Report only the names of required inputs.
    for key in sorted(set(re.findall(r"\$\{([A-Z_0-9]+):\?", compose.read_text()))):
        require(values.get(key), "missing " + key + RETRY)


def archive_policy(target, current):
    maintenance = " differs. Restore the current setting and retry Roll out or schedule separate archive maintenance"
    require((target.get("ARCHIVE_DRIVER") or "bucket") == (current.get("ARCHIVE_DRIVER") or "bucket"),
            "ARCHIVE_DRIVER" + maintenance)
    try:
        months, baseline = (Decimal(v.get("ARCHIVE_MONTHS") or "12") for v in (target, current))
        require(months.is_finite() and months > 0 and months == months.to_integral_value(),
                "ARCHIVE_MONTHS must be a positive integer" + RETRY)
        require(months == baseline, "ARCHIVE_MONTHS" + maintenance)
    except InvalidOperation:
        raise Stop("invalid ARCHIVE_MONTHS" + RETRY) from None


def candidate_settings(path, values, current):
    # Only after matching the proposal against both saved identities.
    database_names(values)
    required_settings(path / "infra/docker-compose.prod.yml", values)
    if current:
        archive_policy(values, current.values)


def confirmation(values, overlay):
    require(values.get("DEPLOY_CONFIRMED") == "yes", "DEPLOY_CONFIRMED required" + RETRY)
    for key in ("APP_URL", "APP_HOST", "ACME_EMAIL"):
        require(values.get(key), "missing " + key + RETRY)
    require(overlay or values.get("REHEARSAL") != "yes", "unexpected REHEARSAL. Remove it and retry Roll out")


def tool_inputs(base, inputs):
    for key in base.keys() & inputs.keys():
        raise Stop("unexpected " + key + " in tool environment. Correct Compose and retry Roll out")


def tool_service(name, services, values):
    product = name == "products"
    base = "migrate" if product else "api"
    service = "products" if product else "preflight"
    if service not in services:  # Generations before the tools split.
        return base
    require(services[service]["image"] == services[base]["image"],
            service + " image differs. Correct the Compose image and retry Roll out")
    if name == "offline":
        if values.get("REHEARSAL") != "yes":
            require(values.get("CLOUDFLARE_ZONE_ID"), "missing CLOUDFLARE_ZONE_ID" + RETRY)
        if values.get("MEDIA_S3_ENDPOINT"):
            for key in ("MEDIA_S3_ACCESS_KEY", "MEDIA_S3_SECRET_KEY"):
                require(values.get(key), "missing " + key + RETRY)
        if values.get("CREEM_LIVE") == "true":
            require(values.get("LEGAL_PUBLISHED") == "true", "LEGAL_PUBLISHED required for CREEM_LIVE" + RETRY)
        if values.get("LEGAL_PUBLISHED") == "true":
            for key in ("LEGAL_ADDRESS", "LEGAL_DATE"):
                require(values.get(key), "missing " + key + RETRY)
        if values.get("BILLING_DRIVER") == "creem":
            require(values.get("CREEM_PRODUCTS"), "missing CREEM_PRODUCTS" + RETRY)
        if values.get("MAIL_DRIVER") == "smtp":
            require(values.get("SMTP_URL"), "missing SMTP_URL" + RETRY)
        # Validate the exact values Compose will pass, including empty defaults.
        inputs = environment(services[service], values)
        repair = ". Correct the Compose mapping and retry Roll out"
        for app in ("api", "worker"):
            actual = environment(services[app], values)
            if app == "worker":
                for key in ("IMAGE_CONCURRENCY", "VIDEO_CONCURRENCY", "IMPORT_MAX_GB", "ARCHIVE_MONTHS",
                            "ARCHIVE_DRIVER", "MAIL_DRIVER", "MAIL_FROM", "SMTP_URL", "BREVO_API_KEY"):
                    require(actual.get(key) == values.get(key, ""), app + " differs: " + key + repair)
            for key, value in actual.items():
                require(inputs.get(key) == value, app + " differs from preflight: " + key + repair)
    return service


def duration(value):
    if isinstance(value, int):
        return value
    units = {"h": 3600, "m": 60, "s": 1, "ms": .001, "us": .000001, "ns": .000000001}
    parts = re.findall(r"([0-9.]+)([a-z]+)", value)
    require("".join(n + u for n, u in parts) == value, "invalid healthcheck duration")
    return round(sum(float(n) * units[u] for n, u in parts) * 1e9)


def size(value):
    n, unit = re.fullmatch(r"(\d+)([kmgt]?)b?", str(value).lower()).groups()
    return int(n) * 1024 ** " kmgt".index(unit or " ")


def effective(service, model, image, container, values):
    cfg, host = container["Config"], container["HostConfig"]

    def same(key, actual, expected):
        require(actual == expected, service + " " + key + " differs")

    entry, command = model.get("entrypoint"), model.get("command")
    if command is None and entry is None:
        command = image.get("Cmd")
    if service == "postgres" and command:
        raw = "shared_buffers=" + values.get("PG_SHARED_BUFFERS", "")
        command = [raw if arg == raw.replace("$", "$$") else arg for arg in command]
    same("Cmd", cfg.get("Cmd") or [], command or [])
    same("Entrypoint", cfg.get("Entrypoint") or [], (image.get("Entrypoint") if entry is None else entry) or [])
    for key, field, default in (("Memory", "mem_limit", 0), ("ShmSize", "shm_size", 67108864),
                                ("CpuShares", "cpu_shares", 0), ("MemoryReservation", "mem_reservation", 0)):
        same(key, host.get(key, 0), size(model.get(field, default)))
    same("NanoCpus", host.get("NanoCpus", 0), round(float(model.get("cpus", 0)) * 1e9))
    health = model.get("healthcheck") or {}
    expected = dict(image.get("Healthcheck") or {})
    for key, value in health.items():
        if key == "disable":
            if value:
                expected = {"Test": ["NONE"]}
        else:
            expected[key.title().replace("_", "")] = value if key in ("test", "retries") else duration(value)
    actual = cfg.get("Healthcheck") or {}
    for key in actual.keys() | expected.keys():
        same("Healthcheck." + key, actual.get(key, 0), expected.get(key, 0))


def mounts(service, config, actual, caddy, original, overlay):
    expected = {}
    for mount in config["services"][service].get("volumes", []):
        target, kind, source = mount["target"], mount["type"], mount["source"]
        if kind == "volume":
            source = config["volumes"][source]["name"]
        else:
            require(kind == "bind" and service == "caddy" and target == "/etc/caddy/Caddyfile"
                    and source == str(caddy), service + " bind differs")
        require(target not in expected, service + " duplicate mount")
        expected[target] = (kind, source, not mount.get("read_only"))
    found = {}
    for mount in actual:
        target, kind = mount["Destination"], mount.get("Type")
        source = mount.get("Name") if kind == "volume" else mount.get("Source", "")
        if kind == "bind":
            if overlay:
                source = source.removeprefix("/host_mnt")
            # The imported generation may still be serving its original file.
            if service == "caddy" and original and source == str(original):
                source = str(caddy)
        found[target] = (kind, source, mount.get("RW"))
    require(len(found) == len(actual) and found == expected, service + " mounts differ")


PRODUCT_KEY = re.compile(r"(start|pro|studio):(month|year)|event:once")


def products(output):
    line = output.decode().strip()
    require(line.startswith("CREEM_PRODUCTS="), "invalid product result")
    items = json.loads(line.split("=", 1)[1])
    require(isinstance(items, dict) and items and all(
        PRODUCT_KEY.fullmatch(key) and
        isinstance(value, str) and re.fullmatch(r"prod_[a-zA-Z0-9_-]{1,128}", value)
        for key, value in items.items()), "invalid product result")
    print("CREEM_PRODUCTS=" + json.dumps(items, separators=(",", ":")), flush=True)


# Only known field names and catalogue keys may cross the container boundary.
# Older schemas include nested paths and error text after the first field.
OFFLINE_KEYS = set("""
NODE_ENV PORT WORKER_PORT DATABASE_URL REDIS_URL APP_URL APP_HOST MEDIA_URL APP_SECRET TRUST_PROXY
S3_ENDPOINT S3_PUBLIC_ENDPOINT S3_REGION S3_ACCESS_KEY S3_SECRET_KEY S3_PATH_STYLE MEDIA_S3_ENDPOINT
MEDIA_S3_REGION MEDIA_S3_ACCESS_KEY MEDIA_S3_SECRET_KEY S3_BUCKET_ORIGINALS S3_BUCKET_MEDIA S3_BUCKET_ARCHIVE
MAIL_DRIVER MAIL_FROM SMTP_URL BREVO_API_KEY BILLING_DRIVER CREEM_API_KEY CREEM_WEBHOOK_SECRET CREEM_LIVE
CREEM_PRODUCTS GOOGLE_API_KEY GOOGLE_DRIVE_URL IMPORT_MAX_GB IMPORT_ALLOW_LOCAL ARCHIVE_MONTHS ARCHIVE_DRIVER
FACES_URL FACES_TOKEN FACE_THRESHOLD FACES_ENABLED FACES_EU_ENABLED TURNSTILE_SECRET CLOUDFLARE_ZONE_ID CLOUDFLARE_API_TOKEN
SENTRY_DSN APP_RELEASE METRICS_TOKEN IMAGE_CONCURRENCY VIDEO_CONCURRENCY LOG_LEVEL POSTGRES_PASSWORD BACKUP_PASSPHRASE
NEXT_PUBLIC_BRAND_SUPPORT_EMAIL NEXT_PUBLIC_BRAND_ABUSE_EMAIL NEXT_PUBLIC_BRAND_DOMAIN
LEGAL_PUBLISHED LEGAL_ADDRESS LEGAL_DATE
""".split())


def offline_failure(errors):
    # Never relay stderr, including Docker diagnostics or user-provided JSON keys.
    text = errors.decode(errors="replace")
    issue = re.search(r"(?m)^(?:Invalid environment:\n  |offline: )([A-Z][A-Z_0-9]*)(?=[.:]|$)", text)
    if issue and issue[1] in OFFLINE_KEYS:
        key = issue[1]
        if key == "CREEM_PRODUCTS":
            entry = re.search(r"(?m)^offline: CREEM_PRODUCTS:([^\n]+)$", text)
            if entry and PRODUCT_KEY.fullmatch(entry[1]):
                raise Stop("missing CREEM_PRODUCTS entry " + entry[1] +
                           '. Check ./release products "$GEN" for the intended billing mode, update CREEM_PRODUCTS and retry Roll out')
        if key == "CREEM_API_KEY":
            raise Stop("check CREEM_API_KEY against CREEM_LIVE" + RETRY)
        if key == "APP_URL":
            raise Stop("check APP_URL and APP_HOST for matching HTTPS origin and no trailing slash" + RETRY)
        if key == "DATABASE_URL":
            raise Stop("check DATABASE_URL against POSTGRES_PASSWORD and the database host" + RETRY)
        raise Stop("invalid " + key + RETRY)
    raise Stop("offline preflight unavailable. Check the API image and Docker runtime and retry Roll out")


# Use the candidate's production schema and catalogue without starting its network probes.
OFFLINE = r"""
function check(ok, key) {
  if (!ok) {
    require('node:fs').writeSync(2, 'offline: ' + key + '\n')
    process.exit(1)
  }
}
const e = process.env
// Older API images throw while parsing the catalogue, before reporting schema issues.
let env
try {
  env = require('./dist/core/env').env
} catch (error) {
  if (e.CREEM_PRODUCTS && (error instanceof SyntaxError || error.name === 'ZodError'))
    check(false, 'CREEM_PRODUCTS')
  throw error
}
const {brand} = require('@app/config')
const {wantedProducts} = require('./dist/preflight')
check(env.NODE_ENV === 'production', 'NODE_ENV')
check(!env.CREEM_LIVE || e.LEGAL_PUBLISHED === 'true', 'LEGAL_PUBLISHED')
if (e.LEGAL_PUBLISHED === 'true')
  for (const k of ['LEGAL_ADDRESS','LEGAL_DATE']) check(e[k], k)
const url = new URL(env.APP_URL)
check(url.protocol === 'https:' && url.host === e.APP_HOST && !env.APP_URL.endsWith('/'), 'APP_URL')
check(!env.MEDIA_URL.endsWith('/'), 'MEDIA_URL')
for (const k of ['APP_SECRET','FACES_TOKEN','METRICS_TOKEN','POSTGRES_PASSWORD','BACKUP_PASSPHRASE'])
  check(e[k]?.length >= 32, k)
check(env.DATABASE_URL.includes(':' + encodeURIComponent(e.POSTGRES_PASSWORD) + '@postgres:'), 'DATABASE_URL')
if (e.REHEARSAL !== 'yes') {
  const values = {NEXT_PUBLIC_BRAND_SUPPORT_EMAIL: brand.supportEmail, NEXT_PUBLIC_BRAND_ABUSE_EMAIL: brand.abuseEmail,
    NEXT_PUBLIC_BRAND_DOMAIN: brand.domain, APP_URL: env.APP_URL, MEDIA_URL: env.MEDIA_URL, MAIL_FROM: env.MAIL_FROM}
  for (const [k,v] of Object.entries(values)) check(!/(^|[@.])example\.(com|org|net)|localhost/i.test(v), k)
  for (const k of ['CLOUDFLARE_ZONE_ID','CLOUDFLARE_API_TOKEN']) check(env[k], k)
  check(env.BILLING_DRIVER === 'creem', 'BILLING_DRIVER')
  check(env.CREEM_API_KEY?.startsWith('creem_test_') !== env.CREEM_LIVE && env.CREEM_API_KEY, 'CREEM_API_KEY')
  for (const {key} of wantedProducts()) check(env.CREEM_PRODUCTS[key], 'CREEM_PRODUCTS:' + key)
}
"""


GUARDED = ("APP_SECRET", "POSTGRES_PASSWORD", "BACKUP_PASSPHRASE")


def settings(data):
    lines = data.decode().split("\n")
    require(lines[-2:] == ["# end", ""], "incomplete settings")
    values = {}
    for line in lines[:-2]:
        if line.startswith("# ") and not values and line != "# end":
            continue
        key, sep, raw = line.partition("=")
        require(sep and re.fullmatch("[A-Z_][A-Z_0-9]*", key) and key not in values, "invalid or duplicate setting")
        require(re.fullmatch(r"'[^'\r\x00]*'|[^'\s\"$#\\]*", raw), "invalid setting " + key + RETRY)
        values[key] = raw[1:-1] if raw.startswith("'") else raw
        require(not values[key].endswith("\\"), "invalid setting " + key + RETRY)
    for key in GUARDED:
        require(values.get(key, "").strip(), "missing " + key + ". Restore the guarded setting and retry Roll out")
    return values


def guard(new, old):
    for key in GUARDED:
        require(old[key] == new[key], key + " differs. Restore the guarded setting and retry or schedule separate maintenance")


def executable(path):
    # The generation records the owner execute bit, even on a privileged bind mount.
    return bool(path.stat().st_mode & stat.S_IXUSR) and os.access(path, os.X_OK)


def script_digest(path, check):
    scripts = {}
    for item in check(path / "scripts", True).iterdir():
        if item.is_file() or item.is_symlink():
            check(item)
            scripts[item.name] = (executable(item), hashlib.sha256(item.read_bytes()).hexdigest())
    return hashlib.sha256(json.dumps(scripts, sort_keys=True).encode()).hexdigest()


def identity(path, tag, ids, values, scripts, check):
    digest = hashlib.sha256(json.dumps([tag, ids, values, scripts], sort_keys=True).encode())
    for name in ("docker-compose.prod.yml", "Caddyfile"):
        digest.update(hashlib.sha256(check(path / "infra" / name).read_bytes()).digest())
    return digest.digest()


def legacy_metadata(infra, check, metadata):
    repair = ": restore verified legacy metadata and retry Roll out"
    for name in (".current", ".candidate", ".images", ".env.prod", "docker-compose.prod.yml", "Caddyfile"):
        require((infra / name).exists(), "missing infra/" + name + repair)
    lines = check(infra / ".images").read_text().splitlines()
    fields = {}
    for key in ("IMAGE_PREFIX", "PG_TAG"):
        matches = [line.partition("=")[2] for line in lines if line.startswith(key + "=")]
        require(len(matches) == 1, "missing or duplicate infra/.images key " + key + repair)
        fields[key] = matches[0]
    require(len(lines) == 2, "invalid infra/.images" + repair)
    prefix, pg = fields["IMAGE_PREFIX"], fields["PG_TAG"]
    metadata(check(infra / ".candidate").read_text().strip(), prefix, pg)  # Advisory after an old rollback.
    return metadata(check(infra / ".current").read_text().strip(), prefix, pg)


def distinct(generations):
    seen = {}
    for generation in generations:
        if generation:
            key = generation.identity()
            require(seen.setdefault(key, generation.path) == generation.path, "duplicate generation content")
