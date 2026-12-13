import { resolveAuth, tokenFrom, openFromRepo, sealForRepo } from './_auth.js';
import { MODULES, PASS_MARK, moduleById, testFor, grade } from './_learning.js';
import { readFile } from 'fs/promises';
import { join } from 'path';
const FILE_PATH = 'private/inventory-data.json';  // not served; encrypted when AUTH_SECRET is set
const MEMBERS_PATH = 'public/data.json';
// Team production report uploaded by the coach (API, PRUcredit, lives/cases, month and year to date)
const PROD_PATH = 'private/production-data.json';  // not served; encrypted when AUTH_SECRET is set
const KEEP_REPORTS = 26;
// Each consultant's case list (client initials, product, stage, RP, next step)
const PIPE_PATH = 'private/pipeline-data.json';  // not served; encrypted when AUTH_SECRET is set
const STAGES = ['lead', 'appt', 'factfind', 'proposal', 'submitted', 'pending', 'issued', 'lost'];
const MAX_CASES = 3000;
// eLearning progress: sections read and test results per consultant
const LEARN_PATH = 'private/learning-data.json';  // not served; encrypted when AUTH_SECRET is set

function githubHeaders() {
  const TOKEN = process.env.GITHUB_TOKEN;
  if (!TOKEN) return null;
  return {
    Authorization: `token ${TOKEN}`,
    Accept: 'application/vnd.github.v3+json',
    'Content-Type': 'application/json',
  };
}

function repoInfo() {
  return {
    OWNER: process.env.GITHUB_OWNER || 'Souladvisers',
    REPO: process.env.GITHUB_REPO || 'soul-advisors',
  };
}

async function fetchGithubFile(path, headers) {
  const { OWNER, REPO } = repoInfo();
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`, { headers });
  if (!res.ok) return null;
  const file = await res.json();
  const data = openFromRepo(JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')));
  return { data, sha: file.sha };
}

// Coach (admin) check: a signed-in admin token from /api/auth
async function verifyAdmin(req, headers) {
  const who = await resolveAuth(req, headers);
  return !!who && who.admin === true;
}
// A member acting for themselves: their token, or their password sent with the form
async function memberOk(req, headers, subdomain, password) {
  const who = await resolveAuth(req, headers, { subdomain, password });
  return !!who && (who.sub === subdomain || who.admin === true);
}

const n2 = (v) => { const x = Number(v); return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0; };
function cleanBlock(b) {
  b = b || {};
  return { api: n2(b.api), spi: n2(b.spi), es: n2(b.es), adj: n2(b.adj), aipi: n2(b.aipi), pc: n2(b.pc), lives: Math.round(n2(b.lives)), cases: Math.round(n2(b.cases)) };
}
function cleanRow(r) {
  const sub = String(r.subdomain || '').toLowerCase();
  return {
    fc: String(r.fc || '').replace(/[^0-9A-Za-z-]/g, '').slice(0, 20),
    name: String(r.name || '').replace(/[<>]/g, '').trim().slice(0, 80),
    subdomain: /^[a-z0-9-]{1,40}$/.test(sub) ? sub : null,
    mtd: cleanBlock(r.mtd), ytd: cleanBlock(r.ytd),
  };
}

// ── case list ──
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const txt = (v, n) => String(v == null ? '' : v).replace(/[<>]/g, '').trim().slice(0, n);
function cleanCase(c, prev, owner, now) {
  const stage = STAGES.includes(c.stage) ? c.stage : (prev ? prev.stage : 'lead');
  const out = {
    id: prev ? prev.id : (Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
    owner,
    client: txt(c.client, 40),
    product: txt(c.product, 60),
    stage,
    rp: Math.max(0, n2(c.rp)),
    pc: Math.max(0, n2(c.pc)),
    lives: Math.max(1, Math.min(50, Math.round(n2(c.lives) || 1))),
    source: txt(c.source, 40),
    nextStep: txt(c.nextStep, 140),
    nextDate: day(c.nextDate),
    createdAt: prev ? prev.createdAt : now,
    stageAt: prev && prev.stage === stage ? prev.stageAt : now,
    updatedAt: now,
    history: (prev ? prev.history || [] : []).slice(-19),
  };
  if (!prev || prev.stage !== stage) out.history.push({ stage, at: now });
  if (stage === 'issued' || stage === 'lost') out.closedAt = prev && prev.closedAt && prev.stage === stage ? prev.closedAt : now;
  if (stage === 'lost') out.lostReason = txt(c.lostReason, 80);
  return out;
}
// Drop closed cases after about 13 months so the file stays small
function prune(cases) {
  const cut = Date.now() - 400 * 86400000;
  return cases.filter((c) => !c.closedAt || new Date(c.closedAt).getTime() > cut).slice(-MAX_CASES);
}
// Read a private file, change it, save it; tries again once if someone saved in between
async function updateFile(path, headers, mutate, message) {
  const { OWNER, REPO } = repoInfo();
  for (let attempt = 0; attempt < 2; attempt++) {
    const file = await fetchGithubFile(path, headers);
    const data = file ? file.data : {};
    const result = mutate(data);
    if (result && result.error) return result;
    if (result && result.unchanged) return result;  // nothing new: no save
    const saveRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`, {
      method: 'PUT', headers,
      body: JSON.stringify({ message: typeof message === 'function' ? message(result) : message, content: sealForRepo(path, data), ...(file ? { sha: file.sha } : {}) }),
    });
    if (saveRes.ok) return result || {};
    if (saveRes.status !== 409 && saveRes.status !== 422) {
      const err = await saveRes.json().catch(() => ({}));
      return { error: 'Failed to save', details: err.message, status: 500 };
    }
  }
  return { error: 'Someone else saved at the same moment. Please try again.', status: 409 };
}


