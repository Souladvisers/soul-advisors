// Sign in. POST { password, subdomain?, adminOnly? } -> { token, member }
//          POST { action: 'check' } with Authorization: Bearer <token> -> { member } if still valid
import { githubHeaders, authenticate, signToken, verifyToken, tokenFrom } from './_auth.js';

export default async function handler(req, res) {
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
