// Shared sign-in helpers. Files prefixed with "_" are not API routes.
//
// Passwords are checked here, on the server, never in the browser:
//  - Pages send the password itself (over HTTPS) to /api/auth, or with a form.
//  - Stored credentials live in private/credentials.json, NOT in public/data.json.
//    Each is a salted scrypt hash. If the Vercel env var AUTH_SECRET is set, the
//    whole file is also encrypted (AES-256-GCM) before it is written to the repo,
//    which matters because the repository is public.
//  - Older entries ("legacy": unsalted SHA-256 from the old data.json) are still
//    accepted, but only by hashing the password sent here, and are upgraded to
//    scrypt on the first successful sign-in. Knowing the old hash is not enough.
//  - After sign-in, pages get a signed token (12 hours) and send it as
//    "Authorization: Bearer <token>" or an authToken field.

import crypto from 'crypto';

const CRED_PATH = 'private/credentials.json';
const MEMBERS_PATH = 'public/data.json';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export function githubHeaders() {
  const TOKEN = process.env.GITHUB_TOKEN;
  if (!TOKEN) return null;
  return { Authorization: `token ${TOKEN}`, Accept: 'application/vnd.github.v3+json', 'Content-Type': 'application/json' };
}
function repoInfo() {
  return { OWNER: process.env.GITHUB_OWNER || 'Souladvisers', REPO: process.env.GITHUB_REPO || 'soul-advisors' };
}
async function getFile(path, headers) {
  const { OWNER, REPO } = repoInfo();
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`, { headers });
  if (!res.ok) return null;
  const file = await res.json();
  return { data: JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')), sha: file.sha };
}
async function putFile(path, data, sha, message, headers) {
  const { OWNER, REPO } = repoInfo();
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`, {
    method: 'PUT', headers,
    body: JSON.stringify({ message, content: Buffer.from(JSON.stringify(data, null, 2)).toString('base64'), ...(sha ? { sha } : {}) }),
  });
  return res.ok;
}

// ── keys ──
function encKey() {
  const s = process.env.AUTH_SECRET;
  return s ? crypto.createHash('sha256').update('soul-cred:' + s).digest() : null;
}
function signKey() {
  // Prefer AUTH_SECRET; otherwise derive from the GitHub token (rotating it only signs everyone out)
  const s = process.env.AUTH_SECRET || ('gh:' + (process.env.GITHUB_TOKEN || ''));
  return crypto.createHash('sha256').update('soul-session:' + s).digest();
}

// ── credentials file ──
function decrypt(file) {
  if (!file.enc) return file;
  const key = encKey();
  if (!key) throw new Error('Credentials are encrypted but AUTH_SECRET is not set');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(file.iv, 'base64'));
  d.setAuthTag(Buffer.from(file.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(file.data, 'base64')), d.final()]).toString('utf8'));
}
function encrypt(creds) {
  const key = encKey();
  if (!key) return creds;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(creds), 'utf8'), c.final()]);
  return { enc: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
export async function loadCreds(headers) {
  const f = await getFile(CRED_PATH, headers);
  if (!f) return { creds: { version: 1, members: {} }, sha: null };
  return { creds: decrypt(f.data), sha: f.sha };
}
export async function saveCreds(headers, creds, sha, message) {
  return putFile(CRED_PATH, encrypt(creds), sha, message, headers);
}

// ── private data files (appointments, coaching, targets, pipeline) ──
// Kept under private/ (not served by the site). The repository is public, so with
// AUTH_SECRET set they are encrypted like the credentials; without it they are
// still readable on GitHub. Reading accepts either form, so setting the secret
// later needs no migration: each file is encrypted at its next save.
export function openFromRepo(parsed) { return parsed && parsed.enc ? decrypt(parsed) : parsed; }
export function sealForRepo(path, data) {
  const body = String(path).startsWith('private/') ? encrypt(data) : data;
  return Buffer.from(JSON.stringify(body, null, 2)).toString('base64');
}

// ── password hashing ──
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(pw), salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}
function safeEq(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function checkEntry(entry, pw) {
  if (!entry || !pw) return { ok: false };
  if (entry.hash && entry.hash.startsWith('scrypt$')) {
    const [, salt, h] = entry.hash.split('$');
    const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), 32, SCRYPT).toString('base64');
    return { ok: safeEq(got, h) };
  }
  if (entry.legacy) {
    const got = crypto.createHash('sha256').update(String(pw)).digest('hex');
    return { ok: safeEq(got, entry.legacy), upgrade: true };
  }
  return { ok: false };
}

