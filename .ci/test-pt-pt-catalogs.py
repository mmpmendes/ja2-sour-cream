#!/usr/bin/env python3
"""Check all engine PT-PT catalogues retain the original positional ABI."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'assets/externalized'
STRINGS = ASSETS / 'strings'


def load(path):
    # JSON resources may contain C++ comments; do not strip comments in strings.
    pieces = re.split(r'("(?:\\.|[^"\\])*")', path.read_text(encoding='utf-8'))
    return json.loads(''.join(p if i % 2 else re.sub(r'/\*.*?\*/|//[^\n]*', '', p, flags=re.S)
                              for i, p in enumerate(pieces)))


TOKEN = re.compile(r'%(?:%|(?:[-+ #0]*\d*(?:\.\d+)?(?:hh|ll|[hlLzjt])?[diuoxXfFeEgGaAcspn]))|\{[^{}]*\}')
GLYPHS = set(load(ASSETS / 'translation_tables/translation-table-eng.json')) | set('ÃÕãõÍí\n\r\t|~^')
changed = total = 0


def compare(original, localized, path, main=False):
    global changed, total
    assert type(original) is type(localized), path
    if isinstance(original, dict):
        assert original.keys() == localized.keys(), path
        for key in original:
            compare(original[key], localized[key], f'{path}.{key}', main)
    elif isinstance(original, list):
        assert len(original) == len(localized), path
        for i, (src, dst) in enumerate(zip(original, localized)):
            compare(src, dst, f'{path}[{i}]', main)
    elif isinstance(original, str):
        assert TOKEN.findall(original) == TOKEN.findall(localized), (path, original, localized)
        assert original.count('\n') == localized.count('\n'), path
        if main:
            hotkeys = lambda s: [c.casefold() for c in re.findall(r'\|(.)', s)]
            assert hotkeys(original) == hotkeys(localized), path
        missing = {c for c in localized if ord(c) > 127 and c not in GLYPHS}
        assert not missing, (path, missing)
        assert not original or localized, path
        total += 1
        changed += original != localized
    else:
        assert original == localized, path


sources = sorted(STRINGS.glob('*-eng.json'))
assert len(sources) == 9
for source in sources:
    target = source.with_name(source.name.replace('-eng.json', '-pt-PT.json'))
    before = total, changed
    compare(load(source), load(target), source.name, source.name == 'translation-eng.json')
    print(f'{target.name}: {total-before[0]} positions, {changed-before[1]} translated')
assert total == 2136 and changed >= 1800, (total, changed)
print(f'PT_PT_CATALOGS_OK: {total} positions, {changed} changed')
