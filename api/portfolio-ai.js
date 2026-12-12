// api/portfolio-ai.js — ILP portfolio analysis + will/memorandum field extraction
// Also handles /api/extract-will (rewritten here to stay within the 12-function limit).

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // ── Extract-will route (shared to stay under 12-function limit) ───────────
  if (req.body && typeof req.body.text === 'string') {
    const KEY = process.env.ANTHROPIC_API_KEY;
    if (!KEY) return res.status(503).json({ error: 'AI service not configured. Add ANTHROPIC_API_KEY to Vercel environment variables.' });
    const { formType, text } = req.body;
    if (!formType || !text || text.trim().length < 20) return res.status(400).json({ error: 'Missing or empty document text.' });

    const wasiatPrompt = `You are extracting data from a Will or Wasiat (Islamic will) document to auto-fill a Singapore estate planning form.\n\nRules:\n- Extract ONLY what is explicitly stated in the document. Do NOT infer or guess.\n- Use empty string "" for text fields not found, false for boolean fields not found, empty array [] for list fields not found.\n- For marital: use exactly "married", "single", "widowed", or "divorced"\n- For gender: use exactly "M" or "F"\n- For idType: use exactly "NRIC", "FIN", or "Passport"\n- For asset hold: use exactly "Sole name", "Joint name", or "Nominated"\n- For wasiyyah kind: use "pct" if percentage given, "fixed" if dollar amount given\n- Return ONLY valid JSON with no explanation, no markdown, no code fences.\n\nTarget JSON structure (fill what you find):\n{\n  "t": { "name": "", "idType": "NRIC", "nric": "", "address": "", "gender": "M", "dob": "", "occupation": "" },\n  "marital": "",\n  "spouse": { "name": "", "nric": "" },\n  "children": [],\n  "executors": [],\n  "guardian": { "name": "", "nric": "", "rel": "" },\n  "wasiyyah": [],\n  "assets": [],\n  "witnesses": [],\n  "extra": ""\n}\n\nchildren items: { "name": "", "nric": "", "minor": false }\nexecutors items: { "name": "", "nric": "", "rel": "" }\nwasiyyah items: { "name": "", "id": "", "kind": "pct", "value": "", "purpose": "", "heir": false }\nassets items: { "type": "", "desc": "", "hold": "Sole name", "withWhom": "" }\nwitnesses items: { "name": "", "nric": "" }\n\nDocument text:\n${text.substring(0, 12000)}`;

    const memoPrompt = `You are extracting data from a Memorandum of Wishes (estate planning document) to auto-fill a Singapore estate planning form.\n\nRules:\n- Extract ONLY what is explicitly stated. Do NOT infer or guess.\n- Use empty string "" for text fields not found, false for boolean fields not found, empty array [] for list fields not found.\n- Return ONLY valid JSON with no explanation, no markdown, no code fences.\n\nTarget JSON structure (fill what you find):\n{\n  "t": { "name": "", "idType": "NRIC", "nric": "", "gender": "M" },\n  "memoDate": "",\n  "willDate": "",\n  "willAt": "",\n  "executors": [],\n  "spouse": "",\n  "family": [],\n  "care": { "spouseHome": false, "dependants": "", "upbringing": "", "age": "", "trust": "", "guardian": "" },\n  "hopes": { "general": "", "business": "" },\n  "support": [],\n  "items": [],\n  "fun": { "mosque": "", "burial": "", "ghusl": "", "imam": "", "khairat": "", "tahlil": "", "ibadah": "", "jariah": "", "other": "" },\n  "docs": { "where": "", "access": "", "crypto": "" },\n  "accounts": [],\n  "digital": [],\n  "contacts": [],\n  "owe": [],\n  "owed": [],\n  "message": ""\n}\n\nexecutors items: { "name": "", "rel": "", "phone": "" }\nsupport items: { "who": "", "how": "" }\nitems items: { "item": "", "to": "", "reason": "" }\naccounts items: { "inst": "", "type": "", "last4": "", "note": "" }\ndigital items: { "svc": "", "wish": "" }\ncontacts items: { "role": "", "name": "", "contact": "" }\nowe/owed items: { "who": "", "amt": "", "note": "" }\n\nDocument text:\n${text.substring(0, 12000)}`;

    const prompt = formType === 'wasiat' ? wasiatPrompt : memoPrompt;
    try {
      const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        // Haiku 5.5 thinks by default too, so leave room for that as well as the JSON
        body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 16000, messages: [{ role: 'user', content: prompt }] }),
      });
      if (!apiRes.ok) { const e = await apiRes.json().catch(()=>({})); return res.status(502).json({ error: `AI error ${apiRes.status}: ${e?.error?.message||'Unknown'}` }); }
      const data = await apiRes.json();
      const got = claudeText(data);
      if (got.error) return res.status(502).json({ error: got.error });
      let raw = got.text.replace(/^```json\s*/i,'').replace(/^```\s*/,'').replace(/\s*```$/,'').trim();
      let extracted;
      try { extracted = JSON.parse(raw); } catch(_) { const m = raw.match(/\{[\s\S]+\}/); if (!m) return res.status(502).json({ error: 'AI returned unexpected format. Please try again.' }); extracted = JSON.parse(m[0]); }
      return res.json({ data: extracted });
    } catch(e) { return res.status(500).json({ error: e.message || 'Internal error' }); }
  }
  // ── End extract-will route ────────────────────────────────────────────────

  const KEY = process.env.ANTHROPIC_API_KEY;
  if (!KEY) {
    return res.status(503).json({
      error: 'AI service not configured. Please add ANTHROPIC_API_KEY to your Vercel environment variables.',
    });
  }

  const { profile, funds, priceDate } = req.body || {};
  const { monthly, tenure, income, dependants, shariah, tier, tierLabel } = profile || {};
  if (!profile || !Array.isArray(funds) || !funds.length) {
    return res.status(400).json({ error: 'Missing profile or funds data.' });
  }

  // ── Build compact fund table ───────────────────────────────────────────
  const rn = r => {
    const s = (r || '').toLowerCase();
    if (s.startsWith('lower risk'))            return 1;
    if (s.startsWith('lower to') || s.startsWith('low to')) return 2;
    if (s.startsWith('medium to'))             return 3;
    if (s.startsWith('higher'))                return 4;
    return 3;
  };
  const pf = v => v != null ? (v * 100).toFixed(1) : '—';
  const strip = n => (n || '').replace(/PRULink |PruLink /g, '');

  const mx = profile.mix;
  const mixRule = mx
    ? `- ${mx.fixed + (mx.cash || 0)}% (A) bonds and cash, ${mx.multi}% (B) multi-asset, ${mx.eq_dev + mx.eq_em + mx.eq_spec}% (C) equity` +
      (wantShariahEarly(shariah) ? '\n- Shariah funds only. If they cannot reach this mix, say so plainly in advisorNote.' : '')
    : '- Tier 1 Conservative: 60% (A), 30% (B), 10% (C)\n- Tier 2 Balanced: 30% (A), 40% (B), 30% (C)\n- Tier 3 Aggressive: 10% (A), 20% (B), 70% (C)';
  const isShariahFund = f => /shariah|islamic|syariah|sukuk/i.test(f.name || '');
  const wantShariah = shariah === 'yes' || shariah === true;
  const pct1 = v => (v != null && isFinite(v)) ? (v * 100).toFixed(1) : '—';
  const feeCol = f => f.managementFee ? String(f.managementFee).replace(/\s+/g, '')
    : (f.feeEst != null ? '~' + pct1(f.feeEst) + '%' : '—');

  // 1M/3M returns are left out on purpose: funds are chosen on their long-term record.
  const header = 'Fund | CCY | Class | Region | Risk | Vol% | Fee | 1Y% | 3Ypa% | 5Ypa% | SincLaunch pa% | Dist | Shariah';
  const rows = funds.map(f => {
    const p = f.performance || {};
    return [
      strip(f.name), f.currency, f.assetClass, f.region || '—', rn(f.risk),
      pct1(f.volEst), feeCol(f),
      pf(p['1y']), pf(p['3y']), pf(p['5y']), pf(p['si']),
      f.isDistribution ? 'Y' : 'N', isShariahFund(f) ? 'Y' : 'N',
    ].join(' | ');
  });

  const today = new Date().toLocaleDateString('en-SG', {
    day: 'numeric', month: 'long', year: 'numeric',
  });

  const goalLabel = {
    retirement:   'Retirement Planning',
    growth:       'Wealth Accumulation',
    education:    'Education Fund',
    income:       'Regular Income',
    preservation: 'Capital Preservation',
  }[profile.goal] || profile.goal;

  const tierMap = {
    1: 'Tier 1 — Conservative (capital preservation, low volatility, 0–5 yr horizon or retiree)',
    2: 'Tier 2 — Balanced (moderate growth + income, 5–10 yr horizon)',
    3: 'Tier 3 — Aggressive (maximum growth, 10+ yr horizon, high loss tolerance)',
    4: 'Tier 4 — Shariah-Compliant (Islamic screening applied across all risk levels)',
  };
  // The page sends the client's risk profile from the shared analytics engine
  const clientTierStr = tierLabel || tierMap[tier] || tierMap[2];
  const shariahLine = wantShariah
    ? 'SHARIAH REQUIREMENT: YES — use ONLY funds marked Y in the Shariah column.'
    : 'Shariah requirement: No.';
  const extProfile = [
    monthly    ? `Monthly premium: ${typeof monthly === 'number' ? 'S$' + monthly : monthly}` : null,
    tenure     ? `Policy tenure remaining: ${tenure}${typeof tenure === 'number' ? ' years' : ''}` : null,
    income     ? `Monthly income: ${income}` : null,
    dependants ? `Dependants: ${dependants}` : null,
    profile.context ? `Context: ${profile.context}` : null,
  ].filter(Boolean).join(' | ');

  // ── Prompt ───────────────────────────────────────────────────────────────
  const prompt = `You are a senior ILP portfolio strategist at SOUL Advisors, Prudential Singapore, working with CFA-level discipline. Today is ${today}.

## CLIENT PROFILE
Age: ${profile.age} | Goal: ${goalLabel} | Horizon: ${profile.horizon} years | Target: ${profile.targetRet}% p.a. | Risk Tolerance: ${profile.riskTol} | Currency preference: ${profile.ccy || 'No preference'}
${extProfile ? extProfile + '\n' : ''}Client Risk Profile: ${clientTierStr}
${shariahLine}

## FUND UNIVERSE (PRULink funds; prices and returns as of ${priceDate || today})
Vol% = estimated yearly volatility (daily prices, calendar-year returns and long-run market norms). Fee = annual management charge (~ = estimate). Returns are after fund charges; 3Y, 5Y and since-launch are per year.
Risk: 1 Lower, 2 Lower-to-Medium, 3 Medium-to-High, 4 Higher.
Buckets: (A) low risk = money market / bond funds | (B) medium risk = balanced / multi-asset | (C) high risk = equity / sector / single country.

${header}
${rows.join('\n')}

## PORTFOLIO CONSTRUCTION RULES (MANDATORY)
Allocation for this client's risk profile (each bucket within 5 points):
${mixRule}
1. No single fund above 30% (unless there are too few eligible funds to make that possible)
2. 3–6 funds
3. No single region above 40%
4. Bonds, multi-asset and equity all represented where the tier allows
5. Prefer funds with a 3+ year track record
6. Within each bucket, choose funds on their long-term record: 3Y and 5Y returns relative to Vol%, consistency, and a lower Fee. Do NOT pick or overweight a fund because of its recent short-term moves; for a ${profile.horizon}-year investor these are mostly noise.
7. Copy each fund name exactly from the Fund column, including the share class in brackets. Pick the share class that fits the client (Distribution for income needs; SGD unless they prefer USD).

Do not calculate Sharpe ratios, volatility, drawdowns, factor scores or any other statistics: the app calculates them from price data.

Respond ONLY with a single valid JSON object (no markdown, no code fences):
{
  "marketSummary": "3-4 sentences on the long-term case for this mix for this client: what each part of the portfolio is there to do. No short-term market calls.",
  "signals": [
    { "label": "short label, e.g. Fee-efficient core", "detail": "one sentence", "direction": "bullish | bearish | neutral" }
  ],
  "allocation": [
    {
      "name": "exact fund name from the Fund column",
      "pct": 25,
      "bucket": "fixed | multi | eq_dev | eq_em | eq_spec",
      "reason": "1-2 sentences linking the fund's long-term record, risk and fee to the client's goal",
      "conviction": "high (5Y+ record, strong 3Y/5Y return for its Vol% versus similar funds) | medium | low (under 3Y record, or niche high-Vol% single country)"
    }
  ],
  "risks": [
    "Specific risk 1 relevant to this portfolio",
    "Specific risk 2",
    "Specific risk 3"
  ],
  "advisorNote": "One sentence the advisor can use to open the client conversation",
  "rebalancingSignal": {
    "urgency": "low | medium | high",
    "trigger": "e.g. Annual review, or if any fund drifts more than 5 points from target",
    "note": "What the advisor should watch"
  }
}`;

  // ── Call Claude API ───────────────────────────────────────────────────────
  try {
    const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: CLAUDE_HEADERS(KEY),
      body: claudeBody('claude-opus-5-5', prompt, 16000),
    });

    if (!apiRes.ok) {
      const errBody = await apiRes.json().catch(() => ({}));
      console.error('Anthropic API error:', apiRes.status, errBody);
      return res.status(502).json({
        error: `AI API returned ${apiRes.status}: ${errBody?.error?.message || 'Unknown error'}`,
      });
    }

    const data    = await apiRes.json();
    const got     = claudeText(data);
    if (got.error) return res.status(502).json({ error: got.error });
    const rawText = got.text;

    const jsonStr = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/,       '')
      .replace(/\s*```$/,       '')
      .trim();

    let result;
    try {
      result = JSON.parse(jsonStr);
    } catch (parseErr) {
      console.error('JSON parse error:', parseErr, '\nRaw:', rawText.substring(0, 300));
      return res.status(502).json({ error: 'AI returned unexpected format. Please try again.' });
    }

    // Map every pick to a real fund (exact name), enforce Shariah and the 30% cap
    const norm = n => String(n || '').toLowerCase().replace(/prulink\s+/g, '').replace(/[^a-z0-9]+/g, '');
    const byNorm = new Map(funds.map(f => [norm(f.name), f]));
    const notes = [];
    let alloc = [];
    for (const a of (result.allocation || [])) {
      const f = byNorm.get(norm(a.name));
      const pct = Number(a.pct) || 0;
      if (!f) { notes.push(`Removed "${a.name}": not an exact PRULink fund name.`); continue; }
      if (wantShariah && !isShariahFund(f)) { notes.push(`Removed ${strip(f.name)}: not Shariah-compliant.`); continue; }
      if (pct <= 0) continue;
      const dup = alloc.find(x => x.name === f.name);
      if (dup) dup.pct += pct; else alloc.push({ ...a, name: f.name, pct });
    }
    if (!alloc.length) {
      return res.status(502).json({ error: 'The AI did not return any valid funds for this profile. Please try again.' });
    }
    const before = alloc.map(x => x.pct);
    alloc = capWeights(alloc, 30);
    if (alloc.some((x, i) => x.pct < before[i] - 1 && before[i] > 30)) notes.push('Weights above 30% were capped and the rest spread across the other funds.');
    if (alloc.length * 30 < 100) notes.push(`Only ${alloc.length} eligible fund${alloc.length > 1 ? 's' : ''}, so the 30% limit per fund cannot apply.`);

    return res.status(200).json({
      success:               true,
      marketSummary:         result.marketSummary        || '',
      signals:               result.signals              || [],
      riskScore:             result.riskScore            || 3,
      riskLabel:             result.riskLabel            || 'Moderate',
      allocation:            alloc,
      risks:                 result.risks                || [],
      advisorNote:           result.advisorNote          || '',
      rebalancingSignal:     result.rebalancingSignal    || null,
      validationNotes:       notes,
      tokensUsed: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0),
    });

  } catch (e) {
    console.error('portfolio-ai handler error:', e);
    return res.status(500).json({ error: e.message || 'AI analysis failed. Please try again.' });
  }
};

