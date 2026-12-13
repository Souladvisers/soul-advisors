/* Case list and one-to-ones on the Case & Premium Board.
 *
 * Each consultant keeps their cases here, stage by stage (prospect to issued), with
 * the RP, the next step and its date. The board flags cases that have sat too long
 * at a stage or whose next step is overdue. In Coach Mode the coach sees the whole
 * team's pipeline and opens a one-to-one for any consultant: their figures, their
 * stuck cases, an agenda built from both, and the coaching note form.
 * The server decides what each person may see (/api/inventory, pipeline).
 */
(function () {
  'use strict';

  // p = rough chance the case is issued from this stage; stuck = days before it is flagged
  var STAGES = [
    { k: 'lead', label: 'Prospect', p: 0.1, stuck: 14, ask: 'When will you call to set the appointment?' },
    { k: 'appt', label: 'Appointment set', p: 0.2, stuck: 7, ask: 'Is the appointment confirmed? Send a reminder the day before.' },
    { k: 'factfind', label: 'Fact-find done', p: 0.35, stuck: 10, ask: 'What is needed to finish the proposal? Book the presentation.' },
    { k: 'proposal', label: 'Proposal presented', p: 0.5, stuck: 14, ask: 'What is holding the decision? Agree a decision date.' },
    { k: 'submitted', label: 'Submitted', p: 0.8, stuck: 14, ask: 'Any outstanding documents, payment or medical?' },
    { k: 'pending', label: 'Pending / underwriting', p: 0.9, stuck: 21, ask: 'Chase underwriting: what is still outstanding?' },
    { k: 'issued', label: 'Issued', closed: true },
    { k: 'lost', label: 'Not proceeding', closed: true },
  ];
  var BY = {}; STAGES.forEach(function (s, i) { s.i = i; BY[s.k] = s; });
  var OPEN = STAGES.filter(function (s) { return !s.closed; });
  var SOURCES = ['Referral', 'Existing client', 'Warm market', 'Event / roadshow', 'Cold', 'Other'];
  var AWARDS = [
    ['Quality Club', 78750, 157500], ['Quality Club Elite', 101000, 202000], ['Star Club', 137750, 275500],
    ['FC Award – Bronze', 191000, 382000], ['FC Award – Silver', 273000, 546000], ['FC Award – Gold', 388500, 777000],
    ['FC Award – Platinum', 525000, 1050000], ['FC Award – Summit', 708750, 1417500], ['FC Award – Apex', 1058000, 2116000],
    ['Multi-Million Dollar FC', 1470000, 2940000],
  ];

  var state = { resp: null, ctx: {}, members: [], view: 'open', stage: null, openSub: null, teamSort: 'attention' };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return 'S$' + Math.round(n || 0).toLocaleString('en-SG'); }
  function k(n) { n = n || 0; var a = Math.abs(n); return (n < 0 ? '-' : '') + (a >= 1e6 ? 'S$' + (a / 1e6).toFixed(2) + 'm' : a >= 1e4 ? 'S$' + (a / 1000).toFixed(1) + 'k' : 'S$' + Math.round(a).toLocaleString('en-SG')); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function dateStr(iso) { if (!iso) return ''; var d = new Date(String(iso).length === 10 ? iso + 'T00:00:00' : iso); return d.toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function shortDate(iso) { if (!iso) return ''; var d = new Date(String(iso).length === 10 ? iso + 'T00:00:00' : iso); return d.toLocaleDateString('en-SG', { day: 'numeric', month: 'short' }); }
  function daysBetween(a, b) { return Math.floor((new Date(b).getTime() - new Date(a).getTime()) / 86400000); }
  function dayDiff(dateOnly) { return daysBetween(dateOnly + 'T00:00:00', today() + 'T00:00:00'); } // > 0 = in the past
  function token() { return state.ctx.token || (window.SoulAuth ? SoulAuth.token() : ''); }
  function reload() { if (typeof window.loadBoard === 'function') return window.loadBoard(); /* global loadBoard */ if (typeof loadBoard === 'function') return loadBoard(); return Promise.resolve(); }
  function cases() { return (state.resp && state.resp.pipeline && state.resp.pipeline.cases) || []; }
  function caseById(id) { return cases().find(function (c) { return c.id === id; }); }
  function memberName(sub) { var m = state.members.find(function (x) { return x.subdomain === sub; }); return m ? m.name : sub; }

  function loadMembers() {
    return fetch('/data.json').then(function (r) { return r.json(); }).then(function (d) {
      state.members = (d.members || []).filter(function (m) { return m.subdomain && m.name; });
    }).catch(function () { state.members = []; });
  }

  // ── reading a case ──
  function daysAtStage(c) { return Math.max(0, daysBetween(c.stageAt || c.createdAt, new Date().toISOString())); }
  function flagsOf(c) {
    var s = BY[c.stage]; if (!s || s.closed) return [];
    var f = [], d = daysAtStage(c);
    if (d > s.stuck) f.push({ t: 'stuck', text: d + ' days at ' + s.label });
    if (c.nextDate && dayDiff(c.nextDate) > 0) f.push({ t: 'overdue', text: 'Next step overdue ' + dayDiff(c.nextDate) + 'd' });
    if (!c.nextStep && !c.nextDate) f.push({ t: 'none', text: 'No next step' });
    return f;
  }
  function thisYear(iso) { return iso && String(iso).slice(0, 4) === today().slice(0, 4); }
  function thisMonth(iso) { return iso && String(iso).slice(0, 7) === today().slice(0, 7); }
  function summary(list) {
    var s = { open: 0, openRp: 0, likely: 0, attention: 0, overdue: 0, issued: 0, issuedRp: 0, issuedPc: 0, issuedLives: 0, monthIssued: 0, monthRp: 0, lost: 0, days: [], by: {}, closing: 0, closingRp: 0 };
    STAGES.forEach(function (x) { s.by[x.k] = { n: 0, rp: 0 }; });
    list.forEach(function (c) {
      var st = BY[c.stage] || BY.lead;
      if (!st.closed) {
        s.open++; s.openRp += c.rp; s.likely += c.rp * st.p; s.by[st.k].n++; s.by[st.k].rp += c.rp;
        var f = flagsOf(c); if (f.length) s.attention++; if (f.some(function (x) { return x.t === 'overdue'; })) s.overdue++;
        if (st.k === 'submitted' || st.k === 'pending') { s.closing++; s.closingRp += c.rp; }
      } else if (thisYear(c.closedAt)) {
        s.by[st.k].n++; s.by[st.k].rp += c.rp;
        if (st.k === 'issued') {
          s.issued++; s.issuedRp += c.rp; s.issuedPc += c.pc || 0; s.issuedLives += c.lives || 1;
          if (thisMonth(c.closedAt)) { s.monthIssued++; s.monthRp += c.rp; }
          s.days.push(daysBetween(c.createdAt, c.closedAt));
        } else s.lost++;
      }
    });
    s.winRate = s.issued + s.lost ? s.issued / (s.issued + s.lost) : null;
    s.avgDays = s.days.length ? Math.round(s.days.reduce(function (a, b) { return a + b; }, 0) / s.days.length) : null;
    s.avgCase = s.issued ? s.issuedRp / s.issued : 0;
    return s;
  }
  function flagsFor(sub) {
    var s = summary(cases().filter(function (c) { return c.owner === sub; }));
    var out = [];
    if (s.attention) out.push(s.attention === 1 ? '1 case needs attention' : s.attention + ' cases need attention');
    return out;
  }

  // ── render ──
  function render(resp, ctx) {
    state.resp = resp; state.ctx = ctx || {};
    var box = $('pipeSection'); if (!box) return;
    if (!resp || !resp.signedIn || !resp.pipeline) { box.innerHTML = ''; closeModal('ppModal'); return; }
    if (state.ctx.coach && resp.isAdmin) renderTeam(box); else renderMine(box);
    if (state.openSub && state.ctx.coach && $('ppModal')) fillOneToOne(state.openSub);
  }

  function renderMine(box) {
    var me = state.resp.me, list = cases().filter(function (c) { return c.owner === me; });
    var acts = (state.resp.pipeline.myActions || []);
    var html = '<div class="pp-head"><div><div class="pb-h">My cases</div><div class="pb-sub">Your cases stage by stage. Only you and your coach can see them.</div></div>' +
      '<div class="pb-tools"><button class="btn btn-solid btn-small" data-pa="add">+ Add case</button></div></div>';
    if (acts.length) {
      var a = acts[0];
      html += '<div class="pp-action"><span class="pp-al">From your last one-to-one</span>' +
        (a.actionItem ? '<b>' + esc(a.actionItem) + '</b>' : '') +
        (a.nextCheckIn ? '<span class="pp-ci' + (dayDiff(a.nextCheckIn) > 0 ? ' late' : '') + '">Next check-in ' + esc(dateStr(a.nextCheckIn)) + '</span>' : '') + '</div>';
    }
    html += caseList(list, me);
    box.innerHTML = '<div class="pb-card pp-card">' + html + '</div>';
  }

  function caseList(list, owner) {
    var s = summary(list), view = state.view;
    var html = '<div class="pp-tiles">' +
      tile('Open cases', s.open, s.attention ? '<span class="pp-red">' + s.attention + (s.attention === 1 ? ' needs' : ' need') + ' attention</span>' : 'all moving') +
      tile('Open RP', k(s.openRp), 'likely ' + k(s.likely)) +
      tile('Close to issue', k(s.closingRp), s.closing + ' submitted or pending') +
      tile('Issued this year', k(s.issuedRp), s.issued + ' case' + (s.issued === 1 ? '' : 's') + (s.monthIssued ? ' · ' + s.monthIssued + ' this month' : '')) +
      tile('Average case', s.issued ? k(s.avgCase) : '–', s.winRate == null ? 'win rate shows once cases close' : Math.round(s.winRate * 100) + '% win rate' + (s.avgDays != null ? ' · ' + s.avgDays + 'd to issue' : '')) +
      '</div>';
    html += '<div class="pp-strip">' + OPEN.map(function (st) {
      var b = s.by[st.k];
      return '<button class="pp-stage' + (state.stage === st.k ? ' on' : '') + '" data-pa="stage" data-k="' + st.k + '"><span class="pp-sn">' + b.n + '</span><span class="pp-sl">' + esc(st.label) + '</span><span class="pp-sr">' + (b.rp ? k(b.rp) : '') + '</span></button>';
    }).join('<span class="pp-arrow">›</span>') + '</div>';
    html += '<div class="pb-bar"><div class="pb-seg">' +
      [['open', 'Open'], ['attention', 'Needs attention' + (s.attention ? ' (' + s.attention + ')' : '')], ['closed', 'Closed this year']].map(function (x) {
        return '<button data-pa="view" data-k="' + x[0] + '" class="' + (view === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
      }).join('') + '</div>' + (state.stage ? '<button class="btn btn-ghost btn-small" data-pa="stage" data-k="">Show every stage</button>' : '') + '</div>';

    var rows = list.filter(function (c) {
      var st = BY[c.stage] || BY.lead;
      if (state.stage && c.stage !== state.stage) return false;
      if (view === 'closed') return st.closed && thisYear(c.closedAt);
      if (st.closed) return false;
      if (view === 'attention') return flagsOf(c).length > 0;
      return true;
    });
    rows.sort(function (a, b) {
      if (view === 'closed') return a.closedAt < b.closedAt ? 1 : -1;
      return flagsOf(b).length - flagsOf(a).length || BY[b.stage].i - BY[a.stage].i || b.rp - a.rp;
    });
    if (!list.length) {
      html += '<div class="pp-empty">No cases yet. Add your first one: the client\'s initials, the product and the premium are enough to start.</div>';
    } else if (!rows.length) {
      html += '<div class="pp-empty">' + (view === 'attention' ? 'Nothing needs attention. Every open case has a next step and is moving.' : 'No cases here.') + '</div>';
    } else {
      html += '<div class="board-table-wrap"><table class="pp-table"><thead><tr><th>Client</th><th>Stage</th><th class="r">RP</th><th class="r">Days at stage</th><th>Next step</th><th></th></tr></thead><tbody>' +
        rows.map(function (c) {
          var st = BY[c.stage] || BY.lead, f = flagsOf(c), nx = st.closed ? null : STAGES[st.i + 1];
          var late = c.nextDate && !st.closed && dayDiff(c.nextDate) > 0;
          return '<tr class="' + (f.length ? 'pp-flag' : '') + '"><td><div class="pp-client">' + esc(c.client) + '</div><div class="pp-prod">' + esc(c.product || '—') + (c.source ? ' · ' + esc(c.source) : '') + '</div>' +
            (f.length ? '<div class="pp-flags">' + f.map(function (x) { return '<span>' + esc(x.text) + '</span>'; }).join('') + '</div>' : '') + '</td>' +
            '<td><span class="pp-pill pp-' + st.k + '">' + esc(st.label) + '</span>' + (c.stage === 'lost' && c.lostReason ? '<div class="pp-prod">' + esc(c.lostReason) + '</div>' : '') + '</td>' +
            '<td class="num-cell">' + money(c.rp) + (c.pc ? '<div class="pp-prod">PC ' + k(c.pc) + '</div>' : '') + '</td>' +
            '<td class="num-cell">' + (st.closed ? '<span class="pb-dim">' + esc(shortDate(c.closedAt)) + '</span>' : daysAtStage(c)) + '</td>' +
            '<td class="pp-next">' + (st.closed ? '<span class="pb-dim">—</span>' : (esc(c.nextStep) || '<span class="pb-dim">—</span>') + (c.nextDate ? '<div class="pp-nd' + (late ? ' late' : '') + '">' + esc(dateStr(c.nextDate)) + '</div>' : '')) + '</td>' +
            '<td class="pp-acts">' + (nx ? '<button class="btn btn-outline btn-small" data-pa="advance" data-id="' + esc(c.id) + '" title="Move to ' + esc(nx.label) + '">' + esc(nx.label) + ' ›</button>' : '') +
            '<button class="btn btn-ghost btn-small" data-pa="edit" data-id="' + esc(c.id) + '">Edit</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '<div class="pb-fine">A case is flagged when it sits too long at a stage (prospect 14 days, appointment 7, fact-find 10, proposal 14, submitted 14, pending 21), its next step is overdue, or it has no next step. "Likely" RP weighs each case by its stage.</div>';
    state.listOwner = owner;
    return html;
  }
  function tile(label, value, sub) { return '<div class="pp-tile"><div class="pp-tl">' + label + '</div><div class="pp-tv">' + value + '</div><div class="pp-ts">' + sub + '</div></div>'; }

  // ── coach: the team ──
  function teamRows() {
    var all = cases(), agents = (state.resp.agents || []);
    var subs = state.members.map(function (m) { return m.subdomain; });
    all.forEach(function (c) { if (subs.indexOf(c.owner) < 0) subs.push(c.owner); });
    return subs.map(function (sub) {
      var a = agents.find(function (x) { return x.subdomain === sub; }) || {};
      var log = a.coachingLog || [], last = log[log.length - 1];
      var nextCi = [].concat(log).reverse().map(function (e) { return e.nextCheckIn; }).find(Boolean) || null;
      return { sub: sub, name: memberName(sub), s: summary(all.filter(function (c) { return c.owner === sub; })), last: last ? last.timestamp : null, nextCi: nextCi };
    });
  }
  function renderTeam(box) {
    var rows = teamRows(), all = summary(cases());
    var sorters = {
      attention: function (a, b) { return b.s.attention - a.s.attention || b.s.openRp - a.s.openRp; },
      pipeline: function (a, b) { return b.s.openRp - a.s.openRp; },
      checkin: function (a, b) { return (a.nextCi || '9999') < (b.nextCi || '9999') ? -1 : 1; },
    };
    rows.sort(sorters[state.teamSort] || sorters.attention);
    var html = '<div class="pp-head"><div><div class="pb-h">Team pipeline & one-to-ones</div><div class="pb-sub">Everyone\'s open cases. Open a one-to-one to see a consultant\'s cases, what is stuck, and an agenda for the talk.</div></div>' +
      '<div class="pb-tools"><button class="btn btn-solid btn-small" data-pa="add">+ Add case</button></div></div>';
    html += '<div class="pp-tiles">' +
      tile('Open cases', all.open, all.attention ? '<span class="pp-red">' + all.attention + (all.attention === 1 ? ' needs' : ' need') + ' attention</span>' : 'all moving') +
      tile('Open RP', k(all.openRp), 'likely ' + k(all.likely)) +
      tile('Close to issue', k(all.closingRp), all.closing + ' submitted or pending') +
      tile('Issued this year', k(all.issuedRp), all.issued + ' cases · ' + all.monthIssued + ' this month') +
      tile('Win rate', all.winRate == null ? '–' : Math.round(all.winRate * 100) + '%', all.avgDays != null ? all.avgDays + ' days from first entry to issue' : 'shows once cases close') + '</div>';
    html += '<div class="pp-strip">' + OPEN.map(function (st) {
      var b = all.by[st.k];
      return '<div class="pp-stage pp-static"><span class="pp-sn">' + b.n + '</span><span class="pp-sl">' + esc(st.label) + '</span><span class="pp-sr">' + (b.rp ? k(b.rp) : '') + '</span></div>';
    }).join('<span class="pp-arrow">›</span>') + '</div>';
    html += '<div class="pb-bar"><div class="pb-seg">' + [['attention', 'Needs attention'], ['pipeline', 'Biggest pipeline'], ['checkin', 'Next check-in']].map(function (x) {
      return '<button data-pa="tsort" data-k="' + x[0] + '" class="' + (state.teamSort === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
    }).join('') + '</div></div>';
    html += '<div class="board-table-wrap"><table class="pp-table"><thead><tr><th>Consultant</th><th class="r">Open</th><th class="r">Open RP</th><th class="r">Likely RP</th><th class="r">Need attention</th><th class="r">Issued this month</th><th>Last one-to-one</th><th>Next check-in</th><th></th></tr></thead><tbody>' +
      rows.map(function (r) {
        var late = r.nextCi && dayDiff(r.nextCi) > 0, due = r.nextCi && dayDiff(r.nextCi) >= -2 && !late;
        return '<tr><td class="pp-client">' + esc(r.name) + '</td><td class="num-cell">' + r.s.open + '</td><td class="num-cell">' + k(r.s.openRp) + '</td><td class="num-cell">' + k(r.s.likely) + '</td>' +
          '<td class="num-cell">' + (r.s.attention ? '<span class="pp-red">' + r.s.attention + '</span>' : '<span class="pb-dim">0</span>') + '</td>' +
          '<td class="num-cell">' + (r.s.monthIssued ? r.s.monthIssued + ' · ' + k(r.s.monthRp) : '<span class="pb-dim">–</span>') + '</td>' +
          '<td class="pp-small">' + (r.last ? esc(dateStr(r.last)) + ' <span class="pb-dim">(' + daysBetween(r.last, new Date().toISOString()) + 'd ago)</span>' : '<span class="pb-dim">None yet</span>') + '</td>' +
          '<td class="pp-small' + (late ? ' pp-red' : due ? ' pp-amber' : '') + '">' + (r.nextCi ? esc(dateStr(r.nextCi)) + (late ? ' · overdue' : due ? ' · due' : '') : '<span class="pb-dim">Not set</span>') + '</td>' +
          '<td><button class="btn btn-solid btn-small" data-pa="one" data-sub="' + esc(r.sub) + '">One-to-one</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    box.innerHTML = '<div class="pb-card pp-card">' + html + '</div>';
  }

  // ── coach: one-to-one ──
  function openOneToOne(sub) {
    state.openSub = sub; state.view = 'open'; state.stage = null;
    modal('ppModal', '<div id="ppOne"></div>', 'pp-xwide');
    fillOneToOne(sub);
  }
  function prodRow(sub) {
    var p = state.resp.production; if (!p || !p.rows) return null;
    return p.rows.find(function (r) { return r.sub === sub; }) || null;
  }
  function agenda(sub, list, s, pr, last) {
    var items = [];
    if (last && (last.actionItem || last.note)) items.push('Review last time\'s action' + (last.actionItem ? ': <b>' + esc(last.actionItem) + '</b>' : '') + ' <span class="pb-dim">(' + esc(dateStr(last.timestamp)) + ')</span>. Done? What got in the way?');
    var flagged = list.filter(function (c) { return flagsOf(c).length; }).sort(function (a, b) { return b.rp - a.rp; });
    flagged.slice(0, 6).forEach(function (c) {
      var f = flagsOf(c), st = BY[c.stage];
      var q = f.some(function (x) { return x.t === 'overdue'; }) ? 'The next step was due ' + esc(dateStr(c.nextDate)) + '. Did it happen? Set a new date.' :
        f.some(function (x) { return x.t === 'none'; }) && f.length === 1 ? 'Agree the next step and a date.' : esc(st.ask);
      items.push('<b>' + esc(c.client) + '</b> – ' + esc(c.product || 'case') + ' (' + money(c.rp) + '): ' + esc(f.map(function (x) { return x.text; }).join(', ').toLowerCase()) + '. ' + q);
    });
    if (flagged.length > 6) items.push((flagged.length - 6) + ' more cases need attention. Go through them in the list below.');
    if (s.closing) items.push(k(s.closingRp) + ' across ' + s.closing + ' submitted or pending case' + (s.closing === 1 ? '' : 's') + '. Agree who to chase so they are issued this month.');
    if (pr) {
      var y = pr.ytd, next = AWARDS.find(function (a) { return !(y.api >= a[1] && y.pc >= a[2]); });
      if (next) {
        var gap = Math.max(0, next[1] - y.api), avg = pr.avgCase || s.avgCase || 0;
        if (gap > 0) {
          var t = 'For <b>' + esc(next[0]) + '</b> they need ' + k(gap) + ' more RP' + (next[2] > y.pc ? ' and ' + k(next[2] - y.pc) + ' PRUcredit' : '') + '. Likely RP from the open pipeline is ' + k(s.likely) + '. ';
          if (s.likely >= gap) t += 'The pipeline covers it if the cases close: focus on moving them.';
          else t += 'The pipeline is short by ' + k(gap - s.likely) + (avg ? ': about ' + Math.ceil((gap - s.likely) / avg) + ' more case' + (Math.ceil((gap - s.likely) / avg) === 1 ? '' : 's') + ' at their average case of ' + k(avg) : '') + '. Set a prospecting target.';
          items.push(t);
        } else items.push('RP is there for <b>' + esc(next[0]) + '</b>; PRUcredit still needs ' + k(next[2] - y.pc) + '.');
      }
    }
    var lrn = state.resp.learning ? (state.resp.learning[sub] || []) : null;
    if (lrn) {
      var failed = lrn.filter(function (m) { return !m.passedAt && m.attempts; });
      if (failed.length) items.push('eLearning: ' + failed.map(function (m) { return esc(m.short) + ' test not passed yet (best ' + m.best + '/' + m.total + ')'; }).join('; ') + '. Ask what they found hard and agree a date to retake it.');
      else if (!lrn.some(function (m) { return m.passedAt; })) items.push('eLearning: no module passed yet. Agree which playbook to finish and test before the next check-in.');
    }
    if (s.open < 5) items.push('Only ' + s.open + ' open case' + (s.open === 1 ? '' : 's') + '. Agree how many new appointments to set this week.');
    else if (!s.by.lead.n && !s.by.appt.n) items.push('No prospects or appointments in the early stages. Plan where next month\'s cases come from.');
    items.push('Agree one action and the next check-in date.');
    return items;
  }
  function fillOneToOne(sub) {
    var host = $('ppOne'); if (!host) return;
    var keep = host.parentElement ? host.parentElement.scrollTop : 0;
    var list = cases().filter(function (c) { return c.owner === sub; }), s = summary(list), pr = prodRow(sub);
    var a = (state.resp.agents || []).find(function (x) { return x.subdomain === sub; }) || {};
    var log = a.coachingLog || [], last = log[log.length - 1];
    var items = agenda(sub, list, s, pr, last);
    state.agendaText = items.map(function (t, i) { return (i + 1) + '. ' + t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }).join('\n');
    var html = '<div class="pp-oh"><div><h2>One-to-one: ' + esc(memberName(sub)) + '</h2><p class="sub">' + esc(dateStr(new Date().toISOString())) +
      (last ? ' · last one-to-one ' + esc(dateStr(last.timestamp)) : ' · first one-to-one on the board') + '</p></div>' +
      '<div class="pb-tools pp-noprint"><button class="btn btn-ghost btn-small" data-pa="print">Print</button><button class="btn btn-ghost btn-small" data-pa="close1">Close</button></div></div>';
    if (pr) {
      html += '<div class="pp-prodline"><span>Year to date (' + esc(dateStr(state.resp.production.asOf)) + ')</span>' +
        '<b>RP ' + k(pr.ytd.api) + '</b><b>PRUcredit ' + k(pr.ytd.pc) + '</b><b>' + Math.round(pr.ytd.lives) + ' lives</b><b>Avg case ' + k(pr.avgCase) + '</b>' +
        (pr.rank ? '<span>' + ordinal(pr.rank.api) + ' on RP of ' + state.resp.production.count + '</span>' : '') + '</div>';
    } else if (state.resp.production && !state.resp.production.empty && !state.resp.production.locked) {
      html += '<div class="pp-prodline"><span>Not linked to a line in the production report yet. Link them when you next upload it.</span></div>';
    }
    var lr = state.resp.learning ? state.resp.learning[sub] : null;
    if (state.resp.learning) {
      var passed = (lr || []).filter(function (m) { return m.passedAt; });
      var todo = (lr || []).filter(function (m) { return !m.passedAt; });
      html += '<div class="pp-learn"><span>eLearning</span><b>' + passed.length + ' of 4 modules passed</b>' +
        (passed.length ? '<span class="pb-dim">' + passed.map(function (m) { return esc(m.short) + ' ' + m.best + '/' + m.total; }).join(' · ') + '</span>' : '') +
        (lr && todo.length ? '<span class="pb-dim">Not yet: ' + todo.map(function (m) { return esc(m.short) + (m.attempts ? ' (best ' + m.best + '/' + m.total + ')' : m.read ? ' (' + m.read + '/' + m.sections + ' read)' : ''); }).join(', ') + '</span>' : !lr ? '<span class="pb-dim">Not started</span>' : '') + '</div>';
    }
    html += '<div class="pp-sec"><div class="pp-sh">Agenda for today</div><ol class="pp-agenda">' + items.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ol></div>';
    html += '<div class="pp-sec"><div class="pp-sh">Their cases <button class="btn btn-outline btn-small pp-noprint" data-pa="add" data-sub="' + esc(sub) + '">+ Add case</button></div>' + caseList(list, sub) + '</div>';
    html += '<div class="pp-sec pp-noprint"><div class="pp-sh">Notes from today</div><div class="form-msg" id="ppNoteMsg"></div>' +
      '<form id="ppNote" class="coach-form"><div style="grid-column:1/-1;"><label>Discussion notes <button type="button" class="pp-link" data-pa="agenda">Copy the agenda in</button></label><textarea id="ppNoteText" required placeholder="What you talked about…"></textarea></div>' +
      '<div><label>Action item</label><input type="text" id="ppNoteAct" placeholder="e.g. Close KL and AT by Friday"></div>' +
      '<div><label>Next check-in</label><input type="date" id="ppNoteNext" value="' + plusDays(7) + '"></div>' +
      '<div class="coach-form-actions"><button type="submit" class="btn btn-solid btn-small" id="ppNoteGo">Save one-to-one</button></div></form></div>';
    if (log.length) {
      html += '<div class="pp-sec"><div class="pp-sh">Earlier one-to-ones</div>' + log.slice(-5).reverse().map(function (e) {
        return '<div class="coach-log-entry"><div class="coach-log-date">' + esc(dateStr(e.timestamp)) + '</div><div class="coach-log-note">' + esc(e.note).replace(/\n/g, '<br>') + '</div>' +
          (e.actionItem ? '<div class="coach-log-action">Action: ' + esc(e.actionItem) + '</div>' : '') + (e.nextCheckIn ? '<div class="coach-log-checkin">Next check-in: ' + esc(dateStr(e.nextCheckIn)) + '</div>' : '') + '</div>';
      }).join('') + '</div>';
    }
    // keep what the coach was typing if the page refreshes under them
    var draft = $('ppNoteText') ? { t: $('ppNoteText').value, a: $('ppNoteAct').value, n: $('ppNoteNext').value } : null;
    host.innerHTML = html;
    if (draft) { $('ppNoteText').value = draft.t; $('ppNoteAct').value = draft.a; $('ppNoteNext').value = draft.n; }
    if (host.parentElement) host.parentElement.scrollTop = keep;
    $('ppNote').onsubmit = function (e) { e.preventDefault(); saveNote(sub); };
  }
  function ordinal(n) { var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function plusDays(n) { var d = new Date(Date.now() + n * 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function saveNote(sub) {
    var btn = $('ppNoteGo'), msg = $('ppNoteMsg');
    btn.disabled = true; btn.textContent = 'Saving…';
    fetch('/api/inventory', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
      body: JSON.stringify({ type: 'coaching', targetSubdomain: sub, note: $('ppNoteText').value, actionItem: $('ppNoteAct').value, nextCheckIn: $('ppNoteNext').value }),
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); }).then(function (x) {
      if (!x.ok) throw new Error(x.j.error === 'Agent not found' ? memberName(sub) + ' has no board entry yet. Ask them to use "Update My Numbers" once, then save again.' : x.j.error || 'Could not save');
      $('ppNoteText').value = ''; $('ppNoteAct').value = '';
      return reload();
    }).then(function () {
      var m = $('ppNoteMsg'); if (m) { m.className = 'form-msg success'; m.textContent = 'Saved. ' + memberName(sub) + ' will see the action item and check-in date on their board.'; }
    }).catch(function (e) { msg.className = 'form-msg error'; msg.textContent = e.message; btn.disabled = false; btn.textContent = 'Save one-to-one'; });
  }

  // ── add / edit a case ──
  function openCase(c, preset) {
    c = c || {}; preset = preset || {};
    var coach = state.ctx.coach && state.resp.isAdmin;
    var stage = preset.stage || c.stage || 'lead';
    var owner = c.owner || preset.owner || (coach ? '' : state.resp.me);
    var html = '<h2>' + (preset.stage && c.id ? esc(c.client) + ': move to ' + esc(BY[preset.stage].label) : c.id ? 'Edit case' : 'Add a case') + '</h2><p class="sub">' + (preset.stage && c.id ? 'What is the next step at this stage, and when?' : 'Use the client\'s initials or a nickname, not their full name or NRIC.') + '</p><div class="form-msg" id="ppMsg"></div><form id="ppForm">' +
      (coach ? '<div class="field"><label>Consultant</label><select id="ppOwner" required><option value="">Choose…</option>' + state.members.map(function (m) { return '<option value="' + esc(m.subdomain) + '"' + (m.subdomain === owner ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</select></div>' : '') +
      '<div class="field-row"><div class="field"><label>Client</label><input id="ppClient" maxlength="40" required placeholder="e.g. KL or Uncle Tan" value="' + esc(c.client || '') + '"></div>' +
      '<div class="field"><label>Product</label><input id="ppProd" maxlength="60" list="ppProds" placeholder="e.g. PRUActive Saver III" value="' + esc(c.product || '') + '"><datalist id="ppProds">' + productHints() + '</datalist></div></div>' +
      '<div class="field-row"><div class="field"><label>Stage</label><select id="ppStage">' + STAGES.map(function (s) { return '<option value="' + s.k + '"' + (s.k === stage ? ' selected' : '') + '>' + esc(s.label) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>Where it came from</label><select id="ppSrc"><option value="">—</option>' + SOURCES.map(function (x) { return '<option' + (x === c.source ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="field-row pp-3"><div class="field"><label>RP (annual)</label><input type="number" id="ppRp" min="0" step="0.01" value="' + (c.rp || '') + '" placeholder="S$"></div>' +
      '<div class="field"><label>PRUcredit</label><input type="number" id="ppPc" min="0" step="0.01" value="' + (c.pc || '') + '" placeholder="S$"></div>' +
      '<div class="field"><label>Lives</label><input type="number" id="ppLives" min="1" max="50" step="1" value="' + (c.lives || 1) + '"></div></div>' +
      '<div class="field-row"><div class="field"><label>Next step</label><input id="ppNext" maxlength="140" placeholder="e.g. Present proposal" value="' + esc(preset.clearNext ? '' : c.nextStep || '') + '"></div>' +
      '<div class="field"><label>Next step date</label><input type="date" id="ppNextDate" value="' + esc(preset.clearNext ? '' : c.nextDate || '') + '"></div></div>' +
      '<div class="field" id="ppLostRow" style="display:none"><label>Why not proceeding</label><input id="ppLost" maxlength="80" placeholder="e.g. Bought elsewhere, budget, no response" value="' + esc(c.lostReason || '') + '"></div>' +
      '<div class="modal-actions">' + (c.id ? '<button type="button" class="btn btn-ghost pp-del" id="ppDel">Delete</button><span style="flex:1"></span>' : '') +
      '<button type="button" class="btn btn-ghost" data-close>Cancel</button><button type="submit" class="btn btn-solid" id="ppGo">Save case</button></div></form>';
    modal('ppEdit', html);
    var sync = function () { var v = $('ppStage').value; $('ppLostRow').style.display = v === 'lost' ? '' : 'none'; };
    $('ppStage').onchange = sync; sync();
    (preset.clearNext ? $('ppNext') : $('ppClient')).focus();
    $('ppForm').onsubmit = function (e) {
      e.preventDefault();
      var body = { client: $('ppClient').value, product: $('ppProd').value, stage: $('ppStage').value, source: $('ppSrc').value, rp: $('ppRp').value, pc: $('ppPc').value, lives: $('ppLives').value, nextStep: $('ppNext').value, nextDate: $('ppNextDate').value, lostReason: $('ppLost').value };
      if ($('ppOwner')) body.owner = $('ppOwner').value;
      saveCase({ action: 'save', id: c.id, case: body }, $('ppGo'));
    };
    if ($('ppDel')) $('ppDel').onclick = function () {
      if (!confirm('Delete the case for ' + c.client + '? This cannot be undone. (To keep a record, set the stage to "Not proceeding" instead.)')) return;
      saveCase({ action: 'delete', id: c.id }, $('ppDel'));
    };
  }
  function productHints() {
    var seen = {};
    return cases().map(function (c) { return c.product; }).filter(function (p) { if (!p || seen[p]) return false; seen[p] = 1; return true; }).slice(0, 40)
      .map(function (p) { return '<option value="' + esc(p) + '">'; }).join('');
  }
  function saveCase(payload, btn) {
    var label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    payload.type = 'case';
    return fetch('/api/inventory', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) throw new Error(x.j.error || 'Could not save the case');
        closeModal('ppEdit');
        return reload();
      })
      .catch(function (e) {
        var m = $('ppMsg');
        if (m) { m.className = 'form-msg error'; m.textContent = e.message; } else alert(e.message);
        if (btn) { btn.disabled = false; btn.textContent = label; }
      });
  }
  function advance(id) {
    var c = caseById(id); if (!c) return;
    var nx = STAGES[BY[c.stage].i + 1]; if (!nx) return;
    if (nx.k === 'issued') {
      if (!confirm('Mark ' + c.client + ' (' + money(c.rp) + ') as issued?')) return;
      saveCase({ action: 'save', id: c.id, case: Object.assign({}, c, { stage: 'issued' }) });
      return;
    }
    openCase(c, { stage: nx.k, clearNext: true }); // moving on: agree the next step for the new stage
  }

  // ── clicks ──
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-pa]'); if (!t) return;
    var a = t.dataset.pa;
    if (a === 'add') return openCase(null, { owner: t.dataset.sub || (state.openSub && $('ppModal') && t.closest('#ppModal') ? state.openSub : '') });
    if (a === 'edit') return openCase(caseById(t.dataset.id));
    if (a === 'advance') return advance(t.dataset.id);
    if (a === 'one') return openOneToOne(t.dataset.sub);
    if (a === 'close1') { state.openSub = null; state.view = 'open'; state.stage = null; closeModal('ppModal'); return render(state.resp, state.ctx); }
    if (a === 'print') { document.body.classList.add('pp-printing'); window.print(); setTimeout(function () { document.body.classList.remove('pp-printing'); }, 500); return; }
    if (a === 'agenda') { var ta = $('ppNoteText'); if (ta) { ta.value = (ta.value ? ta.value + '\n\n' : '') + state.agendaText; ta.focus(); } return; }
    if (a === 'tsort') { state.teamSort = t.dataset.k; return render(state.resp, state.ctx); }
    if (a === 'view' || a === 'stage') {
      if (a === 'view') state.view = t.dataset.k; else { state.stage = state.stage === t.dataset.k ? null : (t.dataset.k || null); if (state.stage && state.view === 'closed') state.view = 'open'; }
      if (t.closest('#ppModal')) return fillOneToOne(state.openSub);
      return render(state.resp, state.ctx);
    }
  });

  function modal(id, inner, cls) {
    closeModal(id);
    var o = document.createElement('div');
    o.className = 'modal-overlay open'; o.id = id;
    o.innerHTML = '<div class="modal ' + (cls || '') + '">' + inner + '</div>';
    o.addEventListener('click', function (e) {
      if (e.target === o || e.target.hasAttribute('data-close')) {
        if (id === 'ppModal') { state.openSub = null; state.view = 'open'; state.stage = null; render(state.resp, state.ctx); }
        closeModal(id);
      }
    });
    document.body.appendChild(o);
  }
  function closeModal(id) { var o = $(id); if (o) o.remove(); }

  var css = '' +
    '#pipeSection{margin-bottom:2rem}.pp-card{padding:1.2rem 1.4rem}' +
    '.pp-head{display:flex;justify-content:space-between;align-items:flex-end;gap:1rem;flex-wrap:wrap;margin-bottom:0.9rem}' +
    '.pp-action{display:flex;flex-wrap:wrap;gap:0.3rem 0.9rem;align-items:baseline;background:#FBF5E8;border-left:3px solid var(--accent);padding:0.6rem 0.9rem;border-radius:var(--radius);font-size:0.84rem;margin-bottom:0.9rem}' +
    '.pp-al{font-size:0.64rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--muted)}.pp-ci{font-size:0.78rem;color:var(--mid)}.pp-ci.late{color:var(--red-tx);font-weight:600}' +
    '.pp-tiles{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:1px;background:var(--border);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;margin-bottom:0.9rem}@media(max-width:820px){.pp-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.pp-tile:last-child{grid-column:1/-1}}' +
    '.pp-tile{background:#fff;padding:0.7rem 0.9rem}.pp-tl{font-size:0.62rem;letter-spacing:0.1em;text-transform:uppercase;color:var(--muted)}.pp-tv{font-family:Lora,serif;font-size:1.25rem;font-weight:600;color:var(--dark);margin:1px 0}.pp-ts{font-size:0.7rem;color:var(--mid)}' +
    '.pp-strip{display:flex;align-items:stretch;gap:4px;overflow-x:auto;margin-bottom:0.8rem;padding-bottom:2px}.pp-arrow{align-self:center;color:var(--muted)}' +
    '.pp-stage{flex:1 1 0;min-width:92px;display:flex;flex-direction:column;align-items:flex-start;border:1px solid var(--border);background:#fff;border-radius:var(--radius);padding:0.45rem 0.6rem;font:inherit;cursor:pointer;text-align:left}' +
    '.pp-stage.on{border-color:var(--accent);background:#FBF5E8}.pp-static{cursor:default}.pp-sn{font-family:Lora,serif;font-size:1.1rem;font-weight:600;line-height:1.1}.pp-sl{font-size:0.66rem;color:var(--mid);white-space:nowrap}.pp-sr{font-size:0.66rem;color:var(--accent-dark);min-height:1em}' +
    '.pp-table td{vertical-align:top}.pp-table th.r{text-align:right}.pp-client{font-weight:600}.pp-prod{font-size:0.72rem;color:var(--muted)}.num-cell .pp-prod{white-space:nowrap}' +
    '.pp-flags{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}.pp-flags span{font-size:0.64rem;font-weight:600;color:var(--red-tx);background:var(--red-bg);border-radius:8px;padding:1px 7px}' +
    'tr.pp-flag td:first-child{box-shadow:inset 3px 0 0 var(--red-tx)}.pp-next{font-size:0.8rem;max-width:220px}.pp-nd{font-size:0.7rem;color:var(--muted)}.pp-nd.late{color:var(--red-tx);font-weight:600}' +
    '.pp-acts{white-space:nowrap;text-align:right}.pp-table .btn{white-space:nowrap}.pp-acts .btn{margin-left:4px}' +
    '.pp-pill{font-size:0.66rem;font-weight:600;padding:2px 9px;border-radius:10px;white-space:nowrap;background:#eee;color:#555}' +
    '.pp-lead,.pp-appt{background:#EEF2F7;color:#3B5675}.pp-factfind,.pp-proposal{background:#FBF1DC;color:#8A6416}.pp-submitted,.pp-pending{background:#E6F0FA;color:#1F5C99}.pp-issued{background:var(--green-bg);color:var(--green-tx)}.pp-lost{background:#F1F1F1;color:#777}' +
    '.pp-red{color:var(--red-tx);font-weight:600}.pp-amber{color:var(--amber-tx);font-weight:600}.pp-small{font-size:0.78rem}.pp-empty{font-size:0.85rem;color:var(--muted);padding:1.2rem;text-align:center;border:1px dashed var(--border);border-radius:var(--radius)}' +
    '.modal.pp-xwide{max-width:1040px;width:96vw;max-height:92vh;overflow:auto}.pp-oh{display:flex;justify-content:space-between;align-items:flex-start;gap:1rem}' +
    '.pp-prodline{display:flex;flex-wrap:wrap;gap:0.3rem 1rem;align-items:baseline;background:linear-gradient(135deg,#1C1A17,#2C2318);color:rgba(255,255,255,0.65);border-radius:var(--radius);padding:0.7rem 1rem;font-size:0.78rem;margin-bottom:1rem}.pp-prodline b{color:var(--accent-light);font-family:Lora,serif;font-size:0.95rem}' +
    '.pp-learn{display:flex;flex-wrap:wrap;gap:0.3rem 1rem;align-items:baseline;border:1px solid var(--border);border-radius:var(--radius);padding:0.55rem 1rem;font-size:0.8rem;margin-bottom:0.6rem}.pp-learn>span:first-child{font-size:0.62rem;letter-spacing:0.1em;text-transform:uppercase;color:var(--muted)}' +
    '.pp-sec{margin-top:1.1rem}.pp-sh{font-family:Lora,serif;font-weight:600;font-size:0.98rem;margin-bottom:0.5rem;display:flex;align-items:center;gap:0.6rem}' +
    '.pp-agenda{padding-left:1.3rem;font-size:0.84rem;display:grid;gap:0.35rem}.pp-agenda b{color:var(--dark)}' +
    '.pp-link{background:none;border:none;color:var(--accent-dark);font:inherit;font-size:0.66rem;text-decoration:underline;cursor:pointer;margin-left:6px;text-transform:none;letter-spacing:0}' +
    '.field-row.pp-3{grid-template-columns:1fr 1fr 0.6fr}.pp-del{color:var(--red-tx)}' +
    '@media print{body.pp-printing>*:not(#ppModal){display:none!important}body.pp-printing #ppModal{position:static;background:none;display:block}body.pp-printing #ppModal .modal{max-width:none;width:auto;max-height:none;overflow:visible;box-shadow:none}body.pp-printing .pp-noprint,body.pp-printing .pp-acts,body.pp-printing .pb-bar{display:none!important}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  window.PipelineBoard = { render: render, flagsFor: flagsFor, summary: summary, flagsOf: flagsOf, STAGES: STAGES };
  loadMembers().then(function () { if (state.resp) render(state.resp, state.ctx); });
})();
