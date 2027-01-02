#!/usr/bin/env python3
"""Checks article texts the way the site reads them. No dependencies.

python3 blog-authoring/check.py           every folder in content/ and the topic queue
python3 blog-authoring/check.py <slug>    the same, plus the stricter rules for a new article
"""
import datetime
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
PHOTOS = ROOT / "apps/web/public/demo"
LOCALES = ("uk", "pl", "en")
REQUIRED = {"kind", "title", "description", "date", "image"}
OPTIONAL = {"updated", "start"}
NEW_WORDS = range(500, 1101)
NEW_DESCRIPTION_MAX = 160
# The only link form the site renders as written: no nested brackets, no spaces, quotes or parentheses in the address.
LINK = re.compile(r'\[[^\[\]\n]+\]\(((?:/|https://)[^()\s"]*)\)')
QUOTE_PAIRS = {('"', '"'), ("'", "'"), ("«", "»"), ("“", "”"), ("„", "“"), ("„", "”")}

errors: list[str] = []


def parse(path):
    raw = path.read_bytes()
    if b"\r" in raw:
        errors.append(f"{path.relative_to(ROOT)}: CRLF line endings, the site reads only LF")
    match = re.match(r"^---\n([\s\S]+?)\n---\n([\s\S]+)$", raw.replace(b"\r", b"").decode("utf-8"))
    if not match:
        return None, ""
    head = dict((line.partition(":")[0], line.partition(":")[2].strip()) for line in match[1].split("\n"))
    return head, match[2]


def is_date(value):
    try:
        return datetime.date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def photo_exists(name):
    files = [f"{name}.jpg"] + [f"{name}-{w}.avif" for w in (640, 960, 1200)] + [f"{name}-{w}.webp" for w in (640, 1200)]
    return bool(re.fullmatch(r"[a-z0-9]+", name)) and all((PHOTOS / f).is_file() for f in files)


def check_head(where, head):
    dates = [head[key] for key in ("date", "updated") if key in head]
    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    if not all(is_date(value) for value in dates):
        errors.append(f"{where}: dates are real days written YYYY-MM-DD: {dates}")
    elif any(value > today for value in dates):
        errors.append(f"{where}: a date is in the future (today is {today} UTC): {dates}")
    for key in ("title", "description"):
        if not head[key] or (head[key][0], head[key][-1]) in QUOTE_PAIRS:
            errors.append(f"{where}: {key} is empty or wrapped in quotes")
    if head["kind"] not in ("post", "page"):
        errors.append(f"{where}: kind is post or page")
    if not photo_exists(head["image"]):
        errors.append(f"{where}: image `{head['image']}` lacks files in apps/web/public/demo")
    if not 50 < len(head["description"]) < 175:
        errors.append(f"{where}: description is {len(head['description'])} characters, e2e/seo.mjs allows 51 to 174")


def check_inline(where, text):
    """Anything that looks like markup and would be shown to the reader as typed."""
    for line in text.split("\n"):
        if line[:1].isspace() and line.strip():
            errors.append(f"{where}: a line starts with a space: {line.strip()[:60]}")
        bold = re.findall(r"\*\*.+?\*\*", line)
        if any("](" in part for part in bold) or (line.startswith("#") and "](" in line):
            errors.append(f"{where}: a link inside bold or a heading is not rendered: {line[:60]}")
        plain = re.sub(r"\*\*.+?\*\*", "", LINK.sub("", line))
        if "[" in plain or "]" in plain:
            errors.append(f"{where}: a link is [text](/address), with no spaces, quotes or brackets inside: {line[:60]}")
        if "*" in plain or re.search(r"(?<!\w)_[^_]+_(?!\w)", plain):
            errors.append(f"{where}: italics and stray asterisks are not rendered: {line[:60]}")


def check_blocks(where, text):
    """The renderer (apps/web/src/lib/prose.tsx) knows only these blocks."""
    for block in re.split(r"\n\s*\n", text.strip()):
        rows = block.strip().split("\n")
        first = rows[0]
        if re.match(r"#{2,3} ", first):
            if len(rows) > 1 or "**" in first:
                errors.append(f"{where}: a heading is one line without bold: {first}")
        elif first.startswith("#"):
            errors.append(f"{where}: only ## and ### headings; the title comes from frontmatter: {first}")
        elif first.startswith(">"):
            if not all(row.startswith(">") for row in rows):
                errors.append(f"{where}: every line of a quote starts with >: {first}")
        elif re.match(r"\d+\. ", first):
            if not all(re.match(r"\d+\. ", row) for row in rows):
                errors.append(f"{where}: one line per list item, no nesting: {first}")
        elif first.startswith("- "):
            if not all(row.startswith("- ") for row in rows):
                errors.append(f"{where}: one line per list item, no nesting: {first}")
        elif first.startswith("|"):
            if len(rows) < 3 or not all(row.startswith("|") for row in rows) or not re.fullmatch(r"[|\-: ]+", rows[1]):
                errors.append(f"{where}: a table needs a header, a |---| line and rows: {first}")
            elif "](" in first or "**" in first:
                errors.append(f"{where}: no links or bold in a table header: {first}")
        elif any(re.match(r"\s*([-*+] |\d+\. |#|\||>)", row) for row in rows):
            errors.append(f"{where}: put a blank line before a list, table, quote or heading: {first[:60]}")
        if re.search(r"`|!\[|<[a-zA-Z/]", block):
            errors.append(f"{where}: code, images and HTML are not rendered: {first[:60]}")