// One person's eLearning record, as their pages and the coach see it
function learningSummary(rec) {
  rec = rec || {};
  const mods = rec.modules || {};
  return MODULES.map((m) => {
    const r = mods[m.id] || {};
    const read = (r.read || []).filter((x) => m.sections.includes(x));
    const tests = r.tests || [];
    const best = tests.reduce((b, t) => (t.score > b ? t.score : b), -1);
    return {
      id: m.id, title: m.title, short: m.short, path: m.path,
      sections: m.sections.length, read: read.length, readIds: read,
      attempts: tests.length, best: best < 0 ? null : best, total: m.questions.length,
      passedAt: r.passedAt || null, lastAt: r.lastAt || null,
    };
  });
}

// What a signed-in person may see of the production report.
// Everyone signed in gets their own figures and their rank; teammates' figures only
// when the coach allows it (showTeam). Not signed in: nothing.
function productionView(d, who) {
  const reports = (d && d.reports) || [];
  if (!reports.length) return { empty: true, showTeam: d ? d.showTeam !== false : true };
  const rep = reports[0], prev = reports[1];
  const prevBy = {};
  (prev ? prev.rows : []).forEach((r) => { prevBy[r.fc || r.name] = r; });
  // Only consultants with a site account (a line linked to a member) are ranked and shown
  const links = d.links || {};
  const linked = rep.rows.map((r) => ({ ...r, subdomain: r.subdomain || (r.fc && links[r.fc]) || null }));
  const hidden = linked.filter((r) => !r.subdomain).map((r) => r.name);
  const rows = linked.filter((r) => r.subdomain).map((r) => ({ ...r, avgCase: r.ytd.cases ? r.ytd.api / r.ytd.cases : 0, mtdAvg: r.mtd.cases ? r.mtd.api / r.mtd.cases : 0 }));
  const rankBy = (get) => {
    const vals = rows.map(get);
    return rows.map((r, i) => 1 + vals.filter((v) => v > vals[i]).length);
  };
  const ranks = { api: rankBy((r) => r.ytd.api), pc: rankBy((r) => r.ytd.pc), lives: rankBy((r) => r.ytd.lives), avgCase: rankBy((r) => r.avgCase), mtd: rankBy((r) => r.mtd.api) };
  const trendOf = (r) => reports.slice(0, 8).map((x) => {
    const m = x.rows.find((y) => (r.fc && y.fc === r.fc) || (!r.fc && y.name === r.name));
    return m ? { asOf: x.asOf, api: m.ytd.api, pc: m.ytd.pc, lives: m.ytd.lives } : null;
  }).filter(Boolean).reverse();
  const out = rows.map((r, i) => {
    const p = prevBy[r.fc || r.name];
    const o = {
      name: r.name, sub: r.subdomain, ytd: r.ytd, mtd: r.mtd, avgCase: r.avgCase, mtdAvg: r.mtdAvg,
      rank: { api: ranks.api[i], pc: ranks.pc[i], lives: ranks.lives[i], avgCase: ranks.avgCase[i], mtd: ranks.mtd[i] },
      change: p ? { api: r.ytd.api - p.ytd.api, pc: r.ytd.pc - p.ytd.pc, lives: r.ytd.lives - p.ytd.lives } : null,
      me: !!(who.sub && r.subdomain === who.sub),
      trend: trendOf(r),
    };
    if (who.admin) o.fc = r.fc;
    return o;
  });
  const sum = (k) => rows.reduce((t, r) => t + r.ytd[k], 0);
  const active = rows.filter((r) => r.ytd.api > 0 || r.ytd.pc > 0).length;
  const team = { api: sum('api'), pc: sum('pc'), lives: sum('lives'), cases: sum('cases'), mtdApi: rows.reduce((t, r) => t + r.mtd.api, 0), active };
  team.avgCase = team.cases ? team.api / team.cases : 0;
  const showTeam = d.showTeam !== false;
  return {
    asOf: rep.asOf, uploadedAt: rep.uploadedAt, prevAsOf: prev ? prev.asOf : null, showTeam, count: rows.length, team,
    rows: who.admin || showTeam ? out : out.filter((o) => o.me),
    reports: who.admin ? reports.map((x) => ({ asOf: x.asOf, uploadedAt: x.uploadedAt, count: x.rows.length })) : undefined,
    links: who.admin ? d.links || {} : undefined,
    hidden: who.admin ? hidden : undefined,
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const headers = githubHeaders();
  if (!headers) return res.status(500).json({ error: 'Server not configured. Add GITHUB_TOKEN in Vercel settings.' });

  // Playbook content: sent only to a signed-in member (the public pages are empty shells)
  if (req.method === 'GET' && req.query.view === 'playbook') {
    const who = await resolveAuth(req, headers);
    if (!who) return res.status(401).json({ error: 'Please sign in first' });
    const id = String(req.query.id || '');
    if (!moduleById(id)) return res.status(404).json({ error: 'No such playbook' });
    try {
      const html = await readFile(join(process.cwd(), 'content', 'playbooks', `${id}.html`), 'utf8');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Robots-Tag', 'noindex');
      return res.status(200).send(html);
    } catch (e) {
      return res.status(500).json({ error: 'Playbook not found on the server' });
    }
  }

  // eLearning pages: the signed-in person's progress (and the whole team's for the coach), or a test
  if (req.method === 'GET' && (req.query.view === 'learning' || req.query.view === 'test')) {
    const who = await resolveAuth(req, headers);
    if (!who) return res.status(401).json({ error: 'Please sign in first' });
    if (req.query.view === 'test') {
      const t = testFor(String(req.query.module || ''));
      if (!t) return res.status(404).json({ error: 'No such module' });
      return res.status(200).json(t);
    }
    const file = await fetchGithubFile(LEARN_PATH, headers);
    const people = (file && file.data.people) || {};
    const out = { me: who.sub, isAdmin: who.admin === true, passMark: PASS_MARK, mine: learningSummary(people[who.sub]) };
    if (who.admin === true) {
      out.team = Object.keys(people).map((sub) => ({ sub, lastAt: people[sub].lastAt || null, modules: learningSummary(people[sub]).map(({ readIds, ...x }) => x) }));
    }
    return res.status(200).json(out);
  }

  if (req.method === 'GET') {
    const inventory = await fetchGithubFile(FILE_PATH, headers);
    if (!inventory) return res.status(500).json({ error: 'Could not read inventory data' });

    const who = await resolveAuth(req, headers);
    const isAdmin = !!who && who.admin === true;
    let production = { locked: true };
    if (who) {
      const prod = await fetchGithubFile(PROD_PATH, headers);
      production = productionView(prod ? prod.data : null, who);
    }
    // Case list: the coach sees every consultant's cases, a consultant only their own
    let learning = null;
    if (isAdmin) {
      const lf = await fetchGithubFile(LEARN_PATH, headers);
      const people = (lf && lf.data.people) || {};
      learning = Object.fromEntries(Object.keys(people).map((sub) => [sub, learningSummary(people[sub]).map(({ readIds, ...x }) => x)]));
    }
    let pipeline = null;
    if (who) {
      const pipe = await fetchGithubFile(PIPE_PATH, headers);
      const all = (pipe && pipe.data.cases) || [];
      pipeline = { stages: STAGES, cases: isAdmin ? all : all.filter((c) => c.owner === who.sub) };
      if (!isAdmin && who.sub) {
        // A consultant sees the action items and check-in dates from their one-to-ones (not the coach's notes)
        const mine = inventory.data.agents.find((a) => a.subdomain === who.sub);
        pipeline.myActions = ((mine && mine.coachingLog) || []).filter((e) => e.actionItem || e.nextCheckIn).slice(-5).reverse()
          .map((e) => ({ actionItem: e.actionItem || '', nextCheckIn: e.nextCheckIn || null, timestamp: e.timestamp }));
      }
    }

    const agents = inventory.data.agents
      .filter((a) => isAdmin || !a.private)
      .map((a) => {
        if (isAdmin) return a;
        const { coachingLog, ...rest } = a;
        return rest;
      });
    return res.status(200).json({ agents, isAdmin, production, pipeline, learning, signedIn: !!who, me: who ? who.sub : null });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Coach uploads (or removes) a production report, or changes who can see it
  if (req.body.type === 'production') {
    if (!(await verifyAdmin(req, headers))) return res.status(401).json({ error: 'Coach sign-in required' });
    const file = await fetchGithubFile(PROD_PATH, headers);
    const d = file ? file.data : { reports: [], links: {}, showTeam: true };
    d.reports = d.reports || []; d.links = d.links || {};
    let msg = 'Production settings';
    if (typeof req.body.showTeam === 'boolean') d.showTeam = req.body.showTeam;
    if (req.body.removeAsOf) {
      d.reports = d.reports.filter((r) => r.asOf !== req.body.removeAsOf);
      msg = `Remove production report ${String(req.body.removeAsOf).slice(0, 10)}`;
    }
    if (Array.isArray(req.body.rows)) {
      const rows = req.body.rows.slice(0, 200).map(cleanRow).filter((r) => r.name);
      if (!rows.length) return res.status(400).json({ error: 'No consultants in the report' });
      const asOf = /^\d{4}-\d{2}-\d{2}$/.test(req.body.asOf || '') ? req.body.asOf : new Date().toISOString().slice(0, 10);
      d.reports = [{ asOf, uploadedAt: new Date().toISOString(), rows }, ...d.reports.filter((r) => r.asOf !== asOf)]
        .sort((a, b) => (a.asOf < b.asOf ? 1 : -1)).slice(0, KEEP_REPORTS);
      rows.forEach((r) => { if (r.fc && r.subdomain) d.links[r.fc] = r.subdomain; });
      msg = `Production report ${asOf} (${rows.length} consultants)`;
    }
    const { OWNER, REPO } = repoInfo();
    const saveRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${PROD_PATH}`, {
      method: 'PUT', headers,
      body: JSON.stringify({ message: msg, content: sealForRepo(PROD_PATH, d), ...(file ? { sha: file.sha } : {}) }),
    });
    if (!saveRes.ok) {
      const err = await saveRes.json().catch(() => ({}));
      return res.status(500).json({ error: 'Failed to save the report', details: err.message });
    }
    return res.status(200).json({ success: true });
  }

  // eLearning: a consultant's pages report sections read, or submit a test to be marked
  if (req.body.type === 'learning') {
    const who = await resolveAuth(req, headers);
    if (!who || !who.sub) return res.status(401).json({ error: 'Please sign in first' });
    const m = moduleById(String(req.body.module || ''));
    if (!m) return res.status(404).json({ error: 'No such module' });
    const now = new Date().toISOString();
    if (req.body.action === 'read') {
      const ids = Array.isArray(req.body.sections) ? req.body.sections.filter((x) => m.sections.includes(x)) : [];
      if (!ids.length) return res.status(400).json({ error: 'No sections' });
      const r = await updateFile(LEARN_PATH, headers, (d) => {
        d.people = d.people || {};
        const p = (d.people[who.sub] = d.people[who.sub] || { modules: {} });
        const mod = (p.modules[m.id] = p.modules[m.id] || { read: [], tests: [] });
        const before = mod.read.length;
        mod.read = Array.from(new Set([...mod.read, ...ids]));
        if (mod.read.length === before) return { unchanged: true };
        mod.lastAt = now; p.lastAt = now;
        return { read: mod.read.length };
      }, (x) => `Learning: ${who.sub} read ${m.id} (${x.read})`);
      if (r.error) return res.status(r.status || 500).json({ error: r.error });
      return res.status(200).json({ success: true });
    }
    if (req.body.action === 'test') {
      const g = grade(m.id, req.body.answers || {});
      const r = await updateFile(LEARN_PATH, headers, (d) => {
        d.people = d.people || {};
        const p = (d.people[who.sub] = d.people[who.sub] || { modules: {} });
        const mod = (p.modules[m.id] = p.modules[m.id] || { read: [], tests: [] });
        mod.tests = [...(mod.tests || []), { score: g.score, total: g.total, at: now }].slice(-20);
        if (g.passed && !mod.passedAt) mod.passedAt = now;
        mod.lastAt = now; p.lastAt = now;
        return {};
      }, `Learning: ${who.sub} test ${m.id} ${g.score}/${g.total}`);
      if (r.error) return res.status(r.status || 500).json({ error: r.error });
      return res.status(200).json(g);
    }
    return res.status(400).json({ error: 'Unknown action' });
  }

  // Coach uploads a screenshot of the report: Claude reads the table, the coach checks it before publishing
  if (req.body.type === 'readReport') {
    if (!(await verifyAdmin(req, headers))) return res.status(401).json({ error: 'Coach sign-in required' });
    const KEY = process.env.ANTHROPIC_API_KEY;
    if (!KEY) return res.status(503).json({ error: 'Reading screenshots needs ANTHROPIC_API_KEY in Vercel settings.' });
    const imgs = Array.isArray(req.body.images) ? req.body.images.slice(0, 3) : [];
    const okType = /^image\/(png|jpeg|webp|gif)$/;
    if (!imgs.length || imgs.some((im) => !im || !okType.test(im.media_type) || typeof im.data !== 'string' || im.data.length > 4500000)) {
      return res.status(400).json({ error: 'Add a screenshot (PNG or JPG).' });
    }
    const parts = imgs.length > 1
      ? 'The screenshot was split into two images so the numbers stay sharp. Image 1 shows the consultant names, Month To Date and part of Year To Date. Image 2 repeats the consultant name column on its left, then shows the rest of the report (Year To Date). Join them row by row by consultant.'
      : 'The image is the whole report.';
    const prompt = `This is a screenshot of an insurance agency's production report. ${parts}

Columns: "Financial Consultant Number - Financial Consultant Name" (e.g. "19695 - Abdullah Arief"), then Month To Date: API, SPI, ES, Adjustment, AIPI, PRUcredit$, Lives/Cases (printed as "[ 16 ]/[ 26 ]" = 16 lives, 26 cases), then Year To Date: the same seven columns. Ignore any "View Outstanding Proposal" column.

Read every consultant row exactly as printed, in the order shown, including rows that are all zero. Copy each number digit by digit: drop the thousands commas, keep the decimals, a minus sign or brackets mean negative. If a number cannot be read, use null; never guess. Put the "Total for all Financial Consultants" row in "total" (null if it is not in the image).

Reply with only this JSON, no other text:
{"rows":[{"fc":"19695","name":"Abdullah Arief","mtd":{"api":0,"spi":0,"es":0,"adj":0,"aipi":0,"pc":0,"lives":0,"cases":0},"ytd":{"api":0,"spi":0,"es":0,"adj":0,"aipi":0,"pc":0,"lives":0,"cases":0}}],"total":{"mtd":{...same keys},"ytd":{...same keys}}}`;
    let data;
    try {
      const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'server-side-fallback-2026-07-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'claude-opus-5-5',
          max_tokens: 16000,
          output_config: { effort: 'medium' },
          fallbacks: 'default',
          messages: [{ role: 'user', content: [
            ...imgs.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } })),
            { type: 'text', text: prompt },
          ] }],
        }),
      });
      data = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok) return res.status(502).json({ error: `Could not read the screenshot (AI error ${apiRes.status}${data && data.error ? ': ' + data.error.message : ''}).` });
    } catch (e) {
      return res.status(502).json({ error: 'Could not reach the AI service. Please try again.' });
    }
    if (data.stop_reason === 'refusal') return res.status(502).json({ error: 'The AI declined to read this image. Paste the table as text instead.' });
    if (data.stop_reason === 'max_tokens') return res.status(502).json({ error: 'The report was too long to read in one go. Try a screenshot of fewer rows.' });
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    let parsed;
    try { parsed = JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch (e) {
      const m = text.match(/\{[\s\S]*\}/);
      try { parsed = m ? JSON.parse(m[0]) : null; } catch (e2) { parsed = null; }
    }
    if (!parsed || !Array.isArray(parsed.rows)) return res.status(502).json({ error: 'Could not make out the table. Try a sharper screenshot, or paste the table as text.' });
    // Count blanks the AI could not read, then tidy the rows the same way an upload is tidied
    const KEYS = ['api', 'spi', 'es', 'adj', 'aipi', 'pc', 'lives', 'cases'];
    let unreadable = 0;
    parsed.rows.forEach((r) => ['mtd', 'ytd'].forEach((p) => KEYS.forEach((k) => { if (!r[p] || r[p][k] == null) unreadable++; })));
    const rows = parsed.rows.slice(0, 200).map((r) => { const c = cleanRow({ ...r, subdomain: null }); delete c.subdomain; return c; }).filter((r) => r.name);
    const total = parsed.total && parsed.total.ytd ? { mtd: cleanBlock(parsed.total.mtd), ytd: cleanBlock(parsed.total.ytd) } : null;
    // Check the rows add up to the report's own Total row
    let check = null;
    if (total) {
      const sum = (p, k) => Math.round(rows.reduce((t, r) => t + r[p][k], 0) * 100) / 100;
      check = [['ytd', 'api', 'Year to date API'], ['ytd', 'pc', 'Year to date PRUcredit'], ['ytd', 'cases', 'Year to date cases'], ['mtd', 'api', 'Month to date API'], ['mtd', 'pc', 'Month to date PRUcredit']]
        .map(([p, k, label]) => ({ label, rows: sum(p, k), total: total[p][k], ok: Math.abs(sum(p, k) - total[p][k]) < 0.05 }));
    }
    return res.status(200).json({ rows, total, check, unreadable });
  }

  // A consultant adds, changes or removes one of their cases (the coach may do it for anyone)
  if (req.body.type === 'case') {
    const who = await resolveAuth(req, headers);
    if (!who) return res.status(401).json({ error: 'Please sign in first' });
    const admin = who.admin === true;
    const { action, id } = req.body;
    const input = req.body.case || {};
    let owner = who.sub;
    if (admin && input.owner) {
      const membersFile = await fetchGithubFile(MEMBERS_PATH, headers);
      const ok = membersFile && membersFile.data.members.some((m) => m.subdomain === input.owner);
      if (!ok) return res.status(400).json({ error: 'Unknown consultant' });
      owner = input.owner;
    }
    if (!owner) return res.status(400).json({ error: 'No consultant for this case' });
    const now = new Date().toISOString();
    const result = await updateFile(PIPE_PATH, headers, (d) => {
      d.cases = d.cases || [];
      const i = id ? d.cases.findIndex((c) => c.id === id) : -1;
      const prev = i >= 0 ? d.cases[i] : null;
      if (id && !prev) return { error: 'Case not found', status: 404 };
      if (prev && !admin && prev.owner !== who.sub) return { error: 'Not your case', status: 403 };
      if (action === 'delete') {
        if (!prev) return { error: 'Case not found', status: 404 };
        d.cases.splice(i, 1);
        return { removed: id, owner: prev.owner };
      }
      if (!txt(input.client, 40)) return { error: 'Add the client (initials are fine)', status: 400 };
      const c = cleanCase(input, prev, prev ? (admin && input.owner ? owner : prev.owner) : owner, now);
      if (prev) d.cases[i] = c; else d.cases.push(c);
      d.cases = prune(d.cases);
      return { case: c, owner: c.owner };
    }, (r) => (r.removed ? `Case removed (${r.owner})` : `Case ${r.case && r.case.stage} (${r.owner})`));
    if (result.error) return res.status(result.status || 500).json({ error: result.error, details: result.details });
    return res.status(200).json({ success: true, ...result });
  }

  if (req.body.type === 'coaching') {
    const { targetSubdomain, note, actionItem, nextCheckIn } = req.body;
    if (!targetSubdomain || !note) return res.status(400).json({ error: 'Missing required fields' });

    const isAdmin = await verifyAdmin(req, headers);
    if (!isAdmin) return res.status(401).json({ error: 'Coach sign-in required' });

    const inventoryFile = await fetchGithubFile(FILE_PATH, headers);
    if (!inventoryFile) return res.status(500).json({ error: 'Could not read inventory data' });

    const inventory = inventoryFile.data;
    let agent = inventory.agents.find((a) => a.subdomain === targetSubdomain);
    if (!agent) {
      // First one-to-one for someone who has not posted numbers yet: start their board entry
      const membersFile = await fetchGithubFile(MEMBERS_PATH, headers);
      const member = membersFile && membersFile.data.members.find((m) => m.subdomain === targetSubdomain);
      if (!member) return res.status(404).json({ error: 'Agent not found' });
      agent = { subdomain: targetSubdomain, name: member.name, accent: member.accent || '#B8975A', history: [], coachingLog: [] };
      inventory.agents.push(agent);
    }

    const entry = {
      timestamp: new Date().toISOString(),
      note: note.trim(),
      actionItem: (actionItem || '').trim(),
      nextCheckIn: nextCheckIn || null,
    };
    agent.coachingLog = [...(agent.coachingLog || []), entry];

    const { OWNER, REPO } = repoInfo();
    const updatedContent = sealForRepo(FILE_PATH, inventory);
    const saveRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${FILE_PATH}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        message: `Coaching note: ${targetSubdomain}`,
        content: updatedContent,
        sha: inventoryFile.sha,
      }),
    });

    if (!saveRes.ok) {
      const err = await saveRes.json();
      return res.status(500).json({ error: 'Failed to save coaching note', details: err.message });
    }
    return res.status(200).json({ success: true, coachingLog: agent.coachingLog });
  }

  const { subdomain, password, casesOpen, premium, status, notes } = req.body;
  if (!subdomain || (!password && !tokenFrom(req)) || casesOpen === undefined || premium === undefined) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const membersFile = await fetchGithubFile(MEMBERS_PATH, headers);
  if (!membersFile) return res.status(500).json({ error: 'Could not verify agent' });
  const member = membersFile.data.members.find((m) => m.subdomain === subdomain);
  if (!member) return res.status(404).json({ error: 'Agent not found' });
  if (!(await memberOk(req, headers, subdomain, password))) return res.status(401).json({ error: 'Incorrect password' });

  const inventoryFile = await fetchGithubFile(FILE_PATH, headers);
  if (!inventoryFile) return res.status(500).json({ error: 'Could not read inventory data' });

  const inventory = inventoryFile.data;
  let agent = inventory.agents.find((a) => a.subdomain === subdomain);
  if (!agent) {
    agent = { subdomain, name: member.name, accent: member.accent || '#B8975A', history: [], coachingLog: [] };
    inventory.agents.push(agent);
  }

  const timestamp = new Date().toISOString();
  agent.name = member.name;
  agent.casesOpen = Number(casesOpen);
  agent.premium = Number(premium);
  agent.status = status || 'On Track';
  agent.notes = (notes || '').trim();
  agent.updatedAt = timestamp;
  agent.history = [
    ...(agent.history || []),
    { casesOpen: agent.casesOpen, premium: agent.premium, status: agent.status, notes: agent.notes, timestamp },
  ];

  const { OWNER, REPO } = repoInfo();
  const updatedContent = sealForRepo(FILE_PATH, inventory);
  const saveRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${FILE_PATH}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `Update inventory: ${subdomain} (${agent.casesOpen} cases, $${agent.premium} premium)`,
      content: updatedContent,
      sha: inventoryFile.sha,
    }),
  });

  if (!saveRes.ok) {
    const err = await saveRes.json();
    return res.status(500).json({ error: 'Failed to save inventory', details: err.message });
  }

  return res.status(200).json({ success: true, agent });
}
