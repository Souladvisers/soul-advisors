#!/usr/bin/env python3
"""
update_fund_details.py
Fills in the slower-changing fund details in public/prulink-data.json from
Prudential Singapore's own data:

  - fund.managementFee    annual management charge ("1.35% p.a."), from the
                          ILP fund feed (the same feed update_prices.py uses)
  - fund.calendarReturns  calendar-year total returns, worked out from each
                          fund's 10-year daily performance series on
                          prudential.com.sg (the series behind the fund page's
                          performance chart). That series is bid-to-bid price
                          only, so for distribution funds each payout in the
                          feed's dividend history is added back, reinvested on
                          its date. Years before that history starts are left
                          as they were.

Calendar returns change once a year, so by default each fund's series is fetched
once per new completed year (or when it is missing a year it should have). Pass --all to recompute
every fund, or --check to compare with the stored values without saving.

Runs at the end of update_prices.py (the daily job), or on its own.
Requires: requests
"""

import json
import re
import sys
import time
from datetime import date, datetime
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from update_prices import FEED_URL, norm  # noqa: E402

SERIES_URL = ("https://www.prudential.com.sg/content/prudential-aem-lbu/pacs/en/products/"
              "wealth/ilp/prulink-funds/prulink-america-fund/_jcr_content.ilpseries.json")
DATA_FILE = Path(__file__).parent.parent / "public" / "prulink-data.json"
HEADERS = {'User-Agent': 'Mozilla/5.0 (compatible; SoulAdvisors/1.0)', 'Accept': 'application/json'}


def parse_dmy(s):
    return datetime.strptime(s.strip(), '%d/%m/%Y').date()


def fee_text(amc):
    m = re.search(r'\d+(?:\.\d+)?', amc or '')
    return f"{float(m.group(0)):.2f}% p.a." if m else None


def fetch_series(code):
    """Cumulative bid-to-bid return (%) per pricing day over the last 10 years."""
    r = requests.get(SERIES_URL, params={'citicode': code, 'range': '10y'}, headers=HEADERS, timeout=60)
    r.raise_for_status()
    out = []
    for p in r.json().get('data', []):
        try:
            out.append((parse_dmy(p['date']), 1 + float(p['value']) / 100))
        except (KeyError, ValueError):
            continue
    return sorted(out)


def parse_distributions(f):
    """[(date, kind, value)] from the feed: kind 'cents' (per unit) or 'pct' (of unit price)."""
    raw, unit = f.get('dividendRate') or '', (f.get('dividendUnit') or '').lower()
    kind = 'cents' if 'cent' in unit else 'pct'
    out = []
    for part in raw.split('&'):
        if '=' not in part:
            continue
        k, v = part.split('=', 1)
        m = re.match(r'\s*(\d+(?:\.\d+)?)', v)
        try:
            out.append((datetime.strptime(k.strip(), '%Y%m%d').date(), kind, float(m.group(1))))
        except (ValueError, AttributeError):
            continue
    return sorted(out)


def payout_months(f):
    t = re.sub(r'<[^>]+>', '', f.get('payoutFrequency') or '').lower()
    return 1 if 'month' in t else 3 if 'quarter' in t else 6 if 'semi' in t else 12


def calendar_returns(series, last_year, dists=None, bid_now=None, gap_months=12):
    """Year Y return = last index of Y / last index of Y-1 - 1, for complete years only.
    With dists, each payout's yield is reinvested on its date (total return)."""
    if dists is not None:
        idx_now = series[-1][1]
        price_on = lambda d: bid_now * next((i for dd, i in reversed(series) if dd <= d), series[0][1]) / idx_now
        first_dist = dists[0][0] if dists else None
    year_end = {}
    for d, idx in series:
        year_end[d.year] = (d, idx)          # sorted, so the last pricing day of each year wins
    out = {}
    for y in range(series[0][0].year + 1, last_year + 1) if series else []:
        prev, cur = year_end.get(y - 1), year_end.get(y)
        # need the previous year-end itself (the series must start before it), and Y's year-end
        if not prev or not cur or prev[0].month != 12 or prev[0].day < 20 or cur[0].month != 12:
            continue
        if series[0][0] > prev[0]:
            continue
        growth = cur[1] / prev[1]
        if dists is not None:
            # the payout history must reach back to the start of the year
            if not first_dist or (first_dist - date(y, 1, 1)).days > gap_months * 31:
                continue
            for d, kind, v in dists:
                if d.year == y:
                    growth *= 1 + (v / 100 / price_on(d) if kind == 'cents' else v / 100)
        out[str(y)] = round(growth - 1, 4)
    return out


def main():
    mode_all = '--all' in sys.argv
    check_only = '--check' in sys.argv
    last_year = date.today().year - 1

    print("Fetching Prudential fund feed…")
    feed = requests.get(FEED_URL, headers=HEADERS, timeout=60).json()
    feed = {norm(f['fundName']): f for f in feed if (f.get('fundFamily') or '').lower() == 'prulink'}

    with open(DATA_FILE, encoding='utf-8') as fh:
        data = json.load(fh)

    fees_set, years_set, diffs, failed = 0, 0, [], []
    for fund in data['funds']:
        f = feed.get(norm(fund['name']))
        if not f:
            print(f"  [NOT IN FEED] {fund['name']}", file=sys.stderr)
            continue

        # The annual charge is 'amc'; a few funds list it only as the continuing investment charge
        fee = fee_text(f.get('amc')) or fee_text(f.get('continuingInvestmentCharge'))
        if fee and fund.get('managementFee') != fee:
            fund['managementFee'] = fee
            fees_set += 1

        cr = fund.get('calendarReturns') or {}
        try:
            inception = parse_dmy(f.get('inceptionDate') or '')
        except ValueError:
            inception = None
        due = [str(y) for y in range(max(2017, (inception.year + 1) if inception else 2017), last_year + 1)]
        # Once a fund has been worked out for the latest completed year, skip it until next year
        if not mode_all and not check_only and (
                fund.get('calendarCheckedYear') == last_year or all(cr.get(y) is not None for y in due)):
            continue

        code = f.get('fundIdentifier')
        if not code:
            continue
        try:
            series = fetch_series(code)
            time.sleep(0.5)                    # be gentle with prudential.com.sg
        except Exception as e:                 # keep going; report at the end
            failed.append(f"{fund['name']}: {e}")
            continue
        if fund.get('isDistribution'):
            bid = fund.get('bidPrice')
            new = calendar_returns(series, last_year, parse_distributions(f), bid, payout_months(f)) if bid else {}
        else:
            new = calendar_returns(series, last_year)
        for y, v in new.items():
            old = cr.get(y)
            if old is not None and abs(old - v) > 0.0105:
                diffs.append(f"{fund['name']} {y}: stored {old:+.3f}, Prudential series {v:+.4f}")
            if old is None or mode_all:
                years_set += old is None or abs(old - v) > 0.0005
                cr[y] = v
        fund['calendarReturns'] = dict(sorted(cr.items()))
        fund['calendarCheckedYear'] = last_year

    for d in diffs:
        print(f"  [DIFFERS] {d}", file=sys.stderr)
    for d in failed:
        print(f"  [FAILED] {d}", file=sys.stderr)
    print(f"  Fees updated: {fees_set} · calendar years filled: {years_set} · differences over 1 point: {len(diffs)}")

    if check_only:
        print("  --check: nothing saved.")
        return
    data['meta']['detailsUpdated'] = date.today().isoformat()
    with open(DATA_FILE, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)


if __name__ == '__main__':
    main()
