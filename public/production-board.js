/* Production standings on the Case & Premium Board.
 *
 * The coach uploads the team production report (FC number - name, Month To Date
 * and Year To Date: API, SPI, ES, Adjustment, AIPI, PRUcredit$, Lives/Cases).
 * Each consultant signs in and sees their RP (API), PRUcredit, lives, average case
 * size and where they stand in the team. The server decides what each person may
 * see (/api/inventory, production view).
 */
(function () {
  'use strict';

  // Company award targets (same as the Awards Tracker): Net RP and PRUcredit
  var AWARDS = [
    ['Quality Club', 78750, 157500], ['Quality Club Elite', 101000, 202000], ['Star Club', 137750, 275500],
    ['FC Award – Bronze', 191000, 382000], ['FC Award – Silver', 273000, 546000], ['FC Award – Gold', 388500, 777000],
    ['FC Award – Platinum', 525000, 1050000], ['FC Award – Summit', 708750, 1417500], ['FC Award – Apex', 1058000, 2116000],
    ['Multi-Million Dollar FC', 1470000, 2940000],
  ];
  var METRICS = {
    api: { label: 'RP (API)', get: function (r, p) { return r[p].api; }, money: true },
    pc: { label: 'PRUcredit', get: function (r, p) { return r[p].pc; }, money: true },
    lives: { label: 'Lives', get: function (r, p) { return r[p].lives; } },
    avgCase: { label: 'Avg case', get: function (r, p) { return p === 'mtd' ? r.mtdAvg : r.avgCase; }, money: true },
  };

  var state = { data: null, ctx: {}, period: 'ytd', sort: 'api', members: null };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return 'S$' + Math.round(n || 0).toLocaleString('en-SG'); }
  function k(n) { n = n || 0; var a = Math.abs(n); return (n < 0 ? '-' : '') + (a >= 1e6 ? 'S$' + (a / 1e6).toFixed(2) + 'm' : a >= 1e4 ? 'S$' + (a / 1000).toFixed(1) + 'k' : 'S$' + Math.round(a).toLocaleString('en-SG')); }
  function fmt(v, m) { return m ? money(v) : Math.round(v || 0).toLocaleString('en-SG'); }
  function dateStr(iso) { if (!iso) return ''; var d = new Date(String(iso).length === 10 ? iso + 'T00:00:00' : iso); return d.toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function ord(n) { var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function num(v) { var x = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(x) ? x : 0; }
  function token() { return state.ctx.token || (window.SoulAuth ? SoulAuth.token() : ''); }

  // ── report reading (same rules as the Awards Tracker) ──
  function parseProduction(text) {
    var out = [];
    String(text || '').replace(/ /g, ' ').split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^\s*"?(\d{3,})\s*-\s*([^\t\d"]+?)\s*(?:\t|"?,|\s{2,}|\s(?=-?[\d,]+\.\d{2}))(.*)$/);
      if (!m) return;
      var toks = [], re = /\[\s*(\d+)\s*\]\s*\/\s*\[\s*(\d+)\s*\]|-?[\d,]+\.\d+|-?\d[\d,]*/g, t;
      while ((t = re.exec(m[3]))) toks.push(t[1] != null ? { lives: +t[1], cases: +t[2] } : num(t[0]));
      var nums = toks.filter(function (x) { return typeof x === 'number'; }), lc = toks.filter(function (x) { return typeof x !== 'number'; });
      if (nums.length < 12) return;
      function block(o, l) { return { api: nums[o], spi: nums[o + 1], es: nums[o + 2], adj: nums[o + 3], aipi: nums[o + 4], pc: nums[o + 5], lives: l ? l.lives : 0, cases: l ? l.cases : 0 }; }
      var per = lc.length ? 6 : nums.length >= 16 ? 8 : 6;
      var mtd = block(0, lc[0]), ytd = block(per, lc[1]);
      if (!lc.length && per === 8) { mtd.lives = nums[6]; mtd.cases = nums[7]; ytd.lives = nums[14]; ytd.cases = nums[15]; }
      out.push({ fc: m[1], name: m[2].trim(), mtd: mtd, ytd: ytd });
    });
    return out;
  }
  function fileToText(name, text) {
    if (/<table/i.test(text)) {
      var doc = new DOMParser().parseFromString(text, 'text/html');
      return [].map.call(doc.querySelectorAll('tr'), function (tr) {
        return [].map.call(tr.querySelectorAll('th,td'), function (c) { return c.textContent.replace(/\s+/g, ' ').trim(); }).join('\t');
      }).join('\n');
    }
    if (/\.csv$/i.test(name) || /^[^\t\n]*,[^\t\n]*,/.test(text)) {
      return text.split(/\r?\n/).map(function (l) {
        var cells = [], cur = '', q = false;
        for (var i = 0; i < l.length; i++) { var ch = l[i]; if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; }
        cells.push(cur); return cells.map(function (c) { return c.trim(); }).join('\t');
      }).join('\n');
    }
    return text;
  }

  // ── team members (for linking report names to sign-ins, and the update form) ──
  function loadMembers() {
    if (state.members) return Promise.resolve(state.members);
    return fetch('/data.json').then(function (r) { return r.json(); }).then(function (d) {
      state.members = (d.members || []).filter(function (m) { return m.subdomain && m.name; });
      fillUpdateSelect();
      return state.members;
    }).catch(function () { state.members = []; return []; });
  }
  // The "Update My Numbers" list follows the team list, so new consultants appear
  function fillUpdateSelect() {
    var sel = $('fSubdomain'); if (!sel || !state.members.length) return;
    var cur = sel.value;
    sel.innerHTML = '<option value="" disabled' + (cur ? '' : ' selected') + '>Select your name…</option>' +
      state.members.map(function (m) { return '<option value="' + esc(m.subdomain) + '"' + (m.subdomain === cur ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('');
  }
  function matchMember(name, fc) {
    var links = (state.data && state.data.links) || {};
    if (fc && links[fc]) return links[fc];
    var n = name.toLowerCase().trim(), ms = state.members || [];
    var hit = ms.find(function (m) { return m.name.toLowerCase() === n; }) ||
      ms.find(function (m) { var x = m.name.toLowerCase(); return x.indexOf(n) === 0 || n.indexOf(x) === 0; }) ||
      ms.find(function (m) {
        var a = m.name.toLowerCase().split(/\s+/), b = n.split(/\s+/);
        return a.some(function (w) { return w.length >= 4 && b.indexOf(w) >= 0; }) || b.some(function (w) { return w.length >= 4 && m.subdomain === w; });
      });
    return hit ? hit.subdomain : '';
  }

  // ── render ──
  function render(resp, ctx) {
    state.ctx = ctx || {};
    state.data = resp && resp.production;
    state.isAdmin = !!(resp && resp.isAdmin);
    var box = $('prodSection'); if (!box) return;
    var p = state.data;
    if (!p || p.locked) {
      box.innerHTML = '<div class="pb-card pb-locked"><div><div class="pb-h">Your production & standing</div>' +
        '<div class="pb-sub">Sign in to see your RP, PRUcredit, lives, average case size and where you stand in the team.</div></div>' +
        '<button class="btn btn-solid" id="pbSignIn">Sign in</button></div>';
      $('pbSignIn').onclick = openSignIn;
      return;
    }
    if (p.empty) {
      box.innerHTML = '<div class="pb-card pb-locked"><div><div class="pb-h">Production standings</div><div class="pb-sub">' +
        (state.isAdmin ? 'Upload the team production report to show everyone their figures and standing.' : 'No production report has been shared yet. Your coach will upload it.') + '</div></div>' +
        (state.isAdmin ? '<button class="btn btn-solid" id="pbUpload">Upload report</button>' : signOutBtn()) + '</div>';
      bindTop();
      return;
    }
    var per = state.period, rows = p.rows.slice(), M = METRICS[state.sort];
    var full = rows.length === p.count;
    // ranks for the period shown (server's year-to-date ranks when only one row is visible)
    rows.forEach(function (r) {
      r._v = M.get(r, per);
      r._rank = full ? 1 + rows.filter(function (x) { return M.get(x, per) > r._v; }).length : (per === 'mtd' && state.sort === 'api' ? r.rank.mtd : r.rank[state.sort]);
    });
    rows.sort(function (a, b) { return a._rank - b._rank || a.name.localeCompare(b.name); });
    var top = Math.max.apply(null, rows.map(function (r) { return r._v; }).concat([1]));
    var me = p.rows.find(function (r) { return r.me; });

    var html = '<div class="pb-head"><div><div class="pb-h">Production standings</div>' +
      '<div class="pb-sub">Figures as of <b>' + esc(dateStr(p.asOf)) + '</b>' + (p.prevAsOf ? ' · changes since ' + esc(dateStr(p.prevAsOf)) : '') + ' · ' + p.count + ' consultants</div></div>' +
      '<div class="pb-tools">' + (state.isAdmin ? '<button class="btn btn-solid btn-small" id="pbUpload">Upload report</button>' : '') + signOutBtn() + '</div></div>';

    if (me) html += meCard(me, p);
    else if (!state.isAdmin) html += '<div class="pb-note">Your name isn\'t linked to a line in this report yet. Ask your coach to link it.</div>';

    html += '<div class="pb-bar"><div class="pb-seg">' + ['ytd', 'mtd'].map(function (x) { return '<button data-per="' + x + '" class="' + (per === x ? 'on' : '') + '">' + (x === 'ytd' ? 'Year to date' : 'Month to date') + '</button>'; }).join('') + '</div>' +
      '<div class="pb-seg">' + Object.keys(METRICS).map(function (x) { return '<button data-sort="' + x + '" class="' + (state.sort === x ? 'on' : '') + '">' + METRICS[x].label + '</button>'; }).join('') + '</div></div>';

    if (state.isAdmin || p.showTeam) {
      html += '<div class="board-table-wrap"><table class="pb-table"><thead><tr><th>#</th><th>Consultant</th><th class="r">RP (API)</th><th class="r">PRUcredit</th><th class="r">Lives</th><th class="r">Cases</th><th class="r">Avg case</th>' +
        (per === 'ytd' ? '<th class="r">This month RP</th><th class="r">Change</th>' : '') + (state.isAdmin ? '<th>Linked to</th>' : '') + '</tr></thead><tbody>' +
        rows.map(function (r) {
          var b = r[per], avg = per === 'mtd' ? r.mtdAvg : r.avgCase;
          return '<tr class="' + (r.me ? 'pb-me' : '') + '"><td class="pb-rank">' + medal(r._rank, r._v) + '</td>' +
            '<td><div class="pb-name">' + esc(r.name) + (r.me ? ' <span class="pb-you">You</span>' : '') + '</div><div class="pb-track"><div style="width:' + (r._v / top * 100).toFixed(1) + '%"></div></div></td>' +
            '<td class="num-cell">' + money(b.api) + '</td><td class="num-cell">' + money(b.pc) + '</td><td class="num-cell">' + b.lives + '</td><td class="num-cell">' + b.cases + '</td><td class="num-cell">' + (b.cases ? money(avg) : '–') + '</td>' +
            (per === 'ytd' ? '<td class="num-cell">' + money(r.mtd.api) + '</td><td class="num-cell">' + changeHtml(r.change && r.change.api) + '</td>' : '') +
            (state.isAdmin ? '<td class="pb-link">' + esc(memberName(r.sub) || '—') + '</td>' : '') + '</tr>';
        }).join('') + '</tbody><tfoot><tr><td></td><td>Team</td>' + teamFoot(p, per) + (per === 'ytd' ? '<td class="num-cell">' + money(p.team.mtdApi) + '</td><td></td>' : '') + (state.isAdmin ? '<td></td>' : '') + '</tr></tfoot></table></div>';
      if (state.isAdmin && p.hidden && p.hidden.length) html += '<div class="pb-fine">Not on the board (no site account linked): ' + p.hidden.map(esc).join(', ') + '. Add them as members, then link them in Upload report.</div>';
      if (state.isAdmin) html += '<label class="pb-check"><input type="checkbox" id="pbShowTeam"' + (p.showTeam ? ' checked' : '') + '> Consultants can see the whole table (untick so each one sees only their own figures and rank)</label>';
    } else {
      html += '<div class="pb-note">Your coach shares your own figures and rank only.</div>';
    }
    html += '<div class="pb-fine">RP is the report\'s API before lapses and adjustments; the company\'s awards report (Net RP) is final. Average case = API ÷ cases.</div>';
    $('prodSection').innerHTML = html;
    bindTop();
    box.querySelectorAll('[data-per]').forEach(function (b) { b.onclick = function () { state.period = b.dataset.per; render({ production: state.data, isAdmin: state.isAdmin }, state.ctx); }; });
    box.querySelectorAll('[data-sort]').forEach(function (b) { b.onclick = function () { state.sort = b.dataset.sort; render({ production: state.data, isAdmin: state.isAdmin }, state.ctx); }; });
    var st = $('pbShowTeam'); if (st) st.onchange = function () { saveProduction({ showTeam: st.checked }); };
  }

  function medal(rank, v) { if (!v) return '<span class="pb-dim">–</span>'; return rank <= 3 ? ['🥇', '🥈', '🥉'][rank - 1] : rank; }
  function changeHtml(d) { if (d == null || Math.abs(d) < 0.5) return '<span class="pb-dim">–</span>'; return '<span class="trend ' + (d > 0 ? 'up' : 'down') + '">' + (d > 0 ? '▲ ' : '▼ ') + k(Math.abs(d)) + '</span>'; }
  function teamFoot(p, per) {
    if (per === 'mtd') {
      var t = p.rows.reduce(function (a, r) { a.api += r.mtd.api; a.pc += r.mtd.pc; a.lives += r.mtd.lives; a.cases += r.mtd.cases; return a; }, { api: 0, pc: 0, lives: 0, cases: 0 });
      return '<td class="num-cell">' + money(t.api) + '</td><td class="num-cell">' + money(t.pc) + '</td><td class="num-cell">' + t.lives + '</td><td class="num-cell">' + t.cases + '</td><td class="num-cell">' + (t.cases ? money(t.api / t.cases) : '–') + '</td>';
    }
    return '<td class="num-cell">' + money(p.team.api) + '</td><td class="num-cell">' + money(p.team.pc) + '</td><td class="num-cell">' + p.team.lives + '</td><td class="num-cell">' + p.team.cases + '</td><td class="num-cell">' + (p.team.cases ? money(p.team.avgCase) : '–') + '</td>';
  }
  function memberName(sub) { var m = (state.members || []).find(function (x) { return x.subdomain === sub; }); return m ? m.name : sub; }
  function signOutBtn() { return state.ctx.coach ? '' : '<button class="btn btn-ghost btn-small" id="pbSignOut">Sign out</button>'; }

  function meCard(me, p) {
    var y = me.ytd, c = me.change || {};
    function tile(label, value, rank, sub) {
      return '<div class="pb-tile"><div class="pb-tl">' + label + '</div><div class="pb-tv">' + value + '</div>' +
        '<div class="pb-ts">' + (rank ? '<b>' + ord(rank) + '</b> of ' + p.count : '') + (sub ? (rank ? ' · ' : '') + sub : '') + '</div></div>';
    }
    // next company award (both Net RP and PRUcredit)
    var next = AWARDS.find(function (a) { return !(y.api >= a[1] && y.pc >= a[2]); });
    var got = AWARDS.filter(function (a) { return y.api >= a[1] && y.pc >= a[2]; }).pop();
    var awardHtml = next
      ? '<div class="pb-award"><span class="pb-al">' + (got ? 'Reached <b>' + esc(got[0]) + '</b>. ' : '') + 'Next: <b>' + esc(next[0]) + '</b></span>' +
        '<span>' + (y.api < next[1] ? k(next[1] - y.api) + ' RP' : 'RP ✓') + ' · ' + (y.pc < next[2] ? k(next[2] - y.pc) + ' PRUcredit' : 'PRUcredit ✓') + ' to go' +
        (me.avgCase && y.api < next[1] ? ' · about ' + Math.ceil((next[1] - y.api) / me.avgCase) + ' cases at your average' : '') + '</span>' +
        '<div class="pb-track pb-track-lg"><div style="width:' + Math.min(100, y.api / next[1] * 100).toFixed(1) + '%"></div></div></div>'
      : '<div class="pb-award"><b>Every company award reached.</b></div>';
    var teamAvg = p.team.avgCase;
    var avgSub = teamAvg && me.avgCase ? (me.avgCase >= teamAvg ? '<span class="trend up">' + Math.round((me.avgCase / teamAvg - 1) * 100) + '% above</span> team avg' : '<span class="trend down">' + Math.round((1 - me.avgCase / teamAvg) * 100) + '% below</span> team avg') : '';
    return '<div class="pb-me-card"><div class="pb-me-h">' + esc(me.name) + ' <span class="pb-dim">· your year to date</span></div>' +
      '<div class="pb-tiles">' +
        tile('RP (API)', money(y.api), me.rank.api, c.api ? changeHtml(c.api) : '') +
        tile('PRUcredit', money(y.pc), me.rank.pc, c.pc ? changeHtml(c.pc) : '') +
        tile('Lives', y.lives + ' <small>/ ' + y.cases + ' cases</small>', me.rank.lives, c.lives ? '<span class="trend up">+' + c.lives + '</span>' : '') +
        tile('Average case', me.avgCase ? money(me.avgCase) : '–', me.avgCase ? me.rank.avgCase : 0, avgSub) +
        tile('This month', money(me.mtd.api) + ' <small>RP</small>', me.mtd.api ? me.rank.mtd : 0, me.mtd.cases + ' case' + (me.mtd.cases === 1 ? '' : 's') + ', ' + money(me.mtd.pc) + ' PC') +
      '</div>' + awardHtml + sparkline(me.trend) + '</div>';
  }
  function sparkline(t) {
    if (!t || t.length < 2) return '';
    var w = 220, h = 36, max = Math.max.apply(null, t.map(function (x) { return x.api; }).concat([1])), min = Math.min.apply(null, t.map(function (x) { return x.api; }));
    var pts = t.map(function (x, i) { return (i / (t.length - 1) * w).toFixed(1) + ',' + (h - 4 - (x.api - min) / Math.max(1, max - min) * (h - 8)).toFixed(1); }).join(' ');
    return '<div class="pb-spark"><span>RP over the last ' + t.length + ' reports</span><svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '"><polyline points="' + pts + '" fill="none" stroke="#B8975A" stroke-width="2"/></svg></div>';
  }

  function bindTop() {
    var up = $('pbUpload'); if (up) up.onclick = openUpload;
    var so = $('pbSignOut'); if (so) so.onclick = function () { SoulAuth.signOut(); reload(); };
  }
  function reload() { if (typeof window.loadBoard === 'function') window.loadBoard(); else if (typeof loadBoard === 'function') loadBoard(); /* global loadBoard */ }

  // ── sign in ──
  function openSignIn() {
    modal('<h2>Sign in</h2><p class="sub">Use your advisor password (the same one as the Agent Hub).</p><div class="form-msg" id="pbMsg"></div>' +
      '<form id="pbForm"><div class="field"><label for="pbPw">Password</label><input type="password" id="pbPw" required autocomplete="current-password"></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button type="submit" class="btn btn-solid" id="pbGo">Sign in</button></div></form>');
    $('pbPw').focus();
    $('pbForm').onsubmit = function (e) {
      e.preventDefault();
      var btn = $('pbGo'); btn.disabled = true; btn.textContent = 'Checking…';
      SoulAuth.signIn($('pbPw').value).then(function (r) {
        if (!r.ok) { $('pbMsg').className = 'form-msg error'; $('pbMsg').textContent = r.error || 'Incorrect password'; btn.disabled = false; btn.textContent = 'Sign in'; return; }
        closeModal(); reload();
      });
    };
  }

  // ── coach upload ──
  var pending = null;
  function openUpload() {
    loadMembers().then(function () {
      var today = new Date().toISOString().slice(0, 10);
      modal('<h2>Upload production report</h2><p class="sub">Paste the table from the company report, paste or upload a screenshot of it, or upload the exported file (CSV, or the .xls/.html the portal saves).</p>' +
        '<div class="form-msg" id="pbMsg"></div>' +
        '<div class="field"><label>Figures as of</label><input type="date" id="pbAsOf" value="' + today + '"></div>' +
        '<div class="field"><label>Paste the report</label><textarea id="pbPaste" style="min-height:110px;font-family:ui-monospace,Menlo,monospace;font-size:0.72rem" placeholder="Paste the table here, or paste a screenshot (copy the screenshot, click here, then Ctrl/Cmd+V)"></textarea></div>' +
        '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.8rem"><button class="btn btn-outline btn-small" id="pbRead">Read pasted report</button>' +
          '<label class="btn btn-ghost btn-small" style="cursor:pointer">Upload file<input type="file" id="pbFile" accept=".csv,.txt,.xls,.htm,.html,.xlsx,image/*" style="display:none"></label></div>' +
        '<div id="pbPreview"></div>' + reportsList(), true);
      $('pbRead').onclick = function () { preview($('pbPaste').value); };
      $('pbFile').onchange = function () {
        var f = this.files[0]; this.value = '';
        if (!f) return;
        if (/^image\//.test(f.type)) { readScreenshot(f); return; }
        if (/\.xlsx$/i.test(f.name)) { msgBad('An .xlsx file can\'t be read here. Open it and copy the table into the box, or save it as CSV.'); return; }
        var fr = new FileReader(); fr.onload = function () { preview(fileToText(f.name, String(fr.result))); }; fr.readAsText(f);
      };
      $('pbPaste').addEventListener('paste', function (e) {
        var items = (e.clipboardData && e.clipboardData.items) || [];
        for (var i = 0; i < items.length; i++) {
          if (items[i].kind === 'file' && /^image\//.test(items[i].type)) { e.preventDefault(); readScreenshot(items[i].getAsFile()); return; }
        }
      });
      document.querySelectorAll('[data-rm]').forEach(function (b) {
        b.onclick = function () { if (confirm('Remove the report as of ' + dateStr(b.dataset.rm) + '? Consultants will no longer see it.')) saveProduction({ removeAsOf: b.dataset.rm }, true); };
      });
    });
  }
  function reportsList() {
    var reps = (state.data && state.data.reports) || [];
    if (!reps.length) return '';
    return '<div class="pb-reps"><div class="pb-fine" style="margin:0 0 0.3rem">Reports on the board (latest is shown to the team):</div>' +
      reps.slice(0, 8).map(function (r) { return '<div class="pb-rep"><span>' + esc(dateStr(r.asOf)) + ' · ' + r.count + ' consultants</span><button class="btn btn-ghost btn-small" data-rm="' + esc(r.asOf) + '">Remove</button></div>'; }).join('') + '</div>';
  }
  function msgBad(t) { var m = $('pbMsg'); m.className = 'form-msg error'; m.textContent = t; }
  // ── screenshot: Claude reads the table on the server; the coach checks it before publishing ──
  function loadImage(file) {
    return new Promise(function (ok, bad) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { ok(img); }; img.onerror = function () { bad(new Error('That image could not be opened.')); };
      img.src = url;
    });
  }
  // Vercel takes at most 4.5 MB per request: PNG when it fits, otherwise a good JPEG
  function toPart(canvas, budget) {
    var png = canvas.toDataURL('image/png');
    if (png.length < budget) return { media_type: 'image/png', data: png.split(',')[1] };
    var q = 0.92, jpg = canvas.toDataURL('image/jpeg', q);
    while (jpg.length > budget && q > 0.5) { q -= 0.1; jpg = canvas.toDataURL('image/jpeg', q); }
    return { media_type: 'image/jpeg', data: jpg.split(',')[1] };
  }
  // A wide report is split in two so the small numbers stay sharp; the name column is repeated on the second half
  function slices(img) {
    var W = img.naturalWidth, H = img.naturalHeight, out = [], budget = W <= 1600 ? 3800000 : 1900000;
    function cut(pieces, scale) {
      var w = pieces.reduce(function (t, p) { return t + p[1]; }, 0), c = document.createElement('canvas');
      c.width = Math.round(w * scale); c.height = Math.round(H * scale);
      var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high';
      var x = 0; pieces.forEach(function (p) { g.drawImage(img, p[0], 0, p[1], H, x * scale, 0, p[1] * scale, H * scale); x += p[1]; });
      return toPart(c, budget);
    }
    var scale = Math.min(1, 6000 / H);
    if (W <= 1600) return [cut([[0, W]], scale)];
    var nameW = Math.round(W * 0.16), half = Math.round(W * 0.5);
    out.push(cut([[0, Math.min(W, Math.round(W * 0.56))]], scale));
    out.push(cut([[0, nameW], [half, W - half]], scale));
    return out;
  }
  function readScreenshot(file) {
    if (!file) return;
    var m = $('pbMsg'); m.className = 'form-msg success'; m.textContent = 'Reading the screenshot… this takes about half a minute.';
    $('pbPreview').innerHTML = '';
    loadImage(file).then(function (img) {
      return fetch('/api/inventory', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() }, body: JSON.stringify({ type: 'readReport', images: slices(img) }) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 413) throw new Error('The screenshot is too large. Take it a little smaller and try again.');
        if (!r.ok) throw new Error(j.error || 'Could not read the screenshot.');
        return j;
      });
    }).then(function (j) {
      if (!j.rows || !j.rows.length) throw new Error('No consultants found in the screenshot. Make sure the names and both Month To Date and Year To Date are in it.');
      preview(j.rows);
      var note = '<b>Read from the screenshot.</b> Check the figures against the report before you publish.';
      if (j.check) {
        var bad = j.check.filter(function (c) { return !c.ok; });
        note += bad.length
          ? ' <span style="color:var(--red-tx)">These don\'t add up to the report\'s Total row: ' + bad.map(function (c) { return esc(c.label) + ' (rows ' + money(c.rows) + ' vs total ' + money(c.total) + ')'; }).join('; ') + '. Correct the screenshot or paste the table as text.</span>'
          : ' <span style="color:var(--green-tx)">The rows add up to the report\'s Total row (API, PRUcredit and cases).</span>';
      } else note += ' The Total row wasn\'t in the screenshot, so the figures couldn\'t be cross-checked.';
      if (j.unreadable) note += ' <span style="color:var(--red-tx)">' + j.unreadable + ' number' + (j.unreadable === 1 ? ' was' : 's were') + ' unreadable and set to 0.</span>';
      var m2 = $('pbMsg'); m2.className = 'form-msg'; m2.textContent = '';
      $('pbPreview').insertAdjacentHTML('afterbegin', '<div class="pb-note" style="margin-bottom:0.6rem">' + note + '</div>');
    }).catch(function (e) { msgBad(e.message); });
  }
  function preview(text) {
    var rows = Array.isArray(text) ? text : parseProduction(text);
    if (!rows.length) { msgBad('Couldn\'t find any consultants. Copy from the first "FC number - name" line down to the Total row, with all the columns.'); return; }
    $('pbMsg').className = 'form-msg'; $('pbMsg').textContent = '';
    pending = rows.map(function (r) { return Object.assign(r, { subdomain: matchMember(r.name, r.fc) }); });
    var opts = (state.members || []).map(function (m) { return '<option value="' + esc(m.subdomain) + '">' + esc(m.name) + '</option>'; }).join('');
    var team = rows.reduce(function (t, r) { return t + r.ytd.api; }, 0);
    $('pbPreview').innerHTML = '<div class="pb-fine" style="margin:0 0 0.4rem"><b>' + rows.length + ' consultants</b>, team API ' + money(team) + '. Link each line to the person\'s sign-in. Only linked consultants are ranked and shown on the board; lines left as "Not linked" stay off it.</div>' +
      '<div class="pb-prev"><table><tr><th>Report name</th><th class="r">YTD API</th><th class="r">PRUcredit</th><th class="r">Lives / cases</th><th>Linked to</th></tr>' +
      pending.map(function (r, i) {
        return '<tr><td>' + esc(r.fc) + ' – ' + esc(r.name) + '</td><td class="r">' + money(r.ytd.api) + '</td><td class="r">' + money(r.ytd.pc) + '</td><td class="r">' + r.ytd.lives + ' / ' + r.ytd.cases + '</td>' +
          '<td><select data-i="' + i + '"><option value="">Not linked</option>' + opts.replace('value="' + esc(r.subdomain) + '"', 'value="' + esc(r.subdomain) + '" selected') + '</select></td></tr>';
      }).join('') + '</table></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-solid" id="pbPublish">Publish to the board</button></div>';
    $('pbPreview').querySelectorAll('select[data-i]').forEach(function (s) { s.onchange = function () { pending[+s.dataset.i].subdomain = s.value; }; });
    $('pbPreview').querySelector('[data-close]').onclick = closeModal;
    $('pbPublish').onclick = function () {
      var dup = {}, clash = pending.filter(function (r) { if (!r.subdomain) return false; if (dup[r.subdomain]) return true; dup[r.subdomain] = 1; return false; });
      if (clash.length) { msgBad('Two lines are linked to ' + memberName(clash[0].subdomain) + '. Each person can be linked to one line.'); return; }
      this.disabled = true; this.textContent = 'Publishing…';
      saveProduction({ asOf: $('pbAsOf').value, rows: pending }, true);
    };
  }
  function saveProduction(body, closeAfter) {
    return fetch('/api/inventory', {
      method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token() ? { Authorization: 'Bearer ' + token() } : {}),
      body: JSON.stringify(Object.assign({ type: 'production' }, body)),
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); }).then(function (x) {
      if (!x.ok) { if ($('pbMsg')) msgBad(x.j.error || 'Could not save'); else alert(x.j.error || 'Could not save'); var b = $('pbPublish'); if (b) { b.disabled = false; b.textContent = 'Publish to the board'; } return; }
      if (closeAfter) closeModal();
      reload();
    }).catch(function () { if ($('pbMsg')) msgBad('Network error. Please try again.'); });
  }

  // ── modal ──
  function modal(inner, wide) {
    closeModal();
    var o = document.createElement('div');
    o.className = 'modal-overlay open'; o.id = 'pbModal';
    o.innerHTML = '<div class="modal' + (wide ? ' pb-wide' : '') + '">' + inner + '</div>';
    o.addEventListener('click', function (e) { if (e.target === o || e.target.hasAttribute('data-close')) closeModal(); });
    document.body.appendChild(o);
  }
  function closeModal() { var o = $('pbModal'); if (o) o.remove(); }

  var css = '' +
    '#prodSection{margin-bottom:2rem}' +
    '.pb-card{background:#fff;border:1px solid var(--border);border-radius:var(--radius);padding:1.2rem 1.4rem}' +
    '.pb-locked{display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;border-left:4px solid var(--accent)}' +
    '.pb-h{font-family:Lora,serif;font-size:1.15rem;font-weight:600}.pb-sub{font-size:0.8rem;color:var(--muted)}' +
    '.pb-head{display:flex;justify-content:space-between;align-items:flex-end;gap:1rem;flex-wrap:wrap;margin-bottom:0.9rem}.pb-tools{display:flex;gap:0.5rem}' +
    '.pb-me-card{background:linear-gradient(135deg,#1C1A17,#2C2318);color:#fff;border-radius:6px;padding:1.2rem 1.4rem;margin-bottom:1.1rem}' +
    '.pb-me-h{font-family:Lora,serif;font-size:1.05rem;margin-bottom:0.8rem}.pb-me-card .pb-dim{color:rgba(255,255,255,0.45);font-family:"DM Sans",sans-serif;font-size:0.8rem}' +
    '.pb-tiles{display:grid;grid-template-columns:repeat(5,1fr);gap:1px;background:rgba(255,255,255,0.08);border-radius:4px;overflow:hidden}@media(max-width:820px){.pb-tiles{grid-template-columns:repeat(2,1fr)}}' +
    '.pb-tile{background:#211d17;padding:0.8rem 0.9rem}.pb-tl{font-size:0.62rem;letter-spacing:0.1em;text-transform:uppercase;color:rgba(255,255,255,0.45)}' +
    '.pb-tv{font-family:Lora,serif;font-size:1.3rem;color:var(--accent-light);margin:2px 0}.pb-tv small{font-size:0.7rem;color:rgba(255,255,255,0.5);font-family:"DM Sans",sans-serif}' +
    '.pb-ts{font-size:0.7rem;color:rgba(255,255,255,0.6)}.pb-ts b{color:#fff}.pb-me-card .trend.up{color:#86efac}.pb-me-card .trend.down{color:#fca5a5}' +
    '.pb-award{display:flex;flex-wrap:wrap;gap:0.3rem 1rem;align-items:center;margin-top:0.9rem;font-size:0.8rem;color:rgba(255,255,255,0.75)}.pb-award b{color:var(--accent-light)}' +
    '.pb-track{height:5px;background:rgba(0,0,0,0.07);border-radius:3px;margin-top:4px;overflow:hidden}.pb-track>div{height:100%;background:var(--accent);border-radius:3px}' +
    '.pb-track-lg{flex-basis:100%;height:7px;background:rgba(255,255,255,0.1)}' +
    '.pb-spark{display:flex;align-items:center;gap:0.8rem;margin-top:0.7rem;font-size:0.7rem;color:rgba(255,255,255,0.45)}' +
    '.pb-bar{display:flex;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.7rem}.pb-seg{display:inline-flex;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:#fff}' +
    '.pb-seg button{border:none;background:none;padding:6px 12px;font:inherit;font-size:0.74rem;color:var(--muted);cursor:pointer}.pb-seg button.on{background:var(--accent);color:#fff}' +
    '.pb-table th.r{text-align:right}.pb-rank{width:36px;text-align:center;font-weight:600}.pb-name{font-weight:500}.pb-me td{background:#FBF5E8}' +
    '.pb-you{font-size:0.6rem;background:var(--accent);color:#fff;border-radius:8px;padding:1px 6px;margin-left:4px;vertical-align:middle}' +
    '.pb-link{font-size:0.74rem;color:var(--muted)}.pb-dim{color:var(--muted)}.pb-note{font-size:0.8rem;color:var(--mid);background:#fff;border:1px dashed var(--border);padding:0.7rem 1rem;border-radius:var(--radius);margin-bottom:1rem}' +
    '.pb-check{display:flex;gap:0.5rem;align-items:center;font-size:0.76rem;color:var(--mid);margin-top:0.7rem}' +
    '.pb-fine{font-size:0.7rem;color:var(--muted);margin-top:0.6rem}' +
    '.modal.pb-wide{max-width:760px;width:94vw;max-height:90vh;overflow:auto}' +
    '.pb-prev{max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:var(--radius)}.pb-prev table{width:100%;font-size:0.76rem;border-collapse:collapse}' +
    '.pb-prev th,.pb-prev td{padding:5px 8px;border-bottom:1px solid var(--border);text-align:left}.pb-prev .r{text-align:right}.pb-prev select{font:inherit;font-size:0.74rem;padding:2px}' +
    '.pb-reps{margin-top:1rem;border-top:1px solid var(--border);padding-top:0.7rem}.pb-rep{display:flex;justify-content:space-between;align-items:center;font-size:0.78rem;padding:3px 0}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  window.ProductionBoard = { render: render, parse: parseProduction };
  loadMembers();
})();
