#!/usr/bin/env python3
"""
update_prices.py
Fetches daily PRULink fund prices from Prudential Singapore's fund pages and
updates public/prulink-data.json with:
  - fund.bidPrice   (current bid price)
  - fund.bidDate    (date of the price, e.g. "08-Dec-2026")
  - fund.performance / fund.offerBid (returns: 1m-1y cumulative, 3y+ p.a.)
  - meta.returnsDate, meta.avgReturn1Y
  - meta.priceDate  (latest price date across funds)
  - meta.priceSource
  - fund.dividends   (payout history, newest first) and meta.dividendScrapeDate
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


# Site return key -> Prudential feed field. 1m-1y are cumulative; 3y, 5y,
# 10y and since-launch are annualised, matching the "p.a." columns.
PERF_FIELDS = {
    '1m': 'cumulative1m', '3m': 'cumulative3m', '6m': 'cumulative6m',
    '1y': 'cumulative1y', '3y': 'annualised3y', '5y': 'annualised5y',
    '10y': 'annualised10y', 'si': 'annualisedSinceLaunch',
}
OFFER_BID_FIELDS = {
    '1m': 'offerBidCumulative1m', '3m': None, '6m': 'offerBidCumulative6m',
    '1y': 'offerBidCumulative1y', '3y': 'offerBidAnnualised3y',
    '5y': 'offerBidAnnualised5y', '10y': 'offerBidAnnualised10y',
    'si': 'offerBidAnnualisedSinceLaunch',
}


def parse_pct(v):
    """'-1.48%' -> -0.0148; '-' or blank -> None (Prudential has no figure)."""
    if not isinstance(v, str):
        return None
    m = re.search(r'-?\d+(?:\.\d+)?', v.replace(',', ''))
    return round(float(m.group(0)) / 100, 4) if m else None


def returns_from(f, fields):
    return {k: (parse_pct(f.get(src)) if src else None) for k, src in fields.items()}


def parse_date(v):
    try:
        return datetime.strptime(v.strip(), '%d/%m/%Y')
    except (AttributeError, ValueError):
        return None


def payout_frequency(f):
    t = re.sub(r'<[^>]+>', '', f.get('payoutFrequency') or '').lower()
    return ('Monthly' if 'month' in t.split('(')[0] else 'Quarterly' if 'quarter' in t
            else 'Semi-Annual' if 'semi' in t else 'Annual' if 'annual' in t or 'year' in t else None)


def feed_dividends(f, fallback_freq=None):
    """Payouts in the feed, newest first. The feed's dividendRate looks like
    '20261015=1.75| (*A one-time distribution)&20260930=2.50&...'."""
    cents = 'cent' in (f.get('dividendUnit') or '').lower()
    freq = payout_frequency(f) or fallback_freq
    out = []
    for part in (f.get('dividendRate') or '').split('&'):
        m = re.match(r'\s*(\d{8})\s*=\s*(\d+(?:\.\d+)?)(.*)$', part, re.S)
        if not m:
            continue
        try:
            day = datetime.strptime(m.group(1), '%Y%m%d')
        except ValueError:
            continue
        rate = float(m.group(2))
        one_time = bool(re.search(r'one[\s-]*(time|off)|special', m.group(3), re.I))
        entry = {
            'frequency': freq,
            'payoutDate': day.strftime('%b %Y'),
            'date': day.strftime('%Y-%m-%d'),
            'payoutType': 'One-time distribution' if one_time else 'Distribution',
            'rateRaw': f"{m.group(2)} cent per unit" if cents else f"{m.group(2)}%",
            'ratePct': None if cents else round(rate / 100, 6),
            'rateCents': rate if cents else None,
        }
        if one_time:
            entry['oneTime'] = True       # in the history, but not part of the regular yield
        out.append(entry)
    return sorted(out, key=lambda d: d['date'], reverse=True)


def merge_dividends(existing, fresh):
    """Prudential's list replaces ours. An older entry is kept only for a month
    Prudential's list does not cover, so no history is lost and none is doubled."""
    def key(d):
        return d.get('date') or datetime.strptime(d['payoutDate'], '%b %Y').strftime('%Y-%m-%d')
    months = {d['payoutDate'] for d in fresh}
    return sorted(fresh + [d for d in existing if d.get('payoutDate') not in months], key=key, reverse=True)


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
            by_name[norm(f['fundName'])] = (price, date, f)

    with open(DATA_FILE, 'r', encoding='utf-8') as fh:
        data = json.load(fh)

    updated, latest, missing = 0, None, []
    div_funds, div_changed = 0, 0
    for fund in data['funds']:
        hit = by_name.get(norm(fund['name']))
        if not hit:
            missing.append(fund['name'])
            continue
        price, date, f = hit
        fund['bidPrice'] = price
        fund['bidDate'] = date.strftime('%d-%b-%Y')
        fund['performance'] = returns_from(f, PERF_FIELDS)
        fund['offerBid'] = returns_from(f, OFFER_BID_FIELDS)
        if fund.get('isDistribution'):
            old = fund.get('dividends') or []
            fresh = feed_dividends(f, old[0].get('frequency') if old else None)
            if fresh:
                fund['dividends'] = merge_dividends(old, fresh)
                div_funds += 1
                div_changed += fund['dividends'] != old
            else:
                print(f"  [NO DIVIDENDS] {fund['name']} (keeps its last list)", file=sys.stderr)
        updated += 1
        latest = date if latest is None or date > latest else latest

    for name in missing:
        print(f"  [NO PRICE] {name} (keeps its last price)", file=sys.stderr)

    if updated < MIN_MATCHED:
        sys.exit(f"ERROR: only matched {updated} funds, expected {MIN_MATCHED}+. Not saving.")

    data['meta']['priceDate'] = latest.strftime('%d-%b-%Y')
    data['meta']['returnsDate'] = data['meta']['priceDate']
    one_year = [f['performance']['1y'] for f in data['funds']
                if (f.get('performance') or {}).get('1y') is not None]
    if one_year:
        data['meta']['avgReturn1Y'] = round(sum(one_year) / len(one_year), 4)
    if div_funds:
        data['meta']['dividendScrapeDate'] = datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ')
    print(f"  Dividends: {div_funds} funds checked, {div_changed} changed")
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

    # Fees (checked every run) and calendar-year returns (fetched once per fund per year).
    # A failure here must not lose the price update, which is already saved.
    try:
        import update_fund_details
        update_fund_details.main()
    except Exception as e:
        print(f"  [WARN] Fund details not updated: {e}", file=sys.stderr)


if __name__ == '__main__':
    main()
