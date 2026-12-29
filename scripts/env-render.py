#!/usr/bin/env python3
"""Builds infra/.env.prod from the secrets and variables of the GitHub environment "production".

  env-render.py --spec                NAME<TAB>kind<TAB>required for every name; kind is var, secret or generated
  env-render.py --check NAME          checks the value on stdin; exit 1 with a reason that never holds the value
  env-render.py --out PATH [--tag T]  reads SECRETS_JSON and VARS_JSON from the environment and writes PATH

Names and their order come from .env.example, production tags from scripts/env-prod.spec (docs/ENV.md).
No value is ever printed: messages carry names and counts only.
Exit codes: 0 fine, 1 the environment or a value is wrong, 2 the spec in the repository is wrong, 3 a bug here.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXAMPLE_FILE = ROOT / ".env.example"
SPEC_FILE = ROOT / "scripts" / "env-prod.spec"
ENVIRONMENT = "production"
HELPER = "scripts/github-env.sh"

KINDS = ("var", "secret", "generated")
NAME_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
ASSIGNMENT_RE = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)=(.*)")
REFERENCE_RE = re.compile(r"\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}")
TAG_RE = re.compile(r"[A-Za-z0-9._-]{1,64}")
BUILD_TIME_PREFIX = "NEXT_PUBLIC_"
# Names the workflow itself uses, plus the token GitHub adds to toJSON(secrets): none of them belong in the file.
NOT_SETTINGS = {"DEPLOY_SSH_KEY", "DEPLOY_HOST", "DEPLOY_HOST_KEY", "DEPLOY_ENABLED", "GITHUB_TOKEN"}
# The media keys default to the storage keys, which only works when both point at the same account.
MEDIA_KEYS = ("MEDIA_S3_ACCESS_KEY", "MEDIA_S3_SECRET_KEY")
MEDIA_ENDPOINTS = ("MEDIA_S3_ENDPOINT", "S3_ENDPOINT")
# Values the services ignore when malformed: refusing them at entry is the only place the owner hears of it.
SENTRY_DSN_RE = re.compile(r"https://[0-9a-f]{32}@o\d+\.ingest(\.[a-z]{2})?\.sentry\.io/\d+")
# The shape metrilarkKey() in packages/shared/src/visits.ts accepts.
METRILARK_KEY_RE = re.compile(r"mlk_(prod|stg)_pk_[0-9a-hjkmnp-tv-z]{33}", re.IGNORECASE)
FORMATS = {"SENTRY_DSN": SENTRY_DSN_RE, "SENTRY_DSN_WEB": SENTRY_DSN_RE, "METRILARK_KEY": METRILARK_KEY_RE}

# Which name was being handled when something unexpected broke: the crash report names it instead of quoting data.
_current_name = ""


class SpecError(Exception):
    """The repository's .env.example or env-prod.spec is wrong. Messages hold names and tag words, never values."""


class EnvError(Exception):
    """The environment handed to the renderer is unusable. Messages hold names only."""


@dataclass(frozen=True)
class Entry:
    name: str
    kind: str
    required: bool
    default: str | None
    example: str


def parse_example(path: Path) -> list[tuple[str, str]]:
    seen: set[str] = set()
    pairs = []
    for line in path.read_text(encoding="utf-8").splitlines():
        match = ASSIGNMENT_RE.fullmatch(line)
        if not match:
            continue
        name, value = match.groups()
        if name in seen:
            raise SpecError(f"{path.name}: {name} is listed twice")
        seen.add(name)
        pairs.append((name, value))
    return pairs


def parse_tag_words(name: str, words: list[str]) -> tuple[str, bool, str | None]:
    kind, required, default = "var", False, None
    for word in words:
        if word in ("secret", "generated"):
            if kind != "var":
                raise SpecError(f"env-prod.spec: {name} has two kinds")
            kind = word
        elif word == "required":
            required = True
        elif word.startswith("prod="):
            if default is not None:
                raise SpecError(f"env-prod.spec: {name} has two prod= defaults")
            default = word[len("prod="):]
        else:
            raise SpecError(f"env-prod.spec: {name} has an unknown tag {word!r}")
    if kind == "generated" and default is not None:
        raise SpecError(f"env-prod.spec: {name} is generated, so it takes no prod= default")
    return kind, required or kind == "generated", default


def parse_spec(path: Path) -> dict[str, tuple[str, bool, str | None]]:
    tags: dict[str, tuple[str, bool, str | None]] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        words = line.split()
        if not words or words[0].startswith("#"):
            continue
        name = words[0]
        if not NAME_RE.fullmatch(name):
            raise SpecError(f"env-prod.spec: {name!r} is not a variable name")
        if name in tags:
            raise SpecError(f"env-prod.spec: {name} is listed twice")
        tags[name] = parse_tag_words(name, words[1:])
    return tags


