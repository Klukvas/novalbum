#!/usr/bin/env python3
"""scripts/upload-sourcemaps.sh against a fake Sentry on 127.0.0.1 and stand-ins for docker and curl.

The stand-ins log their arguments and whether SENTRY_AUTH_TOKEN was in their environment. The upload itself needs the real
sentry-cli 3.3.5 in SENTRY_CLI_CACHE (checked against the script's checksum); without it those tests are skipped.
  python3 scripts/test_upload_sourcemaps.py
  python3 scripts/test_upload_sourcemaps.py --serve PORT   only the fake Sentry, for a manual run; prints each request
"""
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "upload-sourcemaps.sh"
TOKEN = "sntrys_FAKE0canary0token0Qx7vN2kLm9PzR4tW"
TAG = "0123456789ab"
ORG, PROJECT = "demo-org", "web"
SUM = re.search(r"Darwin-\*\) CLI_ASSET=\S+ CLI_SUM=([0-9a-f]{64})" if sys.platform == "darwin" else r"Linux-x86_64\) CLI_ASSET=\S+ CLI_SUM=([0-9a-f]{64})",
                SCRIPT.read_text()).group(1)


class FakeSentry:
    """Enough of the chunk upload API for sentry-cli: options, chunks, artifact bundle assembly. `fail` answers 500."""

    def __init__(self, fail=False):
        self.requests, self.chunks, self.fail = [], {}, fail
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def reply(self, code, body):
                data = json.dumps(body).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def handle_one(self, method):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                auth = self.headers.get("Authorization", "")
                outer.requests.append({"method": method, "path": self.path, "auth": auth, "body": body, "type": self.headers.get("Content-Type", "")})
                if outer.fail:
                    return self.reply(500, {"detail": "down"})
                if auth != f"Bearer {TOKEN}":
                    return self.reply(401, {"detail": "no token"})
                base = f"http://127.0.0.1:{outer.port}"
                if method == "GET" and self.path.rstrip("/").endswith(f"/organizations/{ORG}/chunk-upload"):
                    return self.reply(200, {"url": f"{base}/api/0/organizations/{ORG}/chunk-upload/", "chunkSize": 8388608, "chunksPerRequest": 64,
                                            "maxFileSize": 2147483648, "maxRequestSize": 33554432, "concurrency": 1, "hashAlgorithm": "sha1",
                                            "compression": ["gzip"], "accept": ["artifact_bundles", "release_files", "sources", "debug_files"]})
                if method == "POST" and self.path.rstrip("/").endswith(f"/organizations/{ORG}/chunk-upload"):
                    msg = BytesParser(policy=HTTP).parsebytes(b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + body)
                    for part in msg.iter_parts():
                        data = part.get_payload(decode=True)
                        if data[:2] == b"\x1f\x8b":
                            data = gzip.decompress(data)
                        outer.chunks[hashlib.sha1(data).hexdigest()] = data
                    return self.reply(200, {})
                if method == "POST" and self.path.rstrip("/").endswith(f"/organizations/{ORG}/artifactbundle/assemble"):
                    req = json.loads(body)
                    missing = [c for c in req.get("chunks", []) if c not in outer.chunks]
                    return self.reply(200, {"state": "not_found" if missing else "created", "missingChunks": missing})
                return self.reply(404, {"detail": "not faked"})

            def do_GET(self):
                self.handle_one("GET")

            def do_POST(self):
                self.handle_one("POST")

            def do_PUT(self):
                self.handle_one("PUT")

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def bundle(self):
        """The assembled artifact bundle: its manifest and file names."""
        assemble = [json.loads(r["body"]) for r in self.requests if r["path"].rstrip("/").endswith("/artifactbundle/assemble")]
        data = b"".join(self.chunks[c] for c in assemble[-1]["chunks"])
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            return assemble[-1], json.loads(z.read("manifest.json"))


