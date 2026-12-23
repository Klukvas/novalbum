#!/usr/bin/env python3
"""Tests of the production settings path: env-render.py, env-install.sh, release.sh and github-env.sh.

  python3 scripts/test_env_render.py

Everything runs locally with fake values and shims for ssh, git, gh and docker; nothing touches the network.
Every fake secret looks like FAKESECRET-<name>-9c1e, and no captured stdout or stderr may contain it.
Shell scripts run under /bin/bash, which is bash 3.2 on macOS.
"""

from __future__ import annotations

import importlib.util
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
RENDERER = SCRIPTS / "env-render.py"
BASH = "/bin/bash"
SENTINEL = "FAKESECRET"
GENERATED = ["APP_SECRET", "FACES_TOKEN", "METRICS_TOKEN", "POSTGRES_PASSWORD", "BACKUP_PASSPHRASE"]
SERVICE_KEYS = [
    "S3_ACCESS_KEY", "S3_SECRET_KEY", "CLOUDFLARE_API_TOKEN", "BACKUP_S3_ACCESS_KEY",
    "BACKUP_S3_SECRET_KEY", "BREVO_API_KEY", "CREEM_API_KEY", "CREEM_WEBHOOK_SECRET",
]
CREEM_PRODUCTS = '{"start:month":"prod_1","pro:month":"prod_2","studio:month":"prod_3","event:once":"prod_4"}'
SPACED_ADDRESS = "вул. Хрещатик 1, Київ 01001"


def fake(name: str) -> str:
    return f"{SENTINEL}-{name}-9c1e"


def required_secrets() -> dict[str, str]:
    return {name: fake(name) for name in GENERATED + SERVICE_KEYS}


def file_values(text: str) -> dict[str, str]:
    pairs = (line.split("=", 1) for line in text.splitlines() if re.match(r"[A-Z_][A-Z0-9_]*=", line))
    return {name: value[1:-1] if value.startswith("'") else value for name, value in pairs}


def write_executable(path: Path, text: str) -> None:
    path.write_text(text)
    path.chmod(0o755)


