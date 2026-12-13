/* eLearning progress, end-of-module tests and certificates.
 *
 * On a playbook page: notes which sections the consultant has read (a section counts
 * once they have spent time on it and reached its end), ticks it in the sidebar, and
 * offers the module test. On the hub (/elearning): shows each module's progress and
 * result, and for the coach, the whole team's progress.
 * Progress and results are saved on the server for the signed-in person
 * (/api/inventory?view=learning); tests are marked on the server.
 */
(function () {
  'use strict';

  var MODS = { '/financial-planning': 'financial-planning', '/factfinding': 'factfinding', '/islamic-finance': 'islamic-finance', '/estate-planning': 'estate-planning' };
  var path = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  var MODULE = MODS[path] || null;
  var HUB = path === '/elearning';
  if (!MODULE && !HUB) return;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dateStr(iso) { return iso ? new Date(iso).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function token() { return window.SoulAuth ? SoulAuth.token() : ''; }
  function api(url, body) {
    var o = { headers: { Authorization: 'Bearer ' + token() } };
    if (body) { o.method = 'POST'; o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
    return fetch(url, o).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || 'Something went wrong'); e.status = r.status; throw e; } return j; }); });
  }
  function unlocked() { var g = $('auth-gate'); return !g || g.classList.contains('hidden') || g.style.display === 'none'; }
  var members = null;
  function memberList() {
    if (members) return Promise.resolve(members);
    return fetch('/data.json').then(function (r) { return r.json(); }).then(function (d) { members = d.members || []; return members; }).catch(function () { return (members = []); });
  }
  function nameOf(sub) { var m = (members || []).find(function (x) { return x.subdomain === sub; }); return m ? m.name : sub; }

  var state = { data: null };
  function load() {
    if (!token()) { state.data = null; return Promise.resolve(null); }
    return api('/api/inventory?view=learning').then(function (d) { state.data = d; return d; }).catch(function (e) { if (e.status === 401 && window.SoulAuth) SoulAuth.signOut(); state.data = null; return null; });
  }
  function modOf(id) { return state.data ? state.data.mine.find(function (m) { return m.id === id; }) : null; }

  // ── sign in (for saving progress) ──
  function signIn(after) {
    modal('lnSign', '<h3>Sign in to save your progress</h3><p class="ln-sub">Use your advisor password. Your reading and test results are saved to your name.</p>' +
      '<div class="ln-msg" id="lnSignMsg"></div><form id="lnSignForm"><input type="password" id="lnPw" placeholder="Password" autocomplete="current-password" required>' +
      '<div class="ln-actions"><button type="button" class="ln-btn ghost" data-close>Cancel</button><button class="ln-btn" id="lnSignGo">Sign in</button></div></form>');
    $('lnPw').focus();
    $('lnSignForm').onsubmit = function (e) {
      e.preventDefault();
      var b = $('lnSignGo'); b.disabled = true; b.textContent = 'Checking…';
      SoulAuth.signIn($('lnPw').value).then(function (r) {
        if (!r.ok) { $('lnSignMsg').textContent = r.error || 'Incorrect password'; b.disabled = false; b.textContent = 'Sign in'; return; }
        closeModal('lnSign'); Promise.all([load(), memberList()]).then(after);
      });
    };
  }

  // ══ Playbook page ══
  var KEY = 'soul_learn_' + MODULE;
  var local = (function () { try { return JSON.parse(localStorage.getItem(KEY)) || { read: [], pending: [] }; } catch (e) { return { read: [], pending: [] }; } })();
  function saveLocal() { try { localStorage.setItem(KEY, JSON.stringify(local)); } catch (e) {} }
  var timeOn = {}, sawEnd = {}, total = 0;

  function sections() { return [].slice.call(document.querySelectorAll('section.section[id]')); }
  function readSet() {
    var s = {}; local.read.forEach(function (x) { s[x] = 1; });
    var m = modOf(MODULE); if (m) (m.readIds || []).forEach(function (x) { s[x] = 1; });
    return s;
  }
  function tick() {
    if (document.visibilityState !== 'visible' || !unlocked()) return;
    var vh = window.innerHeight, best = null, bestVis = 0;
    sections().forEach(function (el) {
      if (!el.offsetParent && getComputedStyle(el).display === 'none') return;
      var r = el.getBoundingClientRect(); if (!r.height) return;
      var vis = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      if (r.bottom <= vh + 4 && r.bottom > 0) sawEnd[el.id] = true;
      if (vis > bestVis) { bestVis = vis; best = el; }
    });
    if (!best || bestVis < Math.min(160, vh * 0.25)) return;
    timeOn[best.id] = (timeOn[best.id] || 0) + 2;
    var done = readSet();
    if (!done[best.id] && timeOn[best.id] >= 12 && sawEnd[best.id]) {
      local.read.push(best.id); local.pending.push(best.id); saveLocal();
      markSidebar(); renderPanel();
    }
  }
  function flush() {
    if (!local.pending.length || !token()) return;
    var send = local.pending.slice();
    api('/api/inventory', { type: 'learning', action: 'read', module: MODULE, sections: send }).then(function () {
      local.pending = local.pending.filter(function (x) { return send.indexOf(x) < 0; }); saveLocal();
      return load();
    }).then(renderPanel).catch(function () {});
  }
  function markSidebar() {
    var done = readSet();
    [].forEach.call(document.querySelectorAll('[onclick]'), function (el) {
      var m = /(?:nav|show)\('([^']+)'\)/.exec(el.getAttribute('onclick') || '');
      if (m && done[m[1]]) el.classList.add('ln-done');
    });
  }
  function renderPanel() {
    var p = $('lnPanel'); if (!p) return;
    var secs = sections().map(function (s) { return s.id; }), done = readSet();
    var n = secs.filter(function (x) { return done[x]; }).length, m = modOf(MODULE);
    var pct = secs.length ? Math.round(n / secs.length * 100) : 0;
    var status = m && m.passedAt ? '<span class="ln-pass">Passed · ' + m.best + '/' + m.total + '</span>' : m && m.attempts ? '<span class="ln-dim">Best ' + m.best + '/' + m.total + ' · pass mark ' + Math.round(state.data.passMark * m.total) + '</span>' : '';
    p.innerHTML = '<div class="ln-row"><b>Your progress</b><span class="ln-dim">' + n + ' of ' + secs.length + ' sections</span></div>' +
      '<div class="ln-bar"><div style="width:' + pct + '%"></div></div>' +
      (status ? '<div class="ln-row">' + status + '</div>' : '') +
      '<div class="ln-row ln-btns">' +
      (token() ? '<button class="ln-btn" data-ln="test">' + (m && m.passedAt ? 'Retake test' : 'Take the test') + '</button>' + (m && m.passedAt ? '<button class="ln-btn ghost" data-ln="cert">Certificate</button>' : '')
        : '<button class="ln-btn" data-ln="sign">Sign in to save progress</button>') + '</div>' +
      (token() && n < secs.length && !(m && m.attempts) ? '<div class="ln-hint">You can take the test any time; reading every section first helps.</div>' : '');
  }
  function startPage() {
    var p = document.createElement('div'); p.id = 'lnPanel'; document.body.appendChild(p);
    load().then(function () { markSidebar(); renderPanel(); flush(); });
    setInterval(tick, 2000);
    setInterval(flush, 10000);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
  }

  // ── the test ──
  function openTest(id) {
    modal('lnTest', '<div class="ln-load">Loading the test…</div>', true);
    api('/api/inventory?view=test&module=' + encodeURIComponent(id)).then(function (t) {
      var html = '<h3>' + esc(t.title) + ': module test</h3><p class="ln-sub">' + t.questions.length + ' questions · pass mark ' + Math.round(t.passMark * 100) + '%. Answer every question, then submit. You can retake it.</p><form id="lnTestForm">' +
        t.questions.map(function (q, n) {
          return '<fieldset class="ln-q"><legend>' + (n + 1) + '. ' + esc(q.q) + '</legend>' + q.options.map(function (o) {
            return '<label class="ln-opt"><input type="radio" name="q' + q.qi + '" value="' + o.i + '" required> <span>' + esc(o.t) + '</span></label>';
          }).join('') + '</fieldset>';
        }).join('') + '<div class="ln-msg" id="lnTestMsg"></div><div class="ln-actions"><button type="button" class="ln-btn ghost" data-close>Cancel</button><button class="ln-btn" id="lnTestGo">Submit answers</button></div></form>';
      setModal('lnTest', html);
      $('lnTestForm').onsubmit = function (e) {
        e.preventDefault();
        var answers = {};
        t.questions.forEach(function (q) { var c = document.querySelector('input[name="q' + q.qi + '"]:checked'); if (c) answers[q.qi] = Number(c.value); });
        var b = $('lnTestGo'); b.disabled = true; b.textContent = 'Marking…';
        api('/api/inventory', { type: 'learning', action: 'test', module: id, answers: answers }).then(function (g) {
          return load().then(function () { showResult(id, t, g); renderPanel(); if (HUB) renderHub(); });
        }).catch(function (err) { $('lnTestMsg').textContent = err.message; b.disabled = false; b.textContent = 'Submit answers'; });
      };
    }).catch(function (e) { setModal('lnTest', '<p>' + esc(e.message) + '</p><div class="ln-actions"><button class="ln-btn" data-close>Close</button></div>'); });
  }
  function showResult(id, t, g) {
    var pct = Math.round(g.score / g.total * 100);
    var wrong = g.results.filter(function (r) { return !r.ok; });
    var html = '<div class="ln-result ' + (g.passed ? 'ok' : 'no') + '"><div class="ln-score">' + g.score + '/' + g.total + '</div><div><b>' + (g.passed ? 'Passed. Well done!' : 'Not passed yet') + '</b><div class="ln-sub">' + pct + '% · pass mark ' + Math.round(t.passMark * 100) + '%</div></div></div>';
    if (wrong.length) {
      html += '<div class="ln-sub" style="margin:0.8rem 0 0.4rem">' + (g.passed ? 'Worth a second look:' : 'Review these, then try again:') + '</div>' + wrong.map(function (r) {
        return '<div class="ln-rev"><div class="ln-rq">' + esc(r.q) + '</div>' + (r.chosen ? '<div class="ln-bad">Your answer: ' + esc(r.chosen) + '</div>' : '<div class="ln-bad">Not answered</div>') +
          '<div class="ln-good">Correct: ' + esc(r.correct) + '</div><div class="ln-why">' + esc(r.why) + '</div>' +
          (MODULE === id ? '<button class="ln-link" data-ln="goto" data-sec="' + esc(r.section) + '">Go to this section ›</button>' : '') + '</div>';
      }).join('');
    }
    html += '<div class="ln-actions">' + (g.passed ? '<button class="ln-btn ghost" data-ln="cert" data-mod="' + id + '">Certificate</button>' : '<button class="ln-btn ghost" data-ln="retake" data-mod="' + id + '">Try again</button>') + '<button class="ln-btn" data-close>Close</button></div>';
    setModal('lnTest', html);
  }

  // ── certificate ──
  function certificate(id) {
    var m = modOf(id); if (!m || !m.passedAt) return;
    memberList().then(function () {
      var w = window.open('', '_blank'); if (!w) { alert('Allow pop-ups to open the certificate.'); return; }
      w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Certificate – ' + esc(m.title) + '</title>' +
        '<style>@page{size:A4 landscape;margin:0}body{margin:0;font-family:Georgia,serif;background:#faf8f3;color:#1a1a2e}' +
        '.c{box-sizing:border-box;width:297mm;height:210mm;padding:22mm;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;border:10px solid #1a1a2e;outline:2px solid #c9a84c;outline-offset:-18px}' +
        '.k{letter-spacing:.3em;font:600 12px Arial,sans-serif;color:#c9a84c;text-transform:uppercase}.t{font-size:40px;margin:10px 0 24px}.n{font-size:34px;font-style:italic;border-bottom:1px solid #c9a84c;padding:0 30px 6px;margin:8px 0 18px}' +
        '.m{font-size:22px;margin:6px 0}.d{font:14px Arial,sans-serif;color:#555;margin-top:26px}.p{position:fixed;top:12px;right:12px;font:14px Arial;padding:8px 14px}@media print{.p{display:none}}</style></head><body>' +
        '<button class="p" onclick="print()">Print</button><div class="c"><div class="k">SOUL Guild · eLearning</div><div class="t">Certificate of Completion</div>' +
        '<div>This certifies that</div><div class="n">' + esc(nameOf(state.data.me)) + '</div><div>has completed and passed the module test for</div>' +
        '<div class="m"><b>' + esc(m.title) + '</b></div><div class="d">Passed on ' + esc(dateStr(m.passedAt)) + ' · best score ' + m.best + ' of ' + m.total + '</div></div></body></html>');
      w.document.close();
    });
  }

  // ══ Hub page ══
  function renderHub() {
    var grid = document.querySelector('.modules-grid'); if (!grid) return;
    var top = $('lnHubTop');
    if (!top) { top = document.createElement('div'); top.id = 'lnHubTop'; grid.parentNode.insertBefore(top, grid); }
    if (!state.data) {
      top.innerHTML = '<div class="ln-hubbar"><span>Sign in to see your progress, take the module tests and get your certificates.</span><button class="ln-btn" data-ln="sign">Sign in</button></div>';
    } else {
      var mine = state.data.mine, passed = mine.filter(function (m) { return m.passedAt; }).length;
      top.innerHTML = '<div class="ln-hubbar"><span><b>' + passed + ' of ' + mine.length + '</b> modules passed' + (passed === mine.length ? ' · all done, well done!' : '') + '</span>' +
        '<span class="ln-dim">Signed in as ' + esc(nameOf(state.data.me)) + '</span></div>';
    }
    [].forEach.call(grid.querySelectorAll('a.module-card'), function (card) {
      var id = MODS[card.getAttribute('href')]; if (!id) return;
      var box = card.querySelector('.ln-card'); if (!box) { box = document.createElement('div'); box.className = 'ln-card'; card.appendChild(box); }
      var m = modOf(id);
      if (!m) { box.innerHTML = ''; box.style.display = 'none'; return; }
      box.style.display = '';
      var pct = Math.round(m.read / m.sections * 100);
      box.innerHTML = '<div class="ln-row"><span class="ln-dim">' + m.read + ' of ' + m.sections + ' sections read</span>' +
        (m.passedAt ? '<span class="ln-pass">✓ Passed ' + m.best + '/' + m.total + '</span>' : m.attempts ? '<span class="ln-dim">Best ' + m.best + '/' + m.total + '</span>' : '<span class="ln-dim">Test not taken</span>') + '</div>' +
        '<div class="ln-bar"><div style="width:' + pct + '%"></div></div><div class="ln-row ln-btns">' +
        '<span class="ln-btn small" data-ln="test" data-mod="' + id + '">' + (m.passedAt ? 'Retake test' : 'Take the test') + '</span>' +
        (m.passedAt ? '<span class="ln-btn small ghost" data-ln="cert" data-mod="' + id + '">Certificate</span>' : '') + '</div>';
    });
    renderTeam();
  }
  function renderTeam() {
    var host = $('lnTeam');
    if (!state.data || !state.data.isAdmin) { if (host) host.remove(); return; }
    var grid = document.querySelector('.modules-grid');
    if (!host) { host = document.createElement('div'); host.id = 'lnTeam'; grid.parentNode.insertBefore(host, grid.nextSibling); }
    memberList().then(function (ms) {
      var by = {}; (state.data.team || []).forEach(function (t) { by[t.sub] = t; });
      var subs = ms.map(function (m) { return m.subdomain; });
      Object.keys(by).forEach(function (s) { if (subs.indexOf(s) < 0) subs.push(s); });
      var mods = state.data.mine;
      var rows = subs.map(function (sub) {
        var t = by[sub], list = t ? t.modules : [];
        return { sub: sub, name: nameOf(sub), last: t ? t.lastAt : null, list: list, passed: list.filter(function (m) { return m.passedAt; }).length };
      }).sort(function (a, b) { return b.passed - a.passed || (b.last || '').localeCompare(a.last || '') || a.name.localeCompare(b.name); });
      host.innerHTML = '<div class="modules-label" style="margin-top:40px">Team progress <span class="ln-dim">(only you can see this)</span></div>' +
        '<div class="ln-team"><table><thead><tr><th>Consultant</th>' + mods.map(function (m) { return '<th>' + esc(m.short) + '</th>'; }).join('') + '<th>Passed</th><th>Last studied</th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr><td><b>' + esc(r.name) + '</b></td>' + mods.map(function (mm) {
            var m = r.list.find(function (x) { return x.id === mm.id; });
            if (!m || (!m.read && !m.attempts)) return '<td class="ln-dim">Not started</td>';
            return '<td>' + (m.passedAt ? '<span class="ln-pass">✓ ' + m.best + '/' + m.total + '</span>' : m.attempts ? '<span class="ln-warn">' + m.best + '/' + m.total + ' (' + m.attempts + ' tr' + (m.attempts === 1 ? 'y' : 'ies') + ')</span>' : '') +
              '<div class="ln-mini"><div style="width:' + Math.round(m.read / m.sections * 100) + '%"></div></div><span class="ln-dim">' + m.read + '/' + m.sections + ' read</span></td>';
          }).join('') + '<td><b>' + r.passed + '</b>/' + mods.length + '</td><td class="ln-dim">' + (r.last ? esc(dateStr(r.last)) : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    });
  }

  // ── clicks ──
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-ln]'); if (!t) return;
    e.preventDefault(); e.stopPropagation();
    var a = t.dataset.ln, id = t.dataset.mod || MODULE;
    if (a === 'sign') return signIn(function () { if (HUB) renderHub(); else { markSidebar(); renderPanel(); flush(); } });
    if (a === 'test' || a === 'retake') return openTest(id);
    if (a === 'cert') return certificate(id);
    if (a === 'goto') {
      closeModal('lnTest');
      var sec = t.dataset.sec;
      // The playbooks' own menu functions need a real click on their sidebar item
      var link = [].find.call(document.querySelectorAll('[onclick]'), function (x) { return new RegExp("(?:nav|show)\\('" + sec.replace(/[^a-z0-9-]/gi, '') + "'\\)").test(x.getAttribute('onclick') || ''); });
      if (link) link.click(); else { var el = $(sec); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); }
    }
  }, true);

  // ── modal ──
  function modal(id, inner, wide) {
    closeModal(id);
    var o = document.createElement('div'); o.className = 'ln-overlay'; o.id = id;
    o.innerHTML = '<div class="ln-modal' + (wide ? ' wide' : '') + '">' + inner + '</div>';
    o.addEventListener('click', function (e) { if (e.target === o || e.target.hasAttribute('data-close')) closeModal(id); });
    document.body.appendChild(o);
  }
  function setModal(id, inner) { var o = $(id); if (o) { o.firstChild.innerHTML = inner; o.firstChild.scrollTop = 0; } }
  function closeModal(id) { var o = $(id); if (o) o.remove(); }

  var css = '' +
    '#lnPanel{position:fixed;right:18px;bottom:18px;z-index:900;width:250px;background:#1a1a2e;color:#fff;border:1px solid rgba(201,168,76,.35);border-radius:10px;padding:12px 14px;font:13px "DM Sans",Arial,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25)}' +
    'body.locked #lnPanel{display:none}@media(max-width:640px){#lnPanel{left:12px;right:12px;bottom:12px;width:auto}}' +
    '.ln-row{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:4px 0}.ln-btns{justify-content:flex-start;flex-wrap:wrap;margin-top:8px}' +
    '.ln-dim{color:#8a8aa0;font-size:12px}#lnPanel .ln-dim{color:rgba(255,255,255,.55)}.ln-pass{color:#2d8a5f;font-weight:700;font-size:12px}#lnPanel .ln-pass{color:#7ed6a0}.ln-warn{color:#b9770e;font-weight:600;font-size:12px}' +
    '.ln-bar{height:6px;background:rgba(127,127,127,.25);border-radius:3px;overflow:hidden;margin:6px 0}.ln-bar>div{height:100%;background:#c9a84c;border-radius:3px}' +
    '.ln-hint{font-size:11px;color:rgba(255,255,255,.5);margin-top:6px}' +
    '.ln-btn{display:inline-block;background:#c9a84c;color:#1a1a2e;border:1px solid #c9a84c;border-radius:5px;padding:7px 12px;font:600 12px "DM Sans",Arial,sans-serif;cursor:pointer}.ln-btn.ghost{background:transparent;color:#c9a84c}.ln-btn.small{padding:5px 10px;font-size:11px}.ln-btn[disabled]{opacity:.6}' +
    '.ln-done::after{content:" ✓";color:#2d8a5f;font-weight:700}' +
    '.ln-overlay{position:fixed;inset:0;z-index:10000;background:rgba(10,10,25,.6);display:flex;align-items:center;justify-content:center;padding:16px}' +
    '.ln-modal{background:#fff;color:#2c2c3e;border-radius:10px;padding:22px 24px;width:100%;max-width:400px;max-height:90vh;overflow:auto;font:14px "DM Sans",Arial,sans-serif}.ln-modal.wide{max-width:720px}' +
    '.ln-modal h3{font-family:"Playfair Display",Georgia,serif;font-size:20px;margin:0 0 4px;color:#1a1a2e}.ln-sub{color:#7a7a8c;font-size:13px;margin:0 0 14px}' +
    '.ln-modal input[type=password]{width:100%;box-sizing:border-box;border:1px solid #e2d9cc;border-radius:5px;padding:10px 12px;font:inherit}' +
    '.ln-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.ln-msg{color:#c0392b;font-size:13px;min-height:1em;margin:6px 0}' +
    '.ln-q{border:1px solid #e2d9cc;border-radius:8px;padding:10px 14px 8px;margin:0 0 12px}.ln-q legend{font-weight:600;padding:0 4px;color:#1a1a2e;line-height:1.45}' +
    '.ln-opt{display:flex;gap:8px;align-items:flex-start;padding:6px 4px;border-radius:5px;cursor:pointer;line-height:1.4}.ln-opt:hover{background:#faf6ea}.ln-opt input{margin-top:3px}' +
    '.ln-result{display:flex;align-items:center;gap:16px;padding:14px;border-radius:8px}.ln-result.ok{background:#e8f5ee}.ln-result.no{background:#fdf2e9}.ln-score{font:700 30px "Playfair Display",Georgia,serif;color:#1a1a2e}' +
    '.ln-rev{border-left:3px solid #c9a84c;padding:6px 12px;margin:10px 0;background:#faf8f3}.ln-rq{font-weight:600;margin-bottom:4px}.ln-bad{color:#c0392b;font-size:13px}.ln-good{color:#2d6a4f;font-size:13px;font-weight:600}.ln-why{font-size:13px;color:#555;margin-top:3px}' +
    '.ln-link{background:none;border:none;color:#b08a2e;text-decoration:underline;cursor:pointer;padding:0;margin-top:4px;font:inherit;font-size:12px}' +
    '.ln-card{border-top:1px solid #efe8da;padding:10px 20px 14px;font:13px "DM Sans",Arial,sans-serif}' +
    '.ln-hubbar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#fff;border:1px solid #e2d9cc;border-left:4px solid #c9a84c;border-radius:8px;padding:12px 16px;margin-bottom:18px;font:14px "DM Sans",Arial,sans-serif}' +
    '.ln-team{overflow-x:auto;background:#fff;border:1px solid #e2d9cc;border-radius:10px}.ln-team table{width:100%;border-collapse:collapse;font:13px "DM Sans",Arial,sans-serif}' +
    '.ln-team th{text-align:left;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#7a7a8c;padding:10px 12px;border-bottom:1px solid #e2d9cc;white-space:nowrap}.ln-team td{padding:9px 12px;border-bottom:1px solid #f1ebdf;vertical-align:top}' +
    '.ln-mini{height:4px;width:90px;background:#eee;border-radius:2px;overflow:hidden;margin:4px 0 2px}.ln-mini>div{height:100%;background:#c9a84c}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  function whenUnlocked(fn) { if (unlocked()) return fn(); var iv = setInterval(function () { if (unlocked()) { clearInterval(iv); fn(); } }, 700); }
  function boot() {
    memberList();
    whenUnlocked(function () {
      if (HUB) Promise.all([load(), memberList()]).then(renderHub); else startPage();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.SoulLearning = { reload: function () { return load().then(function () { if (HUB) renderHub(); else { markSidebar(); renderPanel(); } }); } };
})();
