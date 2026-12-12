// Sign-in helper shared by the site's pages. The password is checked on the server
// (/api/auth); the page keeps only a signed, 12-hour token.
(function () {
  const KEY = 'soul_auth_token';
  function read() {
    try {
      const t = localStorage.getItem(KEY);
      if (!t) return null;
      const p = JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
      if (!p.exp || p.exp < Date.now()) { localStorage.removeItem(KEY); return null; }
      return { token: t, member: { id: p.id, subdomain: p.sub, isAdmin: p.admin } };
    } catch (e) { return null; }
  }
  window.SoulAuth = {
    // opts: { subdomain, adminOnly }. Resolves { ok, token, member } or { ok: false, error }
    async signIn(password, opts) {
      opts = opts || {};
      try {
        const res = await fetch('/api/auth', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password, subdomain: opts.subdomain, adminOnly: !!opts.adminOnly }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, error: j.error || 'Incorrect password', status: res.status };
        if (opts.remember !== false) {
          try {
            localStorage.setItem(KEY, j.token);
            localStorage.setItem('soul_agent_auth', JSON.stringify({ id: j.member.id, ts: Date.now() }));
          } catch (e) {}
        }
        return { ok: true, token: j.token, member: j.member };
      } catch (e) { return { ok: false, error: 'Network error. Please try again.' }; }
    },
    session: read,                      // { token, member } or null
    token() { const s = read(); return s ? s.token : ''; },
    authHeader(token) { const t = token || this.token(); return t ? { Authorization: 'Bearer ' + t } : {}; },
    signOut() { try { localStorage.removeItem(KEY); localStorage.removeItem('soul_agent_auth'); } catch (e) {} },
  };
})();