class Case(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="env-render-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def assert_clean(self, proc: subprocess.CompletedProcess) -> None:
        self.assertNotIn(SENTINEL, proc.stdout + proc.stderr, "a fake secret leaked into the output")

    def render(self, *args: str, secrets=None, variables=None, stdin: str | None = None, env=None):
        full_env = {k: v for k, v in os.environ.items() if k not in ("SECRETS_JSON", "VARS_JSON")}
        if secrets is not None:
            full_env["SECRETS_JSON"] = json.dumps(secrets)
        if variables is not None:
            full_env["VARS_JSON"] = json.dumps(variables)
        full_env.update(env or {})
        proc = subprocess.run(
            [sys.executable, str(RENDERER), *args], input=stdin, env=full_env, capture_output=True, text=True
        )
        self.assert_clean(proc)
        return proc


class RendererTest(Case):
    def out(self, secrets, variables=None, *extra: str):
        path = self.tmp / "env"
        proc = self.render("--out", str(path), "--tag", "abc123", *extra, secrets=secrets, variables=variables or {})
        return proc, path

    def test_r1_all_required_set(self) -> None:
        proc, path = self.out(required_secrets())
        self.assertEqual(proc.returncode, 0, proc.stderr)
        text = path.read_text()
        lines = text.splitlines()
        self.assertTrue(lines[0].startswith('# Written by CI from environment "production", version abc123.'))
        self.assertEqual(lines[-1], "# end")
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        example = [l.split("=", 1)[0] for l in (ROOT / ".env.example").read_text().splitlines() if re.match(r"[A-Z_][A-Z0-9_]*=", l)]
        written = [l.split("=", 1)[0] for l in lines[1:-1]]
        self.assertEqual(written[: len(example)], example)
        self.assertEqual(written[len(example):], ["SKIP_PREFLIGHT", "WORKER_MEMORY", "POSTGRES_MEMORY", "PG_SHARED_BUFFERS"])
        self.assertRegex(proc.stderr, r"\d+ names: 13 from secrets, 0 from variables")

    def test_r2_derived_values(self) -> None:
        _, path = self.out(required_secrets())
        values = file_values(path.read_text())
        self.assertEqual(values["DATABASE_URL"], f"postgresql://app:{fake('POSTGRES_PASSWORD')}@postgres:5432/app")
        self.assertEqual(values["MEDIA_S3_ACCESS_KEY"], fake("S3_ACCESS_KEY"))
        self.assertEqual(values["MEDIA_S3_SECRET_KEY"], fake("S3_SECRET_KEY"))
        self.assertEqual(values["ACME_EMAIL"], "support@novalbum.com")
        expected = {"DEPLOY_CONFIRMED": "yes", "IMAGE_CONCURRENCY": "4", "NODE_ENV": "production",
                    "LEGAL_PUBLISHED": "false", "CREEM_LIVE": "false", "FACES_EU_ENABLED": "false", "TRUST_PROXY": "1"}
        self.assertEqual({k: values[k] for k in expected}, expected)
        self.assertEqual(values["CREEM_PRODUCTS"], "")

    def test_r3_overrides(self) -> None:
        secrets = {**required_secrets(), "MEDIA_S3_ACCESS_KEY": fake("MEDIA_S3_ACCESS_KEY")}
        _, path = self.out(secrets, {"APP_URL": "https://example.test", "IMAGE_CONCURRENCY": "8"})
        values = file_values(path.read_text())
        self.assertEqual(values["APP_URL"], "https://example.test")
        self.assertEqual(values["IMAGE_CONCURRENCY"], "8")
        self.assertEqual(values["MEDIA_S3_ACCESS_KEY"], fake("MEDIA_S3_ACCESS_KEY"))

    def test_r4_missing_required(self) -> None:
        secrets = {k: v for k, v in required_secrets().items() if k not in ("BREVO_API_KEY", "APP_SECRET")}
        proc, path = self.out(secrets)
        self.assertEqual(proc.returncode, 1)
        line = next(l for l in proc.stderr.splitlines() if "missing in environment production" in l)
        self.assertEqual(line.split(": ", 2)[-1], "APP_SECRET, BREVO_API_KEY")
        self.assertIn("scripts/github-env.sh APP_SECRET BREVO_API_KEY", proc.stderr)
        self.assertFalse(path.exists())

    def test_r5_secret_given_as_variable(self) -> None:
        secrets = {k: v for k, v in required_secrets().items() if k != "CREEM_API_KEY"}
        proc, path = self.out(secrets, {"CREEM_API_KEY": fake("CREEM_API_KEY")})
        self.assertEqual(proc.returncode, 1)
        self.assertIn("must be secrets, not variables: CREEM_API_KEY", proc.stderr)
        self.assertFalse(path.exists())

    def test_r6_same_name_twice(self) -> None:
        proc, _ = self.out({**required_secrets(), "APP_URL": "https://a.test"}, {"APP_URL": "https://b.test"})
        self.assertEqual(proc.returncode, 1)
        self.assertIn("set both as a secret and as a variable, keep one: APP_URL", proc.stderr)

    def test_r7_build_time_name(self) -> None:
        proc, _ = self.out(required_secrets(), {"NEXT_PUBLIC_BRAND_NAME": "Other"})
        self.assertEqual(proc.returncode, 1)
        self.assertIn("build time", proc.stderr)
        self.assertIn("NEXT_PUBLIC_BRAND_NAME", proc.stderr)

    def test_r8_unusable_values(self) -> None:
        bad = {"SMTP_URL": f"a'{fake('q')}", "SENTRY_DSN": f"{fake('n')}\nx", "TURNSTILE_SECRET": f"{fake('h')} #x",
               "GOOGLE_API_KEY": f" {fake('s')}"}
        proc, path = self.out({**required_secrets(), **bad})
        self.assertEqual(proc.returncode, 1)
        for name in bad:
            self.assertIn(name, proc.stderr)
        self.assertFalse(path.exists())

    def test_trailing_backslash(self) -> None:
        # Compose reads \' as an escaped quote: one such value breaks the whole rendered file.
        value = f"{fake('s3')}\\"
        proc, path = self.out({**required_secrets(), "S3_SECRET_KEY": value})
        self.assertEqual(proc.returncode, 1)
        self.assertIn("S3_SECRET_KEY (ends with a backslash)", proc.stderr)
        self.assertNotIn(value, proc.stdout + proc.stderr)
        self.assertFalse(path.exists())
        check = self.render("--check", "S3_SECRET_KEY", stdin=value)
        self.assertEqual(check.returncode, 1)
        self.assertIn("S3_SECRET_KEY not saved", check.stderr)
        self.assertIn("backslash", check.stderr)
        self.assertNotIn(value, check.stdout + check.stderr)
        self.assertEqual(self.render("--check", "S3_SECRET_KEY", stdin=f"{fake('s3')}\\x").returncode, 0)

    def test_r9_unknown_names(self) -> None:
        secrets = {**required_secrets(), "DEPLOY_SSH_KEY": fake("ssh"), "github_token": fake("token")}
        proc, _ = self.out(secrets, {"FOO": "1", "DEPLOY_HOST": "h", "DEPLOY_HOST_KEY": "k", "DEPLOY_ENABLED": "yes"})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        warning = next(l for l in proc.stderr.splitlines() if "warning" in l)
        self.assertTrue(warning.endswith("left out: FOO"), warning)

    def test_r10_spec_errors(self) -> None:
        example = self.tmp / "example"
        spec = self.tmp / "spec"
        cases = {
            "duplicate name": ("A=1\nA=2\n", ""),
            "duplicate spec": ("A=1\n", "A\tsecret\nA\tsecret\n"),
            "unknown tag": ("A=1\n", "A\tsecrte\n"),
            "unknown reference": ("A=1\n", "A\tprod={{B}}\n"),
            "chained reference": ("A=\nB=\nC=\n", "A\tprod=x\nB\tprod={{A}}\nC\tprod={{B}}\n"),
        }
        for label, (example_text, spec_text) in cases.items():
            with self.subTest(label):
                example.write_text(example_text)
                spec.write_text(spec_text)
                proc = self.render("--spec", "--example", str(example), "--spec-file", str(spec))
                self.assertEqual(proc.returncode, 2, proc.stderr)
                self.assertIn("spec error", proc.stderr)

    def test_r11_spec_and_check(self) -> None:
        rows = [line.split("\t") for line in self.render("--spec").stdout.splitlines()]
        kinds = {name: (kind, required) for name, kind, required in rows}
        self.assertTrue(all(kinds[n] == ("generated", "yes") for n in GENERATED))
        self.assertTrue(all(kinds[n] == ("secret", "yes") for n in SERVICE_KEYS))
        self.assertEqual(sum(1 for _, required in kinds.values() if required == "yes"), 13)
        optional = ["DATABASE_URL", "MEDIA_S3_ACCESS_KEY", "MEDIA_S3_SECRET_KEY", "BACKUP_PING_URL", "SMTP_URL",
                    "GOOGLE_API_KEY", "TURNSTILE_SECRET", "SENTRY_DSN", "SENTRY_DSN_WEB"]
        self.assertTrue(all(kinds[n] == ("secret", "no") for n in optional))
        self.assertEqual(kinds["CREEM_PRODUCTS"], ("var", "no"))
        self.assertEqual(kinds["SKIP_PREFLIGHT"], ("var", "no"))
        for name, value in (("CREEM_PRODUCTS", CREEM_PRODUCTS), ("LEGAL_ADDRESS", SPACED_ADDRESS)):
            self.assertEqual(self.render("--check", name, stdin=value).returncode, 0)
        for name, value in (("LEGAL_ADDRESS", "O'Brien"), ("APP_URL", ""), ("NEXT_PUBLIC_BRAND_NAME", "Zqv-brand"),
                            ("NOT_A_NAME", "Zqv-other"), ("CREEM_API_KEY", f"{fake('k')}\nsecond")):
            proc = self.render("--check", name, stdin=value)
            self.assertEqual(proc.returncode, 1, name)
            self.assertIn(f"{name} not saved", proc.stderr)
            self.assertNotIn(value or "\0", proc.stderr)

    def test_r12_environment_input_errors_hold_no_value(self) -> None:
        cases = [({"env": {"SECRETS_JSON": f'{{"A": "{fake("broken")}"'}, "variables": {}}, "not valid JSON"),
                 ({"variables": {}}, "SECRETS_JSON is not set"),
                 ({"secrets": [fake("list")], "variables": {}}, "not a JSON object")]
        for kwargs, message in cases:
            with self.subTest(message):
                proc = self.render("--out", str(self.tmp / "env"), **kwargs)
                self.assertEqual(proc.returncode, 1)
                self.assertIn(message, proc.stderr)

    def test_media_endpoint_mismatch(self) -> None:
        proc, _ = self.out(required_secrets(), {"MEDIA_S3_ENDPOINT": "https://other.test"})
        self.assertEqual(proc.returncode, 1)
        self.assertIn("MEDIA_S3_ENDPOINT differs from S3_ENDPOINT", proc.stderr)
        secrets = {**required_secrets(), "MEDIA_S3_ACCESS_KEY": fake("m1"), "MEDIA_S3_SECRET_KEY": fake("m2")}
        proc, _ = self.out(secrets, {"MEDIA_S3_ENDPOINT": "https://other.test"})
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_crash_reports_type_and_name_only(self) -> None:
        spec = importlib.util.spec_from_file_location("env_render", RENDERER)
        module = importlib.util.module_from_spec(spec)
        sys.modules["env_render"] = module  # dataclasses look their module up while the class is built
        self.addCleanup(sys.modules.pop, "env_render", None)
        spec.loader.exec_module(module)

        def explode(value: str) -> None:
            raise ValueError(f"boom {fake('crash')} {value}")

        module.value_problem = explode
        captured = io.StringIO()
        env = {"SECRETS_JSON": json.dumps(required_secrets()), "VARS_JSON": "{}"}
        saved = {k: os.environ.get(k) for k in env}
        os.environ.update(env)
        try:
            with redirect_stderr(captured):
                code = module.main(["--out", str(self.tmp / "env")])
        finally:
            for key, value in saved.items():
                os.environ.pop(key, None) if value is None else os.environ.__setitem__(key, value)
        self.assertEqual(code, 3)
        self.assertIn("internal error (ValueError)", captured.getvalue())
        self.assertNotIn(SENTINEL, captured.getvalue())


@unittest.skipUnless(shutil.which("docker"), "docker is not installed")
class ComposeTest(Case):
    def test_compose_reads_values_literally(self) -> None:
        secrets = {**required_secrets(), "BACKUP_S3_SECRET_KEY": "FAKESECRET-a$b${c}-9c1e"}
        path = self.tmp / "env"
        variables = {"CREEM_PRODUCTS": CREEM_PRODUCTS, "LEGAL_ADDRESS": SPACED_ADDRESS}
        self.assertEqual(self.render("--out", str(path), secrets=secrets, variables=variables).returncode, 0)
        proc = subprocess.run(
            ["docker", "compose", "--env-file", str(path), "-f", str(ROOT / "infra/docker-compose.prod.yml"),
             "config", "--format", "json"],
            env={**os.environ, "APP_ENV_FILE": str(path)}, capture_output=True, text=True,
        )
        self.assertEqual(proc.returncode, 0, "docker compose config failed")
        self.assertNotIn("is not set", proc.stderr)
        services = json.loads(proc.stdout)["services"]
        self.assertEqual(services["api"]["environment"]["CREEM_PRODUCTS"], CREEM_PRODUCTS)
        self.assertEqual(services["api"]["environment"]["LEGAL_ADDRESS"], SPACED_ADDRESS)
        key = services["postgres"]["environment"]["PGBACKREST_REPO1_S3_KEY_SECRET"]
        # config prints a literal dollar escaped as $$ so its own output stays valid compose.
        self.assertIn(key, (secrets["BACKUP_S3_SECRET_KEY"], secrets["BACKUP_S3_SECRET_KEY"].replace("$", "$$")))


DOCKER_SHIM = '#!/bin/bash\n[ "$1 $2 $3" = "volume inspect qr-album_pg" ] && [ "${DOCKER_VOLUME:-}" = yes ]\n'


class InstallTest(Case):
    def setUp(self) -> None:
        super().setUp()
        (self.tmp / "scripts").mkdir()
        (self.tmp / "infra").mkdir()
        (self.tmp / "bin").mkdir()
        shutil.copy2(SCRIPTS / "env-install.sh", self.tmp / "scripts")
        write_executable(self.tmp / "bin/docker", DOCKER_SHIM)
        self.target = self.tmp / "infra/.env.prod"

    def install(self, text: str, volume: bool = False) -> subprocess.CompletedProcess:
        env = {**os.environ, "PATH": f"{self.tmp / 'bin'}:{os.environ['PATH']}", "DOCKER_VOLUME": "yes" if volume else "no"}
        proc = subprocess.run([BASH, str(self.tmp / "scripts/env-install.sh")], input=text, env=env,
                              capture_output=True, text=True)
        self.assert_clean(proc)
        return proc

    def leftovers(self) -> list[str]:
        return [p.name for p in (self.tmp / "infra").iterdir() if p.name != ".env.prod"]

    @staticmethod
    def settings(password: str = fake("pw"), passphrase: str = fake("pp")) -> str:
        return (f"# header\nAPP_SECRET='{fake('app')}'\nPOSTGRES_PASSWORD='{password}'\n"
                f"BACKUP_PASSPHRASE='{passphrase}'\nEMPTY=\n# end\n")

    def test_i1_valid_input(self) -> None:
        proc = self.install(self.settings())
        self.assertEqual(proc.returncode, 0, proc.stdout)
        self.assertIn("settings written, 4 names", proc.stdout)
        self.assertEqual(self.target.read_text(), self.settings())
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o600)
        self.assertEqual(self.leftovers(), [])

    def test_i2_incomplete_input(self) -> None:
        self.target.write_text("old\n")
        proc = self.install(self.settings().replace("# end\n", ""))
        self.assertEqual(proc.returncode, 1)
        self.assertIn("settings arrived incomplete, nothing changed", proc.stdout)
        self.assertEqual(self.target.read_text(), "old\n")
        self.assertEqual(self.leftovers(), [])

    def test_i3_guarded_values_with_volume(self) -> None:
        old = self.settings().replace("'", "")  # a hand-written file without quotes holds the same values
        for name, new in (("POSTGRES_PASSWORD", self.settings(password=fake("pw2"))),
                          ("BACKUP_PASSPHRASE", self.settings(passphrase=fake("pp2")))):
            with self.subTest(name):
                self.target.write_text(old)
                proc = self.install(new, volume=True)
                self.assertEqual(proc.returncode, 1)
                self.assertIn(f"{name} differs", proc.stdout)
                self.assertIn("RUNBOOK", proc.stdout)
                self.assertEqual(self.target.read_text(), old)
        self.assertEqual(self.install(self.settings(), volume=True).returncode, 0)

    def test_i4_no_volume_accepts_new_password(self) -> None:
        self.target.write_text(self.settings())
        self.assertEqual(self.install(self.settings(password=fake("pw2"))).returncode, 0)
        self.assertIn(fake("pw2"), self.target.read_text())

    def test_i5_empty_old_value_may_be_filled(self) -> None:
        self.target.write_text("POSTGRES_PASSWORD=\n# end\n")
        self.assertEqual(self.install(self.settings(), volume=True).returncode, 0)
        self.assertEqual(self.leftovers(), [])