// ── tokens ──
const b64u = b => Buffer.from(b).toString('base64url');
export function signToken(member) {
  const payload = b64u(JSON.stringify({ sub: member.subdomain, id: member.id, admin: member.isAdmin === true, exp: Date.now() + TOKEN_TTL_MS }));
  const sig = crypto.createHmac('sha256', signKey()).update(payload).digest('base64url');
  return payload + '.' + sig;
}
export function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const want = crypto.createHmac('sha256', signKey()).update(payload).digest('base64url');
  if (!safeEq(sig, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return p.exp > Date.now() ? p : null;
  } catch (e) { return null; }
}
export function tokenFrom(req) {
  const h = req.headers?.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return req.body?.authToken || req.body?.adminToken || null;
}

export async function loadMembers(headers) {
  const f = await getFile(MEMBERS_PATH, headers);
  return f ? f.data.members || [] : null;
}

// Check a password, for one member (subdomain) or, when none is given, for whoever it belongs to.
// Upgrades a legacy entry to scrypt on success. Returns the member or null.
export async function authenticate(headers, { subdomain, password, adminOnly }) {
  if (!password) return null;
  const members = await loadMembers(headers);
  if (!members) return null;
  const { creds, sha } = await loadCreds(headers);
  const pool = members.filter(m => (!subdomain || m.subdomain === subdomain) && (!adminOnly || m.isAdmin === true));
  for (const m of pool) {
    const r = checkEntry(creds.members[m.subdomain], password);
    if (!r.ok) continue;
    if (r.upgrade) {
      creds.members[m.subdomain] = { hash: hashPassword(password), updatedAt: new Date().toISOString() };
      try { await saveCreds(headers, creds, sha, `Upgrade stored password: ${m.subdomain}`); } catch (e) {}
    }
    return m;
  }
  return null;
}

// Who is making this request: a valid token, or subdomain + password in the body.
// Returns { sub, admin, member? } or null.
export async function resolveAuth(req, headers, { subdomain, password } = {}) {
  const t = verifyToken(tokenFrom(req));
  if (t) return { sub: t.sub, admin: t.admin };
  if (password) {
    const m = await authenticate(headers, { subdomain, password });
    if (m) return { sub: m.subdomain, admin: m.isAdmin === true, member: m };
  }
  return null;
}

export async function setPassword(headers, subdomain, password) {
  const { creds, sha } = await loadCreds(headers);
  creds.members[subdomain] = { hash: hashPassword(password), updatedAt: new Date().toISOString() };
  return saveCreds(headers, creds, sha, `Set password: ${subdomain}`);
}
export async function removeCredentials(headers, subdomain) {
  const { creds, sha } = await loadCreds(headers);
  if (!creds.members[subdomain]) return true;
  delete creds.members[subdomain];
  return saveCreds(headers, creds, sha, `Remove credentials: ${subdomain}`);
}

// Never send stored secrets to a browser or write them into the public member file
export function stripSecrets(member) {
  const { passwordHash, ...rest } = member || {};
  return rest;
}

// Sign-in endpoint, served at /api/auth (vercel.json rewrites it to data.js to stay
// within the plan's function limit).
// POST { password, subdomain?, adminOnly? } -> { token, member }
// POST { action: 'check' } with Authorization: Bearer <token> -> { member }
export async function authHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const headers = githubHeaders();
  if (!headers) return res.status(500).json({ error: 'Server not configured. Add GITHUB_TOKEN in Vercel settings.' });

  const { password, subdomain, adminOnly, action } = req.body || {};

  if (action === 'check') {
    const t = verifyToken(tokenFrom(req));
    if (!t) return res.status(401).json({ error: 'Signed out' });
    return res.status(200).json({ member: { id: t.id, subdomain: t.sub, isAdmin: t.admin } });
  }

  if (!password || typeof password !== 'string' || password.length > 200) {
    return res.status(400).json({ error: 'Enter your password' });
  }
  const member = await authenticate(headers, { subdomain, password, adminOnly: !!adminOnly });
  if (!member) {
    await new Promise(r => setTimeout(r, 400)); // slow down guessing a little
    return res.status(401).json({ error: 'Incorrect password' });
  }
  return res.status(200).json({
    token: signToken(member),
    member: { id: member.id, subdomain: member.subdomain, name: member.name, isAdmin: member.isAdmin === true },
  });
}
