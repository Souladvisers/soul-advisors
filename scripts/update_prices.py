#!/usr/bin/env python3
"""
update_prices.py
Fetches daily PRULink fund prices from Prudential Singapore's fund pages and
updates public/prulink-data.json with:
  - fund.bidPrice   (current bid price)
  - fund.bidDate    (date of the price, e.g. "08-Dec-2026")
  - meta.priceDate  (latest price date across funds)
  - meta.priceSource
and appends the day's prices to public/prulink-history.json.

Source: the JSON feed behind prudential.com.sg's ILP fund pages. It lists every
fund with its bid price and valuation date. (The old pruaccess.prudential.com.sg
pricing PDF has returned 502 since mid-Nov 2026.)

Run daily via GitHub Actions. Requires: requests
"""

import json
import re
import sys
from datetime import datetime
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from history import add_price, load_history, save_history  # noqa: E402

FEED_URL = ("https://www.prudential.com.sg/content/prudential-aem-lbu/pacs/en/products/"
            "wealth/ilp/prulink-funds/prulink-america-fund/_jcr_content.ilpfunds.json")
DATA_FILE = Path(__file__).parent.parent / "public" / "prulink-data.json"
MIN_MATCHED = 50


def norm(name: str) -> str:
    s = name.lower()
    s = re.sub(r'\((soft closed|closed)\)', '', s)
    s = s.replace('–', '-').replace('—', '-')
    s = re.sub(r'[^a-z0-9()]+', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def parse_price(v):
    if not isinstance(v, str):
        return None
    m = re.search(r'\d+(?:\.\d+)?', v.replace(',', ''))
    return float(m.group(0)) if m else None


def parse_date(v):
    try:
        return datetime.strptime(v.strip(), '%d/%m/%Y')
    except (AttributeError, ValueError):
        return None


def main():
    print("Fetching Prudential fund feed…")
    resp = requests.get(FEED_URL, timeout=60, headers={
        'User-Agent': 'Mozilla/5.0 (compatible; SoulAdvisors/1.0)',
        'Accept': 'application/json',
    })
    resp.raise_for_status()
    feed = resp.json()
    if not isinstance(feed, list):
        sys.exit(f"ERROR: unexpected feed shape: {type(feed).__name__}")
    feed = [f for f in feed if (f.get('fundFamily') or '').lower() == 'prulink']
    print(f"  {len(feed)} PRULink funds in feed")

    by_name = {}
    for f in feed:
        price = parse_price(f.get('bidPrice')) or parse_price(f.get('midPrice'))
        date = parse_date(f.get('valuationDate'))
        if price and date:
            by_name[norm(f['fundName'])] = (price, date)

    with open(DATA_FILE, 'r', encoding='utf-8') as fh:
        data = json.load(fh)

    updated, latest, missing = 0, None, []
    for fund in data['funds']:
        hit = by_name.get(norm(fund['name']))
        if not hit:
            missing.append(fund['name'])
            continue
        price, date = hit
        fund['bidPrice'] = price
        fund['bidDate'] = date.strftime('%d-%b-%Y')
        updated += 1
        latest = date if latest is None or date > latest else latest

    for name in missing:
        print(f"  [NO PRICE] {name} (keeps its last price)", file=sys.stderr)

    if updated < MIN_MATCHED:
        sys.exit(f"ERROR: only matched {updated} funds, expected {MIN_MATCHED}+. Not saving.")

    data['meta']['priceDate'] = latest.strftime('%d-%b-%Y')
    data['meta']['pricesLive'] = True
    data['meta']['priceSource'] = 'prudential.com.sg fund pages'

    with open(DATA_FILE, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)

    # Keep every day's price, so risk can be measured from real price history
    hist = load_history()
    for fund in data['funds']:
        if fund.get('bidPrice') and fund.get('bidDate'):
            add_price(hist, fund['name'], fund['bidDate'], fund['bidPrice'])
    save_history(hist)
    print(f"  Price history: {len(hist['dates'])} dates")

    print(f"  Updated {updated}/{len(data['funds'])} fund prices, price date {data['meta']['priceDate']}")


if __name__ == '__main__':
    main()
