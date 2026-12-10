#!/usr/bin/env python3
"""
backfill_history.py
One-off: rebuild public/prulink-history.json from every past commit of
public/prulink-data.json (the daily price job committed each day's prices).
Needs full-enough git history:  git fetch --depth=3000 origin main
"""
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from history import add_price, save_history, load_history  # noqa: E402

ROOT = Path(__file__).parent.parent


def main():
    commits = subprocess.check_output(
        ['git', 'log', '--format=%h', 'HEAD', '--', 'public/prulink-data.json'], cwd=ROOT).decode().split()
    hist = load_history()
    for c in reversed(commits):
        try:
            data = json.loads(subprocess.check_output(['git', 'show', f'{c}:public/prulink-data.json'], cwd=ROOT))
        except Exception:
            continue
        for f in data.get('funds', []):
            if f.get('bidPrice') and f.get('bidDate'):
                add_price(hist, f['name'], f['bidDate'], f['bidPrice'])
    save_history(hist)
    print(f"History: {len(hist['funds'])} funds, {len(hist['dates'])} dates")


if __name__ == '__main__':
    main()