SSH_SHIM = r"""#!/bin/bash
n=$(ls "$LOG" | grep -c '^call-')
command=${!#}
printf '%s\n' "$*" >> "$LOG/argv"
printf '%s\n' "$command" >> "$LOG/commands"
cat > "$LOG/call-$n"
case $command in *rollback.sh*) exit "${ROLLBACK_EXIT:-0}" ;; esac
"""
GIT_SHIM = "#!/bin/bash\necho ARCHIVE\n"


class ReleaseTest(Case):
    def setUp(self) -> None:
        super().setUp()
        for name in ("scripts", "bin", "log"):
            (self.tmp / name).mkdir()
        for name in ("release.sh", "env-render.py", "env-prod.spec"):
            shutil.copy2(SCRIPTS / name, self.tmp / "scripts")
        shutil.copy2(ROOT / ".env.example", self.tmp)
        write_executable(self.tmp / "bin/ssh", SSH_SHIM)
        write_executable(self.tmp / "bin/git", GIT_SHIM)

    def release(self, *args: str, secrets=None, variables=None, extra=None) -> subprocess.CompletedProcess:
        env = {k: v for k, v in os.environ.items() if k not in ("SECRETS_JSON", "VARS_JSON", "TAG")}
        env.update({"PATH": f"{self.tmp / 'bin'}:{os.environ['PATH']}", "LOG": str(self.tmp / "log"),
                    "HOST": "server.test", "HOST_KEY": "server.test ssh-ed25519 AAAA", "SSH_KEY": fake("DEPLOY_SSH_KEY"),
                    "TOKEN": fake("TOKEN"), "TAG": "abcdef123456", "PG_TAG": "17", "IMAGE_PREFIX": "ghcr.io/x/"})
        if secrets is not None:
            env["SECRETS_JSON"] = json.dumps(secrets)
        if variables is not None:
            env["VARS_JSON"] = json.dumps(variables)
        env.update(extra or {})
        proc = subprocess.run([BASH, str(self.tmp / "scripts/release.sh"), *args], cwd=self.tmp, env=env,
                              capture_output=True, text=True)
        self.assert_clean(proc)
        return proc

    def commands(self) -> list[str]:
        path = self.tmp / "log/commands"
        return path.read_text().splitlines() if path.exists() else []

    def assert_argv_clean(self) -> None:
        path = self.tmp / "log/argv"
        self.assertNotIn(SENTINEL, path.read_text() if path.exists() else "")

    def test_e1_rollout_order_and_stdin(self) -> None:
        proc = self.release(secrets=required_secrets(), variables={})
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        steps = [next(word for word in ("tar x", "env-install.sh", "docker login", "deploy.sh") if word in c)
                 for c in self.commands()]
        self.assertEqual(steps, ["tar x", "env-install.sh", "docker login", "deploy.sh"])
        sent = (self.tmp / "log/call-1").read_text()
        self.assertTrue(sent.endswith("# end\n"))
        self.assertIn(f"S3_ACCESS_KEY='{fake('S3_ACCESS_KEY')}'", sent)
        self.assertIn("version release-abcdef123456", sent)
        self.assert_argv_clean()

    def test_e2_rollout_with_missing_secret(self) -> None:
        secrets = {k: v for k, v in required_secrets().items() if k != "CREEM_WEBHOOK_SECRET"}
        proc = self.release(secrets=secrets, variables={})
        self.assertEqual(proc.returncode, 1)
        self.assertIn("missing in environment production: CREEM_WEBHOOK_SECRET", proc.stderr)
        self.assertEqual(self.commands(), [])

    def test_e2_rollout_without_workflow_lines(self) -> None:
        proc = self.release()
        self.assertEqual(proc.returncode, 1)
        self.assertIn("SECRETS_JSON and VARS_JSON are not set: add them to the workflow", proc.stdout)
        self.assertEqual(self.commands(), [])

    def test_e3_rollback(self) -> None:
        proc = self.release("rollback", secrets=required_secrets(), variables={})
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        commands = self.commands()
        self.assertEqual(len(commands), 2)
        self.assertIn("env-install.sh", commands[0])
        self.assertIn("scripts/rollback.sh abcdef123456", commands[1])
        self.assertTrue((self.tmp / "log/call-0").read_text().endswith("# end\n"))
        self.assert_argv_clean()

    def test_e4_rollback_survives_a_render_failure(self) -> None:
        secrets = {k: v for k, v in required_secrets().items() if k != "S3_ACCESS_KEY"}
        proc = self.release("rollback", secrets=secrets, variables={}, extra={"ROLLBACK_EXIT": "7"})
        self.assertEqual(proc.returncode, 7)
        self.assertIn("missing in environment production: S3_ACCESS_KEY", proc.stderr)
        self.assertIn("rolling back with the settings already on the server", proc.stdout)
        commands = self.commands()
        self.assertEqual(len(commands), 1)
        self.assertIn("scripts/rollback.sh", commands[0])
        self.assert_argv_clean()


