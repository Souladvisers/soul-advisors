// api/extract-will.js — AI extraction of will/memorandum fields from any document text

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const KEY = process.env.ANTHROPIC_API_KEY;
  if (!KEY) return res.status(503).json({ error: 'AI service not configured. Add ANTHROPIC_API_KEY to Vercel environment variables.' });

  const { formType, text } = req.body || {};
  if (!formType || !text || text.trim().length < 20) {
    return res.status(400).json({ error: 'Missing or empty document text.' });
  }

  const wasiatPrompt = `You are extracting data from a Will or Wasiat (Islamic will) document to auto-fill a Singapore estate planning form.

Rules:
- Extract ONLY what is explicitly stated in the document. Do NOT infer or guess.
- Use empty string "" for text fields not found, false for boolean fields not found, empty array [] for list fields not found.
- For marital: use exactly "married", "single", "widowed", or "divorced"
- For gender: use exactly "M" or "F"
- For idType: use exactly "NRIC", "FIN", or "Passport"
- For asset hold: use exactly "Sole name", "Joint name", or "Nominated"
- For wasiyyah kind: use "pct" if percentage given, "fixed" if dollar amount given
- Return ONLY valid JSON with no explanation, no markdown, no code fences.

Target JSON structure (fill what you find):
{
  "t": {
    "name": "",
    "idType": "NRIC",
    "nric": "",
    "address": "",
    "gender": "M",
    "dob": "",
    "occupation": ""
  },
  "marital": "",
  "spouse": { "name": "", "nric": "" },
  "children": [],
  "executors": [],
  "guardian": { "name": "", "nric": "", "rel": "" },
  "wasiyyah": [],
  "assets": [],
  "witnesses": [],
  "extra": ""
}

children items: { "name": "", "nric": "", "minor": false }
executors items: { "name": "", "nric": "", "rel": "" }
wasiyyah items: { "name": "", "id": "", "kind": "pct", "value": "", "purpose": "", "heir": false }
assets items: { "type": "", "desc": "", "hold": "Sole name", "withWhom": "" }
witnesses items: { "name": "", "nric": "" }

Document text:
${text.substring(0, 12000)}`;

  const memoPrompt = `You are extracting data from a Memorandum of Wishes (estate planning document) to auto-fill a Singapore estate planning form.

Rules:
- Extract ONLY what is explicitly stated. Do NOT infer or guess.
- Use empty string "" for text fields not found, false for boolean fields not found, empty array [] for list fields not found.
- Return ONLY valid JSON with no explanation, no markdown, no code fences.

Target JSON structure (fill what you find):
{
  "t": { "name": "", "idType": "NRIC", "nric": "", "gender": "M" },
  "memoDate": "",
  "willDate": "",
  "willAt": "",
  "executors": [],
  "spouse": "",
  "family": [],
  "care": { "spouseHome": false, "dependants": "", "upbringing": "", "age": "", "trust": "", "guardian": "" },
  "hopes": { "general": "", "business": "" },
  "support": [],
  "items": [],
  "fun": { "mosque": "", "burial": "", "ghusl": "", "imam": "", "khairat": "", "tahlil": "", "ibadah": "", "jariah": "", "other": "" },
  "docs": { "where": "", "access": "", "crypto": "" },
  "accounts": [],
  "digital": [],
  "contacts": [],
  "owe": [],
  "owed": [],
  "message": ""
}

executors items: { "name": "", "rel": "", "phone": "" }
support items: { "who": "", "how": "" }
items items: { "item": "", "to": "", "reason": "" }
accounts items: { "inst": "", "type": "", "last4": "", "note": "" }
digital items: { "svc": "", "wish": "" }
contacts items: { "role": "", "name": "", "contact": "" }
owe/owed items: { "who": "", "amt": "", "note": "" }

Document text:
${text.substring(0, 12000)}`;

  const prompt = formType === 'wasiat' ? wasiatPrompt : memoPrompt;

  try {
    const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-5',
        max_tokens: 2500,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!apiRes.ok) {
      const err = await apiRes.json().catch(() => ({}));
      return res.status(502).json({ error: `AI error ${apiRes.status}: ${err?.error?.message || 'Unknown'}` });
    }

    const data = await apiRes.json();
    let raw = (data.content?.[0]?.text || '').trim();

    // Strip any accidental markdown code fences
    raw = raw.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/\s*```$/, '').trim();

    let extracted;
    try {
      extracted = JSON.parse(raw);
    } catch (parseErr) {
      // Try to find JSON object within the response
      const match = raw.match(/\{[\s\S]+\}/);
      if (!match) return res.status(502).json({ error: 'AI returned unexpected format. Please try again.' });
      extracted = JSON.parse(match[0]);
    }

    return res.json({ data: extracted });
  } catch (e) {
    console.error('extract-will error:', e);
    return res.status(500).json({ error: e.message || 'Internal error' });
  }
};
