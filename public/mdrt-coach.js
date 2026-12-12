/* MDRT Team Coaching board (Agent Hub → MDRT Tracker → Team Coaching)
 *
 * Reads the company's MDRT report (qualifier status, next nearest tier and the
 * commission / premium / income shortfall % to that tier), works out each
 * consultant's actual figures, and plans the climb MDRT → COT → TOT.
 *
 * The report stays in this browser (localStorage). Nothing is sent to the server.
 */
(function () {
  'use strict';

  // ── Official MDRT Singapore requirements (SGD), from MDRT's "Membership Information" ──
  // Key = production year (business paid 1 Jan – 31 Dec). Membership is the following year.
  // COT = 3× MDRT, TOT = 6× MDRT on every method. Half must be risk-protection.
  // Methods cannot be combined. Source: MDRT 2027 membership document (dated 15 Oct 2026).
  var REQ = {
    2025: { member: 2026, comm: [72400, 217200, 434400], prem: [217200, 651600, 1303200], income: [125400, 376200, 752400], official: true },
    2026: { member: 2027, comm: [75800, 227400, 454800], prem: [227400, 682200, 1364400], income: [131300, 393900, 787800], official: true },
  };
  var TIERS = ['MDRT', 'COT', 'TOT'];
  var METHODS = [
    { k: 'comm', label: 'Commission', short: 'Comm' },
    { k: 'prem', label: 'Premium', short: 'Prem' },
    { k: 'income', label: 'Income', short: 'Income' },
  ];
  var STORE = 'soul_mdrt_team_v1';

  function req(year) {
    if (REQ[year]) return Object.assign({ year: year, estimate: false }, REQ[year]);
    // Not yet published: carry the latest official figures forward and say so
    var latest = Math.max.apply(null, Object.keys(REQ).map(Number));
    return Object.assign({ year: year, estimate: true }, REQ[latest], { member: year + 1 });
  }
  window.MDRT_REQ = REQ;   // the personal calculator reads the same figures

  // ── state ──
  var S = load() || { year: new Date().getFullYear(), asOf: today(), rows: [], defaultCase: 6000 };
  var openId = null;

  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function load() { try { return JSON.parse(localStorage.getItem(STORE)); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {} }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return 'S$' + Math.round(Math.max(0, n)).toLocaleString('en-SG'); }
  function kMoney(n) { n = Math.max(0, n); return n >= 1e6 ? 'S$' + (n / 1e6).toFixed(2) + 'm' : n >= 1e4 ? 'S$' + Math.round(n / 1000) + 'k' : money(n); }
  function pct(x, d) { return (x * 100).toFixed(d == null ? 0 : d) + '%'; }
  function teamMembers() {
    try { /* global CONFIG */ return (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.members) ? CONFIG.members.filter(function (m) { return m && m.name; }) : []; } catch (e) { return []; }
  }
  function uid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  // ── parse the company report (pasted from email, Excel or the portal) ──
  // A row: [name] <YES - MDRT FYP | Not Yet> <next tier> <comm %> <prem %> <income %>
  function parseReport(text) {
    var flat = String(text || '').replace(/ /g, ' ').replace(/\s+/g, ' ');
    var re = /(YES\s*[-–:]?\s*(MDRT|COT|TOT)(?:\s*(?:FYP|FYC|FYI|PREM\w*|COMM\w*|INCOME|INC))?|NOT\s*YET|NO)\s+(MDRT|COT|TOT|-|–|NA|N\/A|NIL)\s+([\d.]+)\s*%?\s+([\d.]+)\s*%?\s+([\d.]+)\s*%?/gi;
    var out = [], m, last = 0;
    while ((m = re.exec(flat))) {
      var before = flat.slice(last, m.index).trim();
      last = re.lastIndex;
      // Drop the header and stray numbering from whatever sits before the status
      if (/SHORTFALL|NEAREST|QLFR/i.test(before)) before = before.replace(/^.*\(%\)\s*/i, '').replace(/^.*INCOME SHORTFALL.*?\)/i, '').trim();
      before = before.replace(/^\d+[.)]?\s+/, '').trim();
      var achieved = m[2] ? m[2].toUpperCase() : null;
      var nextT = /^(MDRT|COT|TOT)$/i.test(m[3]) ? m[3].toUpperCase() : null;
      var basis = (m[1].match(/FYP|FYC|FYI|PREM|COMM|INCOME|INC/i) || [''])[0].toUpperCase();
      out.push({
        id: uid(), name: before.length > 1 && before.length < 60 && !/%/.test(before) ? before : '',
        achieved: achieved, basis: basis, nextTier: nextT || (achieved ? TIERS[Math.min(2, TIERS.indexOf(achieved) + 1)] : 'MDRT'),
        short: { comm: +m[4], prem: +m[5], income: +m[6] }, avgCase: null, member: '',
      });
    }
    return out;
  }

  // ── derive each consultant's numbers ──
  function analyse(r) {
    var R = req(S.year), ti = TIERS.indexOf(r.nextTier);
    if (ti < 0) ti = 0;
    // achieved on each method = target of the tier the report measured against × (1 − shortfall)
    var ach = {};
    METHODS.forEach(function (M) { ach[M.k] = R[M.k][ti] * Math.max(0, 1 - (r.short[M.k] || 0) / 100); });
    // How much commission (and income) each S$1 of new premium brings, from their own mix.
    // Falls back to MDRT's own ratio when there is no production yet.
    var dflt = R.comm[0] / R.prem[0];
    var ratio = ach.prem > 1000 && ach.comm > 100 ? ach.comm / ach.prem : dflt;
    ratio = Math.min(1.2, Math.max(0.05, ratio));
    var tiers = TIERS.map(function (T, i) {
      var gaps = {}, premEq = {}, done = false;
      METHODS.forEach(function (M) {
        gaps[M.k] = Math.max(0, R[M.k][i] - ach[M.k]);
        if (gaps[M.k] === 0) done = true;
        // new premium that would close this gap on this method
        premEq[M.k] = M.k === 'prem' ? gaps.prem : gaps[M.k] / ratio;
      });
      var best = METHODS.slice().sort(function (a, b) { return premEq[a.k] - premEq[b.k] || (b.k === 'prem') - (a.k === 'prem'); })[0].k;
      return { tier: T, idx: i, done: done, gaps: gaps, premEq: premEq, best: best, need: done ? 0 : premEq[best] };
    });
    var reached = -1; tiers.forEach(function (t) { if (t.done) reached = t.idx; });
    if (r.achieved) reached = Math.max(reached, TIERS.indexOf(r.achieved));
    var next = tiers[Math.min(2, reached + 1)];
    var topDone = reached === 2;
    // closeness to the next tier on its best route
    var bestShort = topDone ? 0 : next.gaps[next.best] / R[next.best][next.idx];
    var group = topDone ? 'tot' : bestShort <= 0.15 ? 'reach' : bestShort <= 0.4 ? 'push' : 'build';
    var avgCase = r.avgCase || S.defaultCase;
    return { R: R, ach: ach, ratio: ratio, tiers: tiers, reached: reached, next: next, topDone: topDone, bestShort: bestShort, group: group, avgCase: avgCase };
  }

  function weeksLeft() {
    var asOf = new Date(S.asOf + 'T00:00:00'), end = new Date(S.year, 11, 31);
    return Math.max(0, (end - asOf) / 864e5 + 1) / 7;
  }

  var GROUP = {
    tot: { label: 'TOT reached', cls: 'mc-g-tot' },
    reach: { label: 'Within reach', cls: 'mc-g-reach' },
    push: { label: 'Push', cls: 'mc-g-push' },
    build: { label: 'Build for next year', cls: 'mc-g-build' },
  };
  var MLABEL = { comm: 'commission', prem: 'premium', income: 'income' };

  // ── coaching talking points ──
  function talkingPoints(r, a) {
    var pts = [], wk = weeksLeft(), R = a.R, n = a.next;
    if (a.reached >= 0) pts.push('Already <b>' + TIERS[a.reached] + '</b>' + (r.basis ? ' (on ' + basisLabel(r.basis) + ')' : '') + ' for ' + S.year + '. Make sure the MDRT application goes in by <b>15 March ' + R.member + '</b>.');
    if (a.topDone) { pts.push('TOT reached. Focus on persistency and on repeating it next year.'); return pts; }
    var cases = n.need / a.avgCase;
    var route = MLABEL[n.best];
    pts.push('<b>' + n.tier + '</b> is next. Closest route is <b>' + route + '</b>: ' + kMoney(n.gaps[n.best]) + ' more ' + route +
      (n.best !== 'prem' ? ', about ' + kMoney(n.need) + ' of new premium at their usual mix' : '') + '.');
    if (wk > 0 && n.need > 0) {
      pts.push('Before 31 Dec that is about <b>' + Math.ceil(cases) + ' case' + (Math.ceil(cases) === 1 ? '' : 's') + '</b> of ' + kMoney(a.avgCase) +
        (wk >= 1 ? ' (' + (cases / wk).toFixed(1) + ' a week for ' + wk.toFixed(1) + ' weeks)' : ' in the days left') +
        '. Only business <b>paid by 31 Dec</b> counts: chase pending cases, outstanding requirements and first premiums now.');
    }
    if (a.group === 'build') pts.push('A big gap for the weeks left. Bank what is in the pipeline, then set the ' + (S.year + 1) + ' plan below so January starts on pace.');
    if (a.group === 'reach') pts.push('Very close. Agree the exact cases and dates in this conversation and check in twice a week.');
    pts.push('At least half must be <b>risk-protection</b>: ' + money(R.comm[0] / 2) + ' commission or ' + money(R.prem[0] / 2) + ' premium. Check their mix before relying on savings or investment cases.');
    var after = a.tiers[n.idx + 1];
    if (after) pts.push('After ' + n.tier + ', <b>' + after.tier + '</b> needs about ' + kMoney(after.need) + ' of new premium in total on its best route (' + MLABEL[after.best] + ').');
    return pts;
  }
  function basisLabel(b) { return { FYP: 'first-year premium', FYC: 'first-year commission', FYI: 'income', PREM: 'premium', COMM: 'commission', INCOME: 'income', INC: 'income' }[b] || b; }

  // ── next-year plan ──
  function nextYearPlan(r, a, tierIdx, weeksOff) {
    var y = S.year + 1, R = req(y), avg = a.avgCase;
    var routes = METHODS.map(function (M) {
      var target = R[M.k][tierIdx];
      var prem = M.k === 'prem' ? target : target / a.ratio;
      return { k: M.k, target: target, prem: prem };
    });
    var best = routes.slice().sort(function (p, q) { return p.prem - q.prem || (q.k === 'prem') - (p.k === 'prem'); })[0];
    var workWeeks = Math.max(10, 52 - weeksOff);
    var perMonth = best.prem / 12;
    var months = [];
    for (var m = 0; m < 12; m++) months.push({ m: m, cum: best.prem * (m + 1) / 12 });
    return { y: y, R: R, routes: routes, best: best, perWeek: best.prem / workWeeks, perMonth: perMonth, casesYear: best.prem / avg, casesWeek: best.prem / avg / workWeeks, months: months };
  }

  // ── render ──
  function render() {
    if (!$('mc-board')) return;
    var R = req(S.year);
    var rows = S.rows.map(function (r) { return { r: r, a: analyse(r) }; });
    var order = { reach: 0, push: 1, build: 2, tot: 3 };
    rows.sort(function (p, q) { return order[p.a.group] - order[q.a.group] || p.a.bestShort - q.a.bestShort; });

    var counts = { MDRT: 0, COT: 0, TOT: 0 };
    rows.forEach(function (x) { if (x.a.reached >= 0) counts[TIERS[x.a.reached]]++; });
    var reach = rows.filter(function (x) { return x.a.group === 'reach'; }).length;
    var teamNeed = rows.reduce(function (t, x) { return t + (x.a.topDone ? 0 : x.a.next.need); }, 0);
    var wk = weeksLeft();

    $('mc-req').innerHTML = reqTable(R);
    $('mc-wk').textContent = wk >= 1 ? wk.toFixed(1) + ' weeks to 31 Dec ' + S.year : wk > 0 ? Math.round(wk * 7) + ' days to 31 Dec ' + S.year : 'Production year ' + S.year + ' has ended';

    if (!rows.length) {
      $('mc-board').innerHTML = '<div class="comm-empty" style="padding:2.5rem 1rem"><div class="comm-empty-icon">🏆</div><div class="comm-empty-txt">Paste the company MDRT report above to see where each consultant stands and what it takes to reach the next tier.</div></div>';
      $('mc-kpis').innerHTML = '';
      return;
    }
    $('mc-kpis').innerHTML =
      kpi(counts.MDRT + counts.COT + counts.TOT + ' / ' + rows.length, 'Qualified (any tier)') +
      kpi(counts.COT + counts.TOT, 'COT or TOT') +
      kpi(reach, 'Within 15% of next tier') +
      kpi(kMoney(teamNeed), 'New premium to lift everyone one tier');

    var memberOpts = teamMembers().map(function (m) { return m.name; });
    $('mc-board').innerHTML = rows.map(function (x) { return card(x.r, x.a, memberOpts); }).join('');
    bindBoard();
  }

  function kpi(v, l) { return '<div class="mdrt-kpi"><div class="mdrt-kpi-val">' + v + '</div><div class="mdrt-kpi-lbl">' + l + '</div></div>'; }

  function reqTable(R) {
    var h = '<table class="mdrt-bonus-table mc-req-t"><tr><th>' + S.year + ' production → ' + R.member + ' membership</th>' + TIERS.map(function (t) { return '<th class="num">' + t + '</th>'; }).join('') + '</tr>';
    METHODS.forEach(function (M) { h += '<tr><td>' + M.label + '</td>' + R[M.k].map(function (v) { return '<td class="num">' + money(v) + '</td>'; }).join('') + '</tr>'; });
    return h + '</table><div class="mc-fine">' + (R.estimate
      ? 'MDRT has not published the ' + R.member + ' figures yet (usually in October). These are the latest official figures, as an estimate.'
      : 'Official MDRT Singapore figures. COT = 3× and TOT = 6× MDRT. Qualify on one method only; at least half must be risk-protection.') + '</div>';
  }

  function ladder(a) {
    return '<div class="mc-ladder">' + a.tiers.map(function (t) {
      var done = t.idx <= a.reached;
      return '<span class="mc-rung ' + (done ? 'done' : t.idx === a.next.idx && !a.topDone ? 'next' : '') + '">' + t.tier + (done ? ' ✓' : ' · ' + kMoney(t.need)) + '</span>';
    }).join('<span class="mc-arrow">→</span>') + '</div>';
  }

  function card(r, a, memberOpts) {
    var g = GROUP[a.group], n = a.next, R = a.R;
    var best = n.best, target = R[best][n.idx], got = a.ach[best];
    var progress = a.topDone ? 1 : Math.min(1, got / target);
    var nameField = r.name ? esc(r.name) : '<span class="mc-unnamed">Unnamed</span>';
    var isOpen = openId === r.id;
    return '<div class="mc-card ' + (isOpen ? 'open' : '') + '" data-id="' + r.id + '">' +
      '<div class="mc-card-top">' +
        '<div class="mc-who"><div class="mc-name">' + nameField + '</div>' +
          '<div class="mc-sub">' + (a.reached >= 0 ? '<span class="mc-badge">' + TIERS[a.reached] + (r.basis ? ' · ' + esc(r.basis) : '') + '</span>' : '<span class="mc-badge none">Not yet qualified</span>') +
          ' <span class="mc-group ' + g.cls + '">' + g.label + '</span></div></div>' +
        '<div class="mc-headline">' + (a.topDone ? '<b>TOT</b> reached' :
          '<div class="mc-big">' + kMoney(n.gaps[best]) + '</div><div class="mc-small">' + MLABEL[best] + ' to ' + n.tier + '</div>') + '</div>' +
      '</div>' +
      '<div class="mdrt-prog-wrap" style="margin:0.7rem 0 0.5rem"><div class="mdrt-prog-hdr"><span>' + (a.topDone ? 'TOT' : n.tier + ' on ' + MLABEL[best]) + '</span><span>' + money(got) + ' / ' + money(target) + '</span></div>' +
        '<div class="mdrt-prog-bg" style="height:14px"><div class="mdrt-prog-fill mdrt-fill-' + (a.topDone ? 'tot' : n.tier.toLowerCase()) + '" style="width:' + (progress * 100).toFixed(1) + '%"></div></div></div>' +
      ladder(a) +
      '<div class="mc-actions"><button class="mc-link" data-act="toggle">' + (isOpen ? 'Close plan ▲' : 'Coaching plan ▼') + '</button>' +
        '<button class="mc-link" data-act="edit">Edit</button><button class="mc-link mc-del" data-act="del">Remove</button></div>' +
      (isOpen ? detail(r, a, memberOpts) : '') +
      '</div>';
  }

  function detail(r, a, memberOpts) {
    var R = a.R, wk = weeksLeft();
    var rows = METHODS.map(function (M) {
      var t = a.tiers[a.topDone ? 2 : a.next.idx];
      return '<tr' + (M.k === t.best ? ' class="mdrt-hi"' : '') + '><td>' + M.label + (M.k === t.best ? ' ★' : '') + '</td><td class="num">' + money(a.ach[M.k]) + '</td>' +
        a.tiers.map(function (tt) { return '<td class="num">' + (tt.gaps[M.k] === 0 ? '<span class="mc-ok">✓</span>' : money(tt.gaps[M.k])) + '</td>'; }).join('') + '</tr>';
    }).join('');
    var tierSel = a.topDone ? 2 : Math.min(2, Math.max(0, a.reached + 1));
    var nyTier = r.nyTier != null ? r.nyTier : tierSel;
    var plan = nextYearPlan(r, a, nyTier, r.weeksOff != null ? r.weeksOff : 4);
    var n = a.next, sprintCases = n.need / a.avgCase;
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return '<div class="mc-detail">' +
      '<div class="mc-cols">' +
        '<div>' +
          '<div class="mdrt-section-hdr">Where they stand (' + S.year + ' production)</div>' +
          '<table class="mdrt-bonus-table"><tr><th>Method</th><th class="num">So far</th>' + TIERS.map(function (t) { return '<th class="num">To ' + t + '</th>'; }).join('') + '</tr>' + rows + '</table>' +
          '<div class="mc-fine">Worked out from the report: tier requirement × (1 − shortfall %). ★ marks the closest route to the next tier, measured in new premium at this consultant\'s own commission-to-premium mix (' + pct(a.ratio, 1) + ').</div>' +
          '<div class="mdrt-section-hdr">Talking points</div><ul class="mc-points">' + talkingPoints(r, a).map(function (p) { return '<li>' + p + '</li>'; }).join('') + '</ul>' +
        '</div>' +
        '<div>' +
          (a.topDone ? '' :
          '<div class="mdrt-section-hdr">Sprint to 31 Dec ' + S.year + '</div>' +
          '<div class="mc-sprint">' +
            stat(kMoney(n.need), 'new premium for ' + n.tier) +
            stat(Math.ceil(sprintCases), 'cases at ' + kMoney(a.avgCase)) +
            stat(wk >= 1 ? (sprintCases / wk).toFixed(1) : '–', 'cases a week') +
          '</div>') +
          '<div class="mc-inline"><label>Average case premium (S$)</label><input class="al-input" type="number" min="500" step="500" data-f="avgCase" value="' + Math.round(a.avgCase) + '"></div>' +
          '<div class="mdrt-section-hdr">' + plan.y + ' plan: aim for ' + TIERS[nyTier] + (plan.R.estimate ? ' <span class="mc-est">est. figures</span>' : '') + '</div>' +
          '<div class="mc-inline2">' +
            '<div><label>Target tier</label><select class="al-input" data-f="nyTier">' + TIERS.map(function (t, i) { return '<option value="' + i + '"' + (i === nyTier ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
            '<div><label>Weeks off</label><input class="al-input" type="number" min="0" max="20" data-f="weeksOff" value="' + (r.weeksOff != null ? r.weeksOff : 4) + '"></div>' +
          '</div>' +
          '<div class="mc-sprint">' +
            stat(kMoney(plan.best.prem), 'new premium (' + MLABEL[plan.best.k] + ' route)') +
            stat(kMoney(plan.perMonth), 'a month') +
            stat(plan.casesWeek.toFixed(1), 'cases a week') +
          '</div>' +
          '<div class="mc-months">' + plan.months.map(function (x) {
            var q = (x.m + 1) % 3 === 0;
            return '<div class="mc-month' + (q ? ' q' : '') + '"><span>' + MONTHS[x.m] + '</span><b>' + kMoney(x.cum) + '</b></div>';
          }).join('') + '</div>' +
          '<div class="mc-fine">Running total of new premium to be on pace each month (quarters highlighted). Routes for ' + TIERS[nyTier] + ': ' +
            plan.routes.map(function (p) { return MLABEL[p.k] + ' ' + money(p.target) + (p.k !== 'prem' ? ' ≈ ' + kMoney(p.prem) + ' premium' : ''); }).join(' · ') +
            '. Half must be risk-protection. The income route also counts renewals and other income, so consultants with a large book may reach it sooner than shown.</div>' +
          '<div class="mc-inline"><label>Matches team member</label><select class="al-input" data-f="member"><option value="">–</option>' +
            memberOpts.map(function (nm) { return '<option' + (nm === r.member ? ' selected' : '') + '>' + esc(nm) + '</option>'; }).join('') + '</select></div>' +
          '<button class="al-btn mc-print" data-act="print" style="width:100%;margin-top:0.6rem">Print coaching sheet</button>' +
        '</div>' +
      '</div></div>';
  }
  function stat(v, l) { return '<div class="mc-stat"><div class="v">' + v + '</div><div class="l">' + l + '</div></div>'; }

  // ── events ──
  function bindBoard() {
    document.querySelectorAll('#mc-board .mc-card').forEach(function (el) {
      var id = el.dataset.id, r = S.rows.find(function (x) { return x.id === id; });
      el.querySelectorAll('[data-act]').forEach(function (b) {
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          var act = b.dataset.act;
          if (act === 'toggle') { openId = openId === id ? null : id; render(); }
          if (act === 'del' && confirm('Remove ' + (r.name || 'this row') + ' from the board?')) { S.rows = S.rows.filter(function (x) { return x.id !== id; }); save(); render(); }
          if (act === 'edit') openEditor(r);
          if (act === 'print') printSheet(r);
        });
      });
      el.querySelectorAll('[data-f]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          var f = inp.dataset.f, v = inp.value;
          if (f === 'member') { r.member = v; if (v && !r.name) r.name = v; }
          else r[f] = v === '' ? null : +v;
          save(); render();
        });
      });
    });
  }

  function openEditor(r) {
    var isNew = !r;
    r = r || { id: uid(), name: '', achieved: null, basis: '', nextTier: 'MDRT', short: { comm: 100, prem: 100, income: 100 } };
    var box = $('mc-editor');
    box.innerHTML = '<div class="mdrt-section-hdr">' + (isNew ? 'Add consultant' : 'Edit ' + esc(r.name || 'row')) + '</div>' +
      '<div class="mc-edit-grid">' +
        '<div><label class="al-label">Name</label><input class="al-input" id="mce-name" value="' + esc(r.name) + '" list="mc-names"></div>' +
        '<div><label class="al-label">Qualified</label><select class="al-input" id="mce-ach"><option value="">Not yet</option>' + TIERS.map(function (t) { return '<option' + (r.achieved === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
        '<div><label class="al-label">Next nearest tier</label><select class="al-input" id="mce-next">' + TIERS.map(function (t) { return '<option' + (r.nextTier === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
        METHODS.map(function (M) { return '<div><label class="al-label">' + M.label + ' shortfall %</label><input class="al-input" type="number" min="0" max="100" step="0.01" id="mce-' + M.k + '" value="' + r.short[M.k] + '"></div>'; }).join('') +
      '</div>' +
      '<datalist id="mc-names">' + teamMembers().map(function (m) { return '<option value="' + esc(m.name) + '">'; }).join('') + '</datalist>' +
      '<div style="display:flex;gap:0.5rem;margin-top:0.7rem"><button class="al-btn" id="mce-save" style="flex:0 0 auto;padding:0.5rem 1.2rem;color:var(--accent);border-color:var(--border-gold-h)">Save</button><button class="al-btn" id="mce-cancel" style="flex:0 0 auto;padding:0.5rem 1.2rem">Cancel</button></div>';
    box.style.display = 'block';
    $('mce-cancel').onclick = function () { box.style.display = 'none'; };
    $('mce-save').onclick = function () {
      r.name = $('mce-name').value.trim();
      r.achieved = $('mce-ach').value || null;
      r.nextTier = $('mce-next').value;
      METHODS.forEach(function (M) { r.short[M.k] = Math.max(0, Math.min(100, +$('mce-' + M.k).value || 0)); });
      if (isNew) S.rows.push(r);
      save(); box.style.display = 'none'; openId = r.id; render();
    };
  }

  function importText() {
    var rows = parseReport($('mc-paste').value);
    var msg = $('mc-msg');
    if (!rows.length) { msg.textContent = 'No rows found. Paste the table including the status, next tier and the three shortfall % columns.'; msg.className = 'mc-msg bad'; return; }
    var replace = $('mc-replace').checked;
    if (replace) {
      // keep names, member links and plan settings for rows in the same position or with the same name
      rows.forEach(function (n, i) {
        var old = S.rows.find(function (o) { return n.name && o.name === n.name; }) || (!n.name ? S.rows[i] : null);
        if (old) { n.name = n.name || old.name; n.member = old.member; n.avgCase = old.avgCase; n.nyTier = old.nyTier; n.weeksOff = old.weeksOff; n.id = old.id; }
      });
      S.rows = rows;
    } else S.rows = S.rows.concat(rows);
    var unnamed = rows.filter(function (x) { return !x.name; }).length;
    msg.textContent = rows.length + ' consultant' + (rows.length === 1 ? '' : 's') + ' imported.' + (unnamed ? ' ' + unnamed + ' without a name: open each plan and pick the team member, or use Edit.' : '');
    msg.className = 'mc-msg ok';
    $('mc-paste').value = '';
    save(); render();
  }

  // ── print a one-page coaching sheet ──
  function printSheet(r) {
    var a = analyse(r), R = a.R;
    var pts = talkingPoints(r, a).map(function (p) { return '<li>' + p + '</li>'; }).join('');
    var nyTier = r.nyTier != null ? r.nyTier : (a.topDone ? 2 : Math.min(2, a.reached + 1));
    var plan = nextYearPlan(r, a, nyTier, r.weeksOff != null ? r.weeksOff : 4);
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var w = window.open('', '_blank');
    if (!w) { alert('Allow pop-ups to print the coaching sheet.'); return; }
    w.document.write('<!DOCTYPE html><html><head><title>MDRT coaching: ' + esc(r.name || 'consultant') + '</title><style>' +
      'body{font-family:Georgia,serif;color:#1c1a17;margin:28px 36px;font-size:12px}h1{font-size:20px;margin:0}h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#8A6E3A;border-bottom:1px solid #e5dccb;padding-bottom:3px;margin:18px 0 6px}' +
      'table{border-collapse:collapse;width:100%}td,th{padding:4px 6px;border-bottom:1px solid #eee;text-align:right}th:first-child,td:first-child{text-align:left}th{font-size:10px;color:#8A8278;text-transform:uppercase}li{margin:4px 0}.m{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}.m div{border:1px solid #e5dccb;padding:4px;text-align:center}.sub{color:#8A8278}</style></head><body>' +
      '<h1>' + esc(r.name || 'Consultant') + ': MDRT coaching plan</h1><div class="sub">SOUL Advisors · report as of ' + esc(S.asOf) + ' · ' + S.year + ' production for ' + R.member + ' membership</div>' +
      '<h2>Where they stand</h2><table><tr><th>Method</th><th>So far</th>' + TIERS.map(function (t) { return '<th>To ' + t + '</th>'; }).join('') + '</tr>' +
      METHODS.map(function (M) { return '<tr><td>' + M.label + '</td><td>' + money(a.ach[M.k]) + '</td>' + a.tiers.map(function (t) { return '<td>' + (t.gaps[M.k] === 0 ? '✓' : money(t.gaps[M.k])) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' +
      '<h2>Talking points</h2><ul>' + pts + '</ul>' +
      '<h2>' + plan.y + ' plan: ' + TIERS[nyTier] + '</h2><p>' + money(plan.best.prem) + ' new premium (' + MLABEL[plan.best.k] + ' route): ' + money(plan.perMonth) + ' a month, about ' + plan.casesWeek.toFixed(1) + ' cases a week at ' + money(a.avgCase) + '.</p>' +
      '<div class="m">' + plan.months.map(function (x) { return '<div>' + MONTHS[x.m] + '<br><b>' + kMoney(x.cum) + '</b></div>'; }).join('') + '</div>' +
      '<h2>Commitments</h2><p>Cases to close before 31 Dec: ________ &nbsp; Next check-in: ________ &nbsp; Support needed: ______________________</p>' +
      '<p class="sub" style="margin-top:24px">MDRT Singapore requirements from MDRT\'s official membership information. Half of the requirement must be risk-protection; methods cannot be combined. Figures are worked out from the company report and are planning estimates.</p>' +
      '</body></html>');
    w.document.close(); w.focus(); setTimeout(function () { w.print(); }, 300);
  }

  // ── build the panel ──
  function mount() {
    var host = $('mdrt-team'); if (!host || host.dataset.built) return;
    host.dataset.built = '1';
    var years = [new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1];
    host.innerHTML =
      '<div class="mc-top">' +
        '<div class="mc-import">' +
          '<div class="al-label">Paste the company MDRT report</div>' +
          '<textarea class="al-input" id="mc-paste" rows="5" placeholder="Copy the table from the report (with the names if you have them) and paste it here.\nExample row:  Nora   Not Yet   MDRT   44.62%   22.74%   50.43%"></textarea>' +
          '<div class="mc-import-row">' +
            '<label class="mc-check"><input type="checkbox" id="mc-replace" checked> Replace the board (keeps names and plan settings)</label>' +
            '<button class="al-btn" id="mc-import-btn" style="flex:0 0 auto;padding:0.5rem 1.2rem;color:var(--accent);border-color:var(--border-gold-h)">Import report</button>' +
            '<button class="al-btn" id="mc-add-btn" style="flex:0 0 auto;padding:0.5rem 1rem">+ Add by hand</button>' +
          '</div>' +
          '<div class="mc-msg" id="mc-msg"></div>' +
          '<div class="mc-import-row" style="margin-top:0.6rem">' +
            '<div><label class="al-label">Production year</label><select class="al-input" id="mc-year">' + years.map(function (y) { return '<option' + (y === S.year ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select></div>' +
            '<div><label class="al-label">Report as of</label><input class="al-input" type="date" id="mc-asof" value="' + S.asOf + '"></div>' +
            '<div><label class="al-label">Default case premium (S$)</label><input class="al-input" type="number" min="500" step="500" id="mc-case" value="' + S.defaultCase + '"></div>' +
          '</div>' +
          '<div class="mc-fine">The report stays in this browser only. It is not uploaded or shared.</div>' +
        '</div>' +
        '<div class="mc-reqbox"><div class="al-label">MDRT requirements · Singapore</div><div id="mc-req"></div></div>' +
      '</div>' +
      '<div class="mc-editor" id="mc-editor" style="display:none"></div>' +
      '<div class="mc-bar"><div class="mdrt-section-hdr" style="margin:0;border:none">Team board</div><span class="mc-wk" id="mc-wk"></span>' +
        '<button class="mc-link mc-clear" id="mc-clear">Clear board</button></div>' +
      '<div class="mdrt-kpis mc-kpis" id="mc-kpis"></div>' +
      '<div id="mc-board"></div>';
    $('mc-import-btn').onclick = importText;
    $('mc-add-btn').onclick = function () { openEditor(null); };
    $('mc-year').onchange = function () { S.year = +this.value; save(); render(); };
    $('mc-asof').onchange = function () { S.asOf = this.value || today(); save(); render(); };
    $('mc-case').onchange = function () { S.defaultCase = Math.max(500, +this.value || 6000); save(); render(); };
    $('mc-clear').onclick = function () { if (S.rows.length && confirm('Clear all consultants from the board? This only affects this browser.')) { S.rows = []; save(); render(); } };
    render();
  }

  var css = '' +
    '.mc-top{display:grid;grid-template-columns:1.3fr 1fr;gap:1.2rem;margin-bottom:1.2rem}@media(max-width:900px){.mc-top{grid-template-columns:1fr}}' +
    '.mc-import,.mc-reqbox,.mc-editor{background:var(--surface-1);border:1px solid var(--border);border-radius:12px;padding:1.1rem 1.2rem}' +
    '.mc-editor{margin-bottom:1.2rem}#mc-paste{font-family:ui-monospace,Menlo,monospace;font-size:0.74rem;resize:vertical}' +
    '.mc-import-row{display:flex;gap:0.6rem;align-items:flex-end;flex-wrap:wrap;margin-top:0.6rem}.mc-import-row>div{flex:1;min-width:120px}' +
    '.mc-check{font-size:0.72rem;color:rgba(255,255,255,0.55);display:flex;gap:0.4rem;align-items:center;flex:1;min-width:200px}' +
    '.mc-msg{font-size:0.74rem;margin-top:0.5rem}.mc-msg.ok{color:#5cb85c}.mc-msg.bad{color:#e07070}' +
    '.mc-fine{font-size:0.64rem;color:rgba(255,255,255,0.35);line-height:1.5;margin-top:0.5rem}' +
    '.mc-req-t td,.mc-req-t th{padding:0.3rem 0.4rem}' +
    '.mc-bar{display:flex;align-items:center;gap:0.8rem;margin:0.4rem 0 0.7rem;flex-wrap:wrap}.mc-wk{font-size:0.74rem;color:var(--accent);font-weight:600}.mc-clear{margin-left:auto}' +
    '.mc-kpis{grid-template-columns:repeat(4,1fr)}@media(max-width:700px){.mc-kpis{grid-template-columns:repeat(2,1fr)}}' +
    '.mc-card{background:var(--surface-1);border:1px solid var(--border);border-radius:12px;padding:1rem 1.2rem;margin-bottom:0.8rem}.mc-card.open{border-color:var(--border-gold-h)}' +
    '.mc-card-top{display:flex;justify-content:space-between;gap:1rem;align-items:flex-start}' +
    '.mc-name{font-weight:700;font-size:0.98rem}.mc-unnamed{color:rgba(255,255,255,0.35);font-style:italic;font-weight:500}.mc-sub{margin-top:0.3rem;display:flex;gap:0.4rem;flex-wrap:wrap}' +
    '.mc-badge{font-size:0.62rem;font-weight:700;letter-spacing:0.06em;padding:2px 8px;border-radius:10px;background:rgba(184,151,90,0.16);color:var(--accent-light)}.mc-badge.none{background:var(--surface-2);color:rgba(255,255,255,0.45)}' +
    '.mc-group{font-size:0.62rem;font-weight:700;padding:2px 8px;border-radius:10px}.mc-g-reach{background:rgba(92,184,92,0.16);color:#7bd17b}.mc-g-push{background:rgba(127,196,232,0.14);color:var(--data)}.mc-g-build{background:rgba(224,112,112,0.14);color:#e89090}.mc-g-tot{background:rgba(184,151,90,0.2);color:var(--accent-light)}' +
    '.mc-headline{text-align:right}.mc-big{font-size:1.25rem;font-weight:700;color:var(--accent)}.mc-small{font-size:0.66rem;color:rgba(255,255,255,0.45)}' +
    '.mc-ladder{display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;font-size:0.68rem}.mc-rung{padding:3px 9px;border-radius:6px;background:var(--surface-2);color:rgba(255,255,255,0.5)}.mc-rung.done{background:rgba(92,184,92,0.15);color:#7bd17b;font-weight:700}.mc-rung.next{border:1px solid var(--border-gold-h);color:var(--accent-light);font-weight:700}.mc-arrow{color:rgba(255,255,255,0.25)}' +
    '.mc-actions{display:flex;gap:1rem;margin-top:0.7rem}.mc-link{background:none;border:none;color:var(--accent);font:inherit;font-size:0.72rem;font-weight:600;cursor:pointer;padding:0}.mc-link:hover{text-decoration:underline}.mc-del{color:rgba(255,255,255,0.35)}' +
    '.mc-detail{border-top:1px solid var(--border);margin-top:0.9rem;padding-top:0.4rem}.mc-cols{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:1.4rem}.mc-cols>div{min-width:0}@media(max-width:900px){.mc-cols{grid-template-columns:1fr}}' +
    '.mc-ok{color:#5cb85c;font-weight:700}.mc-points{margin:0;padding-left:1.1rem;font-size:0.78rem;line-height:1.6;color:rgba(255,255,255,0.75)}.mc-points li{margin-bottom:0.35rem}.mc-points b{color:var(--accent-light)}' +
    '.mc-sprint{display:grid;grid-template-columns:repeat(3,1fr);gap:0.5rem;margin-bottom:0.6rem}.mc-stat{background:var(--surface-2);border-radius:8px;padding:0.6rem;text-align:center}.mc-stat .v{font-size:1.05rem;font-weight:700;color:var(--accent)}.mc-stat .l{font-size:0.6rem;color:rgba(255,255,255,0.4);margin-top:2px}' +
    '.mc-inline{display:flex;align-items:center;gap:0.6rem;margin:0.4rem 0}.mc-inline label,.mc-inline2 label{font-size:0.66rem;color:rgba(255,255,255,0.45);white-space:nowrap}.mc-inline .al-input{max-width:170px;padding:0.35rem 0.6rem;font-size:0.78rem}' +
    '.mc-inline2{display:grid;grid-template-columns:1fr 1fr;gap:0.6rem;margin-bottom:0.6rem}.mc-inline2 .al-input{padding:0.35rem 0.6rem;font-size:0.78rem;margin-top:3px}' +
    '.mc-months{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}.mc-month{background:var(--surface-2);border-radius:6px;padding:4px;text-align:center;font-size:0.62rem;color:rgba(255,255,255,0.45)}.mc-month b{display:block;font-size:0.7rem;color:rgba(255,255,255,0.8)}.mc-month.q{border:1px solid var(--border-gold-h)}' +
    '.mc-est{font-size:0.58rem;padding:1px 6px;border-radius:8px;background:rgba(224,112,112,0.15);color:#e89090;margin-left:0.3rem;letter-spacing:0}' +
    '.mc-edit-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:0.6rem}@media(max-width:700px){.mc-edit-grid{grid-template-columns:1fr 1fr}}' +
    '.mdrt-subtabs{display:flex;gap:0.4rem;margin-bottom:1.3rem}.mdrt-subtab{padding:0.45rem 1.1rem;font-size:0.78rem;font-weight:700;border-radius:8px;border:1px solid var(--border);background:none;color:rgba(255,255,255,0.45);cursor:pointer;font-family:inherit}.mdrt-subtab.active{color:var(--accent);background:rgba(184,151,90,0.12);border-color:rgba(184,151,90,0.4)}' +
    'body.light-mode .mc-points,body.light-mode .mc-month b{color:#1a1f2e}body.light-mode .mc-fine,body.light-mode .mc-small,body.light-mode .mc-stat .l,body.light-mode .mc-check,body.light-mode .mc-inline label,body.light-mode .mc-inline2 label{color:rgba(26,31,46,0.55)}body.light-mode .mc-rung,body.light-mode .mc-month,body.light-mode .mdrt-subtab{color:rgba(26,31,46,0.6)}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  window.mdrtSubTab = function (name, btn) {
    document.querySelectorAll('.mdrt-subtab').forEach(function (b) { b.classList.toggle('active', b === btn); });
    $('mdrt-team').style.display = name === 'team' ? '' : 'none';
    $('mdrt-calc').style.display = name === 'calc' ? '' : 'none';
    if (name === 'team') mount();
  };
  window.MdrtCoach = { parseReport: parseReport, analyse: analyse, req: req, state: function () { return S; }, render: render, mount: mount };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
