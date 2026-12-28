"""Value-free validation shared by bootstrap, activation and recovery."""
import hashlib
import json
import os
import re


class Stop(Exception):
    """Only public, value-free diagnostics belong here."""


def require(ok, message):
    if not ok:
        raise Stop(message)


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


def products(output):
    line = output.decode().strip()
    require(line.startswith("CREEM_PRODUCTS="), "invalid product result")
    items = json.loads(line.split("=", 1)[1])
    require(isinstance(items, dict) and items and all(
        re.fullmatch(r"(start|pro|studio):(month|year)|event:once", key) and
        isinstance(value, str) and re.fullmatch(r"prod_[a-zA-Z0-9_-]{1,128}", value)
        for key, value in items.items()), "invalid product result")
    print("CREEM_PRODUCTS=" + json.dumps(items, separators=(",", ":")), flush=True)


# Use the candidate's production schema and catalogue without starting its network probes.
OFFLINE = r"""
const {env} = require('./dist/core/env'), e = process.env
const {brand} = require('@app/config')
const {wantedProducts} = require('./dist/preflight')
const assert = require('node:assert')
assert(env.NODE_ENV === 'production')
assert(!env.CREEM_LIVE || e.LEGAL_PUBLISHED === 'true')
assert(e.LEGAL_PUBLISHED !== 'true' || (e.LEGAL_ADDRESS && e.LEGAL_DATE))
const url = new URL(env.APP_URL)
assert(url.protocol === 'https:' && url.host === e.APP_HOST)
assert(!env.APP_URL.endsWith('/') && !env.MEDIA_URL.endsWith('/'))
for (const k of ['APP_SECRET','FACES_TOKEN','METRICS_TOKEN','POSTGRES_PASSWORD','BACKUP_PASSPHRASE'])
  assert(e[k]?.length >= 32)
assert(env.DATABASE_URL.includes(':' + encodeURIComponent(e.POSTGRES_PASSWORD) + '@postgres:'))
if (e.REHEARSAL !== 'yes') {
  for (const v of [brand.supportEmail, brand.abuseEmail, brand.domain, env.APP_URL, env.MEDIA_URL, env.MAIL_FROM])
    assert(!/(^|[@.])example\.(com|org|net)|localhost/i.test(v))
  assert(env.CLOUDFLARE_ZONE_ID && env.CLOUDFLARE_API_TOKEN)
  assert(env.BILLING_DRIVER === 'creem' && env.CREEM_API_KEY.startsWith('creem_test_') !== env.CREEM_LIVE)
  for (const {key} of wantedProducts()) assert(env.CREEM_PRODUCTS[key])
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
        require(re.fullmatch(r"'[^'\r\x00]*'|[^'\s\"$#\\]*", raw), "invalid setting " + key)
        values[key] = raw[1:-1] if raw.startswith("'") else raw
        require(not values[key].endswith("\\"), "invalid setting " + key)
    for key in GUARDED:
        require(values.get(key, "").strip(), "missing " + key)
    return values


def guard(new, old):
    for key in GUARDED:
        require(old[key] == new[key], key + " differs")

def script_digest(path, check):
    scripts = {}
    for item in check(path / "scripts", True).iterdir():
        if item.is_file() or item.is_symlink():
            scripts[item.name] = (os.access(item, os.X_OK), hashlib.sha256(check(item).read_bytes()).hexdigest())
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