def build_entries(example_path: Path, spec_path: Path) -> list[Entry]:
    example = parse_example(example_path)
    tags = parse_spec(spec_path)
    example_names = {name for name, _ in example}
    extra = [(name, "") for name in tags if name not in example_names]
    entries = []
    for name, value in example + extra:
        kind, required, default = tags.get(name, ("var", False, None))
        entries.append(Entry(name, kind, required, default, value))
    check_references(entries)
    return entries


def check_references(entries: list[Entry]) -> None:
    by_name = {entry.name: entry for entry in entries}
    for entry in entries:
        for ref in REFERENCE_RE.findall(entry.default or ""):
            target = by_name.get(ref)
            if target is None:
                raise SpecError(f"env-prod.spec: {entry.name} refers to {ref}, which is not a known name")
            # One pass, no recursion: a reference must land on a value that needs no expansion itself.
            if target.default is not None and REFERENCE_RE.search(target.default):
                raise SpecError(f"env-prod.spec: {entry.name} refers to {ref}, whose default refers further")


def value_problem(value: str) -> str | None:
    """Why the value cannot go into the file, or None. scripts/_prod.sh val() and compose both read it."""
    if any(ord(char) < 0x20 or ord(char) == 0x7F for char in value if char != "\t"):
        return "has a line break or another control character"
    if "'" in value:
        return "has a single quote (the typographic apostrophe \u2019 works)"
    if value != value.strip():
        return "starts or ends with a space"
    if value.endswith("\\"):
        # Compose reads \' as an escaped quote, so the closing quote vanishes and the whole file fails.
        return "ends with a backslash"
    if re.search(r"\s#", value):
        return "has a space followed by #"
    return None


def load_json_object(variable: str) -> dict[str, str]:
    raw = os.environ.get(variable)
    if raw is None:
        raise EnvError(f"{variable} is not set")
    try:
        data = json.loads(raw)
    except ValueError:
        # The decoder's message quotes the text around the fault, which may be a secret.
        raise EnvError(f"{variable} is not valid JSON") from None
    if not isinstance(data, dict):
        raise EnvError(f"{variable} is not a JSON object")
    not_text = sorted(key for key, value in data.items() if not isinstance(value, str))
    if not_text:
        raise EnvError(f"{variable}: not text: {', '.join(not_text)}")
    return {key: value for key, value in data.items() if value != ""}


@dataclass(frozen=True)
class Rendered:
    values: dict[str, str]
    sources: dict[str, str]
    errors: list[str]
    warnings: list[str]


def environment_conflicts(entries: list[Entry], secrets: dict, variables: dict) -> list[str]:
    names = {entry.name for entry in entries}
    errors = []
    both = sorted(names & set(secrets) & set(variables))
    if both:
        errors.append(f"set both as a secret and as a variable, keep one: {', '.join(both)}")
    hidden_only = sorted(entry.name for entry in entries if entry.kind != "var" and entry.name in variables)
    if hidden_only:
        errors.append(f"must be secrets, not variables: {', '.join(hidden_only)}")
    build_time = sorted(name for name in set(secrets) | set(variables) if name.startswith(BUILD_TIME_PREFIX))
    if build_time:
        errors.append(f"baked into the pages at build time, change them in .env.example: {', '.join(build_time)}")
    return errors


def pick_value(entry: Entry, secrets: dict, variables: dict) -> tuple[str, str]:
    global _current_name
    _current_name = entry.name
    if entry.name.startswith(BUILD_TIME_PREFIX):
        return entry.example, "example"
    if entry.name in secrets:
        return secrets[entry.name], "secret"
    if entry.kind == "var" and entry.name in variables:
        return variables[entry.name], "variable"
    if entry.default is not None:
        return entry.default, "default"
    return entry.example, "example"


def render(entries: list[Entry], secrets: dict, variables: dict) -> Rendered:
    global _current_name
    errors = environment_conflicts(entries, secrets, variables)
    picked = {entry.name: pick_value(entry, secrets, variables) for entry in entries}
    values = {name: value for name, (value, _) in picked.items()}
    sources = {name: source for name, (_, source) in picked.items()}
    for entry in entries:
        _current_name = entry.name
        if sources[entry.name] == "default":
            values[entry.name] = REFERENCE_RE.sub(lambda match: values[match.group(1)], entry.default or "")
    _current_name = ""

    media_from_default = any(sources.get(key) == "default" for key in MEDIA_KEYS)
    endpoints = [values.get(name) for name in MEDIA_ENDPOINTS]
    if media_from_default and None not in endpoints and endpoints[0] != endpoints[1]:
        errors.append(f"MEDIA_S3_ENDPOINT differs from S3_ENDPOINT: set {' and '.join(MEDIA_KEYS)} as secrets")

    unusable = [f"{name} ({problem})" for name, value in values.items() if (problem := value_problem(value))]
    if unusable:
        errors.append(f"values that cannot be written: {', '.join(unusable)}")

    missing = [entry.name for entry in entries if entry.required and not values[entry.name]]
    if missing:
        errors.append(f"missing in environment {ENVIRONMENT}: {', '.join(missing)}\n  set them: {HELPER} {' '.join(missing)}")

    known = {entry.name for entry in entries}
    unknown = sorted(
        name for name in set(secrets) | set(variables) if name not in known and name.upper() not in NOT_SETTINGS
    )
    warnings = [f"not in .env.example or scripts/env-prod.spec, left out: {', '.join(unknown)}"] if unknown else []
    return Rendered(values, sources, errors, warnings)


