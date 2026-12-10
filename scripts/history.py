"""
history.py
Daily PRULink price history, kept in public/prulink-history.json:
  { "meta": {...}, "dates": ["2026-04-23", ...],
    "funds": { "<fund name>": [price or null, ...] } }   # aligned with dates
"""
import json
from datetime import datetime
from pathlib import Path

HISTORY_FILE = Path(__file__).parent.parent / "public" / "prulink-history.json"


def _iso(d):
    if isinstance(d, datetime):
        return d.strftime('%Y-%m-%d')
    return datetime.strptime(d.strip(), '%d-%b-%Y').strftime('%Y-%m-%d')


def load_history():
    if HISTORY_FILE.exists():
        with open(HISTORY_FILE, encoding='utf-8') as fh:
            h = json.load(fh)
        # expand to {name: {iso: price}}
        return {'funds': {n: {d: p for d, p in zip(h['dates'], ps) if p is not None}
                          for n, ps in h['funds'].items()}}
    return {'funds': {}}


def add_price(hist, name, date, price):
    hist['funds'].setdefault(name, {})[_iso(date)] = round(float(price), 5)


def save_history(hist):
    dates = sorted({d for v in hist['funds'].values() for d in v})
    out = {
        'meta': {
            'source': 'Daily bid prices from prudential.com.sg, kept by scripts/update_prices.py',
            'start': dates[0] if dates else None,
            'end': dates[-1] if dates else None,
            'updated': datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ'),
        },
        'dates': dates,
        'funds': {n: [v.get(d) for d in dates] for n, v in sorted(hist['funds'].items())},
    }
    hist['dates'] = dates
    with open(HISTORY_FILE, 'w', encoding='utf-8') as fh:
        json.dump(out, fh, separators=(',', ':'), ensure_ascii=False)
