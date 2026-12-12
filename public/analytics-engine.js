/* SOUL Portfolio Analytics engine
 * Pure functions: fund risk from price history, portfolio risk, risk score,
 * stress tests, Monte Carlo, fees and diversification checks.
 * Works in the browser (window.SoulAnalytics) and in Node (module.exports) for tests.
 */
(function (root) {
  'use strict';

  const TRADING_DAYS = 252;
  const MIN_DAILY_POINTS = 60;      // fewer than this → fall back to calendar years
  const RISK_FREE = 0.025;          // SGD cash rate assumption for Sharpe

  // Long-run return assumptions by asset class (p.a., after fund charges)
  const CLASS_RETURN = { 'Equity': 0.07, 'Multi-Asset': 0.055, 'Fixed Income': 0.035, 'Real Estate': 0.06, 'Cash': 0.025 };
  // Volatility used only when a fund has no usable history at all
  const CLASS_VOL = { 'Equity': 0.17, 'Multi-Asset': 0.10, 'Fixed Income': 0.05, 'Real Estate': 0.18, 'Cash': 0.005 };
  // Default management fee where Prudential does not publish one
  const CLASS_FEE = { 'Equity': 0.015, 'Multi-Asset': 0.013, 'Fixed Income': 0.01, 'Real Estate': 0.015, 'Cash': 0.005 };

  const BANDS = [
    { max: 20, name: 'Defensive' },
    { max: 40, name: 'Conservative' },
    { max: 60, name: 'Balanced' },
    { max: 80, name: 'Growth' },
    { max: 100, name: 'Aggressive' },
  ];

  // ───────── helpers ─────────
  const sum = a => a.reduce((s, x) => s + x, 0);
  const mean = a => a.length ? sum(a) / a.length : 0;
  function sd(a) {
    if (a.length < 2) return 0;
    const m = mean(a);
    return Math.sqrt(sum(a.map(x => (x - m) * (x - m))) / (a.length - 1));
  }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function bizDaysBetween(d1, d2) {
    // weekdays from d1 (exclusive) to d2 (inclusive)
    let n = 0; const t = new Date(d1 + 'T00:00:00Z'); const end = new Date(d2 + 'T00:00:00Z');
    while (t < end) { t.setUTCDate(t.getUTCDate() + 1); const w = t.getUTCDay(); if (w !== 0 && w !== 6) n++; }
    return Math.max(1, n);
  }
  function parsePct(s) {
    if (s == null) return null;
    const m = String(s).match(/(\d+(?:\.\d+)?)\s*%/);
    return m ? parseFloat(m[1]) / 100 : null;
  }
  function isShariah(f) { return /shariah|islamic|syariah|sukuk/i.test(f.name || ''); }
  function shortName(n) { return String(n).replace(/^PRULink\s+/i, ''); }

  function bandFor(score) {
    for (const b of BANDS) if (score <= b.max) return b.name;
    return 'Aggressive';
  }
  // Risk score 1–99 from expected yearly volatility, piecewise linear between band edges.
  // Calibrated so standard mixes and Prudential's own labelled portfolios land in their
  // named bands: 40/60 Conservative, 60/40 Balanced, 100% global equity Growth;
  // ActiveInvest / PRUPrime CIO Conservative, Balanced and Growth in those bands.
  //   Defensive < 5% · Conservative 5–8.5% · Balanced 8.5–11% · Growth 11–16% · Aggressive > 16%
  const VOL_POINTS = [[0, 0], [0.05, 20], [0.085, 40], [0.11, 60], [0.16, 80], [0.25, 99]];
  function scoreFromVol(vol) {
    const v = Math.max(0, vol || 0);
    for (let i = 1; i < VOL_POINTS.length; i++) {
      const [v0, s0] = VOL_POINTS[i - 1], [v1, s1] = VOL_POINTS[i];
      if (v <= v1) return clamp(Math.round(s0 + (v - v0) / (v1 - v0) * (s1 - s0)), 1, 99);
    }
    return 99;
  }
  function volFromScore(score) {
    const s = clamp(score, 0, 99);
    for (let i = 1; i < VOL_POINTS.length; i++) {
      const [v0, s0] = VOL_POINTS[i - 1], [v1, s1] = VOL_POINTS[i];
      if (s <= s1) return v0 + (s - s0) / (s1 - s0) * (v1 - v0);
    }
    return VOL_POINTS[VOL_POINTS.length - 1][0];
  }

  // ───────── price history ─────────
  function seriesFor(history, name) {
    if (!history || !history.funds || !history.funds[name]) return [];
    const ps = history.funds[name]; const out = [];
    for (let i = 0; i < history.dates.length; i++) if (ps[i] != null) out.push({ d: history.dates[i], p: ps[i] });
    return out;
  }

  // Per-step log returns, each scaled to a 1-business-day variance (handles gaps in the record)
  function dailyReturns(series) {
    const out = [];
    for (let i = 1; i < series.length; i++) {
      const gap = bizDaysBetween(series[i - 1].d, series[i].d);
      const r = Math.log(series[i].p / series[i - 1].p);
      out.push({ d: series[i].d, r, gap, rs: r / Math.sqrt(gap) });
    }
    return out;
  }

  function maxDrawdown(series) {
    let peak = -Infinity, mdd = 0, peakD = null, troughD = null, curPeakD = null;
    for (const x of series) {
      if (x.p > peak) { peak = x.p; curPeakD = x.d; }
      const dd = x.p / peak - 1;
      if (dd < mdd) { mdd = dd; peakD = curPeakD; troughD = x.d; }
    }
    return { mdd, peakD, troughD };
  }

  function calendarStats(fund) {
    const cr = fund.calendarReturns || {};
    const yrs = Object.keys(cr).filter(y => cr[y] != null).sort();
    const vals = yrs.map(y => cr[y]);
    if (!vals.length) return null;
    let worst = { y: yrs[0], r: vals[0] };
    yrs.forEach((y, i) => { if (vals[i] < worst.r) worst = { y, r: vals[i] }; });
    return { years: yrs.length, vol: vals.length >= 4 ? sd(vals) : null, worst, from: yrs[0], to: yrs[yrs.length - 1] };
  }

  // Full risk profile of one fund. source tells the advisor where the volatility came from.
  // Long-run yearly volatility for the fund's market (SGD terms)
  function normVol(fund, o) {
    const n = (fund.name || '').toLowerCase();
    if (o.assetClass === 'Cash') return 0.005;
    if (o.assetClass === 'Fixed Income') return /high yield|asian|emerging/.test(n) ? 0.07 : 0.05;
    if (o.assetClass === 'Multi-Asset') return /income|conservative|defensive/.test(n) ? 0.08 : /growth|aggressive/.test(n) ? 0.12 : 0.10;
    if (/technology|innovation/.test(n)) return 0.22;
    if (/emerging/.test(n)) return 0.20;
    const byRegion = { 'US': 0.15, 'Global': 0.15, 'Asia-US': 0.16, 'Singapore': 0.16, 'Asia': 0.18, 'India': 0.20, 'China & India': 0.21, 'Greater China': 0.24 };
    if (/europe/.test(n)) return 0.16;
    return byRegion[o.region] ?? 0.17;
  }

  function fundStats(fund, history) {
    const series = seriesFor(history, fund.name);
    const cal = calendarStats(fund);
    const out = {
      name: fund.name, short: shortName(fund.name), assetClass: fund.assetClass || 'Multi-Asset',
      region: fund.region || 'Global', currency: fund.currency || 'SGD', shariah: isShariah(fund),
      points: series.length, from: series.length ? series[0].d : null, to: series.length ? series[series.length - 1].d : null,
      calendar: cal, ret1y: fund.performance ? fund.performance['1y'] : null,
      ret3y: fund.performance ? fund.performance['3y'] : null, ret5y: fund.performance ? fund.performance['5y'] : null,
    };
    // Three estimates of yearly volatility, blended: the daily price record (recent, precise),
    // calendar-year returns since 2016 (long, coarse) and a long-run norm for the fund's market.
    // The norm always carries weight, so a calm stretch or a few odd numbers cannot make an
    // equity fund look like a bond fund.
    const parts = [];
    if (series.length >= MIN_DAILY_POINTS) {
      const rets = dailyReturns(series);
      out.dailyVol = sd(rets.map(x => x.rs)) * Math.sqrt(TRADING_DAYS);
      parts.push([out.dailyVol, 0.35]);
      const dd = maxDrawdown(series);
      out.mdd = dd.mdd; out.mddPeak = dd.peakD; out.mddTrough = dd.troughD;
      out.periodReturn = series[series.length - 1].p / series[0].p - 1;
    }
    if (cal && cal.vol != null) { out.calendarVol = cal.vol; parts.push([cal.vol, 0.25]); }
    out.normVol = normVol(fund, out);
    parts.push([out.normVol, 0.40]);
    const wsum = sum(parts.map(x => x[1]));
    const vol = Math.sqrt(sum(parts.map(([v, w]) => w * v * v)) / wsum);
    const source = out.dailyVol != null && out.calendarVol != null ? 'daily+calendar+norm'
      : out.dailyVol != null ? 'daily+norm' : out.calendarVol != null ? 'calendar+norm' : 'norm';
    out.vol = vol; out.volSource = source;
    out.score = scoreFromVol(vol);
    out.band = bandFor(out.score);
    out.worstYear = cal ? cal.worst : null;

    const fee = parsePct(fund.managementFee);
    out.fee = fee ?? (CLASS_FEE[out.assetClass] ?? 0.013);
    out.feeEstimated = fee == null;

    // Expected return after the fund's charges: half the long-run asset-class assumption less this
    // fund's fee, half the fund's own record (already after fees, from bid-to-bid prices), within ±2%
    // Bond funds: the past record is left out. Their returns over the last few years mostly reflect
    // interest rates rising or falling (2022 especially), which doesn't repeat; what a bond fund
    // earns from here depends on today's yields, so the long-run bond assumption is used alone.
    const base = (CLASS_RETURN[out.assetClass] ?? 0.05) - out.fee;
    const own = out.assetClass === 'Fixed Income' ? null : (out.ret5y ?? out.ret3y);
    out.expRet = own == null ? base : clamp(0.5 * base + 0.5 * own, base - 0.02, base + 0.02);
    out.sharpe = vol > 0.001 ? (out.expRet - RISK_FREE) / vol : null;
    const ic = parsePct(fund.initialCharge);
    out.initialCharge = ic ?? 0;
    return out;
  }

  // How well a fund rewards its risk, after its fee, for choosing between funds of the same kind.
  // Past returns are already after fees (bid-to-bid prices), so the fee comes off the long-run
  // asset-class half only. Every fund is judged on the same 3-year window where it has one, so
  // newer share classes aren't compared on kinder years than older funds. Volatility is floored
  // at 2% so near-cash funds don't get runaway ratios.
  function fundMerit(fund, history) {
    const st = fundStats(fund, history);
    const base = (CLASS_RETURN[st.assetClass] ?? 0.05) - st.fee;
    const own = st.assetClass === 'Fixed Income' ? null : (st.ret3y ?? st.ret5y);   // as in fundStats
    const netRet = own == null ? base : clamp(0.5 * base + 0.5 * own, base - 0.02, base + 0.02);
    const vol = Math.max(st.vol, 0.02);
    return { netRet, vol, fee: st.fee, feeEstimated: st.feeEstimated, ratio: (netRet - RISK_FREE) / vol,
      record: st.ret5y != null ? 5 : st.ret3y != null ? 3 : 0 };
  }

  // Correlation of two funds over the dates both have prices
  function correlation(history, a, b) {
    if (a === b) return { rho: 1, n: 0 };
    const sa = seriesFor(history, a), sb = seriesFor(history, b);
    const mb = new Map(sb.map(x => [x.d, x.p]));
    const common = sa.filter(x => mb.has(x.d)).map(x => ({ d: x.d, pa: x.p, pb: mb.get(x.d) }));
    if (common.length < MIN_DAILY_POINTS) return { rho: null, n: common.length };
    const ra = [], rb = [];
    for (let i = 1; i < common.length; i++) {
      const g = Math.sqrt(bizDaysBetween(common[i - 1].d, common[i].d));
      ra.push(Math.log(common[i].pa / common[i - 1].pa) / g);
      rb.push(Math.log(common[i].pb / common[i - 1].pb) / g);
    }
    // Funds are priced at different market closes (Asia vs US), so same-day returns understate
    // how closely they move. Add the one-day lead and lag covariances (Dimson adjustment).
    const ma = mean(ra), mbm = mean(rb);
    const cov = lag => { let c = 0, n = 0; for (let i = Math.max(0, lag); i < ra.length + Math.min(0, lag); i++) { c += (ra[i] - ma) * (rb[i - lag] - mbm); n++; } return n ? c / n : 0; };
    const va = mean(ra.map(x => (x - ma) ** 2)), vb = mean(rb.map(x => (x - mbm) ** 2));
    if (!va || !vb) return { rho: null, n: common.length };
    const same = cov(0) / Math.sqrt(va * vb);
    const lagAdj = (cov(0) + cov(1) + cov(-1)) / Math.sqrt(va * vb);
    // funds priced at the same close: same-day figure; at different closes: the lag-adjusted one
    const rho = clamp(Math.max(same, lagAdj), -1, 1);
    return { rho, n: common.length };
  }

  function fallbackRho(sa, sb) {
    const eqLike = c => c === 'Equity' || c === 'Real Estate';
    if (sa.assetClass === 'Cash' || sb.assetClass === 'Cash') return 0;
    if (eqLike(sa.assetClass) && eqLike(sb.assetClass)) return sa.region === sb.region ? 0.85 : 0.65;
    if (sa.assetClass === 'Fixed Income' && sb.assetClass === 'Fixed Income') return 0.6;
    if (sa.assetClass === 'Fixed Income' || sb.assetClass === 'Fixed Income') return 0.3;
    return 0.7;
  }

  // ───────── portfolio ─────────
  // holdings: [{ name, value }] ; funds: map name → fund record
  function analysePortfolio(holdings, fundsByName, history) {
    const rows = holdings.filter(h => h.value > 0 && fundsByName[h.name]);
    const total = sum(rows.map(h => h.value));
    if (!total) return null;
    const items = rows.map(h => {
      const s = fundStats(fundsByName[h.name], history);
      return Object.assign(s, { value: h.value, w: h.value / total });
    });
    // covariance
    let variance = 0;
    const pairs = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = 0; j < items.length; j++) {
        let rho;
        if (i === j) rho = 1;
        else {
          const c = correlation(history, items[i].name, items[j].name);
          const prior = fallbackRho(items[i], items[j]);
          // a few months of prices is a short record: blend toward the long-run prior
          rho = c.rho == null ? prior : (c.n * c.rho + 60 * prior) / (c.n + 60);
          if (j > i) pairs.push({ a: items[i].short, b: items[j].short, rho, measured: c.rho != null });
        }
        variance += items[i].w * items[j].w * rho * items[i].vol * items[j].vol;
      }
    }
    const vol = Math.sqrt(Math.max(variance, 0));
    const expRet = sum(items.map(x => x.w * x.expRet));
    const fee = sum(items.map(x => x.w * x.fee));
    const score = scoreFromVol(vol);

    // Portfolio price path from daily history (weights held constant) → measured drawdown
    const path = portfolioPath(items, history);
    const dd = path.length >= MIN_DAILY_POINTS ? maxDrawdown(path) : null;

    const by = key => {
      const m = {};
      items.forEach(x => { m[x[key]] = (m[x[key]] || 0) + x.w; });
      return Object.entries(m).map(([k, w]) => ({ k, w })).sort((a, b) => b.w - a.w);
    };
    const shariahW = sum(items.filter(x => x.shariah).map(x => x.w));
    const out = {
      total, items, vol, expRet, fee, score, band: bandFor(score),
      sharpe: vol > 0.001 ? (expRet - RISK_FREE) / vol : null,
      mdd: dd ? dd.mdd : null, mddPeak: dd ? dd.peakD : null, mddTrough: dd ? dd.troughD : null,
      path, byClass: by('assetClass'), byRegion: by('region'), byCurrency: by('currency'),
      shariahW, pairs,
      // diversification benefit: weighted fund vol vs portfolio vol
      divBenefit: sum(items.map(x => x.w * x.vol)) - vol,
    };
    out.flags = diversificationFlags(out);
    return out;
  }

  function portfolioPath(items, history) {
    if (!history || !history.dates) return [];
    const idx = items.map(x => history.funds[x.name] || []);
    const firstI = history.dates.findIndex((d, i) => idx.every(ps => ps[i] != null));
    if (firstI < 0) return [];
    const base = idx.map(ps => ps[firstI]);
    const out = [];
    for (let i = firstI; i < history.dates.length; i++) {
      if (!idx.every(ps => ps[i] != null)) continue;
      const v = sum(items.map((x, k) => x.w * idx[k][i] / base[k]));
      out.push({ d: history.dates[i], p: v * 100 });
    }
    return out;
  }

  function diversificationFlags(p) {
    const f = [];
    const top = p.items.slice().sort((a, b) => b.w - a.w)[0];
    if (p.items.length > 1 && top.w > 0.5) f.push({ level: 'warn', text: `${top.short} is ${Math.round(top.w * 100)}% of the portfolio.` });
    const reg = p.byRegion[0];
    if (reg && reg.k !== 'Global' && reg.w > 0.6) f.push({ level: 'warn', text: `${Math.round(reg.w * 100)}% sits in one region (${reg.k}).` });
    const eq = p.byClass.find(x => x.k === 'Equity');
    if (eq && eq.w > 0.8) f.push({ level: 'warn', text: `${Math.round(eq.w * 100)}% in pure equity funds.` });
    const usd = p.byCurrency.find(x => x.k === 'USD');
    if (usd && usd.w > 0.3) f.push({ level: 'info', text: `${Math.round(usd.w * 100)}% is in USD share classes: currency risk for an SGD investor.` });
    p.pairs.filter(x => x.measured && x.rho >= 0.9).forEach(x =>
      f.push({ level: 'warn', text: `${x.a} and ${x.b} move almost in step (correlation ${x.rho.toFixed(2)}). Holding both adds little diversification.` }));
    if (!f.length) f.push({ level: 'good', text: 'No concentration or overlap issues found.' });
    return f;
  }

  // ───────── stress tests ─────────
  // Equity-market move by region for each event; fund loss = move × (fund vol ÷ reference equity vol),
  // except calendar-year events, which use the fund's actual return for that year when it exists.
  const SCENARIOS = [
    { id: 'gfc', name: '2008 Global Financial Crisis', note: 'Oct 2007 – Mar 2009',
      eq: { Global: -0.50, US: -0.50, Asia: -0.58, 'Greater China': -0.62, 'China & India': -0.62, India: -0.60, Singapore: -0.55, 'Asia-US': -0.54 }, fi: -0.08, refVol: 0.16 },
    { id: 'covid', name: '2020 COVID crash', note: 'Feb – Mar 2020',
      eq: { Global: -0.34, US: -0.34, Asia: -0.30, 'Greater China': -0.22, 'China & India': -0.30, India: -0.38, Singapore: -0.33, 'Asia-US': -0.32 }, fi: -0.06, refVol: 0.16 },
    { id: 'y2022', name: '2022 rate shock', note: 'Calendar year 2022', year: '2022',
      eq: { Global: -0.18, US: -0.19, Asia: -0.20, 'Greater China': -0.22, 'China & India': -0.15, India: -0.08, Singapore: -0.05, 'Asia-US': -0.19 }, fi: -0.14, refVol: 0.16 },
    { id: 'y2018', name: '2018 trade war', note: 'Calendar year 2018', year: '2018',
      eq: { Global: -0.09, US: -0.05, Asia: -0.15, 'Greater China': -0.19, 'China & India': -0.15, India: -0.07, Singapore: -0.10, 'Asia-US': -0.10 }, fi: -0.01, refVol: 0.16 },
    { id: 'asia', name: 'Asia and China slowdown', note: 'Hypothetical scenario',
      eq: { Global: -0.12, US: -0.08, Asia: -0.28, 'Greater China': -0.38, 'China & India': -0.30, India: -0.15, Singapore: -0.22, 'Asia-US': -0.18 }, fi: -0.04, refVol: 0.16 },
  ];

  function fundShock(item, sc) {
    if (sc.year && item.calendar !== null) {
      // actual calendar-year return when the fund existed that year
      const fund = item._fund;
      const r = fund && fund.calendarReturns ? fund.calendarReturns[sc.year] : null;
      if (r != null) return { r, actual: true };
    }
    if (item.assetClass === 'Cash') return { r: 0.002, actual: false };
    const eqMove = sc.eq[item.region] ?? sc.eq.Global;
    if (item.assetClass === 'Fixed Income') return { r: sc.fi, actual: false };
    const beta = clamp(item.vol / sc.refVol, 0.2, 1.25);
    if (item.assetClass === 'Multi-Asset') {
      // balanced funds: equity part moves with market, bond part with bonds
      return { r: clamp(eqMove * beta, -0.7, 0.5) * 0.85 + sc.fi * 0.15, actual: false };
    }
    return { r: clamp(eqMove * beta, -0.7, 0.5), actual: false };
  }

  function stressTest(portfolio, fundsByName) {
    if (!portfolio) return [];
    portfolio.items.forEach(x => { x._fund = fundsByName[x.name]; });
    return SCENARIOS.map(sc => {
      let r = 0, actualW = 0;
      portfolio.items.forEach(x => { const s = fundShock(x, sc); r += x.w * s.r; if (s.actual) actualW += x.w; });
      return { id: sc.id, name: sc.name, note: sc.note, r, loss: r * portfolio.total, actualShare: actualW };
    });
  }

  // ───────── Monte Carlo ─────────
  function rng(seed) { // mulberry32
    let a = seed >>> 0;
    return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function gauss(r) { let u = 0, v = 0; while (u === 0) u = r(); while (v === 0) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  // opts: { start, monthly, years, ret, vol, target, sims, seed }
  function monteCarlo(opts) {
    const sims = opts.sims || 2000, years = Math.max(1, Math.round(opts.years || 10));
    // ret is a compound (geometric) yearly return: the long-run assumptions and funds'
    // 3Y/5Y p.a. records are both compound rates. Log-returns drift at ln(1+ret), so the
    // median path grows at ret a year. (Subtracting ½σ² as well would count the
    // volatility drag twice and understate growth by about σ²/2, ~1.5% a year for equity.)
    const s = (opts.vol || 0) / Math.sqrt(12);
    const drift = Math.log(1 + (opts.ret || 0)) / 12;
    const r = rng(opts.seed || 42);
    const byYear = Array.from({ length: years + 1 }, () => new Float64Array(sims));
    let hit = 0; const finals = new Float64Array(sims);
    // stepUp: the monthly contribution rises by this share each year (e.g. 0.03 = 3% a year)
    const step = opts.stepUp || 0, pay = m => (opts.monthly || 0) * Math.pow(1 + step, Math.floor((m - 1) / 12));
    for (let k = 0; k < sims; k++) {
      let v = opts.start || 0; byYear[0][k] = v;
      for (let m = 1; m <= years * 12; m++) {
        v = v * Math.exp(drift + s * gauss(r)) + pay(m);
        if (m % 12 === 0) byYear[m / 12][k] = v;
      }
      finals[k] = v; if (opts.target && v >= opts.target) hit++;
    }
    const pct = (arr, p) => { const a = Array.from(arr).sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };
    const bands = byYear.map((arr, y) => ({ y, p10: pct(arr, 0.10), p50: pct(arr, 0.50), p90: pct(arr, 0.90) }));
    let invested = opts.start || 0; for (let m = 1; m <= years * 12; m++) invested += pay(m);
    return { bands, invested, prob: opts.target ? hit / sims : null, sims, p10: bands[years].p10, p25: pct(finals, 0.25), p50: bands[years].p50, p75: pct(finals, 0.75), p90: bands[years].p90 };
  }

  // Monthly contribution needed for a given chance (e.g. 0.5 or 0.75) of reaching opts.target.
  // Bisection on the same simulated markets (fixed seed), so the chance rises steadily with the amount.
  function monthlyNeeded(opts, chance) {
    const base = { ...opts, sims: opts.sims || 600, seed: opts.seed || 7 };
    const prob = m => monteCarlo({ ...base, monthly: m }).prob;
    if (!opts.target) return null;
    if (prob(0) >= chance) return 0;
    let lo = 0, hi = Math.max(100, opts.target / (12 * Math.max(1, opts.years)));
    for (let i = 0; i < 12 && prob(hi) < chance; i++) hi *= 2;
    if (prob(hi) < chance) return null;
    for (let i = 0; i < 15; i++) { const mid = (lo + hi) / 2; if (prob(mid) >= chance) hi = mid; else lo = mid; }
    return Math.ceil(hi / 10) * 10;
  }

  // ───────── fees ─────────
  function feeDrag(opts) {
    // opts: { start, monthly, years, grossRet, fee, salesCharge }
    const fv = (ret, invest) => {
      let v = opts.start * invest; const mr = Math.pow(1 + ret, 1 / 12) - 1;
      for (let m = 0; m < opts.years * 12; m++) v = v * (1 + mr) + opts.monthly * invest;
      return v;
    };
    const noCost = fv(opts.grossRet + opts.fee, 1);
    const withCost = fv(opts.grossRet, 1 - (opts.salesCharge || 0));
    return { noCost, withCost, cost: noCost - withCost };
  }

  // ───────── risk questionnaire ─────────
  // Willingness (attitude) and capacity are scored separately; the profile is the lower of the two (MAS suitability).
  const QUESTIONS = [
    { id: 'q1', part: 'willingness', text: 'If your investments fell 20% in a few months, what would you most likely do?',
      options: ['Sell everything', 'Sell some to limit losses', 'Hold and wait', 'Invest more while prices are low'] },
    { id: 'q2', part: 'willingness', text: 'Which one-year range of outcomes for S$100,000 would you choose?',
      options: ['S$97k to S$106k', 'S$92k to S$112k', 'S$85k to S$120k', 'S$75k to S$135k'] },
    { id: 'q3', part: 'willingness', text: 'What matters more to you?',
      options: ['Not losing money', 'Mostly safety, some growth', 'Mostly growth, some safety', 'The highest long-term growth'] },
    { id: 'q4', part: 'willingness', text: 'How would you describe your experience with investments such as unit trusts, ILPs, stocks or ETFs?',
      options: ['None', 'Some, mainly with an adviser', 'Several years', 'Extensive, including through downturns'] },
    { id: 'q5', part: 'willingness', text: 'How do you feel when markets are in the news for falling sharply?',
      options: ['Very anxious, I lose sleep', 'Uneasy', 'Mostly calm', 'I see an opportunity'] },
    { id: 'q6', part: 'capacity', text: 'When will you need to start using this money?',
      options: ['Within 3 years', '3 to 7 years', '7 to 15 years', 'More than 15 years'] },
    { id: 'q7', part: 'capacity', text: 'How many months of expenses do you hold in cash outside this investment?',
      options: ['Less than 3', '3 to 6', '6 to 12', 'More than 12'] },
    { id: 'q8', part: 'capacity', text: 'How stable is your income over the next five years?',
      options: ['Uncertain', 'Somewhat stable', 'Stable', 'Very stable, or I have other income sources'] },
    { id: 'q9', part: 'capacity', text: 'What share of your total investable wealth is this money?',
      options: ['More than 75%', '50% to 75%', '25% to 50%', 'Less than 25%'] },
    { id: 'q10', part: 'capacity', text: 'Could your family cope financially if this investment lost a third of its value?',
      options: ['No, it would cause hardship', 'With difficulty', 'Yes, with some adjustment', 'Yes, easily'] },
  ];

  // Answers that cap the risk profile (score ceiling): 40 = top of Conservative, 60 = top of Balanced
  const CAPS = [
    { q: 'q6', answer: 0, max: 40, reason: 'The money is needed within 3 years, so the profile is capped at Conservative.' },
    { q: 'q6', answer: 1, max: 60, reason: 'The money is needed within 3 to 7 years, so the profile is capped at Balanced.' },
    { q: 'q10', answer: 0, max: 40, reason: 'Losing a third would cause the family hardship, so the profile is capped at Conservative.' },
    { q: 'q10', answer: 1, max: 60, reason: 'The family would cope with a large loss only with difficulty, so the profile is capped at Balanced.' },
    { q: 'q7', answer: 0, max: 60, reason: 'Under 3 months of expenses are held in cash, so the profile is capped at Balanced until a cash buffer is in place.' },
  ];

  function scoreQuestionnaire(answers) {
    const part = p => {
      const qs = QUESTIONS.filter(q => q.part === p);
      const got = qs.filter(q => answers[q.id] != null);
      if (got.length < qs.length) return null;
      const raw = sum(got.map(q => answers[q.id])); // 0..3 each
      return Math.round(5 + raw / (qs.length * 3) * 90); // 5..95
    };
    const willingness = part('willingness'), capacity = part('capacity');
    if (willingness == null || capacity == null) return { willingness, capacity, score: null, caps: [] };
    // Hard limits: some answers cap the profile however good the other answers are
    const caps = CAPS.filter(c => answers[c.q] === c.answer);
    const capMax = caps.length ? Math.min(...caps.map(c => c.max)) : 99;
    const base = Math.min(willingness, capacity);
    const score = Math.min(base, capMax);
    const limitedBy = capMax < base ? 'cap'
      : capacity < willingness ? 'capacity' : (willingness < capacity ? 'willingness' : 'both');
    return { willingness, capacity, score, band: bandFor(score), limitedBy, caps: caps.filter(c => c.max < base) };
  }
  // ───────── quick profile (Agent Hub forms) ─────────
  // The Allocator, Rebalancer, AI Builder and Single Premium screens ask only a few
  // questions. This turns them into the same 1–99 score and bands as the questionnaire,
  // with the same rule: the lower of attitude and capacity, then hard caps.
  // A target return never raises the profile: wanting more return is not capacity for loss.
  function quickProfile(p) {
    const age = +p.age || 40, horizon = +p.horizon || 10;
    const tol = String(p.riskTol || 'medium').toLowerCase();
    const attitude = /^(low|conservative)/.test(tol) ? 25 : /^(high|aggressive)/.test(tol) ? 85 : 50;
    let capacity = horizon < 3 ? 20 : horizon < 5 ? 35 : horizon < 7 ? 45 : horizon < 10 ? 55 : horizon < 15 ? 70 : 85;
    capacity += age >= 65 ? -15 : age >= 55 ? -10 : age >= 45 ? -5 : age < 30 ? 5 : 0;
    capacity = clamp(capacity, 5, 95);
    const caps = [];
    if (horizon < 3) caps.push({ max: 40, reason: 'The money is needed within 3 years, so the profile is capped at Conservative.' });
    else if (horizon < 7) caps.push({ max: 60, reason: 'The money is needed within 3 to 7 years, so the profile is capped at Balanced.' });
    if (p.goal === 'preservation') caps.push({ max: 40, reason: 'The goal is capital preservation, so the profile is capped at Conservative.' });
    const ytr = (+p.retireAge || 0) - age;
    if (p.retireAge && ytr > 0 && ytr <= 5) caps.push({ max: 40, reason: 'Retirement is 5 years away or less, so the profile is capped at Conservative.' });
    else if (p.retireAge && ytr > 5 && ytr <= 10) caps.push({ max: 60, reason: 'Retirement is 6 to 10 years away, so the profile is capped at Balanced.' });
    const base = Math.min(attitude, capacity);
    const capMax = caps.length ? Math.min(...caps.map(c => c.max)) : 99;
    const score = Math.min(base, capMax);
    const limitedBy = capMax < base ? 'cap' : capacity < attitude ? 'capacity' : attitude < capacity ? 'willingness' : 'both';
    return { score, band: bandFor(score), attitude, capacity, caps: caps.filter(c => c.max < base), limitedBy, source: 'quick' };
  }
  function bandIndex(band) { return BANDS.findIndex(b => b.name === band) + 1; } // 1 Defensive … 5 Aggressive

  // Target fund mix for each band. Buckets: fixed income, multi-asset, developed equity,
  // regional/emerging equity, specialty equity. Multi-asset counts as about 60% equity, so
  // equity exposure is roughly 12 / 38 / 58 / 77 / 91% from Defensive to Aggressive.
  const BAND_MIX = {
    Defensive:    { cash: 20, fixed: 60, multi: 20, eq_dev: 0,  eq_em: 0,  eq_spec: 0 },
    Conservative: { cash: 0,  fixed: 50, multi: 30, eq_dev: 15, eq_em: 5,  eq_spec: 0 },
    Balanced:     { cash: 0,  fixed: 30, multi: 30, eq_dev: 25, eq_em: 12, eq_spec: 3 },
    Growth:       { cash: 0,  fixed: 15, multi: 20, eq_dev: 38, eq_em: 20, eq_spec: 7 },
    Aggressive:   { cash: 0,  fixed: 5,  multi: 10, eq_dev: 45, eq_em: 28, eq_spec: 12 },
  };
  function bandMix(band, goal) {
    const m = Object.assign({}, BAND_MIX[band] || BAND_MIX.Balanced);
    if (goal === 'income') { const s = Math.min(10, m.eq_dev); m.multi += s; m.eq_dev -= s; }
    if (goal === 'preservation') { m.fixed += m.eq_dev + m.eq_em + m.eq_spec; m.eq_dev = 0; m.eq_em = 0; m.eq_spec = 0; }
    return m;
  }

  // A ladder of mixes from lowest to highest risk (between and beyond the band mixes).
  // The Agent Hub picks the rung whose calculated risk score best fits the client.
  function mixLadder(goal, steps) {
    steps = steps || 4;
    const KEYS = ['cash', 'fixed', 'multi', 'eq_dev', 'eq_em', 'eq_spec'];
    const pts = [{ cash: 50, fixed: 50, multi: 0, eq_dev: 0, eq_em: 0, eq_spec: 0 }]
      .concat(BANDS.map(b => BAND_MIX[b.name]))
      .concat([{ cash: 0, fixed: 0, multi: 0, eq_dev: 55, eq_em: 32, eq_spec: 13 }]);
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      for (let k = 0; k < steps; k++) {
        const t = k / steps, m = {};
        KEYS.forEach(key => { m[key] = Math.round(pts[i][key] * (1 - t) + pts[i + 1][key] * t); });
        out.push(m);
      }
    }
    out.push(Object.assign({}, pts[pts.length - 1]));
    return out.map(m => {
      if (goal === 'income') { const s = Math.min(10, m.eq_dev); m.multi += s; m.eq_dev -= s; }
      if (goal === 'preservation') { m.fixed += m.eq_dev + m.eq_em + m.eq_spec; m.eq_dev = 0; m.eq_em = 0; m.eq_spec = 0; }
      return m;
    });
  }

  // Comfortable range for a client score: ±10 points
  function alignment(clientScore, portfolioScore) {
    if (clientScore == null || portfolioScore == null) return null;
    const d = portfolioScore - clientScore;
    if (Math.abs(d) <= 10) return { status: 'aligned', d };
    return { status: d > 0 ? 'above' : 'below', d };
  }

  const api = {
    TRADING_DAYS, RISK_FREE, CLASS_RETURN, BANDS, VOL_POINTS, SCENARIOS, QUESTIONS, CAPS,
    fundStats, fundMerit, analysePortfolio, correlation, stressTest, monteCarlo, monthlyNeeded, feeDrag,
    scoreQuestionnaire, quickProfile, bandIndex, BAND_MIX, bandMix, mixLadder, alignment, scoreFromVol, volFromScore, bandFor, seriesFor, maxDrawdown,
    isShariah, shortName, parsePct,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SoulAnalytics = api;
})(typeof window !== 'undefined' ? window : globalThis);