// Scale weights to 100 and cap each at `cap` (when enough funds), rounding to whole percents
function capWeights(items, cap) {
  const tot = items.reduce((s, x) => s + x.pct, 0);
  const w = items.map(x => x.pct / tot * 100);
  if (items.length * cap >= 100) {
    for (let it = 0; it < 20; it++) {
      const over = w.map((v, i) => v > cap + 1e-9 ? i : -1).filter(i => i >= 0);
      if (!over.length) break;
      let excess = 0;
      over.forEach(i => { excess += w[i] - cap; w[i] = cap; });
      const free = w.map((v, i) => v < cap - 1e-9 ? i : -1).filter(i => i >= 0);
      const ft = free.reduce((s, i) => s + w[i], 0);
      free.forEach(i => { w[i] += ft ? excess * w[i] / ft : excess / free.length; });
    }
  }
  const fl = w.map(Math.floor);
  let rem = 100 - fl.reduce((s, v) => s + v, 0);
  w.map((v, i) => [v - fl[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => {
    if (rem > 0 && (fl[i] < cap || items.length * cap < 100)) { fl[i]++; rem--; }
  });
  return items.map((x, i) => ({ ...x, pct: fl[i] }));
}
module.exports.capWeights = capWeights;

function wantShariahEarly(v) { return v === 'yes' || v === true; }

// Claude Opus 5.5 / Sonnet 5.5 always think before answering: the reply can start with
// thinking blocks (empty text), and thinking counts toward max_tokens. So: room for both,
// read the reply by block type, and handle a safety decline (stop_reason "refusal").
// fallbacks "default" lets Anthropic retry a declined request on the model it recommends.
function claudeBody(model, prompt, maxTokens) {
  return JSON.stringify({
    model,
    max_tokens: maxTokens,
    output_config: { effort: 'medium' },
    fallbacks: 'default',
    messages: [{ role: 'user', content: prompt }],
  });
}
const CLAUDE_HEADERS = key => ({
  'x-api-key': key,
  'anthropic-version': '2023-06-01',
  'anthropic-beta': 'server-side-fallback-2026-07-01',
  'content-type': 'application/json',
});
// Returns { text } or { error } (a message for the adviser)
function claudeText(data) {
  if (data.stop_reason === 'refusal') return { error: 'The AI declined this request. Please adjust the inputs and try again.' };
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
  if (data.stop_reason === 'max_tokens') return { error: 'The AI response was cut off. Please try again.' };
  if (!text) return { error: 'The AI returned an empty response. Please try again.' };
  return { text };
}
module.exports.claudeText = claudeText;