DOCKER = r'''#!/usr/bin/env python3
import json, os, shutil, sys
log = os.environ["FAKE_LOG"]
with open(log, "a") as f:
    f.write(json.dumps({"tool": "docker", "argv": sys.argv[1:], "token_in_env": "SENTRY_AUTH_TOKEN" in os.environ}) + "\n")
a = sys.argv[1:]
if a[:2] == ["image", "inspect"]:
    sys.exit(0 if a[2] == os.environ["FAKE_IMAGE"] else 1)
if a[0] == "build":
    dest = next(x for x in a if x.startswith("type=local,dest=")).split("dest=", 1)[1]
    shutil.copytree(os.environ["FAKE_BUILT"], dest)
    sys.exit(0)
if a[0] == "create":
    print("c0ffee"); sys.exit(0)
if a[0] == "cp":
    shutil.copytree(os.environ["FAKE_SERVED"], a[2]); sys.exit(0)
if a[0] == "rm":
    sys.exit(0)
sys.exit(2)
'''
CURL = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write(json.dumps({"tool": "curl", "argv": sys.argv[1:], "token_in_env": "SENTRY_AUTH_TOKEN" in os.environ}) + "\n")
out = sys.argv[sys.argv.index("-o") + 1]
open(out, "wb").write(b"not sentry-cli")
'''
TAIL = re.compile(rb"\n(?://# sourceMappingURL=[^\n]*|/\*# sourceMappingURL=[^\n]*?\*/)\s*\Z")


def fixture(root: Path):
    """A small .next/static: two chunks with maps and a style sheet, and the copy an image would serve."""
    built, served = root / "built", root / "served"
    files = {
        "chunks/022v_j6zwaanb.js": b'(()=>{throw new TypeError("x")})();\n//# sourceMappingURL=022v_j6zwaanb.js.map',
        "chunks/022v_j6zwaanb.js.map": json.dumps({"version": 3, "file": "022v_j6zwaanb.js", "sources": ["../src/ui/a.tsx"], "sourcesContent": ["throw 1"], "names": [], "mappings": "AAAA"}).encode(),
        "chunks/1iud1uj-qa9ms.js": b"console.log(1)\n\n//# sourceMappingURL=2jx2lepyj8j6y.js.map\n",
        "chunks/2jx2lepyj8j6y.js.map": json.dumps({"version": 3, "file": "1iud1uj-qa9ms.js", "sources": ["../src/b.ts"], "names": [], "mappings": "AAAA"}).encode(),
        "chunks/0a1b2c.css": b"a{color:red}\n/*# sourceMappingURL=0a1b2c.css.map*/",
        "chunks/0a1b2c.css.map": b'{"version":3,"sources":["a.css"],"names":[],"mappings":"AAAA"}',
        "chunks/0cz1d0mv5g_q7.js": b"!function(){polyfills()}();",
        "xOBJzxpOmHgfdDkEFxOzq/_buildManifest.js": b"self.__BUILD_MANIFEST={}",
    }
    for name, data in files.items():
        (built / name).parent.mkdir(parents=True, exist_ok=True)
        (built / name).write_bytes(data)
        if not name.endswith(".map"):
            m = TAIL.search(data)
            (served / name).parent.mkdir(parents=True, exist_ok=True)
            (served / name).write_bytes(data[: m.start() + 1] if m else data)
    return built / "..", served


class Upload(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        for name, text in (("docker", DOCKER), ("curl", CURL)):
            (self.bin / name).write_text(text)
            (self.bin / name).chmod(0o755)
        built_root, self.served = fixture(self.tmp / "fx")
        # The stage web-maps holds /static, so the exported folder is <dest>/static.
        self.built = self.tmp / "fx" / "export"
        shutil.copytree(self.tmp / "fx" / "built", self.built / "static")
        self.log = self.tmp / "tools.log"
        self.cache = self.tmp / "cache"

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_script(self, server=None, **env):
        base = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.tmp), "TMPDIR": str(self.tmp),
                "FAKE_LOG": str(self.log), "FAKE_IMAGE": f"ghcr.io/demo/qr-album-web:{TAG}", "FAKE_BUILT": str(self.built), "FAKE_SERVED": str(self.served),
                "TAG": TAG, "IMAGE_PREFIX": "ghcr.io/demo/", "SENTRY_AUTH_TOKEN": TOKEN, "SENTRY_ORG": ORG, "SENTRY_PROJECT_WEB": PROJECT,
                "SENTRY_CLI_CACHE": str(self.cache),
                # Nothing leaves this machine: any address but the fake one goes to a closed port.
                "HTTPS_PROXY": "http://127.0.0.1:9", "HTTP_PROXY": "http://127.0.0.1:9", "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1"}
        if server:
            base["SENTRY_URL"] = f"http://127.0.0.1:{server.port}/"
        base.update(env)
        base = {k: v for k, v in base.items() if v is not None}
        done = subprocess.run(["bash", str(SCRIPT)], env=base, capture_output=True, text=True, timeout=180)
        self.assertNotIn(TOKEN, done.stdout + done.stderr)
        self.assertNotIn(TOKEN[7:20], done.stdout + done.stderr)
        tools = [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []
        for call in tools:
            self.assertFalse(call["token_in_env"], call)
            self.assertNotIn(TOKEN, " ".join(call["argv"]))
        return done, tools

    def real_cli(self):
        src = os.environ.get("SENTRY_CLI_CACHE")
        cli = Path(src or "/nonexistent") / "sentry-cli-3.3.5"
        if not cli.is_file() or hashlib.sha256(cli.read_bytes()).hexdigest() != SUM:
            self.skipTest("the real sentry-cli 3.3.5 is not in SENTRY_CLI_CACHE")
        self.cache.mkdir()
        shutil.copy(cli, self.cache / cli.name)

    def test_empty_token_skips_in_one_line(self):
        done, tools = self.run_script(SENTRY_AUTH_TOKEN="")
        self.assertEqual(done.returncode, 0)
        self.assertEqual(done.stdout, "source maps: SENTRY_AUTH_TOKEN is empty, upload skipped\n")
        self.assertEqual(done.stderr, "")
        self.assertEqual(tools, [])

    def test_bad_settings_warn_and_pass(self):
        for env, words in (({"TAG": "latest"}, "TAG"), ({"SENTRY_ORG": ""}, "SENTRY_ORG"), ({"SENTRY_PROJECT_WEB": "Web App"}, "SENTRY_PROJECT_WEB"),
                           ({"SENTRY_URL": "https://de.sentry.io/?x"}, "SENTRY_URL"), ({"IMAGE_PREFIX": "other/"}, "is not on this machine")):
            done, _ = self.run_script(**env, GITHUB_ACTIONS="true")
            self.assertEqual(done.returncode, 0, env)
            self.assertRegex(done.stdout, rf"^::warning title=Source maps not uploaded::.*{re.escape(words)}", env)

    def test_maps_of_another_build_are_not_sent(self):
        (self.served / "chunks" / "1iud1uj-qa9ms.js").write_bytes(b"console.log(2)\n")
        done, tools = self.run_script()
        self.assertEqual(done.returncode, 0)
        self.assertIn("chunks/1iud1uj-qa9ms.js differs", done.stderr)
        self.assertIn("the maps do not belong to ghcr.io/demo/qr-album-web:0123456789ab", done.stderr)
        self.assertFalse(any(t["tool"] == "curl" for t in tools))
        # The token never reached a build: the build command names only the brand arguments.
        build = next(t["argv"] for t in tools if t["argv"][0] == "build")
        self.assertEqual([a for a in build if "=" in a and not a.startswith("type=")], [])
        self.assertEqual(sorted(build[i + 1] for i, a in enumerate(build) if a == "--build-arg"),
                         sorted(["NEXT_PUBLIC_BRAND_NAME", "NEXT_PUBLIC_BRAND_DOMAIN", "NEXT_PUBLIC_BRAND_SUPPORT_EMAIL", "NEXT_PUBLIC_BRAND_ABUSE_EMAIL", "NEXT_PUBLIC_BRAND_LEGAL_ENTITY"]))

    def test_another_build_id_is_fine_when_every_script_matches(self):
        (self.served / "xOBJzxpOmHgfdDkEFxOzq").rename(self.served / "IgicZIrZaX58CM0Jz30zK")
        done, _ = self.run_script()
        self.assertIn("source maps: 3 files of the image match their 3 maps", done.stdout)

    def test_a_script_without_a_map_is_refused(self):
        (self.served / "chunks" / "3qf_9jw2-mew6.js").write_bytes(b"console.log(3)\n")
        done, _ = self.run_script()
        self.assertIn("1 scripts of the image are not in this build", done.stderr)

    def test_a_changed_script_without_a_map_is_refused(self):
        (self.served / "chunks" / "0cz1d0mv5g_q7.js").write_bytes(b"!function(){other()}();")
        done, _ = self.run_script()
        self.assertIn("chunks/0cz1d0mv5g_q7.js differs", done.stderr)

    def test_a_served_map_is_refused(self):
        shutil.copy(self.built / "static" / "chunks" / "022v_j6zwaanb.js.map", self.served / "chunks")
        done, _ = self.run_script()
        self.assertIn("the image serves a source map", done.stderr)

    def test_wrong_download_is_not_run(self):
        done, tools = self.run_script()
        self.assertEqual(done.returncode, 0)
        self.assertIn("sentry-cli 3.3.5 has a wrong checksum", done.stderr)
        curl = next(t["argv"] for t in tools if t["tool"] == "curl")
        self.assertIn("https://downloads.sentry-cdn.com/sentry-cli/3.3.5/" + ("sentry-cli-Darwin-universal" if sys.platform == "darwin" else "sentry-cli-Linux-x86_64"), curl)
        self.assertFalse((self.cache / "sentry-cli-3.3.5").exists())

    def test_upload_to_fake_sentry(self):
        self.real_cli()
        server = FakeSentry()
        try:
            done, _ = self.run_script(server)
        finally:
            server.close()
        print("\n--- upload output\n" + done.stdout + done.stderr, file=sys.stderr)
        print("--- requests\n" + "\n".join(f'{r["method"]} {r["path"]} auth={"token" if r["auth"] == f"Bearer {TOKEN}" else r["auth"] or "none"} {len(r["body"])} bytes'
                                          for r in server.requests), file=sys.stderr)
        self.assertEqual(done.returncode, 0)
        self.assertIn("source maps: 3 files of the image match their 3 maps", done.stdout)
        self.assertIn(f"source maps: uploaded for release {TAG}", done.stdout)
        assemble, manifest = server.bundle()
        print("--- assemble " + json.dumps({k: v for k, v in assemble.items() if k != "chunks"}), file=sys.stderr)
        print("--- manifest " + json.dumps(manifest, indent=1)[:1500], file=sys.stderr)
        self.assertEqual(assemble.get("projects"), [PROJECT])
        self.assertEqual(manifest.get("release") or assemble.get("version"), TAG)
        urls = sorted(f["url"] for f in manifest["files"].values())
        self.assertEqual(urls, sorted(["~/_next/static/chunks/022v_j6zwaanb.js", "~/_next/static/chunks/022v_j6zwaanb.js.map",
                                       "~/_next/static/chunks/1iud1uj-qa9ms.js", "~/_next/static/chunks/2jx2lepyj8j6y.js.map",
                                       "~/_next/static/chunks/0a1b2c.css.map", "~/_next/static/xOBJzxpOmHgfdDkEFxOzq/_buildManifest.js",
                                       "~/_next/static/chunks/0cz1d0mv5g_q7.js"]))
        # Each script names its map, so Sentry finds the map from the script the frame points at.
        self.assertEqual(manifest["files"]["files/_/_/_next/static/chunks/022v_j6zwaanb.js"]["headers"], {"sourcemap": "022v_j6zwaanb.js.map"})
        self.assertEqual(manifest["files"]["files/_/_/_next/static/chunks/1iud1uj-qa9ms.js"]["headers"], {"sourcemap": "2jx2lepyj8j6y.js.map"})
        self.assertEqual(manifest["release"], TAG)
        self.assertTrue(all(r["auth"] == f"Bearer {TOKEN}" for r in server.requests))

    def test_failing_sentry_warns_and_passes(self):
        self.real_cli()
        server = FakeSentry(fail=True)
        try:
            done, _ = self.run_script(server, GITHUB_ACTIONS="true")
        finally:
            server.close()
        print("\n--- failing server output\n" + done.stdout + done.stderr, file=sys.stderr)
        self.assertEqual(done.returncode, 0)
        self.assertIn("::warning title=Source maps not uploaded::sentry-cli could not upload them", done.stdout)
        self.assertTrue(server.requests)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--serve"]:
        s = FakeSentry()
        print(f"fake Sentry on http://127.0.0.1:{s.port}/", flush=True)
        threading.Event().wait()
    unittest.main()