def check_links(where, slug, locale, text, kinds):
    for target in LINK.findall(text):
        if target.startswith("https:"):
            continue
        parts = re.split(r"[?#]", target)[0].strip("/").split("/")
        if parts in ([locale, "blog", slug], [locale, "for", slug]):
            errors.append(f"{where}: links to itself: {target}")
        elif parts[0] != locale:
            errors.append(f"{where}: link must start with /{locale}: {target}")
        elif len(parts) == 3 and parts[1] in ("blog", "for"):
            wanted = "post" if parts[1] == "blog" else "page"
            if kinds.get(parts[2]) != wanted:
                errors.append(f"{where}: link leads nowhere: {target}")
        elif parts[1:] not in ([], ["blog"], ["register"]):
            errors.append(f"{where}: unknown or unpublished address: {target}")


def check_new(slug, locale, head, text, titles):
    where = f"content/{slug}/{locale}.md"
    if head.get("kind") != "post":
        errors.append(f"{where}: a new article has kind: post")
    if "start" in head:
        errors.append(f"{where}: `start` belongs to /for/ pages only")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+){2,6}", slug):
        errors.append(f"{where}: slug is 3 to 7 lowercase Latin words joined by hyphens")
    if len(head.get("description", "")) > NEW_DESCRIPTION_MAX:
        errors.append(f"{where}: description over {NEW_DESCRIPTION_MAX} characters")
    words = len(re.sub(r"\]\([^)]*\)|[#|>*\[\]-]", " ", text).split())
    if words not in NEW_WORDS:
        errors.append(f"{where}: {words} words, expected {NEW_WORDS.start} to {NEW_WORDS.stop - 1}")
    links = {re.split(r"[?#]", target)[0].rstrip("/") for target in LINK.findall(text)}
    others = {t for t in links if t.startswith(f"/{locale}/blog/")} - {f"/{locale}/blog/{slug}"}
    if len(others) < 2:
        errors.append(f"{where}: link to two different other articles")
    if not any(t.startswith((f"/{locale}/for/", f"/{locale}/register")) for t in links):
        errors.append(f"{where}: one link to a /{locale}/for/ page or to registration")
    if titles.count(head.get("title")) > 1:
        errors.append(f"{where}: title repeats another page")
    print(f"{where}: {words} words, description {len(head.get('description', ''))} characters")


def check_image(slug, docs):
    """A picture no other article uses; once all are taken, not one of the two newest articles'."""
    posts = sorted(
        (head for (other, locale), (head, _) in docs.items()
         if locale == "en" and other != slug and head.get("kind") == "post"),
        key=lambda head: head.get("date", ""), reverse=True)
    used = {head.get("image") for head in posts}
    free = sorted({p.stem for p in PHOTOS.glob("*.jpg") if photo_exists(p.stem)} - used)
    image = docs[slug, "en"][0].get("image")
    if image in (used if free else {head.get("image") for head in posts[:2]}):
        errors.append(f"content/{slug}: image `{image}` is used by another article; free: {', '.join(free) or 'none'}")


def check_topics():
    queue = (ROOT / "blog-authoring/topics.yml").read_text(encoding="utf-8")
    topics = re.findall(r"^  - slug: (\S+)\n    status: (\S+)$", queue, re.M)
    if len(topics) != len(re.findall(r"^  - ", queue, re.M)):
        errors.append("topics.yml: every topic starts with `slug` and then `status`")
    if len({slug for slug, _ in topics}) != len(topics):
        errors.append("topics.yml: repeated slug")
    for slug, status in topics:
        if status not in ("todo", "done", "dropped"):
            errors.append(f"topics.yml: {slug}: unknown status {status}")
        if (status == "done") != (CONTENT / slug).is_dir() and status != "dropped":
            errors.append(f"topics.yml: {slug}: status {status} does not match content/")
    for path in re.findall(r"^      - (\S+)$", queue, re.M):
        if not (ROOT / path).exists():
            errors.append(f"topics.yml: no such file: {path}")
    print(f"topics.yml: {sum(status == 'todo' for _, status in topics)} todo of {len(topics)}")


def main(new):
    folders = sorted(p for p in CONTENT.iterdir() if not p.name.startswith("."))
    docs = {}
    for folder in folders:
        for locale in LOCALES:
            path = folder / f"{locale}.md"
            head, text = parse(path) if path.is_file() else (None, "")
            if head is None:
                errors.append(f"content/{folder.name}/{locale}.md: missing or without frontmatter (breaks the whole blog)")
            else:
                docs[folder.name, locale] = head, text
    kinds = {slug: head.get("kind") for (slug, _), (head, _) in docs.items()}
    for (slug, locale), (head, text) in docs.items():
        where = f"content/{slug}/{locale}.md"
        if REQUIRED - head.keys() or head.keys() - REQUIRED - OPTIONAL:
            errors.append(f"{where}: frontmatter needs {sorted(REQUIRED)}, may have {sorted(OPTIONAL)}")
            continue
        check_head(where, head)
        check_inline(where, text)
        check_blocks(where, text)
        check_links(where, slug, locale, text, kinds)
        first = docs.get((slug, LOCALES[0]))
        if first and any(head.get(key) != first[0].get(key) for key in ("kind", "date", "updated", "image")):
            errors.append(f"{where}: kind, date, updated and image are the same in every language")
    for slug in new:
        if not (CONTENT / slug).is_dir():
            errors.append(f"content/{slug}: no such folder")
        for locale in LOCALES:
            if (slug, locale) in docs:
                titles = [head.get("title") for (_, l), (head, _) in docs.items() if l == locale]
                check_new(slug, locale, *docs[slug, locale], titles)
        if (slug, "en") in docs:
            check_image(slug, docs)
    check_topics()
    for error in errors:
        print(f"FAIL {error}")
    print(f"{len(folders)} folders checked, {len(errors)} problems")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
