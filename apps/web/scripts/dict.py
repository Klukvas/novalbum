"""One table, three languages. `python3 scripts/dict.py` writes messages/*.json from dictionary.tsv (key, uk, pl, en),
so a proofreader sees every phrase next to its translations."""
import json, sys
from pathlib import Path
root = Path(__file__).parents[1]
out = {'uk': {}, 'pl': {}, 'en': {}}
for n, line in enumerate((root / 'messages/dictionary.tsv').read_text('utf-8').splitlines(), 1):
    if not line.strip() or line.startswith('#'): continue
    cells = line.split('\t')
    if len(cells) != 4 or not all(c.strip() for c in cells): sys.exit(f'dictionary.tsv:{n}: expected 4 filled cells, got {len(cells)}')
    for lang, text in zip(out, cells[1:]):
        node = out[lang]
        *path, leaf = cells[0].split('.')
        for p in path: node = node.setdefault(p, {})
        if leaf in node: sys.exit(f'dictionary.tsv:{n}: duplicate {cells[0]}')
        node[leaf] = text.replace("'", '’').replace('\\n', '\n')
for lang, data in out.items(): (root / f'messages/{lang}.json').write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', 'utf-8')
