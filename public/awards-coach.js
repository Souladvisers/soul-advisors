/* Awards Tracker (Agent Hub → Agent Zone → Awards Tracker)
 *
 * Tracks each consultant against the company awards (Quality Club → Multi-Million
 * Dollar FC) on Net RP and PRUcredit, and builds a game plan: the next award, the
 * cases and activity it takes, the pace they are on, and a plan for next year.
 *
 * Uses the card styles from mdrt-coach.js (mc-*) and the hub's mdrt-* classes,
 * which load on the same page. Data stays in this browser (localStorage).
 */
(function () {
  'use strict';

  // Award targets from the company awards report. Editable on the page, and updated
  // automatically when a pasted report includes the Target section.
  var DEFAULT_TIERS = [
    { k: 'qc', name: 'Quality Club', rp: 78750, pc: 157500 },
    { k: 'qce', name: 'Quality Club Elite', rp: 101000, pc: 202000 },
    { k: 'star', name: 'Star Club', rp: 137750, pc: 275500 },
    { k: 'bronze', name: 'FC Award – Bronze', rp: 191000, pc: 382000 },
    { k: 'silver', name: 'FC Award – Silver', rp: 273000, pc: 546000 },
    { k: 'gold', name: 'FC Award – Gold', rp: 388500, pc: 777000 },
    { k: 'platinum', name: 'FC Award – Platinum', rp: 525000, pc: 1050000 },
    { k: 'summit', name: 'FC Award – Summit', rp: 708750, pc: 1417500 },
    { k: 'apex', name: 'FC Award – Apex', rp: 1058000, pc: 2116000 },
    { k: 'mmdfc', name: 'Multi-Million Dollar FC', rp: 1470000, pc: 2940000 },
  ];
  // How the report names each award (for pasting)
  var REPORT_NAMES = {
    qc: /quality club\s*\*?$/i, qce: /^quality club elite/i, star: /^star club/i,
    bronze: /award\s*-\s*bronze/i, silver: /award\s*-\s*silver/i, gold: /award\s*-\s*gold/i,
    platinum: /award\s*-\s*platinum/i, summit: /award\s*-\s*summit/i, apex: /award\s*-\s*apex/i,
    mmdfc: /multi-million/i,
  };
  var STORE = 'soul_awards_v1';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return 'S$' + Math.round(Math.max(0, n)).toLocaleString('en-SG'); }
  function k(n) { n = Math.max(0, n); return n >= 1e6 ? 'S$' + (n / 1e6).toFixed(2) + 'm' : n >= 1e4 ? 'S$' + Math.round(n / 1000) + 'k' : money(n); }
  function uid() { return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function num(v) { var x = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(x) ? x : 0; }
  function teamMembers() {
    try { /* global CONFIG */ return (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.members) ? CONFIG.members.filter(function (m) { return m && m.name; }) : []; } catch (e) { return []; }
  }

  function load() { try { return JSON.parse(localStorage.getItem(STORE)); } catch (e) { return null; } }
  var y0 = new Date().getFullYear();
  var S = load() || {};
  S.tiers = S.tiers || DEFAULT_TIERS.map(function (t) { return Object.assign({}, t); });
  S.rule = S.rule || 'both';
  S.asOf = S.asOf || today();
  S.start = S.start || y0 + '-01-01';
  S.end = S.end || y0 + '-12-31';
  S.avgCase = S.avgCase || 3000;
  S.closeRate = S.closeRate || 30;
  S.rows = S.rows || [];
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {} }
  var openId = null, showTargets = false;

  function tiers() { return S.tiers.slice().sort(function (a, b) { return a.rp - b.rp; }); }
  function days(a, b) { return (new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5; }
  function weeksLeft() { return Math.max(0, days(S.asOf, S.end) + 1) / 7; }
  function weeksGone() { return Math.max(1, days(S.start, S.asOf) + 1) / 7; }

  // ── the maths for one consultant ──
  function analyse(r) {
    var T = tiers(), rp = r.rp || 0, pc = r.pc || 0;
    var ratio = rp > 0 && pc > 0 ? pc / rp : (T[0].pc / T[0].rp);   // PRUcredit earned per S$1 RP, from their own mix
    var avgCase = r.avgCase || r.autoCase || S.avgCase;
    var list = T.map(function (t, i) {
      var okRp = rp >= t.rp, okPc = pc >= t.pc;
      var done = S.rule === 'both' ? okRp && okPc : okRp || okPc;
      var rpGap = Math.max(0, t.rp - rp), pcGap = Math.max(0, t.pc - pc);
      var viaPc = pcGap / ratio;   // RP that brings enough PRUcredit
      var need = done ? 0 : S.rule === 'both' ? Math.max(rpGap, viaPc) : Math.min(rpGap, viaPc);
      var binding = rpGap === 0 && pcGap === 0 ? '' : (S.rule === 'both' ? (viaPc > rpGap ? 'pc' : 'rp') : (viaPc < rpGap ? 'pc' : 'rp'));
      return { t: t, i: i, done: done, okRp: okRp, okPc: okPc, rpGap: rpGap, pcGap: pcGap, need: need, binding: binding };
    });
    var reached = -1; list.forEach(function (x) { if (x.done) reached = x.i; });
    var next = list[reached + 1] || null, after = list[reached + 2] || null;
    var wl = weeksLeft(), wg = weeksGone();
    var pace = rp / wg;                       // RP a week so far this period
    var projRp = rp + pace * wl, projPc = pc + (pc / wg) * wl;
    var projIdx = -1;
    T.forEach(function (t, i) {
      var ok = S.rule === 'both' ? projRp >= t.rp && projPc >= t.pc : projRp >= t.rp || projPc >= t.pc;
      if (ok) projIdx = i;
    });
    var closeness = next ? next.need / next.t.rp : 0;
    var group = !next ? 'top' : closeness <= 0.1 ? 'reach' : (next.need <= pace * wl * 1.25 ? 'track' : 'push');
    return { T: T, list: list, reached: reached, next: next, after: after, ratio: ratio, avgCase: avgCase, pace: pace, projRp: projRp, projIdx: projIdx, wl: wl, group: group };
  }

  var GROUP = {
    top: { label: 'Top award reached', cls: 'mc-g-tot' },
    reach: { label: 'Within reach', cls: 'mc-g-reach' },
    track: { label: 'On pace', cls: 'mc-g-push' },
    push: { label: 'Needs a push', cls: 'mc-g-build' },
  };

  // ── game plan ──
  function gamePlan(r, a) {
    var pts = [], n = a.next, wl = a.wl, close = (r.closeRate || S.closeRate) / 100;
    var periodEnd = new Date(S.end + 'T00:00:00').toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' });
    if (a.reached >= 0) pts.push('Already qualified for <b>' + esc(a.T[a.reached].name) + '</b>. Bank it: keep persistency up so the Net RP doesn\'t slip from lapses or cancellations.');
    if (!n) { pts.push('Every award reached. Set next year\'s target below and keep the same pace.'); return pts; }
    var cases = Math.ceil(n.need / a.avgCase);
    pts.push('<b>Next: ' + esc(n.t.name) + '.</b> Needs about <b>' + k(n.need) + ' more Net RP</b>' +
      (n.binding === 'pc' ? ' (PRUcredit is the harder one here: ' + k(n.pcGap) + ' short)' : n.pcGap > 0 && S.rule === 'both' ? ' (and ' + k(n.pcGap) + ' PRUcredit)' : '') + '.');
    if (wl > 0) {
      var perWk = n.need / Math.max(wl, 1);
      var appts = cases / close;
      pts.push('That is about <b>' + cases + ' case' + (cases === 1 ? '' : 's') + '</b> at ' + k(a.avgCase) + ' RP each by ' + periodEnd +
        (wl >= 1 ? ': <b>' + (cases / wl).toFixed(1) + ' a week</b>, from about ' + Math.ceil(appts / wl) + ' closing meetings a week at a ' + Math.round(close * 100) + '% close rate.' : ', in the days left.'));
      var ratio = perWk / Math.max(a.pace, 1);
      if (a.pace > 0) pts.push(ratio <= 1
        ? 'On pace: they average ' + k(a.pace) + ' RP a week, which reaches ' + esc(n.t.name) + ' if they keep it up. Protect the diary and keep the pipeline full.'
        : 'They average ' + k(a.pace) + ' RP a week; this needs ' + k(perWk) + ' a week (<b>' + ratio.toFixed(1) + '× the current pace</b>). ' +
          (ratio > 3 ? 'Too big a jump for the time left: aim at the closer award, or plan it for next year.' : 'Raise the case size or the number of meetings, not just one of them.'));
    }
    if (a.group === 'reach') pts.push('Very close. List the pending cases, chase underwriting and first premiums, and check that everything is issued before the cut-off.');
    if (n.binding === 'pc') pts.push('PRUcredit is the binding measure: products that earn more PRUcredit per dollar of RP close the gap faster. Check the PRUcredit weightings before choosing what to propose.');
    if (n.binding === 'rp' && S.rule === 'both') pts.push('Net RP is the binding measure: focus on regular-premium cases. Single premiums are tracked separately (Net SPI) and do not add to Net RP.');
    if (a.projIdx >= 0) pts.push('At the current pace they finish around <b>' + k(a.projRp) + ' RP</b>: ' + esc(a.T[a.projIdx].name) + '.');
    if (a.after) pts.push('Stretch: <b>' + esc(a.after.t.name) + '</b> needs ' + k(a.after.need) + ' RP in total (' + Math.ceil(a.after.need / a.avgCase) + ' cases).');
    return pts;
  }

  function nextYear(r, a) {
    var T = a.T, idx = r.nyIdx != null ? r.nyIdx : Math.min(T.length - 1, Math.max(0, a.reached + 1, a.projIdx + 1));
    var t = T[idx], off = r.weeksOff != null ? r.weeksOff : 4, close = (r.closeRate || S.closeRate) / 100;
    var rpNeed = S.rule === 'both' ? Math.max(t.rp, t.pc / a.ratio) : Math.min(t.rp, t.pc / a.ratio);
    var wk = Math.max(10, 52 - off), cases = rpNeed / a.avgCase;
    return { idx: idx, t: t, rp: rpNeed, perMonth: rpNeed / 12, perWeek: rpNeed / wk, casesWeek: cases / wk, apptsWeek: cases / close / wk, cases: cases };
  }

  // ── paste a report ──
  // Reads the Current Performance figures (Net RP, Net SPI, ES, Net AIPI, PRUcredit)
  // and, if present, the Target section (Net RP and PRUcredit for each award).
  function parseReport(text) {
    var lines = String(text || '').replace(/ /g, ' ').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    // Rejoin rows where the award name and numbers ended up on separate lines
    var rows = [], cur = null;
    var VAL = /^(-|N\.?A\.?|[\d,]+(\.\d+)?)$/i;
    lines.forEach(function (l) {
      var cells = /\t/.test(l) ? l.split(/\t+/).map(function (c) { return c.trim(); }).filter(Boolean) : null, name = '', rest = '';
      if (cells) {
        var last = -1; cells.forEach(function (c, i) { if (!VAL.test(c)) last = i; });
        name = last >= 0 ? cells[last] : ''; rest = cells.slice(last + 1).join(' ');
      } else {
        var m = l.match(/^(.*?[A-Za-z*)])((?:\s+(?:-|N\.?A\.?|[\d,]+(?:\.\d+)?))*)\s*$/i);
        if (m) { name = m[1]; rest = m[2]; } else rest = l;
      }
      if (name) { if (cur) rows.push(cur); cur = { name: name, vals: tokens(rest) }; }
      else if (cur) cur.vals = cur.vals.concat(tokens(rest));
    });
    if (cur) rows.push(cur);
    function tokens(s) { return (s.match(/-(?![\d])|N\.?A\.?|[\d,]+(?:\.\d+)?/gi) || []).map(function (x) { return /^[\d,.]+$/.test(x) ? num(x) : null; }); }
    var out = { current: null, targets: {} }, seen = {};
    rows.forEach(function (row) {
      var key = Object.keys(REPORT_NAMES).find(function (kk) { return REPORT_NAMES[kk].test(row.name.replace(/\s+/g, ' ').replace(/^Financial Consultant Awards?/i, 'Award').trim()); });
      if (!key) return;
      // "Quality Club Elite" also matches nothing else; plain QC regex is anchored
      seen[key] = (seen[key] || 0) + 1;
      var v = row.vals;
      if (seen[key] === 1 && v.length >= 5 && v[0] != null && v[4] != null && !out.current) {
        out.current = { rp: v[0], spi: v[1] || 0, es: v[2] || 0, aipi: v[3] || 0, pc: v[4] };
      } else if (seen[key] === 2 && v.length >= 5 && v[0] != null && v[4] != null && v[1] == null) {
        out.targets[key] = { rp: v[0], pc: v[4] };
      }
    });
    return out;
  }

  // ── render ──
  function render() {
    if (!$('aw-board')) return;
    var rows = S.rows.map(function (r) { return { r: r, a: analyse(r) }; });
    var ord = { reach: 0, track: 1, push: 2, top: 3 };
    rows.sort(function (p, q) { return ord[p.a.group] - ord[q.a.group] || (p.a.next ? p.a.next.need : 0) - (q.a.next ? q.a.next.need : 0); });
    var wl = weeksLeft();
    $('aw-wk').textContent = wl >= 1 ? wl.toFixed(1) + ' weeks to ' + fmtDate(S.end) : wl > 0 ? Math.round(wl * 7) + ' days to ' + fmtDate(S.end) : 'Award period has ended';
    $('aw-targets').innerHTML = targetsTable();
    if (!rows.length) {
      $('aw-kpis').innerHTML = '';
      $('aw-board').innerHTML = '<div class="comm-empty" style="padding:2.5rem 1rem"><div class="comm-empty-icon">🎖️</div><div class="comm-empty-txt">Add a consultant with their Net RP and PRUcredit, or paste their awards report, to see which awards they have and the game plan for the next one.</div></div>';
      return;
    }
    var qualified = rows.filter(function (x) { return x.a.reached >= 0; }).length;
    var reach = rows.filter(function (x) { return x.a.group === 'reach'; }).length;
    var totalRp = rows.reduce(function (t, x) { return t + (x.r.rp || 0); }, 0);
    var lift = rows.reduce(function (t, x) { return t + (x.a.next ? x.a.next.need : 0); }, 0);
    $('aw-kpis').innerHTML = kpi(qualified + ' / ' + rows.length, 'Have an award') + kpi(reach, 'Within 10% of next award') +
      kpi(k(totalRp), 'Team Net RP') + kpi(k(lift), 'Net RP to lift everyone one award');
    $('aw-board').innerHTML = rows.map(function (x) { return card(x.r, x.a); }).join('');
    bind();
  }
  function fmtDate(d) { return new Date(d + 'T00:00:00').toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function kpi(v, l) { return '<div class="mdrt-kpi"><div class="mdrt-kpi-val">' + v + '</div><div class="mdrt-kpi-lbl">' + l + '</div></div>'; }

  function targetsTable() {
    var T = tiers();
    if (!showTargets) return '<div class="mc-fine" style="margin-top:0">' + T.length + ' awards, from ' + esc(T[0].name) + ' (' + k(T[0].rp) + ' RP) to ' + esc(T[T.length - 1].name) + ' (' + k(T[T.length - 1].rp) + ' RP). ' +
      (S.rule === 'both' ? 'An award counts when both Net RP and PRUcredit reach the target.' : 'An award counts when either Net RP or PRUcredit reaches the target.') + '</div>';
    return '<table class="mdrt-bonus-table"><tr><th>Award</th><th class="num">Net RP</th><th class="num">PRUcredit</th></tr>' +
      T.map(function (t) {
        return '<tr><td title="' + esc(t.name) + '">' + esc(shortName(t.name)) + '</td><td class="num"><input class="al-input aw-tin" data-k="' + t.k + '" data-f="rp" value="' + t.rp + '"></td><td class="num"><input class="al-input aw-tin" data-k="' + t.k + '" data-f="pc" value="' + t.pc + '"></td></tr>';
      }).join('') + '</table><div class="mc-fine">Edit if the company changes the targets, or paste a report that includes the Target section. <button class="mc-link" id="aw-reset">Reset to the report\'s targets</button></div>';
  }

  function ladder(a) {
    return '<div class="aw-ladder">' + a.list.map(function (x) {
      var cls = x.done ? 'done' : a.next && x.i === a.next.i ? 'next' : '';
      return '<span class="mc-rung ' + cls + '" title="' + esc(x.t.name) + ': ' + money(x.t.rp) + ' RP, ' + money(x.t.pc) + ' PRUcredit">' + esc(shortName(x.t.name)) + (x.done ? ' ✓' : '') + '</span>';
    }).join('') + '</div>';
  }
  function shortName(n) { return n.replace(/^FC Award\s*[–-]\s*/i, '').replace('Quality Club Elite', 'QC Elite').replace('Quality Club', 'QC').replace('Multi-Million Dollar FC', 'MMD FC'); }

  function bar(label, got, target, cls) {
    var p = target ? Math.min(1, got / target) : 1;
    return '<div class="mdrt-prog-wrap" style="margin:0.45rem 0"><div class="mdrt-prog-hdr"><span>' + label + '</span><span>' + money(got) + ' / ' + money(target) + '</span></div>' +
      '<div class="mdrt-prog-bg" style="height:10px"><div class="mdrt-prog-fill ' + cls + '" style="width:' + (p * 100).toFixed(1) + '%"></div></div></div>';
  }

  function card(r, a) {
    var g = GROUP[a.group], n = a.next, isOpen = openId === r.id;
    return '<div class="mc-card ' + (isOpen ? 'open' : '') + '" data-id="' + r.id + '">' +
      '<div class="mc-card-top"><div class="mc-who"><div class="mc-name">' + (r.name ? esc(r.name) : '<span class="mc-unnamed">Unnamed</span>') + '</div>' +
        '<div class="mc-sub">' + (a.reached >= 0 ? '<span class="mc-badge">' + esc(a.T[a.reached].name) + '</span>' : '<span class="mc-badge none">No award yet</span>') +
        ' <span class="mc-group ' + g.cls + '">' + g.label + '</span></div></div>' +
        '<div class="mc-headline">' + (n ? '<div class="mc-big">' + k(n.need) + '</div><div class="mc-small">Net RP to ' + esc(n.t.name) + '</div>' : '<b>All awards reached</b>') + '</div></div>' +
      (n ? bar('Net RP → ' + esc(n.t.name), r.rp || 0, n.t.rp, 'mdrt-fill-mdrt') + bar('PRUcredit → ' + esc(n.t.name), r.pc || 0, n.t.pc, 'mdrt-fill-cot') : '') +
      ladder(a) +
      '<div class="mc-actions"><button class="mc-link" data-act="toggle">' + (isOpen ? 'Close game plan ▲' : 'Game plan ▼') + '</button><button class="mc-link" data-act="edit">Update figures</button><button class="mc-link mc-del" data-act="del">Remove</button></div>' +
      (isOpen ? detail(r, a) : '') + '</div>';
  }

  function detail(r, a) {
    var ny = nextYear(r, a), cum = [];
    for (var m = 0; m < 12; m++) cum.push(ny.rp * (m + 1) / 12);
    var tableRows = a.list.map(function (x) {
      return '<tr' + (a.next && x.i === a.next.i ? ' class="mdrt-hi"' : '') + '><td>' + esc(x.t.name) + '</td>' +
        '<td class="num">' + (x.rpGap ? money(x.rpGap) : '<span class="mc-ok">✓</span>') + '</td>' +
        '<td class="num">' + (x.pcGap ? money(x.pcGap) : '<span class="mc-ok">✓</span>') + '</td>' +
        '<td class="num">' + (x.done ? '<span class="mc-ok">Qualified</span>' : Math.ceil(x.need / a.avgCase)) + '</td></tr>';
    }).join('');
    return '<div class="mc-detail"><div class="mc-cols">' +
      '<div>' +
        '<div class="mdrt-section-hdr">Game plan</div><ul class="mc-points">' + gamePlan(r, a).map(function (p) { return '<li>' + p + '</li>'; }).join('') + '</ul>' +
        '<div class="mdrt-section-hdr">Every award</div>' +
        '<table class="mdrt-bonus-table"><tr><th>Award</th><th class="num">Net RP short</th><th class="num">PRUcredit short</th><th class="num">Cases</th></tr>' + tableRows + '</table>' +
        '<div class="mc-fine">Cases = Net RP still needed ÷ average case (' + money(a.avgCase) + '). PRUcredit is converted to RP at their own mix: ' + a.ratio.toFixed(2) + ' PRUcredit per S$1 RP.' +
          (r.source === 'production' ? ' From the production report: ' + (r.cases != null ? r.cases + ' cases and ' + r.lives + ' lives this year' : '') + (r.autoCase ? ', average case ' + money(r.autoCase) + ' API (used for case counts unless you set one)' : '') +
            (r.mtd ? '. This month: ' + money(r.mtd.api) + ' API, ' + money(r.mtd.pc) + ' PRUcredit' + (r.mtd.cases != null ? ', ' + r.mtd.cases + ' case' + (r.mtd.cases === 1 ? '' : 's') : '') : '') + '.' : '') +
          (r.spi || r.aipi ? ' Also on the report: Net SPI ' + money(r.spi) + ', Net AIPI ' + money(r.aipi) + (r.es ? ', ES ' + money(r.es) : '') + '.' : '') + '</div>' +
      '</div>' +
      '<div>' +
        (a.next ? '<div class="mdrt-section-hdr">Sprint to ' + fmtDate(S.end) + '</div><div class="mc-sprint">' +
          stat(k(a.next.need), 'Net RP for ' + esc(shortName(a.next.t.name))) +
          stat(Math.ceil(a.next.need / a.avgCase), 'cases') +
          stat(a.wl >= 1 ? (a.next.need / a.avgCase / a.wl).toFixed(1) : '–', 'cases a week') + '</div>' : '') +
        '<div class="mc-inline2">' +
          '<div><label>Average case (Net RP, S$)' + (r.autoCase && !r.avgCase ? ' · their own' : '') + '</label><input class="al-input" type="number" min="100" step="100" data-f="avgCase" value="' + Math.round(a.avgCase) + '"></div>' +
          '<div><label>Close rate (%)</label><input class="al-input" type="number" min="5" max="100" data-f="closeRate" value="' + (r.closeRate || S.closeRate) + '"></div>' +
        '</div>' +
        '<div class="mdrt-section-hdr">Next year: aim for ' + esc(ny.t.name) + '</div>' +
        '<div class="mc-inline2">' +
          '<div><label>Target award</label><select class="al-input" data-f="nyIdx">' + a.T.map(function (t, i) { return '<option value="' + i + '"' + (i === ny.idx ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select></div>' +
          '<div><label>Weeks off</label><input class="al-input" type="number" min="0" max="20" data-f="weeksOff" value="' + (r.weeksOff != null ? r.weeksOff : 4) + '"></div>' +
        '</div>' +
        '<div class="mc-sprint">' + stat(k(ny.perMonth), 'Net RP a month') + stat(ny.casesWeek.toFixed(1), 'cases a week') + stat(Math.ceil(ny.apptsWeek), 'closing meetings a week') + '</div>' +
        '<div class="mc-months">' + cum.map(function (v, m) { return '<div class="mc-month' + ((m + 1) % 3 === 0 ? ' q' : '') + '"><span>' + MONTHS[m] + '</span><b>' + k(v) + '</b></div>'; }).join('') + '</div>' +
        '<div class="mc-fine">Running Net RP to be on pace each month (quarters highlighted). ' + money(ny.rp) + ' Net RP in total, about ' + Math.ceil(ny.cases) + ' cases' +
          (S.rule === 'both' ? ', which also brings ' + money(ny.t.pc) + ' PRUcredit at their current mix.' : '.') + '</div>' +
        '<div class="mc-inline"><label>Matches team member</label><select class="al-input" data-f="member"><option value="">–</option>' +
          teamMembers().map(function (m) { return '<option' + (m.name === r.member ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</select></div>' +
        '<button class="al-btn" data-act="print" style="width:100%;margin-top:0.6rem">Print game plan</button>' +
      '</div></div></div>';
  }
  function stat(v, l) { return '<div class="mc-stat"><div class="v">' + v + '</div><div class="l">' + l + '</div></div>'; }

  // ── events ──
  function bind() {
    document.querySelectorAll('#aw-board .mc-card').forEach(function (el) {
      var id = el.dataset.id, r = S.rows.find(function (x) { return x.id === id; });
      el.querySelectorAll('[data-act]').forEach(function (b) {
        b.addEventListener('click', function () {
          var act = b.dataset.act;
          if (act === 'toggle') { openId = openId === id ? null : id; render(); }
          if (act === 'edit') openEditor(r);
          if (act === 'del' && confirm('Remove ' + (r.name || 'this consultant') + ' from the awards board?')) { S.rows = S.rows.filter(function (x) { return x.id !== id; }); save(); render(); }
          if (act === 'print') printPlan(r);
        });
      });
      el.querySelectorAll('[data-f]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          var f = inp.dataset.f;
          if (f === 'member') { r.member = inp.value; if (inp.value && !r.name) r.name = inp.value; }
          else r[f] = inp.value === '' ? null : +inp.value;
          save(); render();
        });
      });
    });
  }

  function openEditor(r, fromPaste) {
    var isNew = !r || fromPaste;
    r = r || { id: uid(), name: '', rp: 0, pc: 0, spi: 0, es: 0, aipi: 0 };
    var box = $('aw-editor');
    var f = function (id, label, val) { return '<div><label class="al-label">' + label + '</label><input class="al-input" id="awe-' + id + '" value="' + esc(val) + '"' + (id === 'name' ? ' list="aw-names"' : ' inputmode="decimal"') + '></div>'; };
    box.innerHTML = '<div class="mdrt-section-hdr">' + (isNew ? 'Add consultant' : 'Update ' + esc(r.name || 'consultant')) + '</div>' +
      '<div class="mc-edit-grid">' + f('name', 'Name', r.name) + f('rp', 'Net RP (S$)', r.rp || '') + f('pc', 'PRUcredit', r.pc || '') +
        f('spi', 'Net SPI (optional)', r.spi || '') + f('aipi', 'Net AIPI (optional)', r.aipi || '') + f('es', 'ES (optional)', r.es || '') + '</div>' +
      '<datalist id="aw-names">' + teamMembers().map(function (m) { return '<option value="' + esc(m.name) + '">'; }).join('') + '</datalist>' +
      '<div style="display:flex;gap:0.5rem;margin-top:0.7rem"><button class="al-btn" id="awe-save" style="flex:0 0 auto;padding:0.5rem 1.2rem;color:var(--accent);border-color:var(--border-gold-h)">Save</button><button class="al-btn" id="awe-cancel" style="flex:0 0 auto;padding:0.5rem 1.2rem">Cancel</button></div>';
    box.style.display = 'block';
    box.scrollIntoView({ block: 'nearest' });
    $('awe-cancel').onclick = function () { box.style.display = 'none'; };
    $('awe-save').onclick = function () {
      r.name = $('awe-name').value.trim();
      ['rp', 'pc', 'spi', 'aipi', 'es'].forEach(function (x) { r[x] = num($('awe-' + x).value); });
      if (!r.rp && !r.pc) { alert('Enter at least the Net RP or PRUcredit.'); return; }
      // Same name already on the board: update that card instead of adding a second one
      var same = r.name && S.rows.find(function (x) { return x.id !== r.id && x.name.toLowerCase() === r.name.toLowerCase(); });
      if (same) { Object.assign(same, { rp: r.rp, pc: r.pc, spi: r.spi, aipi: r.aipi, es: r.es }); r = same; }
      else if (!S.rows.some(function (x) { return x.id === r.id; })) S.rows.push(r);
      save(); box.style.display = 'none'; openId = r.id; render();
    };
  }

  // ── team production report (FC number - name, Month To Date and Year To Date:
  //    API, SPI, ES, Adjustment, AIPI, PRUcredit$, Lives/Cases) ──
  function parseProduction(text) {
    var out = [];
    String(text || '').replace(/ /g, ' ').split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^\s*"?(\d{3,})\s*-\s*([^\t\d"]+?)\s*(?:\t|"?,|\s{2,}|\s(?=-?[\d,]+\.\d{2}))(.*)$/);
      if (!m) return;
      var toks = [], re = /\[\s*(\d+)\s*\]\s*\/\s*\[\s*(\d+)\s*\]|-?[\d,]+\.\d+|-?\d[\d,]*/g, t;
      while ((t = re.exec(m[3]))) toks.push(t[1] != null ? { lives: +t[1], cases: +t[2] } : num(t[0]));
      var nums = toks.filter(function (x) { return typeof x === 'number'; }), lc = toks.filter(function (x) { return typeof x !== 'number'; });
      if (nums.length < 12) return;
      function block(o, l) { return { api: nums[o], spi: nums[o + 1], es: nums[o + 2], adj: nums[o + 3], aipi: nums[o + 4], pc: nums[o + 5], lives: l ? l.lives : null, cases: l ? l.cases : null }; }
      // Lives/Cases split into two plain numbers (e.g. from a CSV export): 8 numbers a block
      var per = lc.length ? 6 : nums.length >= 16 ? 8 : 6;
      var mtd = block(0, lc[0]), ytd = block(per, lc[1]);
      if (!lc.length && per === 8) { mtd.lives = nums[6]; mtd.cases = nums[7]; ytd.lives = nums[14]; ytd.cases = nums[15]; }
      out.push({ fc: m[1], name: m[2].trim(), mtd: mtd, ytd: ytd });
    });
    return out;
  }

  // An export saved as .csv, or as .xls/.html (most portals save an HTML table), as tab-separated lines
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

  function importProduction(rows) {
    var added = 0, updated = 0;
    rows.forEach(function (p) {
      var y = p.ytd, lname = p.name.toLowerCase();
      var r = S.rows.find(function (x) { return x.fc && x.fc === p.fc; }) ||
        S.rows.find(function (x) { var n = (x.name || '').toLowerCase(); return n && (n === lname || n.indexOf(lname) === 0 || lname.indexOf(n) === 0); });
      if (!r) { r = { id: uid(), name: p.name }; S.rows.push(r); added++; } else updated++;
      Object.assign(r, { fc: p.fc, rp: y.api, pc: y.pc, spi: y.spi, es: y.es, aipi: y.aipi, cases: y.cases, lives: y.lives, mtd: p.mtd, source: 'production' });
      r.autoCase = y.cases >= 3 && y.api > 0 ? Math.round(y.api / y.cases) : null;
    });
    return { added: added, updated: updated };
  }

  function readFile(file) {
    var msg = $('aw-msg');
    if (/\.xlsx$/i.test(file.name)) { msg.textContent = 'This is an .xlsx file, which can\'t be read here. Open it and copy the table into the box above, or save it as CSV and upload that.'; msg.className = 'mc-msg bad'; return; }
    var fr = new FileReader();
    fr.onload = function () { $('aw-paste').value = fileToText(file.name, String(fr.result)); importPaste(); };
    fr.readAsText(file);
  }

  function importPaste() {
    var text = $('aw-paste').value, msg = $('aw-msg');
    var prod = parseProduction(text);
    if (prod.length) {
      var res0 = importProduction(prod);
      var team = prod.reduce(function (t, p) { return t + p.ytd.api; }, 0);
      $('aw-paste').value = '';
      msg.textContent = 'Production report read: ' + prod.length + ' consultant' + (prod.length === 1 ? '' : 's') + ' (' + res0.added + ' added, ' + res0.updated + ' updated), team API ' + money(team) +
        '. Year-to-date API is used as Net RP; the awards report\'s Net RP can be a little lower after lapses and adjustments.';
      msg.className = 'mc-msg ok';
      save(); render(); return;
    }
    var res = parseReport(text);
    var tKeys = Object.keys(res.targets);
    if (!res.current && !tKeys.length) { msg.textContent = 'Couldn\'t read that. Paste the team production report (FC number - name, API, SPI … PRUcredit$, Lives/Cases) or a consultant\'s awards table (Awards, Net RP … PRUcredit $).'; msg.className = 'mc-msg bad'; return; }
    var notes = [];
    if (tKeys.length) {
      var changed = 0;
      S.tiers.forEach(function (t) { var n = res.targets[t.k]; if (n && (n.rp !== t.rp || n.pc !== t.pc)) { t.rp = n.rp; t.pc = n.pc; changed++; } });
      notes.push(changed ? changed + ' award target' + (changed === 1 ? '' : 's') + ' updated from the report.' : 'Targets match the report.');
    }
    $('aw-paste').value = '';
    msg.textContent = (res.current ? 'Figures read: Net RP ' + money(res.current.rp) + ', PRUcredit ' + money(res.current.pc) + '. Add the name and save. ' : '') + notes.join(' ');
    msg.className = 'mc-msg ok';
    save(); render();
    if (res.current) openEditor(Object.assign({ id: uid(), name: '' }, res.current), true);
  }

  function printPlan(r) {
    var a = analyse(r), ny = nextYear(r, a);
    var w = window.open('', '_blank');
    if (!w) { alert('Allow pop-ups to print the game plan.'); return; }
    w.document.write('<!DOCTYPE html><html><head><title>Awards game plan: ' + esc(r.name || 'consultant') + '</title><style>' +
      'body{font-family:Georgia,serif;color:#1c1a17;margin:28px 36px;font-size:12px}h1{font-size:20px;margin:0}h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#8A6E3A;border-bottom:1px solid #e5dccb;padding-bottom:3px;margin:18px 0 6px}' +
      'table{border-collapse:collapse;width:100%}td,th{padding:4px 6px;border-bottom:1px solid #eee;text-align:right}th:first-child,td:first-child{text-align:left}th{font-size:10px;color:#8A8278;text-transform:uppercase}li{margin:4px 0}.m{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}.m div{border:1px solid #e5dccb;padding:4px;text-align:center}.sub{color:#8A8278}</style></head><body>' +
      '<h1>' + esc(r.name || 'Consultant') + ': awards game plan</h1><div class="sub">SOUL Advisors · figures as of ' + esc(fmtDate(S.asOf)) + ' · Net RP ' + money(r.rp) + ' · PRUcredit ' + money(r.pc) + '</div>' +
      '<h2>Game plan</h2><ul>' + gamePlan(r, a).map(function (p) { return '<li>' + p + '</li>'; }).join('') + '</ul>' +
      '<h2>Every award</h2><table><tr><th>Award</th><th>Net RP short</th><th>PRUcredit short</th><th>Cases</th></tr>' +
      a.list.map(function (x) { return '<tr><td>' + esc(x.t.name) + '</td><td>' + (x.rpGap ? money(x.rpGap) : '✓') + '</td><td>' + (x.pcGap ? money(x.pcGap) : '✓') + '</td><td>' + (x.done ? 'Qualified' : Math.ceil(x.need / a.avgCase)) + '</td></tr>'; }).join('') + '</table>' +
      '<h2>Next year: ' + esc(ny.t.name) + '</h2><p>' + money(ny.rp) + ' Net RP: ' + money(ny.perMonth) + ' a month, ' + ny.casesWeek.toFixed(1) + ' cases and ' + Math.ceil(ny.apptsWeek) + ' closing meetings a week.</p>' +
      '<div class="m">' + MONTHS.map(function (mo, i) { return '<div>' + mo + '<br><b>' + k(ny.rp * (i + 1) / 12) + '</b></div>'; }).join('') + '</div>' +
      '<h2>Commitments</h2><p>Cases to close before the cut-off: ________ &nbsp; Next check-in: ________ &nbsp; Support needed: ______________________</p>' +
      '<p class="sub" style="margin-top:24px">Award targets from the company awards report. Planning estimates; the company\'s own report is final.</p></body></html>');
    w.document.close(); w.focus(); setTimeout(function () { w.print(); }, 300);
  }

  // ── build ──
  function mount() {
    var host = $('aw-root'); if (!host || host.dataset.built) return;
    host.dataset.built = '1';
    host.innerHTML =
      '<div class="mc-top">' +
        '<div class="mc-import">' +
          '<div class="al-label">Paste or upload a report</div>' +
          '<textarea class="al-input" id="aw-paste" rows="5" style="font-family:ui-monospace,Menlo,monospace;font-size:0.74rem;resize:vertical" placeholder="Team production report: select the whole table (FC number - name, Month To Date, Year To Date), copy and paste it here. Fills in the whole team.\n\nOr one consultant\'s awards report (Current Performance, and Target to update the targets)."></textarea>' +
          '<div class="mc-import-row"><button class="al-btn" id="aw-import" style="flex:0 0 auto;padding:0.5rem 1.2rem;color:var(--accent);border-color:var(--border-gold-h)">Read report</button>' +
            '<label class="al-btn" style="flex:0 0 auto;padding:0.5rem 1rem;cursor:pointer;text-align:center">Upload file<input type="file" id="aw-file" accept=".csv,.txt,.xls,.htm,.html,.xlsx" style="display:none"></label>' +
            '<button class="al-btn" id="aw-add" style="flex:0 0 auto;padding:0.5rem 1rem">+ Add by hand</button></div>' +
          '<div class="mc-msg" id="aw-msg"></div>' +
          '<div class="mc-import-row" style="margin-top:0.6rem">' +
            '<div><label class="al-label">Figures as of</label><input class="al-input" type="date" id="aw-asof" value="' + S.asOf + '"></div>' +
            '<div><label class="al-label">Period starts</label><input class="al-input" type="date" id="aw-start" value="' + S.start + '"></div>' +
            '<div><label class="al-label">Period ends</label><input class="al-input" type="date" id="aw-end" value="' + S.end + '"></div>' +
          '</div>' +
          '<div class="mc-import-row">' +
            '<div><label class="al-label">Average case (Net RP, S$)</label><input class="al-input" type="number" min="100" step="100" id="aw-case" value="' + S.avgCase + '"></div>' +
            '<div><label class="al-label">Close rate (%)</label><input class="al-input" type="number" min="5" max="100" id="aw-close" value="' + S.closeRate + '"></div>' +
          '</div>' +
          '<div class="mc-fine">Files are read in this browser and saved here only; nothing is sent to the server. CSV, or the .xls/.html a portal exports. For .xlsx, copy and paste the table.</div>' +
        '</div>' +
        '<div class="mc-reqbox"><div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem"><div class="al-label" style="margin:0">Award targets</div><button class="mc-link" id="aw-tt">Show / edit</button></div>' +
          '<div style="margin:0.6rem 0"><label class="al-label">An award counts when</label><select class="al-input" id="aw-rule"><option value="both"' + (S.rule === 'both' ? ' selected' : '') + '>Both Net RP and PRUcredit reach it</option><option value="either"' + (S.rule === 'either' ? ' selected' : '') + '>Either one reaches it</option></select></div>' +
          '<div id="aw-targets"></div></div>' +
      '</div>' +
      '<div class="mc-editor" id="aw-editor" style="display:none"></div>' +
      '<div class="mc-bar"><div class="mdrt-section-hdr" style="margin:0;border:none">Awards board</div><span class="mc-wk" id="aw-wk"></span><button class="mc-link mc-clear" id="aw-clear">Clear board</button></div>' +
      '<div class="mdrt-kpis mc-kpis" id="aw-kpis"></div><div id="aw-board"></div>';
    $('aw-import').onclick = importPaste;
    $('aw-add').onclick = function () { openEditor(null); };
    $('aw-file').onchange = function () { if (this.files[0]) readFile(this.files[0]); this.value = ''; };
    $('aw-tt').onclick = function () { showTargets = !showTargets; render(); };
    $('aw-rule').onchange = function () { S.rule = this.value; save(); render(); };
    $('aw-asof').onchange = function () { S.asOf = this.value || today(); save(); render(); };
    $('aw-start').onchange = function () { S.start = this.value || S.start; save(); render(); };
    $('aw-end').onchange = function () { S.end = this.value || S.end; save(); render(); };
    $('aw-case').onchange = function () { S.avgCase = Math.max(100, num(this.value) || 3000); save(); render(); };
    $('aw-close').onchange = function () { S.closeRate = Math.min(100, Math.max(5, num(this.value) || 30)); save(); render(); };
    $('aw-clear').onclick = function () { if (S.rows.length && confirm('Clear every consultant from the awards board? This only affects this browser.')) { S.rows = []; save(); render(); } };
    $('aw-targets').addEventListener('change', function (e) {
      var t = e.target; if (!t.classList.contains('aw-tin')) return;
      var tier = S.tiers.find(function (x) { return x.k === t.dataset.k; }); if (tier) { tier[t.dataset.f] = num(t.value); save(); render(); }
    });
    $('aw-targets').addEventListener('click', function (e) {
      if (e.target.id === 'aw-reset' && confirm('Put the award targets back to the ones from the report?')) { S.tiers = DEFAULT_TIERS.map(function (t) { return Object.assign({}, t); }); save(); render(); }
    });
    render();
  }

  var st = document.createElement('style');
  st.textContent = '.aw-ladder{display:flex;gap:0.3rem;flex-wrap:wrap;font-size:0.64rem;margin-top:0.3rem}.aw-tin{width:100%;min-width:72px;max-width:110px;padding:0.25rem 0.45rem;font-size:0.74rem;text-align:right;margin-left:auto}';
  document.head.appendChild(st);

  window.AwardsCoach = { parseReport: parseReport, analyse: analyse, state: function () { return S; }, mount: mount, render: render };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
