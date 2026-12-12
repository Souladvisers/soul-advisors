import { resolveAuth, setPassword, stripSecrets } from './_auth.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { subdomain, profileData: rawProfile, photoBase64, newPassword } = req.body;
  const profileData = stripSecrets(rawProfile);

  if (!subdomain || !profileData) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const TOKEN = process.env.GITHUB_TOKEN;
  const OWNER = process.env.GITHUB_OWNER || 'Souladvisers';
  const REPO  = process.env.GITHUB_REPO  || 'soul-advisors';

  if (!TOKEN) return res.status(500).json({ error: 'Server not configured. Add GITHUB_TOKEN in Vercel settings.' });

  const headers = {
    Authorization: `token ${TOKEN}`,
    Accept: 'application/vnd.github.v3+json',
    'Content-Type': 'application/json',
  };

  // 1. Fetch current data.json
  const dataRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/public/data.json`, { headers });
  if (!dataRes.ok) return res.status(500).json({ error: 'Could not read data.json from GitHub' });
  const dataFile = await dataRes.json();
  const currentData = JSON.parse(Buffer.from(dataFile.content, 'base64').toString('utf8'));

  // 2. Verify the signed-in member (token from /api/auth), or password
  const memberIndex = currentData.members.findIndex(m => m.subdomain === subdomain);
  if (memberIndex === -1) return res.status(404).json({ error: 'Member not found' });
  const member = currentData.members[memberIndex];
  const who = await resolveAuth(req, headers, { subdomain, password: req.body.password });
  if (!who || (who.sub !== subdomain && !who.admin)) return res.status(401).json({ error: 'Please sign in again' });

  // 3. Handle photo — store base64 directly in data.json (works immediately, no CDN delay)
  let photoUrl = member.photo || '';
  if (photoBase64 && photoBase64.startsWith('data:image/')) {
    photoUrl = photoBase64; // stored directly as a data URL
  } else if (profileData.photo && profileData.photo !== member.photo) {
    photoUrl = profileData.photo;
  }

  // 4. Merge profile update (preserve protected fields)
  const preserved = {
    id:           member.id,
    subdomain:    member.subdomain,
    isAdmin:      member.isAdmin,
  };
  currentData.members[memberIndex] = stripSecrets({ ...member, ...profileData, ...preserved, photo: photoUrl });
  currentData.members = currentData.members.map(stripSecrets);

  // New password goes to the private credentials file, never data.json
  if (newPassword) {
    if (String(newPassword).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
    if (!(await setPassword(headers, subdomain, String(newPassword)))) return res.status(500).json({ error: 'Could not save the new password' });
  }

  // 5. Write updated data.json back to GitHub
  const updatedContent = Buffer.from(JSON.stringify(currentData, null, 2)).toString('base64');
  const saveRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/public/data.json`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `Update profile: ${subdomain}`,
      content: updatedContent,
      sha: dataFile.sha,
    }),
  });

  if (!saveRes.ok) {
    const err = await saveRes.json();
    return res.status(500).json({ error: 'Failed to save to GitHub', details: err.message });
  }

  return res.status(200).json({ success: true, photo: photoUrl });
}