def file_text(entries: list[Entry], values: dict[str, str], tag: str) -> str:
    lines = [
        f'# Written by CI from environment "{ENVIRONMENT}", version {tag}. '
        f"Edits are lost on the next rollout: change values with {HELPER}."
    ]
    # Compose reads single-quoted values literally, and val() in scripts/_prod.sh strips the quotes.
    lines += [f"{entry.name}='{values[entry.name]}'" if values[entry.name] else f"{entry.name}=" for entry in entries]
    lines.append("# end")
    return "\n".join(lines) + "\n"


def write_private(path: Path, text: str) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(descriptor, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def summary(sources: dict[str, str]) -> str:
    def count(kind: str) -> int:
        return sum(1 for source in sources.values() if source == kind)

    return (
        f"{len(sources)} names: {count('secret')} from secrets, {count('variable')} from variables, "
        f"{count('default')} production defaults, {count('example')} from .env.example or empty"
    )


def run_out(entries: list[Entry], path: Path, tag: str) -> int:
    try:
        secrets = load_json_object("SECRETS_JSON")
        variables = load_json_object("VARS_JSON")
    except EnvError as error:
        print(f"env-render: {error}", file=sys.stderr)
        return 1
    result = render(entries, secrets, variables)
    for warning in result.warnings:
        print(f"env-render: warning: {warning}", file=sys.stderr)
    if result.errors:
        for error in result.errors:
            print(f"env-render: {error}", file=sys.stderr)
        print("env-render: nothing written", file=sys.stderr)
        return 1
    write_private(path, file_text(entries, result.values, tag))
    print(f"env-render: {summary(result.sources)}", file=sys.stderr)
    return 0


def run_check(entries: list[Entry], name: str) -> int:
    def reject(reason: str) -> int:
        print(f"{name} not saved: {reason}", file=sys.stderr)
        return 1

    entry = next((entry for entry in entries if entry.name == name), None)
    if entry is None:
        return reject("the name is not in .env.example or scripts/env-prod.spec")
    if name.startswith(BUILD_TIME_PREFIX):
        return reject("it is baked into the pages at build time, change it in .env.example")
    try:
        value = sys.stdin.buffer.read().decode("utf-8")
    except UnicodeDecodeError:
        return reject("the value is not UTF-8 text")
    value = value[:-1] if value.endswith("\n") else value
    if not value:
        return reject("the value is empty")
    problem = value_problem(value)
    if problem:
        return reject(f"the value {problem}")
    if name in FORMATS and not FORMATS[name].fullmatch(value):
        return reject("the value has the wrong format, see docs/ENV.md")
    return 0


def run_spec(entries: list[Entry]) -> int:
    for entry in entries:
        print(f"{entry.name}\t{entry.kind}\t{'yes' if entry.required else 'no'}")
    return 0


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Builds infra/.env.prod from the environment production.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--spec", action="store_true", help="print the names with their kind")
    mode.add_argument("--check", metavar="NAME", help="check the value on stdin for NAME")
    mode.add_argument("--out", metavar="PATH", type=Path, help="write the settings file")
    parser.add_argument("--tag", default="local", help="version written into the header")
    parser.add_argument("--example", type=Path, default=EXAMPLE_FILE, help=argparse.SUPPRESS)
    parser.add_argument("--spec-file", type=Path, default=SPEC_FILE, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if not TAG_RE.fullmatch(args.tag):
        parser.error("--tag takes letters, digits, dot, dash and underscore")
    return args


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    try:
        entries = build_entries(args.example, args.spec_file)
        if args.spec:
            return run_spec(entries)
        if args.check:
            return run_check(entries, args.check)
        return run_out(entries, args.out, args.tag)
    except SpecError as error:
        print(f"env-render: spec error: {error}", file=sys.stderr)
        return 2
    except Exception as error:  # noqa: BLE001 - str(error) could quote a secret, so only its type is reported
        where = f" at {_current_name}" if _current_name else ""
        print(f"env-render: internal error ({type(error).__name__}){where}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
