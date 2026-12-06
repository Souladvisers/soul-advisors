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
        body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 2500, messages: [{ role: 'user', content: prompt }] }),
      });
      if (!apiRes.ok) { const e = await apiRes.json().catch(()=>({})); return res.status(502).json({ error: `AI error ${apiRes.status}: ${e?.error?.message||'Unknown'}` }); }
      const data = await apiRes.json();
      const rawContent = JSON.stringify(data.content || []);
      let raw = (data.content?.[0]?.text || '').trim().replace(/^```json\s*/i,'').replace(/^```\s*/,'').replace(/\s*```$/,'').trim();
      let extracted;
      try { extracted = JSON.parse(raw); } catch(_) { const m = raw.match(/\{[\s\S]+\}/); if (!m) return res.status(502).json({ error: 'AI returned unexpected format.', debug: raw.substring(0, 300), content: rawContent.substring(0, 500), stop: data.stop_reason }); extracted = JSON.parse(m[0]); }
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

  const header = 'Fund | CCY | Class | Risk | 1M% | 3M% | 1Y% | 3Ypa% | 5Ypa% | Dist | AUM_M';
  const rows = funds.map(f => {
    const p = f.performance || {};
    return [
      strip(f.name),
      f.currency,
      f.assetClass,
      rn(f.risk),
      pf(p['1m']), pf(p['3m']), pf(p['1y']), pf(p['3y']), pf(p['5y']),
      f.isDistribution ? 'Y' : 'N',
      f.aum || '—',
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
  const clientTierStr = tierMap[tier] || tierMap[2];
  const shariahLine = shariah === 'yes'
    ? 'SHARIAH REQUIREMENT: YES — select ONLY Shariah/Islamic-screened funds from column (D).'
    : 'Shariah requirement: No.';
  const extProfile = [
    monthly    ? `Monthly premium: S$${monthly}` : null,
    tenure     ? `Policy tenure remaining: ${tenure} years` : null,
    income     ? `Monthly income: ${income}` : null,
    dependants ? `Dependants: ${dependants}` : null,
  ].filter(Boolean).join(' | ');

  // ── Prompt ───────────────────────────────────────────────────────────────
  const prompt = `You are the world's top ILP portfolio strategist and quantitative analyst at SOUL Advisors, Prudential Singapore. Apply CFA-level rigour. Today is ${today}.

## MODULE 1 — CLIENT PROFILE
Age: ${profile.age} | Goal: ${goalLabel} | Horizon: ${profile.horizon} years | Target: ${profile.targetRet}% p.a. | Risk Tolerance: ${profile.riskTol} | Currency preference: ${profile.ccy || 'No preference'}
${extProfile ? extProfile + '\n' : ''}Client Tier: ${clientTierStr}
Investment Objective: ${goalLabel} | ILP Horizon: ${profile.horizon} years | ${shariahLine}

## MODULE 2 — FUND UNIVERSE (PRULink Sub-Funds, live as of ${priceDate || today})
Classification: (A) Low risk = money market / short-duration bond | (B) Medium risk = balanced / multi-asset / sukuk | (C) High risk = equity / sector / EM / single country | (D) Shariah-screened funds
(1M and 3M columns are LIVE market data — use them to identify current momentum)

${header}
${rows.join('\n')}

## MODULE 3 — PORTFOLIO CONSTRUCTION RULES
Asset allocation targets by client tier:
- Tier 1 Conservative: 60% low-risk (A), 30% medium-risk (B), 10% high-risk (C)
- Tier 2 Balanced: 30% low-risk (A), 40% medium-risk (B), 30% high-risk (C)
- Tier 3 Aggressive: 10% low-risk (A), 20% medium-risk (B), 70% high-risk (C)
- Tier 4 Shariah: same tier split as base risk level, only funds from (D)

Construction constraints (MANDATORY):
1. No single fund > 30% of total allocation
2. Select 3–6 funds only
3. No single geographic region > 40%
4. Equities + bonds + multi-asset all represented where available
5. Prefer funds with 3+ year track record
6. Tactically tilt toward sectors with positive 1M AND 3M momentum

## MODULE 4 — QUANTITATIVE ANALYSIS (compute analytically from the portfolio you build)

**Volatility reference table (σ p.a.):**
- Risk 1 (Lower Risk): 4%
- Risk 2 (Lower-to-Medium): 8%
- Risk 3 (Medium): 13%
- Risk 4 (Higher Risk): 22%
Diversification adjustment: reduce total by 12% when holding 4+ funds (correlation benefit)

**Risk-adjusted metrics (Singapore SGD risk-free rate = 3.5% p.a.):**
- Portfolio expected return μ = weighted average of your selected funds' 3Ypa returns (use 1Ypa if 3Ypa unavailable)
- Portfolio volatility σ_p = weighted average of fund σ values × (1 − diversification_adjustment)
- Sharpe Ratio = (μ − 0.035) / σ_p [express to 2dp; typical range 0.3–1.5]
- Sortino Ratio ≈ Sharpe × 1.35 [downside deviation ≈ σ × 0.74 for mixed portfolios]
- Max Drawdown estimate = σ_p × 2.0 [% — typical historical relationship for multi-year horizons]
- Calmar Ratio = μ / max_drawdown_estimate [annualised return divided by max DD]

**Factor Exposure Scores (0–100 each; 100 = maximum tilt):**
- Momentum: Average rank of your selected funds' (1M + 3M combined) vs all 63 funds, normalised 0–100
- Quality: % of your selected funds with 5Y track record + AUM >500M. High quality = consistent performance, large AUM. Score 0–100
- Value: Funds with positive 3Y but muted 1M performance = value tilt. Score inversely to recent momentum
- Growth: Funds with accelerating 1M vs 3M annualised (1M × 12 > 3M × 4) score higher here
- Defensive: (% of portfolio in Risk-1 and Risk-2 funds). 0 = fully growth-oriented, 100 = fully defensive

**Macro Regime Classification (analyse ALL 63 funds' 1M/3M momentum patterns):**
- If majority of equity funds show positive 1M → "Risk-On Bull"
- If bonds outperforming equities on 1M basis → "Risk-Off Defensive"
- If equities positive but slowing (1M < 3M annualised) → "Late Cycle"
- If equities negative but recovering (3M negative, 1M turning positive) → "Early Recovery"
- If inflation/commodity tilt is outperforming + bonds underperforming → "Stagflation Risk"
- Otherwise → "Neutral"

**Concentration Analysis:**
- HHI (Herfindahl-Hirschman Index) = Σ(weight_i/100)² [0–1; >0.25 = concentrated; <0.15 = diversified]
- Top holding % = largest single fund allocation
- Geographic bias = dominant region across your selected funds
- Asset class bias = dominant category

**Per-Fund Conviction (include in each allocation item):**
- "high": fund has positive 1M AND 3M AND 1Y, has 5Y+ track record, fits tier perfectly
- "low": negative 1M momentum OR no 3Y track record OR niche single-country with high volatility
- "medium": all other funds

**Benchmark Positioning:**
Compare portfolio vs a neutral 60/40 blended benchmark (60% global equity, 40% global bonds):
- Equity bias: "overweight" / "neutral" / "underweight" vs 60% equity target
- Duration bias: "long" (heavy bond allocation) / "neutral" / "short" (equity-heavy)
- Expected alpha vs benchmark (estimate based on return differential vs typical 60/40 ~6% return)
- One-line narrative on how the portfolio differs from a vanilla 60/40

**Rebalancing Signal:**
Based on the portfolio's fresh construction:
- Urgency: "low" (freshly built, check in 12 months), "medium" (some drift expected, check in 6 months), "high" (tactical tilt needs active monitoring)
- Trigger condition: specific threshold or time trigger
- Advisor note on what to watch

## YOUR TASK

STEP 1 — READ THE MARKET from 1M and 3M columns across ALL 63 funds.
STEP 2 — BUILD THE PORTFOLIO using Module 3 rules for Tier ${tier || 2}.
STEP 3 — COMPUTE all quantitative metrics from Module 4.
STEP 4 — Return the JSON below, fully populated.

Respond ONLY with a single valid JSON object (no markdown, no code fences):
{
  "marketSummary": "3-4 sentences: specific observations on which regions/classes are moving and why it matters for this client",
  "signals": [
    { "label": "short label", "detail": "one sentence", "direction": "bullish" },
    { "label": "...", "detail": "...", "direction": "bearish" },
    { "label": "...", "detail": "...", "direction": "neutral" }
  ],
  "riskScore": 3,
  "riskLabel": "Moderate",
  "allocation": [
    {
      "name": "exact fund name as in Fund column",
      "pct": 25,
      "bucket": "fixed | multi | eq_dev | eq_em | eq_spec",
      "reason": "1-2 sentences linking live momentum AND client goal",
      "conviction": "high | medium | low"
    }
  ],
  "risks": [
    "Specific risk 1 relevant to this portfolio and macro environment",
    "Specific risk 2",
    "Specific risk 3"
  ],
  "advisorNote": "One sentence the advisor can use to open the client conversation",
  "quantAnalysis": {
    "expectedReturn": 7.8,
    "expectedVolatility": 11.2,
    "sharpeRatio": 0.92,
    "sortinoRatio": 1.24,
    "maxDrawdownEst": 22.4,
    "calmarRatio": 0.35
  },
  "factorExposure": {
    "momentum": 68,
    "quality": 72,
    "value": 35,
    "growth": 55,
    "defensive": 40
  },
  "macroRegime": {
    "label": "Risk-On Bull",
    "description": "2-3 sentences synthesising the macro regime from fund momentum data",
    "implication": "One sentence on tactical positioning implication"
  },
  "concentrationAnalysis": {
    "hhi": 0.14,
    "topHoldingPct": 28,
    "geoBias": "Asia Pacific",
    "assetBias": "Multi-Asset / Equity",
    "diversificationRating": "Well Diversified"
  },
  "rebalancingSignal": {
    "urgency": "low",
    "trigger": "Annual review or if any fund drifts >7% from target weight",
    "note": "Portfolio is freshly constructed — no immediate rebalancing required"
  },
  "benchmarkPositioning": {
    "alphaExpectation": "+1.8% p.a.",
    "equityBias": "overweight",
    "durationBias": "short",
    "vsBlendLabel": "Growth-tilted vs 60/40 Blended Benchmark",
    "narrative": "One sentence on how this portfolio compares to a neutral 60/40 allocation"
  }
}`;

  // ── Call Claude API ───────────────────────────────────────────────────────
  try {
    const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-opus-4-5',
        max_tokens: 4000,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!apiRes.ok) {
      const errBody = await apiRes.json().catch(() => ({}));
      console.error('Anthropic API error:', apiRes.status, errBody);
      return res.status(502).json({
        error: `AI API returned ${apiRes.status}: ${errBody?.error?.message || 'Unknown error'}`,
      });
    }

    const data    = await apiRes.json();
    const rawText = (data.content?.[0]?.text || '').trim();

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

    // Normalise allocation to 100%
    const alloc = result.allocation || [];
    const total = alloc.reduce((s, x) => s + (Number(x.pct) || 0), 0);
    if (total > 0 && Math.abs(total - 100) > 1) {
      alloc.forEach(x => { x.pct = Math.round((Number(x.pct) / total) * 100); });
      const diff = 100 - alloc.reduce((s, x) => s + x.pct, 0);
      if (diff) alloc.sort((a, b) => b.pct - a.pct)[0].pct += diff;
    }

    return res.status(200).json({
      success:               true,
      marketSummary:         result.marketSummary        || '',
      signals:               result.signals              || [],
      riskScore:             result.riskScore            || 3,
      riskLabel:             result.riskLabel            || 'Moderate',
      allocation:            alloc,
      risks:                 result.risks                || [],
      advisorNote:           result.advisorNote          || '',
      quantAnalysis:         result.quantAnalysis        || null,
      factorExposure:        result.factorExposure       || null,
      macroRegime:           result.macroRegime          || null,
      concentrationAnalysis: result.concentrationAnalysis || null,
      rebalancingSignal:     result.rebalancingSignal    || null,
      benchmarkPositioning:  result.benchmarkPositioning || null,
      tokensUsed: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0),
    });

  } catch (e) {
    console.error('portfolio-ai handler error:', e);
    return res.status(500).json({ error: e.message || 'AI analysis failed. Please try again.' });
  }
};