GH_SHIM = r"""#!/bin/bash
printf '%s\n' "$*" >> "$LOG/argv"
case "$1 $2" in
  "auth status") exit 0 ;;
  "secret list" | "variable list")
    case " $* " in *" --help "*) echo "  --json fields"; exit 0 ;; esac
    [ -f "$LOG/$1s" ] && cat "$LOG/$1s"; exit 0 ;;
  "secret set" | "variable set")
    n=$(ls "$LOG" | grep -c '^set-'); cat > "$LOG/set-$n-$1-$3"; exit 0 ;;
esac
if [ "$1" = api ]; then
  [ -z "${GH_ENV_MISSING:-}" ] || { echo "HTTP 404: Not Found" >&2; exit 1; }
  policy='{"protected_branches":false,"custom_branch_policies":true}'
  echo "${GH_POLICY:-$policy}"; exit 0
fi
echo "unexpected gh call" >&2; exit 9
"""


class HelperTest(Case):
    def setUp(self) -> None:
        super().setUp()
        (self.tmp / "bin").mkdir()
        self.log = self.tmp / "log"
        self.log.mkdir()
        write_executable(self.tmp / "bin/gh", GH_SHIM)

    def helper(self, *names: str, stdin: str = "", extra=None) -> subprocess.CompletedProcess:
        env = {**os.environ, "PATH": f"{self.tmp / 'bin'}:{os.environ['PATH']}", "LOG": str(self.log), **(extra or {})}
        proc = subprocess.run([BASH, str(SCRIPTS / "github-env.sh"), *names], input=stdin, env=env,
                              capture_output=True, text=True)
        self.assert_clean(proc)
        return proc

    def set_calls(self) -> list[Path]:
        return sorted(self.log.glob("set-*"), key=lambda p: int(p.name.split("-")[1]))

    def argv(self) -> str:
        return (self.log / "argv").read_text()

    def test_h1_fresh_environment_generates_own_secrets(self) -> None:
        proc = self.helper()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        calls = self.set_calls()
        self.assertEqual([p.name.split("-", 3)[3] for p in calls], GENERATED)
        self.assertTrue(all(p.name.split("-")[2] == "secret" for p in calls))
        values = [p.read_text() for p in calls]
        self.assertTrue(all(re.fullmatch(r"[0-9a-f]{64}", v) for v in values))
        self.assertEqual(len(set(values)), 5)
        argv = self.argv()
        self.assertTrue(all(v not in argv and v not in proc.stderr + proc.stdout for v in values))
        self.assertIn("still missing", proc.stderr)
        for name in SERVICE_KEYS:
            self.assertIn(name, proc.stderr)

    def test_h2_second_run_keeps_generated_secrets(self) -> None:
        (self.log / "secrets").write_text("\n".join(GENERATED) + "\n")
        proc = self.helper()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(self.set_calls(), [])
        proc = self.helper("POSTGRES_PASSWORD", stdin=fake("replacement"))
        self.assertEqual(proc.returncode, 1)
        self.assertIn("never replaced", proc.stderr)
        self.assertEqual(self.set_calls(), [])

    def test_h3_variable_from_stdin(self) -> None:
        proc = self.helper("CREEM_PRODUCTS", stdin=CREEM_PRODUCTS + "\n")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        [call] = self.set_calls()
        self.assertEqual(call.name, "set-0-variable-CREEM_PRODUCTS")
        self.assertEqual(call.read_text(), CREEM_PRODUCTS)
        self.assertIn("variable set CREEM_PRODUCTS --env production", self.argv())
        self.assertNotIn("prod_1", self.argv() + proc.stderr + proc.stdout)

    def test_h3_secret_and_absent_generated_name_read_from_stdin(self) -> None:
        for name in ("BREVO_API_KEY", "POSTGRES_PASSWORD"):
            self.helper(name, stdin=f"  {fake(name)}  ")
        calls = self.set_calls()
        self.assertEqual([c.name for c in calls], ["set-0-secret-BREVO_API_KEY", "set-1-secret-POSTGRES_PASSWORD"])
        self.assertEqual([c.read_text() for c in calls], [fake("BREVO_API_KEY"), fake("POSTGRES_PASSWORD")])
        self.assertNotIn(SENTINEL, self.argv())

    def test_h4_h7_rejected_value_never_reaches_gh(self) -> None:
        for name, value in (("LEGAL_ADDRESS", "вул. О'Брайена 1"), ("CREEM_API_KEY", f"{fake('k')}'x"),
                            ("CREEM_API_KEY", f"{fake('k')}\nsecond line")):
            with self.subTest(name):
                proc = self.helper(name, stdin=value)
                self.assertEqual(proc.returncode, 1)
                self.assertIn(f"{name} not saved", proc.stderr)
        self.assertEqual(self.set_calls(), [])
        self.assertNotIn(" set ", self.argv())

    def test_trailing_backslash_never_reaches_gh(self) -> None:
        value = f"{fake('s3')}\\"
        proc = self.helper("S3_SECRET_KEY", stdin=value)
        self.assertEqual(proc.returncode, 1)
        self.assertIn("S3_SECRET_KEY not saved", proc.stderr)
        self.assertIn("backslash", proc.stderr)
        self.assertNotIn(value, proc.stdout + proc.stderr)
        self.assertEqual(self.set_calls(), [])
        self.assertNotIn(" set ", self.argv())

    def test_h5_missing_environment(self) -> None:
        proc = self.helper(extra={"GH_ENV_MISSING": "1"})
        self.assertEqual(proc.returncode, 1)
        self.assertIn("docs/LAUNCH.md, step 5", proc.stderr)
        self.assertEqual(self.set_calls(), [])

    def test_h6_unknown_and_build_time_names(self) -> None:
        for name in ("NOT_A_NAME", "NEXT_PUBLIC_BRAND_NAME"):
            self.assertEqual(self.helper(name, stdin="x").returncode, 1)
        self.assertEqual(self.set_calls(), [])

    def test_open_branch_policy_warns(self) -> None:
        proc = self.helper(extra={"GH_POLICY": "null"})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("accepts every branch", proc.stderr)

    def test_stdin_takes_one_name(self) -> None:
        proc = self.helper("LEGAL_ADDRESS", "LEGAL_DATE", stdin="x")
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(self.set_calls(), [])


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=1).result
    passed = result.testsRun - len(result.failures) - len(result.errors) - len(result.skipped)
    print(f"env tests: {passed} passed, {len(result.skipped)} skipped, {len(result.failures) + len(result.errors)} failed")
    sys.exit(0 if result.wasSuccessful() else 1)
