import { resolveAuth, setPassword, removeCredentials, stripSecrets } from './_auth.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { action, memberId } = req.body;
  const newPassword = req.body.memberData && req.body.memberData.newPassword;
  const memberData = req.body.memberData ? stripSecrets(req.body.memberData) : undefined;
  if (memberData) delete memberData.newPassword;

  if (!action) {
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

  // 2. Verify admin password
  const who = await resolveAuth(req, headers);
  if (!who || !who.admin) return res.status(401).json({ error: 'Unauthorised — admin sign-in required' });
  let passwordFor = null, removedSub = null;
  if (newPassword && String(newPassword).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  // 3. Perform action
  if (action === 'add') {
    // Check subdomain not already taken
    if (currentData.members.find(m => m.subdomain === memberData.subdomain)) {
      return res.status(409).json({ error: 'Subdomain already in use' });
    }
    const newMember = {
      id: 'member_' + Date.now(),
      bio: '',
      credentials: [],
      specialisations: [],
      testimonials: [],
      yearsExperience: '',
      photo: '',
      isAdmin: false,
      whatsapp: (memberData.phone || '').replace(/\D/g, ''),
      ...memberData,
    };
    currentData.members.push(newMember);
    passwordFor = newMember.subdomain;

  } else if (action === 'update') {
    const idx = currentData.members.findIndex(m => m.id === memberId);
    if (idx === -1) return res.status(404).json({ error: 'Member not found' });
    const existing = currentData.members[idx];
    // Preserve protected fields
    const protected_ = { id: existing.id, isAdmin: existing.isAdmin, testimonials: existing.testimonials, photo: existing.photo };
    currentData.members[idx] = { ...existing, ...memberData, ...protected_ };
    if (memberData.phone) currentData.members[idx].whatsapp = memberData.phone.replace(/\D/g, '');
    passwordFor = currentData.members[idx].subdomain;

  } else if (action === 'delete') {
    const idx = currentData.members.findIndex(m => m.id === memberId);
    if (idx === -1) return res.status(404).json({ error: 'Member not found' });
    if (currentData.members[idx].isAdmin) return res.status(403).json({ error: 'Cannot delete admin' });
    removedSub = currentData.members[idx].subdomain;
    currentData.members.splice(idx, 1);

  } else {
    return res.status(400).json({ error: 'Unknown action' });
  }

  // 4. Write back to GitHub (never with password hashes in it)
  currentData.members = currentData.members.map(stripSecrets);
  const updatedContent = Buffer.from(JSON.stringify(currentData, null, 2)).toString('base64');
  const saveRes = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/public/data.json`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `Admin ${action} member`,
      content: updatedContent,
      sha: dataFile.sha,
    }),
  });

  if (!saveRes.ok) {
    const err = await saveRes.json();
    return res.status(500).json({ error: 'Failed to save to GitHub', details: err.message });
  }

  if (newPassword && passwordFor && !(await setPassword(headers, passwordFor, String(newPassword)))) {
    return res.status(500).json({ error: 'Member saved, but the password could not be stored' });
  }
  if (removedSub) await removeCredentials(headers, removedSub).catch(() => {});
  return res.status(200).json({ success: true });
}
