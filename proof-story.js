/* =====================================================================
   proof-story.js — Step 6 "Proof": Story / Calendar / Photos / Body
   ---------------------------------------------------------------------
   Loaded BEFORE the main inline script, so nothing here touches a main
   global at load time. Every app global (state, esc, Coach, streaks,
   sessionVolume, _doneSets, …) is read inside a function, at call time,
   behind a typeof guard with an identical local fallback — that is also
   what lets the pure logic run standalone in Node against the real
   coach.js. Global lexical `let`s (modal, historyDetail) are assigned
   bare at call time, exactly as the inline script assigns them.

   COUNTING — one set of rules, the app's, never a second opinion:
   · History is state.sessions only (never the draft), real calendar
     dates only, future sessions excluded (the v44 rule everywhere).
   · Tonnage / volume = sessionVolume(): done NON-warm-up sets, drop
     sets included, bodyweight reps counting 1 unit each (the app's
     _setVolumeLb convention, so this screen always sums to History).
   · Working sets = _doneSets() (main + failure, done) — the same
     number Progress calls "Sets finished". Drop sets are reported
     beside it, never silently folded in. Reps include drop sets and
     say so. Warm-ups count for nothing here, as everywhere.
   · Streaks = the existing streaks() (schedule-aware, optional days
     only add, today-not-done never breaks it, best >= current). This
     module never invents a second streak.
   · e1RM = Coach.e1rm / Coach.e1rmValid (gating sets only, 1–10 reps
     for a headline number). Drop and warm-up sets set no record.

   PR DEFINITION (honest, documented in the UI too): walking history in
   chronological order, a PR is a session in which an exercise's best
   gating estimated 1-rep max strictly beats every earlier session's best.
   The first valid exposure is a baseline, not a PR (Coach.detectPRs
   is silent on first exposure for the same reason). At most one PR per
   exercise per session, however many sets beat the old mark. Weighted
   lifts only — bodyweight rep records are real, but they are not e1RM
   PRs and are not counted here. Coach.ASSISTED_IDS are excluded: on an
   assisted pull-up more logged load can mean an easier set. A PR in a
   calendar year is judged against ALL earlier history, not just that
   year, so January never manufactures records.

   SHARE CARDS — the hard rule, enforced by construction: a card is
   built from a plain model object whose fields are training numbers
   only (sessions, sets, reps, volume, lift loads, dates, streaks).
   The model builder never reads state.health, bodyweight, measurements,
   check-ins, effort/RIR and the session effort rating (index.html: effort is "NEVER in CSV or any
   future share card"), cardio RPE, energy, pain/adjustment detail,
   session notes, or any personal name — the app stores no name and
   this module adds none. Bodyweight is never on a card in any form;
   unloaded sets render as "× 12 reps". No progress photo on a card in
   v1 (a deliberate deferral: a photo is the one thing that should
   need an explicit per-card pick, and that picker is its own design).
   _test.cardLines(type) returns every string the canvas draws, so a
   test can prove no health number or word is among them. Cards are
   rendered on-device; there are no network calls in this file.

   STRENGTH STANDARDS: rounded bodyweight multiples in the style of
   the widely published Rippetoe/Kilgore tables (Practical
   Programming, and the ExRx republication of them), taken at mid
   bodyweights and rounded hard on purpose. They are labelled rough
   published standards, never percentiles — no proprietary table is
   reproduced and no precision is claimed the source does not have.
   The app stores no sex field, so the user picks which published set
   to compare against; that one word is kept in localStorage on this
   device only (coordinator: clear it in delete-all-data). Only the
   four barbell lifts the tables actually cover, only their exact
   exercise ids — a Romanian deadlift is never graded as a deadlift.
   ===================================================================== */
(function (root) {
  'use strict';

  var LB_PER_KG = 2.20462262;
  var STD_KEY = 'forge-proof-standards-v1';

  /* ---------------- module-local view state ---------------- */
  var tab = 'story';            // story | calendar | photos | body
  var period = 'all';           // 'all' | 'YYYY'
  var calAll = false;           // calendar: last 12 months vs everything
  var cardCache = null;         // {type, model, dataUrl, blob} — preview

  /* ---------------- app globals, read at call time ---------------- */
  function appState() { return (typeof state !== 'undefined' && state) ? state : { sessions: [], units: 'lb' }; }
  function E(s) {
    if (typeof esc === 'function') return esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function IC(n) { return (typeof ic === 'function') ? ic(n) : ''; }
  function toast(t) { if (typeof showToast === 'function') showToast(t); }
  function rerender() { if (typeof render === 'function') render(); }
  function coach() { return (typeof Coach !== 'undefined' && Coach) ? Coach : null; }

  function todayKey() {
    if (typeof todayLocal === 'function') return todayLocal();
    var d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  }
  function isRealDate(v) {
    if (typeof _isRealDate === 'function') return _isRealDate(v);
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var p = v.split('-').map(Number), dt = new Date(p[0], p[1] - 1, p[2], 12);
    return dt.getFullYear() === p[0] && dt.getMonth() === p[1] - 1 && dt.getDate() === p[2];
  }
  function dObj(s) { return (typeof dateObj === 'function') ? dateObj(s) : new Date(s + 'T12:00:00'); }
  function keyOf(d) {
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  }
  function shiftKey(k, days) {
    if (typeof _shiftKey === 'function') return _shiftKey(k, days);
    var d = dObj(k); d.setDate(d.getDate() + days); return keyOf(d);
  }
  function daysBetween(a, b) { return Math.round((dObj(b) - dObj(a)) / 86400000); }
  function fDate(s) {
    if (typeof fmtDate === 'function') return fmtDate(s);
    return dObj(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function fLong(s) {
    if (typeof fmtLong === 'function') return fmtLong(s);
    return dObj(s).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }
  function fDayYear(s) {
    return dObj(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function monthLabel(y, m) {
    return new Date(y, m, 15, 12).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  /* ---------------- context: the one place data enters ----------------
     opts may override any of it (tests do); defaults are the live app. */
  function ctx(opts) {
    opts = (opts && typeof opts === 'object') ? opts : {};
    var today = isRealDate(opts.today) ? opts.today : todayKey();
    var u = opts.unit === 'kg' || opts.unit === 'lb' ? opts.unit
      : (typeof unit === 'function' ? unit() : (appState().units === 'kg' ? 'kg' : 'lb'));
    var raw = Array.isArray(opts.sessions) ? opts.sessions : (appState().sessions || []);
    var sessions = raw.filter(function (s) {
      return s && typeof s === 'object' && isRealDate(s.date) && s.date <= today && Array.isArray(s.exercises);
    }).slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      var f = (Number(a.finishedAt) || 0) - (Number(b.finishedAt) || 0);
      if (f) return f;
      return String(a.id || '') < String(b.id || '') ? -1 : 1;
    });
    return {
      opts: opts, today: today, unit: u, sessions: sessions,
      exName: typeof opts.exName === 'function' ? opts.exName : function (id) {
        if (typeof exFor === 'function') { var e = exFor(id); if (e && e.name) return e.name; }
        return String(id || 'Exercise');
      },
      muscle: typeof opts.muscle === 'function' ? opts.muscle : function (id) {
        if (typeof muscleOf === 'function') {
          var k = muscleOf(id);
          var label = (typeof PART_LABELS !== 'undefined' && PART_LABELS && PART_LABELS[k]) || null;
          return { key: k, label: label || 'Full body' };
        }
        return { key: 'other', label: 'Full body' };
      },
      streaks: function () {
        if (opts.streaks && typeof opts.streaks === 'object')
          return { current: Number(opts.streaks.current) || 0, best: Number(opts.streaks.best) || 0 };
        try { if (typeof streaks === 'function') { var s = streaks(); if (s) return { current: s.current || 0, best: s.best || 0 }; } } catch (e) { /* fall through */ }
        return { current: 0, best: 0 };
      },
      /* v96: what the share cards may know about the session's
         program — the name and week the session itself stored
         (makeDraft writes programName/programWeek; the import
         normalizer keeps both), plus the program's week count.
         Null unless all three are known: the card never guesses
         a program line. */
      programFor: function (s) {
        if (typeof opts.programFor === 'function') {
          try { return opts.programFor(s) || null; } catch (e) { return null; }
        }
        if (!s || typeof s !== 'object') return null;
        var name = typeof s.programName === 'string' ? s.programName.trim() : '';
        var week = Math.round(Number(s.programWeek) || 0);
        if (!name || !(week >= 1) || !s.programId) return null;
        var weeks = 0;
        try {
          if (typeof programById === 'function') {
            var p = programById(s.programId);
            if (p && Number(p.weeks) > 0) weeks = Math.round(Number(p.weeks));
          }
        } catch (e) { /* fall through to the run */ }
        if (!weeks) {
          var st = appState(), runs = [];
          if (st.programRun) runs.push(st.programRun);
          if (Array.isArray(st.programRuns)) runs = runs.concat(st.programRuns);
          for (var i = 0; i < runs.length; i++)
            if (runs[i] && runs[i].programId === s.programId && Number(runs[i].weeks) > 0) { weeks = Math.round(Number(runs[i].weeks)); break; }
        }
        if (!weeks) return null;
        return { name: cap(name, 44), week: Math.min(week, weeks), weeks: weeks };
      },
      /* v96: the profile bodyweight, ONLY as a scoring input to
         Coach's record detection for the one assisted exercise —
         the same input the in-app badges use. It is never put in
         a card model and never drawn; without it Coach falls back
         to least-help records, exactly as it does in the app. */
      bodyweightLb: (typeof opts.bodyweightLb === 'number' && isFinite(opts.bodyweightLb))
        ? opts.bodyweightLb : undefined
    };
  }

  /* ---------------- set counting (app functions first) ---------------- */
  function isWarm(t) { return (typeof _isWarmup === 'function') ? _isWarmup(t) : Boolean(t) && t.type === 'warmup'; }
  function isDrop(t) { return (typeof _isDrop === 'function') ? _isDrop(t) : Boolean(t) && t.type === 'drop'; }
  function doneMain(e) {
    if (typeof _doneSets === 'function') return _doneSets(e);
    return ((e && e.sets) || []).filter(function (t) { return t && t.done && !isWarm(t) && !isDrop(t); });
  }
  function doneVolume(e) {
    if (typeof _doneVolumeSets === 'function') return _doneVolumeSets(e);
    return ((e && e.sets) || []).filter(function (t) { return t && t.done && !isWarm(t); });
  }
  function repsOf(t) { var r = Number(t && t.reps); return Number.isFinite(r) && r > 0 ? r : 0; }
  function loadOf(t) { var w = Number(t && t.weightLb); return Number.isFinite(w) && w > 0 ? w : 0; }
  function volumeLb(s, u) {
    /* The live sessionVolume() is unit-aware through _setVolumeLb; only
       reuse it when it is describing the same unit we are reporting. */
    if (typeof sessionVolume === 'function' && (typeof unit !== 'function' || unit() === u)) {
      try { return sessionVolume(s) || 0; } catch (e) { /* fall through */ }
    }
    return ((s && s.exercises) || []).reduce(function (sum, e) {
      return sum + doneVolume(e).reduce(function (a, t) {
        var w = loadOf(t), r = repsOf(t);
        /* v63: same tonnage rule as the app — external load only */
        if (e.id === 'plank' || e.id === 'side-plank' || e.id === 'pull-up-assisted-pulldown') return a;
        return a + (w > 0 ? w * r : 0);
      }, 0);
    }, 0);
  }
  function e1rmOf(w, r) {
    var C = coach();
    if (C && C.e1rmValid && C.e1rm) return C.e1rmValid(w, r) ? C.e1rm(w, r) : null;
    r = Math.round(Number(r));
    if (!(w > 0) || r < 1 || r > 10) return null;
    if (r === 1) return w;
    return w * ((1 + r / 30) + 36 / (37 - r)) / 2; /* Coach's curve, verbatim */
  }
  function assistedIds() {
    var C = coach();
    return (C && Array.isArray(C.ASSISTED_IDS)) ? C.ASSISTED_IDS : ['pull-up-assisted-pulldown'];
  }
  /* v96: one set's tonnage, the app's rule (_setVolumeLb when the
     app is present, the same rule written out when it is not):
     external load only — assisted help is help, plank seconds are
     seconds, unloaded reps are reps. */
  function setVolLb(t, id) {
    if (typeof _setVolumeLb === 'function') { try { return _setVolumeLb(t, id) || 0; } catch (e) { /* fall through */ } }
    if (id === 'plank' || id === 'side-plank' || assistedIds().indexOf(id) >= 0) return 0;
    var w = loadOf(t), r = repsOf(t);
    return w > 0 ? w * r : 0;
  }
  /* The set topSetText() would name, as an object, so the full card
     can point at it in the drawn list. Same selection: the best
     gating e1RM among loaded main sets (load itself past ten reps),
     else the most-repeated unloaded set. */
  function topSetObj(e) {
    var main = doneMain(e).filter(function (t) { return repsOf(t) > 0; });
    if (!main.length) return null;
    var loaded = main.filter(function (t) { return loadOf(t) > 0; });
    if (loaded.length) {
      var best = loaded[0], bestScore = -1;
      loaded.forEach(function (t) {
        var v = e1rmOf(loadOf(t), repsOf(t));
        var score = v != null ? v : loadOf(t);
        if (score > bestScore) { bestScore = score; best = t; }
      });
      return best;
    }
    var top = main[0];
    main.forEach(function (t) { if (repsOf(t) > repsOf(top)) top = t; });
    return top;
  }
  /* v96 (design §3.4): the session's records from the SAME source
     the in-app badges use — Coach's PR detection, post-v94 — never
     this module's older e1RM walk, which excludes the assisted
     exercise by a rule v94 retired. The walk still serves the
     all-time surfaces (story and PR cards); session cards speak
     Coach's language. Per set, exactly as the badges compute it:
     priors are the sessions before this one, the candidates are
     this exercise's done gating sets up to and including the set
     being judged, and a record is any live PR. The app's own
     per-set choke point (coachPRsFor) is NOT used: it answers for
     the finish moment only — its editing check treats every
     saved session as being edited, so it would report no records
     for any saved session, ever. detectPRs with the same priors
     and the same settings gates IS the badges' engine. The
     bodyweight reaches Coach as a scoring input only (see
     ctx.bodyweightLb); no number Coach computes is put on a
     card — a record is a name and a count. */
  function sessionPRs(c, s) {
    var out = { ids: {}, names: [], count: 0 };
    var C = coach();
    if (!C || typeof C.detectPRs !== 'function' || !s) return out;
    /* The user's own switches govern the card exactly as they
       govern the badges: coach off, or records off, no records. */
    try {
      if (typeof coachOn === 'function' && !coachOn()) return out;
      if (typeof coachSettings === 'function' && coachSettings().prs === false) return out;
    } catch (e) { /* settings unreadable: judge the sets plainly */ }
    var idx = c.sessions.indexOf(s);
    var prior = idx > 0 ? c.sessions.slice(0, idx) : [];
    var bw = c.bodyweightLb;
    if (bw === undefined && typeof coachBodyweightLb === 'function') {
      try { bw = coachBodyweightLb(); } catch (e) { bw = null; }
    }
    (s.exercises || []).forEach(function (e) {
      if (!e || !e.id || out.ids[e.id]) return;
      var sets = Array.isArray(e.sets) ? e.sets : [];
      var hit = false;
      for (var j = 0; j < sets.length && !hit; j++) {
        var t = sets[j];
        if (!t || !t.done || isWarm(t) || isDrop(t)) continue;
        var upto = sets.slice(0, j + 1).filter(function (x) { return x && x.done && !isWarm(x) && !isDrop(x); });
        var prs = [];
        try {
          prs = C.detectPRs(prior, e.id, t, upto.length ? upto : [t],
            { bodyweightLb: bw == null ? null : bw })
            .filter(function (p) { return p && p.live; });
        } catch (err) { prs = []; }
        if (prs.length) hit = true;
      }
      if (hit) { out.ids[e.id] = true; out.names.push(cap(c.exName(e.id), 36)); out.count++; }
    });
    return out;
  }
  /* The program context line, or '' when the session is not part
     of a run whose week count is known. */
  function programLineFor(c, s) {
    var p = null;
    try { p = c.programFor(s); } catch (e) { p = null; }
    if (!p || !p.name || !(p.week >= 1) || !(p.weeks >= 1)) return '';
    return p.name + ' — Week ' + p.week + ' of ' + p.weeks;
  }

  /* ---------------- formatting ---------------- */
  function toUnit(lb, u) { return u === 'kg' ? (Number(lb) || 0) / LB_PER_KG : (Number(lb) || 0); }
  function n0(v) { return Math.round(Number(v) || 0).toLocaleString(); }
  function fVol(lb, u) {
    if (typeof fmtVolume === 'function' && (typeof unit !== 'function' || unit() === u)) return fmtVolume(lb);
    return n0(toUnit(lb, u)) + ' ' + u;
  }
  function fLoad(lb, u) {
    var v = toUnit(lb, u);
    v = Math.round(v * 10) / 10;
    return (Number.isInteger(v) ? v.toLocaleString() : String(v)) + ' ' + u;
  }
  function fLoad0(lb, u) { return n0(toUnit(lb, u)) + ' ' + u; }
  function plural(n, one, many) { return n === 1 ? one : (many || one + 's'); }
  function cap(s, n) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
  }

  /* =====================================================================
     Pure logic: PR walk, story stats, calendar, milestones, standards
     ===================================================================== */

  /* Best gating e1RM in one exercise record, with the set that did it. */
  function bestE1rmIn(e) {
    var best = null;
    doneMain(e).forEach(function (t) {
      var w = loadOf(t), r = repsOf(t);
      if (!w || !r) return;
      var v = e1rmOf(w, r);
      if (v != null && (!best || v > best.e1rmLb)) best = { e1rmLb: v, weightLb: w, reps: r };
    });
    return best;
  }

  /* One chronological walk producing everything strength-shaped:
     PR events, and per-exercise first/best/latest valid e1RM. */
  function strengthWalk(c) {
    var assisted = assistedIds();
    var byEx = {}, prs = [];
    c.sessions.forEach(function (s) {
      (s.exercises || []).forEach(function (e) {
        if (!e || !e.id || assisted.indexOf(e.id) >= 0 || e.id === 'plank' || e.id === 'side-plank') return; /* v63: seconds are not reps */
        var b = bestE1rmIn(e);
        if (!b) return;
        var rec = byEx[e.id];
        if (!rec) {
          byEx[e.id] = {
            id: e.id, exposures: 1,
            first: { date: s.date, e1rmLb: b.e1rmLb, weightLb: b.weightLb, reps: b.reps },
            best: { date: s.date, e1rmLb: b.e1rmLb, weightLb: b.weightLb, reps: b.reps },
            series: [{ date: s.date, sessionId: s.id, e1rmLb: b.e1rmLb, weightLb: b.weightLb, reps: b.reps }]
          };
          return; /* baseline — never a PR */
        }
        rec.exposures++;
        rec.series.push({ date: s.date, sessionId: s.id, e1rmLb: b.e1rmLb, weightLb: b.weightLb, reps: b.reps });
        if (b.e1rmLb > rec.best.e1rmLb + 0.01) {
          prs.push({
            exerciseId: e.id, date: s.date, sessionId: s.id,
            e1rmLb: b.e1rmLb, previousLb: rec.best.e1rmLb, previousDate: rec.best.date,
            gainLb: b.e1rmLb - rec.best.e1rmLb,
            gainPct: rec.best.e1rmLb > 0 ? (b.e1rmLb - rec.best.e1rmLb) / rec.best.e1rmLb * 100 : 0,
            weightLb: b.weightLb, reps: b.reps
          });
          rec.best = { date: s.date, e1rmLb: b.e1rmLb, weightLb: b.weightLb, reps: b.reps };
        }
      });
    });
    return { byExercise: byEx, prs: prs };
  }

  var SESSION_MILESTONES = [1, 5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000];
  var TONNAGE_MILESTONES = [10000, 25000, 50000, 100000, 250000, 500000, 1000000, 2000000, 5000000, 10000000];
  var PR_MILESTONES = [1, 5, 10, 25, 50, 100, 200, 300, 500];

  function milestoneRow(kind, value, thresholds, label) {
    var achieved = thresholds.filter(function (t) { return value >= t; });
    var next = thresholds.filter(function (t) { return value < t; })[0];
    return {
      kind: kind, value: value,
      achieved: achieved.map(function (t) { return { at: t, label: label(t) }; }),
      latest: achieved.length ? { at: achieved[achieved.length - 1], label: label(achieved[achieved.length - 1]) } : null,
      next: next == null ? null : {
        at: next, label: label(next), toGo: next - value,
        pct: Math.max(0, Math.min(100, value / next * 100))
      }
    };
  }
  function milestonesFor(sessions, tonnageDisplay, prCount, u) {
    return [
      milestoneRow('sessions', sessions, SESSION_MILESTONES, function (t) { return t + ' ' + plural(t, 'session'); }),
      /* v63: milestones are masses, not numerals — kg users no longer need 2.2x the work */
      milestoneRow('tonnage', Math.round(tonnageDisplay),
        TONNAGE_MILESTONES.map(function (t) { return u === 'kg' ? Math.round(t / 2.20462262 / 500) * 500 : t; }),
        function (t) { return t.toLocaleString() + ' ' + u + ' moved'; }),
      milestoneRow('prs', prCount, PR_MILESTONES, function (t) { return t + ' ' + plural(t, 'PR'); })
    ];
  }

  /* Fun, but the maths is real: approximate published masses, and the
     copy always says the total was added up rep by rep. */
  var EQUIVALENTS = [
    { lb: 1000, what: 'a grand piano' },
    { lb: 4000, what: 'a typical car' },
    { lb: 11000, what: 'an African elephant' },
    { lb: 28000, what: 'an empty city bus' },
    { lb: 90000, what: 'an empty Boeing 737' },
    { lb: 300000, what: 'a blue whale' },
    { lb: 925000, what: 'the International Space Station' },
    { lb: 22300000, what: 'the Eiffel Tower' }
  ];
  function equivalent(tonnageLb) {
    var t = Number(tonnageLb) || 0;
    if (t < 1500) return null;
    var pick = EQUIVALENTS[0];
    EQUIVALENTS.forEach(function (r) { if (t / r.lb >= 2) pick = r; });
    var count = t / pick.lb;
    var shown = count < 10 ? String(Math.round(count * 10) / 10).replace(/\.0$/, '') : n0(count);
    return {
      what: pick.what, refLb: pick.lb, count: count,
      text: 'about ' + shown + '× the mass of ' + pick.what + ', added up rep by rep'
    };
  }

  function storyStats(opts) {
    if (typeof opts === 'string') opts = { period: opts };
    var c = ctx(opts);
    var want = (opts && opts.period) || 'all';
    var year = /^\d{4}$/.test(String(want)) ? String(want) : null;
    var all = c.sessions;
    var years = [];
    all.forEach(function (s) { var y = s.date.slice(0, 4); if (years.indexOf(y) < 0) years.push(y); });
    years.sort();
    if (year && years.indexOf(year) < 0) year = null;
    var inPeriod = year ? all.filter(function (s) { return s.date.slice(0, 4) === year; }) : all;
    var walk = strengthWalk(c);
    var prs = year ? walk.prs.filter(function (p) { return p.date.slice(0, 4) === year; }) : walk.prs;

    var st = {
      period: year || 'all', years: years, unit: c.unit, today: c.today,
      sessions: inPeriod.length, allSessions: all.length,
      firstDate: all.length ? all[0].date : null,
      lastDate: all.length ? all[all.length - 1].date : null,
      periodFirst: inPeriod.length ? inPeriod[0].date : null,
      periodLast: inPeriod.length ? inPeriod[inPeriod.length - 1].date : null,
      tonnageLb: 0, workingSets: 0, dropSets: 0, volumeSets: 0,
      workingReps: 0, reps: 0, cardioMin: 0, durationMin: 0, durationSessions: 0,
      trainingDays: 0, daysPerWeek: 0,
      prCount: prs.length, prs: prs, allPrs: walk.prs,
      improvements: [], mostMuscle: null, mostExercise: null,
      streaks: c.streaks(), equivalent: null, milestones: [], empty: !all.length
    };
    if (!all.length) { st.milestones = milestonesFor(0, 0, 0, c.unit); return st; }

    var dates = {}, muscleSets = {}, exCount = {};
    inPeriod.forEach(function (s) {
      dates[s.date] = true;
      st.tonnageLb += volumeLb(s, c.unit);
      var cardio = Number(s.cardioMin);
      if (Number.isFinite(cardio) && cardio > 0) st.cardioMin += cardio;
      /* v59 QA BUG-11: over four hours is a draft left open, not training.
         v134: the read-side cap is 24 hours, matching saneDurationMin —
         finishNow still refuses to RECORD an automatic duration over
         240, so a value above it can only be one the user typed or
         corrected by hand, and a corrected duration counts here too. */
      if (s.durationMin != null && Number.isFinite(Number(s.durationMin)) && Number(s.durationMin) >= 1 && Number(s.durationMin) <= 1440) {
        st.durationMin += Number(s.durationMin); st.durationSessions++;
      }
      (s.exercises || []).forEach(function (e) {
        if (!e || !e.id) return;
        var main = doneMain(e), vol = doneVolume(e);
        var drops = vol.filter(isDrop);
        st.workingSets += main.length;
        st.dropSets += drops.length;
        st.volumeSets += vol.length;
        st.workingReps += main.reduce(function (a, t) { return a + repsOf(t); }, 0);
        st.reps += vol.reduce(function (a, t) { return a + repsOf(t); }, 0);
        if (vol.length) {
          var m = c.muscle(e.id);
          if (!muscleSets[m.key]) muscleSets[m.key] = { key: m.key, label: m.label, sets: 0, sessions: 0 };
          muscleSets[m.key].sets += vol.length; muscleSets[m.key].sessions++;
          if (!exCount[e.id]) exCount[e.id] = { id: e.id, name: c.exName(e.id), sessions: 0, sets: 0 };
          exCount[e.id].sessions++; exCount[e.id].sets += vol.length;
        }
      });
    });
    st.trainingDays = Object.keys(dates).length;

    /* Days per week over the span actually lived in: first session to
       today for all time (a layoff counts, honestly), the calendar
       year clipped to today and to when training began for a year.
       A seven-day floor keeps one session from reading as 7 a week. */
    var spanStart = st.firstDate, spanEnd = c.today;
    if (year) {
      spanStart = (year + '-01-01' > st.firstDate) ? year + '-01-01' : st.firstDate;
      spanEnd = (year + '-12-31' < c.today) ? year + '-12-31' : c.today;
    }
    var spanDays = Math.max(7, daysBetween(spanStart, spanEnd) + 1);
    st.daysPerWeek = st.trainingDays ? Math.round(st.trainingDays / (spanDays / 7) * 10) / 10 : 0;
    st.spanStart = spanStart; st.spanEnd = spanEnd;

    /* Biggest lift improvements: first valid e1RM in the period against
       the best in the period, two exposures minimum, real gain only. */
    Object.keys(walk.byExercise).forEach(function (id) {
      var series = walk.byExercise[id].series.filter(function (x) {
        return !year || x.date.slice(0, 4) === year;
      });
      if (series.length < 2) return;
      var first = series[0], best = series[0];
      series.forEach(function (x) { if (x.e1rmLb > best.e1rmLb) best = x; });
      var gain = best.e1rmLb - first.e1rmLb;
      if (gain <= 0.01) return;
      st.improvements.push({
        id: id, name: c.exName(id), exposures: series.length,
        firstLb: first.e1rmLb, firstDate: first.date,
        bestLb: best.e1rmLb, bestDate: best.date,
        gainLb: gain, gainPct: first.e1rmLb > 0 ? gain / first.e1rmLb * 100 : 0
      });
    });
    st.improvements.sort(function (a, b) { return b.gainLb - a.gainLb; });

    var muscles = Object.keys(muscleSets).map(function (k) { return muscleSets[k]; });
    var named = muscles.filter(function (m) { return m.key !== 'other'; });
    st.mostMuscle = (named.length ? named : muscles).sort(function (a, b) {
      return b.sets - a.sets || b.sessions - a.sessions;
    })[0] || null;
    st.mostExercise = Object.keys(exCount).map(function (k) { return exCount[k]; }).sort(function (a, b) {
      return b.sessions - a.sessions || b.sets - a.sets;
    })[0] || null;

    st.equivalent = equivalent(st.tonnageLb);
    /* Milestones are a lifetime thing even in a year view. */
    var lifeTonnage = year ? all.reduce(function (a, s) { return a + volumeLb(s, c.unit); }, 0) : st.tonnageLb;
    st.lifetimeTonnageLb = lifeTonnage;
    st.milestones = milestonesFor(all.length, toUnit(lifeTonnage, c.unit), walk.prs.length, c.unit);
    return st;
  }

  /* ---------------- calendar ---------------- */
  function calendarData(opts) {
    var c = ctx(opts);
    var showAll = Boolean(opts && opts.all);
    var byDate = {};
    c.sessions.forEach(function (s) {
      if (!byDate[s.date]) byDate[s.date] = { date: s.date, sessions: [], volumeLb: 0, sets: 0 };
      byDate[s.date].sessions.push(s);
      byDate[s.date].volumeLb += volumeLb(s, c.unit);
      byDate[s.date].sets += (s.exercises || []).reduce(function (a, e) { return a + doneMain(e).length; }, 0);
    });
    /* Intensity is the lifter against themselves: quartiles of their
       own training-day volumes, so a beginner's hard day is bright. */
    var vols = Object.keys(byDate).map(function (k) { return byDate[k].volumeLb; })
      .filter(function (v) { return v > 0; }).sort(function (a, b) { return a - b; });
    function q(p) {
      if (!vols.length) return 0;
      return vols[Math.min(vols.length - 1, Math.max(0, Math.floor(p * vols.length)))];
    }
    var thresholds = { q25: q(0.25), q50: q(0.5), q75: q(0.75), min: vols[0] || 0, max: vols[vols.length - 1] || 0 };
    function level(v) {
      if (!(v > 0)) return 1;                       /* cardio-only day: still a day */
      if (thresholds.max <= thresholds.min) return 3;
      return 1 + (v > thresholds.q25 ? 1 : 0) + (v > thresholds.q50 ? 1 : 0) + (v > thresholds.q75 ? 1 : 0);
    }

    var t = dObj(c.today);
    var endY = t.getFullYear(), endM = t.getMonth();
    var firstDate = c.sessions.length ? c.sessions[0].date : null;
    var startIdx = endY * 12 + endM - 11;
    if (firstDate) {
      var f = dObj(firstDate), firstIdx = f.getFullYear() * 12 + f.getMonth();
      startIdx = showAll ? firstIdx : Math.max(startIdx, firstIdx);
    } else {
      startIdx = endY * 12 + endM;
    }
    var months = [];
    for (var idx = startIdx; idx <= endY * 12 + endM; idx++) {
      var y = Math.floor(idx / 12), m = idx % 12;
      var daysIn = new Date(y, m + 1, 0).getDate();
      var lead = (new Date(y, m, 1, 12).getDay() + 6) % 7; /* Monday first, like the program */
      var cells = [], mSessions = 0, mDays = 0, mVolume = 0;
      for (var i = 0; i < lead; i++) cells.push(null);
      for (var d = 1; d <= daysIn; d++) {
        var key = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        var rec = byDate[key] || null;
        if (rec) { mSessions += rec.sessions.length; mDays++; mVolume += rec.volumeLb; }
        cells.push({
          date: key, day: d,
          future: key > c.today,
          beforeFirst: Boolean(firstDate && key < firstDate),
          isToday: key === c.today,
          sessions: rec ? rec.sessions.length : 0,
          sessionIds: rec ? rec.sessions.map(function (s) { return s.id; }) : [],
          volumeLb: rec ? rec.volumeLb : 0,
          sets: rec ? rec.sets : 0,
          level: rec ? level(rec.volumeLb) : 0
        });
      }
      while (cells.length % 7) cells.push(null);
      months.push({
        key: y + '-' + String(m + 1).padStart(2, '0'), year: y, month: m,
        label: monthLabel(y, m), cells: cells,
        sessions: mSessions, trainingDays: mDays, volumeLb: mVolume
      });
    }
    var thisMonth = months[months.length - 1] || { sessions: 0, trainingDays: 0, volumeLb: 0 };
    var totalMonths = firstDate
      ? (endY * 12 + endM) - (dObj(firstDate).getFullYear() * 12 + dObj(firstDate).getMonth()) + 1 : 1;
    return {
      unit: c.unit, today: c.today, firstDate: firstDate, months: months,
      thresholds: thresholds, truncated: !showAll && totalMonths > 12, totalMonths: totalMonths,
      summary: {
        thisMonthSessions: thisMonth.sessions, thisMonthDays: thisMonth.trainingDays,
        thisMonthVolumeLb: thisMonth.volumeLb,
        shownSessions: months.reduce(function (a, x) { return a + x.sessions; }, 0),
        shownDays: months.reduce(function (a, x) { return a + x.trainingDays; }, 0),
        streaks: c.streaks()
      }
    };
  }

  /* ---------------- honest strength standards ----------------
     Rounded bodyweight multiples in the Rippetoe/Kilgore style, read
     at mid bodyweights (about 165–180 lb men, 130–150 lb women) and
     rounded to the nearest 0.05. The published tables slide with
     bodyweight — lighter lifters are expected to hit higher multiples
     — so one fixed row is a rough yardstick, and the UI says exactly
     that. No percentiles: nobody has a representative sample of
     everybody, and inventing one would be a lie with a decimal point. */
  var STD_LEVELS = ['Getting started', 'Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite territory'];
  var STD_LIFTS = [
    { id: 'barbell-back-squat', label: 'Barbell back squat' },
    { id: 'barbell-bench-press', label: 'Barbell bench press' },
    { id: 'barbell-deadlift', label: 'Barbell deadlift' },
    { id: 'barbell-overhead-press', label: 'Barbell overhead press' }
  ];
  var STD_RATIOS = {
    men: {
      'barbell-back-squat': [0.70, 1.20, 1.70, 2.15, 2.60],
      'barbell-bench-press': [0.55, 0.80, 1.20, 1.60, 2.00],
      'barbell-deadlift': [0.90, 1.45, 2.00, 2.50, 3.00],
      'barbell-overhead-press': [0.35, 0.55, 0.80, 1.00, 1.25]
    },
    women: {
      'barbell-back-squat': [0.45, 0.75, 1.10, 1.50, 1.90],
      'barbell-bench-press': [0.30, 0.50, 0.75, 1.00, 1.25],
      'barbell-deadlift': [0.55, 0.95, 1.40, 1.85, 2.30],
      'barbell-overhead-press': [0.20, 0.35, 0.50, 0.68, 0.85]
    }
  };
  function standardsSet() {
    try {
      var v = (typeof localStorage !== 'undefined') ? localStorage.getItem(STD_KEY) : null;
      return (v === 'men' || v === 'women') ? v : null;
    } catch (e) { return null; }
  }
  function saveStandardsSet(v) {
    try {
      if (typeof localStorage === 'undefined') return;
      if (v === 'men' || v === 'women') localStorage.setItem(STD_KEY, v);
      else localStorage.removeItem(STD_KEY);
    } catch (e) { /* a preference that cannot save is not an error worth a toast */ }
  }
  /* Bodyweight on this device only: the health log first (it is dated),
     the diet profile as a fallback. Never leaves the app, never a card. */
  function bodyweightNow(opts) {
    if (opts && Number(opts.bodyweightLb) > 0)
      return { lb: Number(opts.bodyweightLb), date: opts.bodyweightDate || null, source: 'given' };
    try {
      if (typeof healthLatest === 'function') {
        var h = healthLatest('weightLb');
        if (h && Number(h.value) > 0) return { lb: Number(h.value), date: h.date || null, source: 'health' };
      }
    } catch (e) { /* fall through */ }
    try {
      if (typeof profileWeightLb === 'function') {
        var p = Number(profileWeightLb());
        if (p > 0) return { lb: p, date: null, source: 'profile' };
      }
    } catch (e) { /* fall through */ }
    return null;
  }
  function standards(opts) {
    opts = opts || {};
    var c = ctx(opts);
    var set = (opts.set === 'men' || opts.set === 'women') ? opts.set : standardsSet();
    var bw = bodyweightNow(opts);
    var walk = strengthWalk(c);
    var rows = STD_LIFTS.map(function (lift) {
      var rec = walk.byExercise[lift.id] || null;
      var row = {
        id: lift.id, label: lift.label,
        e1rmLb: rec ? rec.best.e1rmLb : null,
        e1rmDate: rec ? rec.best.date : null,
        fromSet: rec ? { weightLb: rec.best.weightLb, reps: rec.best.reps } : null,
        ratio: null, level: null, levelIndex: null, next: null, pctToNext: null
      };
      if (!set || !bw || !rec) return row;
      var ratios = STD_RATIOS[set][lift.id];
      row.ratio = rec.best.e1rmLb / bw.lb;
      var i = 0;
      while (i < ratios.length && row.ratio >= ratios[i]) i++;
      row.levelIndex = i;
      row.level = STD_LEVELS[i];
      if (i < ratios.length) {
        var target = ratios[i] * bw.lb;
        var floor = i > 0 ? ratios[i - 1] * bw.lb : 0;
        row.next = { level: STD_LEVELS[i + 1], ratio: ratios[i], targetLb: target, toGoLb: target - rec.best.e1rmLb };
        row.pctToNext = target > floor
          ? Math.max(0, Math.min(100, (rec.best.e1rmLb - floor) / (target - floor) * 100)) : 100;
      }
      return row;
    });
    return { set: set, bodyweight: bw, unit: c.unit, rows: rows, levels: STD_LEVELS.slice() };
  }

  /* =====================================================================
     Share workouts: a training-only model, then canvas
     ===================================================================== */
  var CARD_FOOTER = 'FORGE TRAINING STUDIO';
  var CARD_TYPES = ['latest', 'pr', 'week', 'story'];

  function sessionTitle(s) {
    var t = (s && typeof s.dayName === 'string' && s.dayName.trim()) ? s.dayName.trim() : '';
    if (!t && typeof dayName === 'function') { try { t = dayName(s.dayId) || ''; } catch (e) { t = ''; } }
    return cap(t || 'Workout', 42);
  }
  /* The best thing that happened on one exercise, in card language.
     Unloaded work is reps only — the word for what a person weighs
     does not appear on a card, even as an abbreviation. */
  function topSetText(e, u) {
    var main = doneMain(e).filter(function (t) { return repsOf(t) > 0; });
    if (!main.length) return null;
    var loaded = main.filter(function (t) { return loadOf(t) > 0; });
    if (loaded.length) {
      var best = loaded[0], bestScore = -1;
      loaded.forEach(function (t) {
        var v = e1rmOf(loadOf(t), repsOf(t));
        var score = v != null ? v : loadOf(t); /* >10 reps: judge by the load itself */
        if (score > bestScore) { bestScore = score; best = t; }
      });
      return fLoad(loadOf(best), u) + ' × ' + repsOf(best);
    }
    var reps = Math.max.apply(null, main.map(repsOf));
    return reps + ' reps';
  }
  function sessionTotals(s, u) {
    var out = { volumeLb: volumeLb(s, u), workingSets: 0, dropSets: 0, reps: 0, exercises: 0 };
    (s.exercises || []).forEach(function (e) {
      var main = doneMain(e), vol = doneVolume(e);
      out.workingSets += main.length;
      out.dropSets += vol.filter(isDrop).length;
      out.reps += vol.reduce(function (a, t) { return a + repsOf(t); }, 0);
      if (vol.length) out.exercises++;
    });
    return out;
  }

  /* v60: the full workout, because the user asked the obvious
     question -- should the card not show the full workout? A summary card is a poster; the
     thing people actually send each other is the session. Every exercise
     that was finished, every finished set in the order it was done, abs
     and cardio included, records marked. Warm-up sets are left off on
     purpose: the app excludes them from volume, sets and records
     everywhere else, they are the longest and least interesting part of
     a session, and the card says they are not shown when there were any.
     Unfinished sets are left off too, because they did not happen.
     Same construction rule as every card: training numbers only, and
     nothing here reads health, bodyweight, notes, effort or a name. */
  function cardDetailPref() {
    return appState().shareCardDetail === 'summary' ? 'summary' : 'full';
  }
  /* v96: the summary card's shape — the poster by default, the
     taller story size when the user picks it in the share sheet. */
  function cardFormatPref() {
    return appState().shareCardFormat === 'story' ? 'story' : 'poster';
  }
  function setText(t, u) {
    var r = repsOf(t);
    var base = loadOf(t) > 0 ? fLoad(loadOf(t), u) + ' × ' + r : r + ' reps';
    if (isDrop(t)) return base + ' drop set';
    if (t && t.type === 'failure') return base + ' to failure';
    return base;
  }
  /* v96: record pills come from sessionPRs (Coach's detection —
     see §3.4 in the round's design), the same single source as the
     summary card's ribbon and row tags, and each exercise carries
     its own subtotal in the app's own conventions: the working-set
     count (done main sets — drop sets are not working sets) and
     the drawn volume on the _setVolumeLb rule (drop sets count in
     volume, warm-ups in neither), plus the index of the set
     topSetText would name, so the painter can set it in the bright
     weight. The prose stats line is gone; the totals live in the
     panel now (cardModel builds them). */
  function fullSession(c, s, u, prInfo) {
    var records = {};
    (s.exercises || []).forEach(function (e) { if (e && e.id && !records[e.id]) records[e.id] = e; });
    var prIds = (prInfo && prInfo.ids) || {};
    function block(id, supersetId) {
      var e = records[id];
      if (!e) return null;
      var sets = doneVolume(e).filter(function (t) { return repsOf(t) > 0; });
      if (!sets.length) return null;
      var topObj = topSetObj(e);
      var main = doneMain(e);
      var vol = sets.reduce(function (a, t) { return a + setVolLb(t, id); }, 0);
      var sub = '';
      if (main.length) {
        sub = main.length + ' ' + plural(main.length, 'set');
        if (vol > 0) sub += ', ' + fVol(vol, u);
      } else if (vol > 0) sub = fVol(vol, u);
      return {
        name: cap(c.exName(id), 46), pr: Boolean(prIds[id]), superset: '',
        supersetId: supersetId || null,
        sets: sets.map(function (t) { return setText(t, u); }),
        top: topObj ? sets.indexOf(topObj) : -1,
        sub: sub
      };
    }
    function section(heading, items) {
      var out = [];
      items.forEach(function (it) { var b = block(it.id, it.supersetId); if (b) out.push(b); });
      /* Plain words, judged on what is actually shown: a partner with no
         finished sets is not on the card, so it cannot be pointed at. */
      /* Group lines, judged on what is actually shown (the v96 rule):
         a shown run of two keeps the pair wording; a shown run of
         three or four names the group and each member's place in it
         (v97 groups — the re-check the share-cards round recorded as
         owed). A member with no finished sets is not on the card, so
         the count is the shown count. */
      var gi = 0;
      while (gi < out.length) {
        var gj = gi;
        if (out[gi].supersetId) { while (gj + 1 < out.length && out[gj + 1].supersetId === out[gi].supersetId) gj++; }
        var gn = gj - gi + 1;
        if (out[gi].supersetId && gn >= 2) {
          for (var gk = gi; gk <= gj; gk++) {
            if (gn === 2) out[gk].superset = gk === gi ? 'Superset with the next exercise' : 'Superset with the exercise above';
            else out[gk].superset = 'Superset of ' + gn + ' — ' + 'ABCD'[gk - gi] + ' of ' + gn;
          }
        }
        gi = gj + 1;
      }
      out.forEach(function (b) { delete b.supersetId; });
      return out.length ? { heading: heading, exercises: out } : null;
    }
    var mainItems = Array.isArray(s.dayExercises) ? s.dayExercises.filter(function (x) { return x && x.id; }) : [];
    var absItems = Array.isArray(s.absExercises) ? s.absExercises.filter(function (x) { return x && x.id; }) : [];
    var covered = {};
    mainItems.concat(absItems).forEach(function (x) { covered[x.id] = true; });
    /* Older sessions carry no template, and a repaired one can still hold
       a record the template never named. Nothing finished gets dropped. */
    (s.exercises || []).forEach(function (e) {
      if (e && e.id && !covered[e.id]) { mainItems.push({ id: e.id }); covered[e.id] = true; }
    });
    var sections = [section('', mainItems), section('Abs', absItems)].filter(Boolean);
    var cardioMin = Math.round(Number(s.cardioMin) || 0);
    var hadWarmups = (s.exercises || []).some(function (e) {
      return ((e && e.sets) || []).some(function (t) { return t && t.done && isWarm(t); });
    });
    return {
      sections: sections,
      cardio: cardioMin > 0 ? cardioMin + (cardioMin === 1 ? ' minute' : ' minutes') : '',
      note: hadWarmups ? 'Warm-up sets are not shown.' : '',
      exercises: sections.reduce(function (a, x) { return a + x.exercises.length; }, 0)
    };
  }
  function cardModel(type, opts) {
    var c = ctx(opts);
    var u = c.unit;
    if (!c.sessions.length) return null;
    var base = { type: type, brand: 'FORGE', footer: CARD_FOOTER, rowsHeading: '', rows: [], note: '' };

    if (type === 'latest') {
      var s = c.sessions[c.sessions.length - 1];
      var t = sessionTotals(s, u);
      var cardioMin = Math.round(Number(s.cardioMin) || 0);
      /* Duration and cardio minutes are training facts the lifter
         typed about the session. Effort, RPE, energy, notes and
         check-ins are not, and none of them are read here. */
      var mins = (s.durationMin != null && Number(s.durationMin) >= 1 && Number(s.durationMin) <= 1440)
        ? Math.round(Number(s.durationMin)) : null;
      /* v96: the stat band. A cardio-only session runs Cardio in
         the band instead of zeros (design §3.3); everything else
         keeps the established membership — Time only inside the
         sanity window (1–240 minutes as recorded automatically;
         v134: up to 24 hours where the user corrected it by hand),
         Cardio in its place otherwise. */
      var stats;
      if (t.workingSets === 0 && t.reps === 0 && cardioMin > 0) {
        stats = [{ label: 'Cardio', value: cardioMin + ' min' }];
        if (mins != null) stats.push({ label: 'Time', value: mins + ' min' });
      } else {
        stats = [
          { label: 'Working sets', value: String(t.workingSets) },
          { label: 'Reps', value: n0(t.reps) },
          { label: 'Exercises', value: String(t.exercises) }
        ];
        if (mins != null) stats.push({ label: 'Time', value: mins + ' min' });
        else if (cardioMin > 0) stats.push({ label: 'Cardio', value: cardioMin + ' min' });
      }
      var prInfo = sessionPRs(c, s);
      var rows = [];
      (s.exercises || []).forEach(function (e) {
        if (rows.length >= 5 || !e || !e.id) return;
        var top = topSetText(e, u);
        if (top) rows.push({ label: cap(c.exName(e.id), 36), value: top, pr: Boolean(prInfo.ids[e.id]) });
      });
      /* Full is the default: it is what the user expected the card to be,
         and a summary is one tap away for a cleaner post. The choice is
         a real setting (state.shareCardDetail), so it rides in backups
         and the import normalizer whitelists it like the tab bar. */
      var detail = (opts && (opts.detail === 'full' || opts.detail === 'summary'))
        ? opts.detail : cardDetailPref();
      /* The summary card paints at two shapes from this one model;
         the full card is the poster shape by definition. */
      var format = detail === 'summary'
        ? ((opts && (opts.format === 'story' || opts.format === 'poster')) ? opts.format : cardFormatPref())
        : 'poster';
      /* The hero fallback chain: volume, then working sets, then
         cardio minutes, then reps — a cardio-only session can
         never headline a zero (design §3.1). */
      var hero;
      if (t.volumeLb > 0) hero = { value: fVol(t.volumeLb, u), label: 'total volume, warm-ups excluded' };
      else if (t.workingSets > 0) hero = { value: String(t.workingSets), label: 'working sets finished' };
      else if (cardioMin > 0) hero = { value: cardioMin + ' min', label: 'of cardio' };
      else hero = { value: n0(t.reps), label: 'reps finished' };
      var eq = t.volumeLb > 0 ? equivalent(t.volumeLb) : null;
      var heroNote = eq ? cap(eq.text.charAt(0).toUpperCase() + eq.text.slice(1) + '.', 110) : '';
      /* The record ribbon: a count, and the names when three or
         fewer — beyond that the count alone stays honest. */
      var ribbon = '';
      if (prInfo.count) {
        ribbon = prInfo.count + ' new ' + plural(prInfo.count, 'record');
        if (prInfo.names.length <= 3) ribbon += ' — ' + prInfo.names.join(', ');
      }
      /* The context strip: a streak of two days or more and the
         session's place in the log — each part stands on its own,
         and a first-ever session gets neither. */
      var contextParts = [];
      var streakNow = 0;
      try { streakNow = Number(c.streaks().current) || 0; } catch (e2) { streakNow = 0; }
      if (streakNow >= 2) contextParts.push(streakNow + '-day streak');
      var ordinal = c.sessions.indexOf(s) + 1;
      if (ordinal > 1) contextParts.push('Workout ' + ordinal);
      var full = detail === 'full' ? fullSession(c, s, u, prInfo) : null;
      if (full) {
        /* The totals panel replaces the old prose stats line
           (design §3.2): Working sets, Reps, then Time — or the
           Cardio tile in its place — then Records, present only
           when the session set some. */
        full.totals = [
          { label: 'Working sets', value: String(t.workingSets) },
          { label: 'Reps', value: n0(t.reps) }
        ];
        if (mins != null) full.totals.push({ label: 'Time', value: mins + ' min' });
        else if (cardioMin > 0) full.totals.push({ label: 'Cardio', value: cardioMin + ' min' });
        if (prInfo.count) full.totals.push({ label: 'Records', value: String(prInfo.count) });
      }
      return Object.assign(base, {
        detail: detail, format: format, full: full,
        eyebrow: 'LATEST WORKOUT', title: sessionTitle(s), subtitle: fLong(s.date),
        programLine: programLineFor(c, s),
        hero: hero, heroNote: detail === 'summary' ? heroNote : '',
        ribbon: ribbon, context: contextParts.join(', '),
        stats: stats, rowsHeading: rows.length ? 'Top sets' : '', rows: rows,
        rowsTotal: t.exercises,
        fileName: 'forge-workout-' + s.date + (format === 'story' ? '-story' : '') + '.png'
      });
    }
    if (type === 'pr') {
      var walk = strengthWalk(c);
      if (!walk.prs.length) return null;
      var latestDate = walk.prs[walk.prs.length - 1].date;
      /* The most recent PR day; if several lifts went up that day, the
         biggest jump in load is the one worth framing — a percentage
         would hand the card to a lateral raise every time. */
      var p = walk.prs.filter(function (x) { return x.date === latestDate; })
        .sort(function (a, b) { return b.gainLb - a.gainLb || b.gainPct - a.gainPct; })[0];
      return Object.assign(base, {
        eyebrow: 'PERSONAL RECORD', title: cap(c.exName(p.exerciseId), 42),
        subtitle: fLong(p.date),
        hero: { value: fLoad0(p.e1rmLb, u), label: 'estimated 1-rep max — best yet' },
        stats: [
          { label: 'The set', value: fLoad(p.weightLb, u) + ' × ' + p.reps },
          { label: 'Previous best', value: fLoad0(p.previousLb, u) },
          { label: 'Improvement', value: '+' + fLoad0(p.gainLb, u) }
        ],
        rowsHeading: '', rows: [
          { label: 'Previous best set', value: fDayYear(p.previousDate) },
          { label: 'Gain', value: '+' + (Math.round(p.gainPct * 10) / 10) + '%' }
        ],
        note: 'Estimated from the set above, not a tested max.',
        fileName: 'forge-personal-record-' + p.date + '.png'
      });
    }

    if (type === 'week') {
      var from = shiftKey(c.today, -6); /* the app's "last 7 days", today included */
      var win = c.sessions.filter(function (s) { return s.date >= from; });
      if (!win.length) return null;
      var vol = 0, sets = 0, reps = 0, byDay = {};
      win.forEach(function (s) {
        var x = sessionTotals(s, u);
        vol += x.volumeLb; sets += x.workingSets; reps += x.reps;
        if (!byDay[s.date]) byDay[s.date] = { date: s.date, names: [], volumeLb: 0 };
        byDay[s.date].names.push(sessionTitle(s));
        byDay[s.date].volumeLb += x.volumeLb;
      });
      var prCount = strengthWalk(c).prs.filter(function (x) { return x.date >= from; }).length;
      var days = Object.keys(byDay).sort();
      return Object.assign(base, {
        eyebrow: 'LAST 7 DAYS',
        title: win.length >= 4 ? 'A strong week.' : win.length >= 2 ? 'Building, session by session.' : 'One in the bank.',
        subtitle: fDayYear(from) + ' – ' + fDayYear(c.today),
        hero: vol > 0
          ? { value: fVol(vol, u), label: 'moved this week, warm-ups excluded' }
          : { value: String(win.length), label: plural(win.length, 'session') + ' this week' },
        stats: [
          { label: 'Sessions', value: String(win.length) },
          { label: 'Working sets', value: String(sets) },
          { label: 'Reps', value: n0(reps) },
          { label: 'PRs', value: String(prCount) }
        ],
        rowsHeading: 'Training days',
        rows: days.slice(-5).map(function (d) {
          return {
            label: cap(fDate(d) + ': ' + byDay[d].names.join(' and '), 40),
            value: byDay[d].volumeLb > 0 ? fVol(byDay[d].volumeLb, u) : 'done'
          };
        }),
        fileName: 'forge-week-' + c.today + '.png'
      });
    }

    if (type === 'story') {
      var st = storyStats(Object.assign({}, opts || {}, { period: 'all' }));
      if (st.empty) return null;
      var stats2 = [
        { label: 'PRs', value: String(st.prCount) },
        { label: 'Working sets', value: n0(st.workingSets) },
        { label: 'Days a week', value: String(st.daysPerWeek) }
      ];
      if (st.streaks.best > 0) stats2.push({ label: 'Best streak', value: String(st.streaks.best) });
      return Object.assign(base, {
        eyebrow: 'YOUR STORY SO FAR',
        title: st.sessions + ' ' + plural(st.sessions, 'session') + ' in.',
        subtitle: 'Since ' + fDayYear(st.firstDate),
        hero: st.tonnageLb > 0
          ? { value: fVol(st.tonnageLb, u), label: 'moved in total, warm-ups excluded' }
          : { value: n0(st.reps), label: 'reps in total' },
        stats: stats2,
        rowsHeading: st.improvements.length ? 'Biggest gains, estimated 1-rep max' : '',
        rows: st.improvements.slice(0, 3).map(function (x) {
          return { label: cap(x.name, 36), value: '+' + fLoad0(x.gainLb, u) };
        }),
        note: st.equivalent ? cap('That total is ' + st.equivalent.text + '.', 92) : '',
        fileName: 'forge-story-' + todayKey() + '.png'
      });
    }
    return null;
  }

  /* Every string the canvas is given to draw, in draw order. The only
     change drawing may make is shortening a string that still will not
     fit at the smallest size, so nothing can appear on a card that is
     not in this list. */
  function cardLines(type, opts) {
    var m = cardModel(type, opts);
    if (!m) return [];
    if (m.full) {
      var fullOut = [m.brand + '.', m.eyebrow, m.title, m.subtitle];
      if (m.programLine) fullOut.push(m.programLine);
      fullOut.push(m.hero.value, m.hero.label);
      (m.full.totals || []).forEach(function (x) { fullOut.push(x.value, x.label); });
      m.full.sections.forEach(function (sec) {
        if (sec.heading) fullOut.push(sec.heading);
        sec.exercises.forEach(function (e) {
          fullOut.push(e.name);
          if (e.sub) fullOut.push(e.sub);
          if (e.pr) fullOut.push('NEW PR');
          if (e.superset) fullOut.push(e.superset);
          e.sets.forEach(function (t) { fullOut.push(t); });
        });
      });
      if (m.full.cardio) fullOut.push('Cardio', m.full.cardio);
      if (m.full.note) fullOut.push(m.full.note);
      fullOut.push(m.footer);
      return fullOut.filter(function (x) { return x != null && String(x) !== ''; }).map(String);
    }
    if (m.type === 'latest') {
      /* The summary card: enumerated from the SAME layout the
         painter uses, so this list and the painting can never
         disagree — rows past the fit, and the remainder line that
         stands in for them, come from layoutSummary. */
      var L = layoutSummary(m);
      var out = [m.brand + '.', m.eyebrow, m.title, m.subtitle];
      if (m.programLine) out.push(m.programLine);
      out.push(m.hero.value, m.hero.label);
      if (m.heroNote) out.push(m.heroNote);
      if (m.ribbon) out.push(m.ribbon);
      m.stats.forEach(function (x) { out.push(x.value, x.label); });
      if (m.rowsHeading) out.push(m.rowsHeading);
      m.rows.slice(0, L.rowsShown).forEach(function (r) {
        out.push(r.label, r.value);
        if (r.pr) out.push('New record');
      });
      if (L.remainderText) out.push(L.remainderText);
      if (m.context) out.push(m.context);
      out.push(m.footer);
      return out.filter(function (x) { return x != null && String(x) !== ''; }).map(String);
    }
    var out2 = [m.brand + '.', m.eyebrow, m.title, m.subtitle, m.hero.value, m.hero.label];
    m.stats.forEach(function (s) { out2.push(s.value, s.label); });
    if (m.rowsHeading) out2.push(m.rowsHeading);
    m.rows.forEach(function (r) { out2.push(r.label, r.value); });
    if (m.note) out2.push(m.note);
    out2.push(m.footer);
    return out2.filter(function (s) { return s != null && String(s) !== ''; }).map(String);
  }
  function availableCards(opts) {
    return CARD_TYPES.filter(function (t) { return Boolean(cardModel(t, opts)); });
  }

  /* ---------------- canvas (1080 × 1350, on-device) ---------------- */
  var CARD_W = 1080, CARD_H = 1350;
  var FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  var INK = { bg: '#000000', panel: '#1C1C1E', panel2: '#2C2C2E', line: 'rgba(255,255,255,.14)',
              text: '#FFFFFF', muted: '#A8A8AF', muted2: '#8E8E93', mint: '#FF375F', deep: '#2C2C2E' };

  function roundRect(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  /* Shrink to fit first; ellipsis only as a last resort, so a long
     exercise name gets smaller before it gets amputated. */
  function fitText(g, text, maxW, weight, size, minSize) {
    var s = size;
    g.font = weight + ' ' + s + 'px ' + FONT;
    while (s > minSize && g.measureText(text).width > maxW) {
      s -= 2; g.font = weight + ' ' + s + 'px ' + FONT;
    }
    var out = String(text);
    if (g.measureText(out).width > maxW) {
      while (out.length > 1 && g.measureText(out + '…').width > maxW) out = out.slice(0, -1);
      out = out.trimEnd() + '…';
    }
    return { text: out, size: s };
  }
  function drawText(g, text, x, y, maxW, weight, size, minSize, colour, align, spacing) {
    var f = fitText(g, text, maxW, weight, size, minSize);
    g.fillStyle = colour; g.textAlign = align || 'left'; g.textBaseline = 'alphabetic';
    try { g.letterSpacing = (spacing || 0) + 'px'; } catch (e) { /* older canvas: no tracking, still fine */ }
    g.fillText(f.text, x, y);
    try { g.letterSpacing = '0px'; } catch (e) { /* ignore */ }
    return f;
  }
  function wrapTitle(g, text, maxW) {
    var sizes = [78, 70, 62, 54];
    for (var i = 0; i < sizes.length; i++) {
      g.font = '800 ' + sizes[i] + 'px ' + FONT;
      var words = String(text).split(' '), lines = [], line = '';
      words.forEach(function (w) {
        var next = line ? line + ' ' + w : w;
        if (g.measureText(next).width <= maxW || !line) line = next;
        else { lines.push(line); line = w; }
      });
      if (line) lines.push(line);
      if (lines.length <= 2 && lines.every(function (l) { return g.measureText(l).width <= maxW; }))
        return { lines: lines, size: sizes[i] };
      if (i === sizes.length - 1) return { lines: lines.slice(0, 2), size: sizes[i] };
    }
    return { lines: [String(text)], size: 54 };
  }
  /* The app's dumbbell, same geometry as the vector icon set: outer
     plates, inner plates, one continuous bar. */
  function drawDumbbell(g, cx, cy, scale, colour) {
    g.save();
    g.translate(cx, cy); g.scale(scale, scale); g.translate(-12, -12);
    g.fillStyle = colour;
    [[3, 9, 2.6, 6, 1.3], [6.4, 6.5, 3, 11, 1.5], [14.6, 6.5, 3, 11, 1.5], [18.4, 9, 2.6, 6, 1.3]]
      .forEach(function (r) { roundRect(g, r[0], r[1], r[2], r[3], r[4]); g.fill(); });
    roundRect(g, 8.6, 10.9, 6.8, 2.2, 1.1); g.fill();
    g.restore();
  }

  function paintCardChrome(g, model, height, PAD, brandY) {
    var bg = g.createLinearGradient(0, 0, CARD_W * 0.4, height);
    bg.addColorStop(0, '#1C1C1E'); bg.addColorStop(0.55, INK.bg); bg.addColorStop(1, '#000000');
    g.fillStyle = bg; g.fillRect(0, 0, CARD_W, height);
    var glow = g.createRadialGradient(CARD_W - 60, 40, 20, CARD_W - 60, 40, 560);
    glow.addColorStop(0, 'rgba(250,17,79,.20)'); glow.addColorStop(1, 'rgba(250,17,79,0)');
    g.fillStyle = glow; g.fillRect(0, 0, CARD_W, 640);
    g.fillStyle = INK.mint; g.fillRect(0, 0, CARD_W, 8);
    /* Brand: dumbbell mark in its ring, wordmark beside it. */
    g.beginPath(); g.arc(PAD + 38, brandY, 38, 0, Math.PI * 2);
    g.fillStyle = INK.deep; g.fill();
    g.strokeStyle = 'rgba(250,17,79,.55)'; g.lineWidth = 2; g.stroke();
    drawDumbbell(g, PAD + 38, brandY, 2.5, INK.mint);
    g.font = '850 40px ' + FONT; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    try { g.letterSpacing = '3px'; } catch (e) { /* ignore */ }
    g.fillStyle = INK.text; g.fillText(model.brand, PAD + 100, brandY + 16);
    var brandW = g.measureText(model.brand).width;
    g.fillStyle = INK.mint; g.fillText('.', PAD + 104 + brandW, brandY + 16);
    try { g.letterSpacing = '0px'; } catch (e) { /* ignore */ }
  }

  /* =====================================================================
     The full-workout card: 1080 wide, as tall as the session needs.
     One column at reading size until the card would pass about twice its
     width, then two columns a little smaller (never below 25px for the
     sets themselves, which is still readable on a phone post). A hard
     cap at 2700px, because past that the picture stops being a card and
     starts being a scroll, and if a session ever hits it the card and
     the sheet both say how many exercises were left off. Nothing is
     truncated quietly, and no set is ever cut in half: sets wrap whole.
     ===================================================================== */
  var FULL_MAX_H = 2700, FULL_MIN_H = 1350, FULL_TWO_COL_AT = 2100, FULL_PANEL_H = 278;

  function fullBlocks(model) {
    var blocks = [];
    model.full.sections.forEach(function (sec) {
      if (sec.heading) blocks.push({ kind: 'heading', text: sec.heading });
      sec.exercises.forEach(function (e) { blocks.push({ kind: 'exercise', ex: e }); });
    });
    if (model.full.cardio)
      blocks.push({ kind: 'exercise', ex: { name: 'Cardio', pr: false, superset: '', sets: [model.full.cardio] } });
    return blocks;
  }
  function measureBlock(g, block, colW, type) {
    if (block.kind === 'heading') return Object.assign({}, block, { height: 66 });
    var e = block.ex;
    /* v96: whole sets stay whole, and each set is its own segment
       so the top set can be set in the bright weight without
       re-wrapping the line. A segment is measured at the weight
       it will be drawn at. */
    g.font = '650 ' + type.sets + 'px ' + FONT;
    var joinW = g.measureText(', ').width;
    var lines = [], line = [], lineW = 0;
    e.sets.forEach(function (t, i) {
      g.font = (i === e.top ? '800 ' : '650 ') + type.sets + 'px ' + FONT;
      var w = g.measureText(t).width;
      var join = line.length ? joinW : 0;
      if (line.length && lineW + join + w > colW) { lines.push(line); line = []; lineW = 0; join = 0; }
      line.push({ text: t, top: i === e.top, w: w });
      lineW += join + w;
    });
    if (line.length) lines.push(line);
    var widest = 0;
    lines.forEach(function (l) {
      var lw = l.reduce(function (a, sg) { return a + sg.w; }, 0) + Math.max(0, l.length - 1) * joinW;
      if (lw > widest) widest = lw;
    });
    var name = fitText(g, e.name, colW - (e.pr ? 142 : 0), '750', type.name, 20);
    return Object.assign({}, block, {
      setLines: lines, nameText: name.text, nameSize: name.size, widest: widest,
      height: type.nameH + (e.sub ? type.subH : 0) + (e.superset ? type.superH : 0) + lines.length * type.setH + type.gap
    });
  }
  function splitColumns(blocks, cols) {
    if (cols === 1) return [blocks];
    var total = blocks.reduce(function (a, b) { return a + b.height; }, 0);
    var best = 1, bestDiff = Infinity, run = 0;
    for (var i = 1; i < blocks.length; i++) {
      run += blocks[i - 1].height;
      if (blocks[i - 1].kind === 'heading') continue; /* a heading never ends a column */
      if (blocks[i - 1].ex && /next exercise/.test(blocks[i - 1].ex.superset || '')) continue; /* nor half a superset */
      var pm = /^Superset of (\d+) — [A-D] of \d+$/.exec((blocks[i - 1].ex && blocks[i - 1].ex.superset) || '');
      var cm = /^Superset of (\d+) — ([A-D]) of \d+$/.exec((blocks[i].ex && blocks[i].ex.superset) || '');
      if (pm && cm && pm[1] === cm[1] && cm[2] !== 'A') continue; /* nor the middle of a group of 3-4 */
      var diff = Math.abs(total - run * 2);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    }
    return [blocks.slice(0, best), blocks.slice(best)];
  }
  function layoutFullCard(g, model) {
    var title = wrapTitle(g, model.title, CARD_W - 152);
    var subtitleY = 220 + title.lines.length * title.size * 1.08 + 50;
    var panelY = subtitleY + (model.programLine ? 44 : 0) + 36, contentY = panelY + FULL_PANEL_H + 44;
    var footReserve = 128 + (model.full.note ? 46 : 0);
    var shapes = [
      { cols: 1, pad: 76, gapX: 0, type: { name: 34, nameH: 44, sets: 30, setH: 40, superH: 34, subH: 32, gap: 30 } },
      { cols: 2, pad: 64, gapX: 48, type: { name: 29, nameH: 38, sets: 26, setH: 35, superH: 30, subH: 28, gap: 26 } }
    ];
    function attempt(shape, blocks) {
      var colW = (CARD_W - shape.pad * 2 - shape.gapX * (shape.cols - 1)) / shape.cols;
      var measured = blocks.map(function (b) { return measureBlock(g, b, colW, shape.type); });
      var columns = splitColumns(measured, shape.cols);
      var colH = Math.max.apply(null, columns.map(function (col) {
        return col.reduce(function (a, b) { return a + b.height; }, 0);
      }).concat([0]));
      return { shape: shape, colW: colW, columns: columns, contentH: colH,
               height: contentY + colH + footReserve };
    }
    var blocks = fullBlocks(model), omitted = 0, omitNote = '';
    var laid = attempt(shapes[0], blocks);
    if (laid.height > FULL_TWO_COL_AT) {
      var two = attempt(shapes[1], blocks);
      if (two.height < laid.height) laid = two;
    }
    /* The cap, out loud. Exercises come off the end whole, the note takes
       their place, and a heading left with nothing under it goes too. */
    while (laid.height > FULL_MAX_H && blocks.some(function (b) { return b.kind === 'exercise'; })) {
      for (var i = blocks.length - 1; i >= 0; i--) {
        if (blocks[i].kind === 'exercise') { blocks.splice(i, 1); omitted++; break; }
      }
      while (blocks.length && blocks[blocks.length - 1].kind === 'heading') blocks.pop();
      omitNote = 'Plus ' + omitted + ' more ' + plural(omitted, 'exercise') +
        ' that did not fit on one card.';
      laid = attempt(shapes[1], blocks.concat([{ kind: 'heading', text: omitNote, note: true }]));
    }
    var height = Math.max(FULL_MIN_H, Math.min(FULL_MAX_H, Math.round(laid.height)));
    /* A short session breathes instead of huddling at the top. */
    var exCount = laid.columns.reduce(function (a, col) {
      return a + col.filter(function (b) { return b.kind === 'exercise'; }).length;
    }, 0);
    var extra = exCount && laid.height < FULL_MIN_H
      ? Math.min(40, (FULL_MIN_H - laid.height) / Math.max(1, exCount / laid.shape.cols)) : 0;
    return {
      width: CARD_W, height: height, cols: laid.shape.cols, pad: laid.shape.pad,
      gapX: laid.shape.gapX, colW: laid.colW, type: laid.shape.type, title: title,
      subtitleY: subtitleY, panelY: panelY, contentY: contentY, columns: laid.columns,
      omitted: omitted, omitNote: omitNote, extraGap: extra,
      shown: exCount, setFont: laid.shape.type.sets,
      fits: laid.columns.every(function (col) {
        return col.every(function (b) { return b.kind !== 'exercise' || b.widest <= laid.colW + 1; });
      })
    };
  }
  function drawFullCard(model) {
    var probe = document.createElement('canvas').getContext('2d');
    if (!probe) return null;
    var L = layoutFullCard(probe, model);
    var cv = document.createElement('canvas');
    cv.width = L.width; cv.height = L.height;
    var g = cv.getContext('2d');
    if (!g) return null;
    var PAD = L.pad, W = CARD_W - PAD * 2;
    paintCardChrome(g, model, L.height, PAD, 104);
    drawText(g, model.eyebrow, PAD, 196, W, '800', 27, 20, INK.mint, 'left', 5);
    var y = 220;
    L.title.lines.forEach(function (line) {
      y += L.title.size * 1.08;
      drawText(g, line, PAD, y, W, '800', L.title.size, 40, INK.text, 'left', -1);
    });
    drawText(g, model.subtitle, PAD, L.subtitleY, W, '600', 32, 22, INK.muted, 'left', 0);
    if (model.programLine) drawText(g, model.programLine, PAD, L.subtitleY + 44, W, '600', 29, 20, INK.muted, 'left', 0);

    roundRect(g, PAD, L.panelY, W, FULL_PANEL_H, 28);
    g.fillStyle = INK.panel; g.fill();
    g.strokeStyle = INK.line; g.lineWidth = 2; g.stroke();
    g.fillStyle = INK.mint; roundRect(g, PAD, L.panelY + 30, 7, 92, 3.5); g.fill();
    drawText(g, model.hero.value, PAD + 44, L.panelY + 84, W - 88, '850', 76, 42, INK.text, 'left', -2);
    drawText(g, model.hero.label, PAD + 44, L.panelY + 128, W - 88, '600', 27, 19, INK.muted, 'left', 0);
    /* v96: the totals panel — the session's totals as tiles,
       replacing the prose stats line. The Records tile appears
       only when the session set some. */
    var tt = (model.full && model.full.totals) || [], tn = Math.max(1, tt.length), tgap = 16;
    var tw = (W - 88 - tgap * (tn - 1)) / tn;
    tt.forEach(function (tile, i) {
      var tx = PAD + 44 + i * (tw + tgap);
      roundRect(g, tx, L.panelY + 150, tw, 104, 20);
      g.fillStyle = 'rgba(242,247,245,.045)'; g.fill();
      g.strokeStyle = 'rgba(242,247,245,.10)'; g.lineWidth = 1.5; g.stroke();
      drawText(g, tile.value, tx + 22, L.panelY + 208, tw - 36, '800', 40, 24, INK.text, 'left', -1);
      drawText(g, tile.label, tx + 22, L.panelY + 240, tw - 32, '650', 22, 16, INK.muted2, 'left', 0);
    });

    L.columns.forEach(function (col, ci) {
      var x = PAD + ci * (L.colW + L.gapX), cy = L.contentY;
      col.forEach(function (b, bi) {
        if (b.kind === 'heading') {
          if (b.note) drawText(g, b.text, x, cy + 34, L.colW, '650', 26, 18, INK.muted, 'left', 0);
          else drawText(g, b.text.toUpperCase(), x, cy + 38, L.colW, '800', 25, 18, INK.mint, 'left', 4);
          cy += b.height;
          return;
        }
        var e = b.ex, ty = cy + L.type.name;
        drawText(g, b.nameText, x, ty, L.colW - (e.pr ? 142 : 0), '750', b.nameSize, 20, INK.text, 'left', 0);
        if (e.pr) {
          var pillW = 122, pillX = x + L.colW - pillW;
          roundRect(g, pillX, cy + 2, pillW, 40, 20);
          g.fillStyle = 'rgba(146,232,42,.16)'; g.fill();
          g.strokeStyle = 'rgba(146,232,42,.55)'; g.lineWidth = 1.5; g.stroke();
          drawText(g, 'NEW PR', pillX + pillW / 2, cy + 29, pillW - 16, '800', 22, 18, INK.mint, 'center', 2);
        }
        var ly = cy + L.type.nameH;
        if (e.sub) {
          drawText(g, e.sub, x, ly + 21, L.colW, '600', 23, 17, INK.muted, 'left', 0);
          ly += L.type.subH;
        }
        if (e.superset) {
          drawText(g, e.superset, x, ly + 22, L.colW, '600', 24, 18, INK.muted2, 'left', 0);
          ly += L.type.superH;
        }
        b.setLines.forEach(function (line) {
          var sx = x, baseline = ly + L.type.sets;
          g.font = '650 ' + L.type.sets + 'px ' + FONT;
          var joinW = g.measureText(', ').width;
          line.forEach(function (seg, si) {
            if (si) { drawText(g, ', ', sx, baseline, joinW + 2, '650', L.type.sets, 19, INK.mint, 'left', 0); sx += joinW; }
            drawText(g, seg.text, sx, baseline, seg.w + 6, seg.top ? '800' : '650', L.type.sets, 19, seg.top ? INK.text : INK.mint, 'left', 0);
            sx += seg.w;
          });
          ly += L.type.setH;
        });
        cy += b.height + L.extraGap;
        if (bi < col.length - 1) {
          g.strokeStyle = 'rgba(242,247,245,.07)'; g.lineWidth = 1.5;
          g.beginPath(); g.moveTo(x, cy - L.type.gap / 2 - L.extraGap / 2);
          g.lineTo(x + L.colW, cy - L.type.gap / 2 - L.extraGap / 2); g.stroke();
        }
      });
    });

    var footerY = L.height - 72;
    if (model.full.note)
      drawText(g, model.full.note, PAD, footerY - 52, W, '600', 26, 19, INK.muted2, 'left', 0);
    drawText(g, model.footer, PAD, footerY, W, '750', 22, 16, INK.muted2, 'left', 4);
    drawDumbbell(g, PAD + W - 26, footerY - 8, 2.1, 'rgba(146,232,42,.75)');
    cv._layout = L;
    return cv;
  }

  /* ---------------------------------------------------------- *
   * v96: the SUMMARY card's own painter. Until now the summary
   * shared the 1,350 px flow with the PR, week and story cards;
   * the redesign gives it a fixed composition of its own — program
   * line, hero with its comparison line, the record ribbon, the
   * stat band, top sets with record tags and the honest remainder
   * line, the context strip — painted at the poster size and, from
   * the same model, the story size. The PR, week and story cards
   * keep the painter below, byte for byte.
   *
   * The layout is computed ONCE, here, from the model, and
   * cardLines enumerates from the same numbers, so the privacy
   * enumeration and the painting can never disagree. Text widths
   * are estimated with a conservative per-character table — the
   * painter still fits every string against the real canvas as a
   * backstop — which keeps the layout, and therefore cardLines,
   * identical with no canvas at all (the test harness runs in
   * Node, where there is none).
   * ---------------------------------------------------------- */
  var RECORD_GREEN = '#92E82A';
  function estWidth(text, size) {
    var w = 0;
    String(text).split('').forEach(function (ch) {
      var f = 0.52;
      if (ch === ' ') f = 0.30;
      else if (ch >= 'A' && ch <= 'Z') f = 0.68;
      else if (ch >= '0' && ch <= '9') f = 0.57;
      else if ('.,;:!'.indexOf(ch) >= 0) f = 0.32;
      else if (ch === '—' || ch === '–') f = 0.86;
      else if (ch === '×') f = 0.56;
      w += f;
    });
    return w * size * 1.05;
  }
  function wrapTitleEst(text, maxW, sizes) {
    var last = null;
    for (var i = 0; i < sizes.length; i++) {
      var size = sizes[i], words = String(text).split(' '), lines = [], line = '';
      words.forEach(function (wd) {
        var next = line ? line + ' ' + wd : wd;
        if (estWidth(next, size) <= maxW || !line) line = next;
        else { lines.push(line); line = wd; }
      });
      if (line) lines.push(line);
      last = { lines: lines, size: size };
      if (lines.length <= 2 && lines.every(function (l) { return estWidth(l, size) <= maxW; })) return last;
    }
    return { lines: last.lines.slice(0, 2), size: last.size };
  }
  /* Per-shape flow numbers. 'std' is today's poster composition
     with the new slots; 'compact' trades type size for room when
     the standard flow cannot fit every top-set row; 'story' gives
     the same slots the taller canvas's air. */
  var SUMMARY_SHAPES = {
    std: { H: 1350, brandY: 118, eyebrowY: 238, titleGap: 30, titleSizes: [78, 70, 62, 54],
      subtitleGap: 52, programGap: 42, heroGap: 44, heroH: 196, heroNoteH: 240,
      heroValueY: 116, heroValueSize: 96, heroLabelY: 164, heroNoteY: 209, heroNoteSize: 25,
      ribbonGap: 56, ribbonSize: 30, statsGap: 34, statsGapRibbon: 40,
      tileH: 138, tileValueY: 68, tileValueSize: 44, tileLabelY: 108, tileLabelSize: 24,
      headingGap: 52, headingAdvance: 22, rowStep: 70, rowDraw: 62, rowCheck: 66,
      remainderGap: 50, contextAboveFooter: 56, footerFromBottom: 78 },
    compact: { H: 1350, brandY: 104, eyebrowY: 214, titleGap: 26, titleSizes: [62, 56, 50, 44],
      subtitleGap: 44, programGap: 38, heroGap: 36, heroH: 184, heroNoteH: 226,
      heroValueY: 106, heroValueSize: 88, heroLabelY: 152, heroNoteY: 196, heroNoteSize: 24,
      ribbonGap: 48, ribbonSize: 28, statsGap: 28, statsGapRibbon: 34,
      tileH: 122, tileValueY: 62, tileValueSize: 42, tileLabelY: 98, tileLabelSize: 23,
      headingGap: 42, headingAdvance: 18, rowStep: 64, rowDraw: 56, rowCheck: 60,
      remainderGap: 46, contextAboveFooter: 52, footerFromBottom: 78 },
    story: { H: 1920, brandY: 168, eyebrowY: 330, titleGap: 40, titleSizes: [84, 76, 68, 60],
      subtitleGap: 64, programGap: 48, heroGap: 64, heroH: 300, heroNoteH: 372,
      heroValueY: 168, heroValueSize: 132, heroLabelY: 240, heroNoteY: 306, heroNoteSize: 30,
      ribbonGap: 76, ribbonSize: 34, statsGap: 48, statsGapRibbon: 56,
      tileH: 138, tileValueY: 68, tileValueSize: 44, tileLabelY: 108, tileLabelSize: 24,
      headingGap: 64, headingAdvance: 26, rowStep: 70, rowDraw: 62, rowCheck: 66,
      remainderGap: 54, contextAboveFooter: 70, footerFromBottom: 110 }
  };
  function layoutSummary(model) {
    function compute(sh) {
      var title = wrapTitleEst(model.title, CARD_W - 168, sh.titleSizes);
      var footerY = sh.H - sh.footerFromBottom;
      var titleBase1 = sh.eyebrowY + sh.titleGap + title.size * 1.08;
      var titleLast = sh.eyebrowY + sh.titleGap + title.lines.length * title.size * 1.08;
      var subtitleY = titleLast + sh.subtitleGap;
      var cursor = subtitleY, programY = 0;
      if (model.programLine) { programY = subtitleY + sh.programGap; cursor = programY; }
      var heroTop = cursor + sh.heroGap;
      var heroH = model.heroNote ? sh.heroNoteH : sh.heroH;
      var heroBottom = heroTop + heroH;
      var ribbonY = 0, statsTop;
      if (model.ribbon) { ribbonY = heroBottom + sh.ribbonGap; statsTop = ribbonY + sh.statsGapRibbon; }
      else statsTop = heroBottom + sh.statsGap;
      var tilesBottom = statsTop + sh.tileH;
      var headingY = 0, rowsTop = tilesBottom;
      if (model.rowsHeading) { headingY = tilesBottom + sh.headingGap; rowsTop = headingY + sh.headingAdvance; }
      var contextY = model.context ? footerY - sh.contextAboveFooter : 0;
      var bottomLimit = footerY - (model.context ? sh.contextAboveFooter + 40 : 40);
      function fit(limit) {
        var n = 0, yy = rowsTop;
        while (n < model.rows.length) {
          if (yy + sh.rowCheck > limit) break;
          yy += sh.rowDraw; n++; yy += sh.rowStep - sh.rowDraw;
        }
        return n;
      }
      var shown = fit(bottomLimit);
      var remainder = (model.rowsTotal || 0) - shown;
      var remainderText = '', remainderY = 0;
      if (remainder > 0) {
        shown = fit(bottomLimit - sh.remainderGap - 8);
        remainder = (model.rowsTotal || 0) - shown;
        if (remainder > 0) {
          remainderText = 'Plus ' + remainder + ' more ' + plural(remainder, 'exercise') + ' — see the full card';
          remainderY = rowsTop + shown * sh.rowStep + sh.remainderGap;
        }
      }
      return { shape: sh, H: sh.H, title: title, titleBase1: titleBase1, subtitleY: subtitleY,
        programY: programY, heroTop: heroTop, heroH: heroH, ribbonY: ribbonY, statsTop: statsTop,
        headingY: headingY, rowsTop: rowsTop, rowsShown: shown, remainderText: remainderText,
        remainderY: remainderY, contextY: contextY, footerY: footerY };
    }
    if (model.format === 'story') return compute(SUMMARY_SHAPES.story);
    var a = compute(SUMMARY_SHAPES.std);
    if (a.rowsShown >= model.rows.length) return a;
    var b = compute(SUMMARY_SHAPES.compact);
    return b.rowsShown > a.rowsShown ? b : a;
  }
  function drawSummaryCard(model) {
    var L = layoutSummary(model), sh = L.shape;
    var cv = document.createElement('canvas');
    cv.width = CARD_W; cv.height = L.H;
    var g = cv.getContext('2d');
    if (!g) return null;
    var PAD = 84, W = CARD_W - PAD * 2;
    paintCardChrome(g, model, L.H, PAD, sh.brandY);
    drawText(g, model.eyebrow, PAD, sh.eyebrowY, W, '800', 27, 20, INK.mint, 'left', 5);
    L.title.lines.forEach(function (line, i) {
      drawText(g, line, PAD, L.titleBase1 + i * L.title.size * 1.08, W, '800', L.title.size, 40, INK.text, 'left', -1);
    });
    drawText(g, model.subtitle, PAD, L.subtitleY, W, '600', 32, 22, INK.muted, 'left', 0);
    if (model.programLine)
      drawText(g, model.programLine, PAD, L.programY, W, '600', 29, 20, INK.muted, 'left', 0);
    /* The hero panel, with the comparison line inside it. */
    roundRect(g, PAD, L.heroTop, W, L.heroH, 28);
    g.fillStyle = INK.panel; g.fill();
    g.strokeStyle = INK.line; g.lineWidth = 2; g.stroke();
    g.fillStyle = INK.mint; roundRect(g, PAD, L.heroTop + 34, 7, L.heroH - 68, 3.5); g.fill();
    drawText(g, model.hero.value, PAD + 48, L.heroTop + sh.heroValueY, W - 96, '850', sh.heroValueSize, 48, INK.text, 'left', -2);
    drawText(g, model.hero.label, PAD + 48, L.heroTop + sh.heroLabelY, W - 96, '600', 29, 20, INK.muted, 'left', 0);
    if (model.heroNote)
      drawText(g, model.heroNote, PAD + 48, L.heroTop + sh.heroNoteY, W - 96, '600', sh.heroNoteSize, 19, INK.muted, 'left', 0);
    if (model.ribbon)
      drawText(g, model.ribbon, PAD, L.ribbonY, W, '750', sh.ribbonSize, 20, RECORD_GREEN, 'left', 0);
    /* The stat band. */
    var n = Math.max(1, model.stats.length), gap = 18;
    var tileW = (W - gap * (n - 1)) / n;
    model.stats.forEach(function (s2, i) {
      var x = PAD + i * (tileW + gap);
      roundRect(g, x, L.statsTop, tileW, sh.tileH, 22);
      g.fillStyle = 'rgba(242,247,245,.045)'; g.fill();
      g.strokeStyle = 'rgba(242,247,245,.10)'; g.lineWidth = 1.5; g.stroke();
      drawText(g, s2.value, x + 26, L.statsTop + sh.tileValueY, tileW - 44, '800', sh.tileValueSize, 24, INK.text, 'left', -1);
      drawText(g, s2.label, x + 26, L.statsTop + sh.tileLabelY, tileW - 40, '650', sh.tileLabelSize, 17, INK.muted2, 'left', 0);
    });
    if (model.rowsHeading)
      drawText(g, model.rowsHeading, PAD, L.headingY, W, '750', 28, 20, INK.muted, 'left', 1);
    var y = L.rowsTop;
    model.rows.slice(0, L.rowsShown).forEach(function (r) {
      y += sh.rowDraw;
      g.font = '750 34px ' + FONT;
      var valueW = Math.min(340, g.measureText(r.value).width + 30);
      var tagW = 0;
      if (r.pr) { g.font = '800 22px ' + FONT; tagW = Math.min(200, g.measureText('New record').width + 30); }
      drawText(g, r.label, PAD, y, W - valueW - tagW - 24, '600', 34, 22, INK.text, 'left', 0);
      if (r.pr) drawText(g, 'New record', PAD + W - valueW - tagW, y, tagW, '800', 22, 16, RECORD_GREEN, 'left', 1);
      drawText(g, r.value, PAD + W, y, valueW, '750', 34, 22, INK.mint, 'right', 0);
      g.strokeStyle = 'rgba(242,247,245,.08)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(PAD, y + 20); g.lineTo(PAD + W, y + 20); g.stroke();
      y += sh.rowStep - sh.rowDraw;
    });
    if (L.remainderText)
      drawText(g, L.remainderText, PAD, L.remainderY, W, '600', 26, 19, INK.muted, 'left', 0);
    if (model.context)
      drawText(g, model.context, PAD, L.contextY, W, '650', 26, 19, INK.muted, 'left', 0);
    drawText(g, model.footer, PAD, L.footerY, W, '750', 22, 16, INK.muted2, 'left', 4);
    drawDumbbell(g, PAD + W - 26, L.footerY - 8, 2.1, 'rgba(146,232,42,.75)');
    cv._layout = L;
    return cv;
  }
  function drawCard(model) {
    if (typeof document === 'undefined' || !model) return null;
    if (model.full) return drawFullCard(model);
    if (model.type === 'latest') return drawSummaryCard(model);
    var cv = document.createElement('canvas');
    cv.width = CARD_W; cv.height = CARD_H;
    var g = cv.getContext('2d');
    if (!g) return null;
    var PAD = 84, W = CARD_W - PAD * 2;
    paintCardChrome(g, model, CARD_H, PAD, 118);

    var y = 238;
    drawText(g, model.eyebrow, PAD, y, W, '800', 27, 20, INK.mint, 'left', 5);
    var title = wrapTitle(g, model.title, W);
    y += 30;
    title.lines.forEach(function (line) {
      y += title.size * 1.08;
      drawText(g, line, PAD, y, W, '800', title.size, 40, INK.text, 'left', -1);
    });
    y += 52;
    drawText(g, model.subtitle, PAD, y, W, '600', 32, 22, INK.muted, 'left', 0);

    /* Hero panel: the answer, first and biggest. */
    y += 44;
    var heroH = 196;
    roundRect(g, PAD, y, W, heroH, 28);
    g.fillStyle = INK.panel; g.fill();
    g.strokeStyle = INK.line; g.lineWidth = 2; g.stroke();
    g.fillStyle = INK.mint; roundRect(g, PAD, y + 34, 7, heroH - 68, 3.5); g.fill();
    drawText(g, model.hero.value, PAD + 48, y + 116, W - 96, '850', 96, 48, INK.text, 'left', -2);
    drawText(g, model.hero.label, PAD + 48, y + 164, W - 96, '600', 29, 20, INK.muted, 'left', 0);
    y += heroH + 34;

    /* Stats: one row of tiles, values tabular by construction. */
    var n = Math.max(1, model.stats.length), gap = 18;
    var tileW = (W - gap * (n - 1)) / n, tileH = 138;
    model.stats.forEach(function (s, i) {
      var x = PAD + i * (tileW + gap);
      roundRect(g, x, y, tileW, tileH, 22);
      g.fillStyle = 'rgba(242,247,245,.045)'; g.fill();
      g.strokeStyle = 'rgba(242,247,245,.10)'; g.lineWidth = 1.5; g.stroke();
      drawText(g, s.value, x + 26, y + 68, tileW - 44, '800', 44, 24, INK.text, 'left', -1);
      drawText(g, s.label, x + 26, y + 108, tileW - 40, '650', 24, 17, INK.muted2, 'left', 0);
    });
    y += tileH + 52;

    if (model.rowsHeading) {
      drawText(g, model.rowsHeading, PAD, y, W, '750', 28, 20, INK.muted, 'left', 1);
      y += 22;
    }
    var footerY = CARD_H - 78;
    var rowLimit = footerY - (model.note ? 108 : 40);
    model.rows.forEach(function (r) {
      if (y + 66 > rowLimit) return; /* never crowd the footer; the model already caps rows */
      y += 62;
      g.font = '750 34px ' + FONT;
      var valueW = Math.min(340, g.measureText(r.value).width + 30);
      drawText(g, r.label, PAD, y, W - valueW - 24, '600', 34, 22, INK.text, 'left', 0);
      drawText(g, r.value, PAD + W, y, valueW, '750', 34, 22, INK.mint, 'right', 0);
      g.strokeStyle = 'rgba(242,247,245,.08)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(PAD, y + 20); g.lineTo(PAD + W, y + 20); g.stroke();
      y += 8;
    });
    if (model.note) {
      var noteY = Math.min(y + 66, footerY - 52);
      drawText(g, model.note, PAD, noteY, W, '600', 27, 19, INK.muted, 'left', 0);
    }
    drawText(g, model.footer, PAD, footerY, W, '750', 22, 16, INK.muted2, 'left', 4);
    drawDumbbell(g, PAD + W - 26, footerY - 8, 2.1, 'rgba(146,232,42,.75)');
    return cv;
  }

  function dataUrlToBlob(url) {
    var parts = String(url).split(',');
    var mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
    var bin = atob(parts[1] || '');
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  /* Rendered at preview time, blob and all, so the Share tap can hand
     iOS a finished file inside the same user gesture. */
  function prepareCard(type) {
    var model = cardModel(type);
    if (!model) return null;
    var cv = drawCard(model);
    if (!cv) return null;
    var dataUrl = cv.toDataURL('image/png');
    var blob = null;
    try { blob = dataUrlToBlob(dataUrl); } catch (e) { blob = null; }
    cardCache = {
      type: type, detail: model.detail || null, format: model.format || null, model: model, dataUrl: dataUrl, blob: blob,
      width: cv.width, height: cv.height, layout: cv._layout || null
    };
    return cardCache;
  }
  function canShareFiles(prepared) {
    if (!prepared || !prepared.blob) return false;
    if (typeof _shareFileFor === 'function')
      return Boolean(_shareFileFor(prepared.model.fileName, prepared.blob, 'image/png'));
    try {
      if (typeof navigator === 'undefined' || !navigator.share) return false;
      var file = new File([prepared.blob], prepared.model.fileName, { type: 'image/png' });
      return !navigator.canShare || navigator.canShare({ files: [file] });
    } catch (e) { return false; }
  }
  /* What a tap will really do on this device, so the button can say it.
     v60: the old Download button synthetic-clicked a data: URL, which an
     installed iPhone app ignores outright, then toasted that the card was
     saved. Delivery now lives in index.html, shared with every export. */
  function cardPath(prepared) {
    if (!prepared || !prepared.blob) return 'fallback';
    if (typeof fileDeliveryPath === 'function')
      return fileDeliveryPath(prepared.model.fileName, prepared.blob, 'image/png');
    return canShareFiles(prepared) ? 'share' : 'download';
  }
  function deliverCard(prepared, mode) {
    if (!prepared || !prepared.blob) { toast('That card could not be made. Nothing was changed.'); return Promise.resolve({ path: 'error' }); }
    var go = (typeof deliverFileBlob === 'function')
      ? deliverFileBlob(prepared.model.fileName, prepared.blob, { type: 'image/png', mode: mode })
      : Promise.resolve({ path: 'error' });
    return Promise.resolve(go).then(function (r) {
      var path = (r && r.path) || 'error';
      if (path === 'shared') toast('Card handed to the share sheet. You chose where it went.');
      else if (path === 'download') toast('Card downloaded as a PNG, made on this device.');
      /* Cancelled is a choice and stays quiet. The fallback sheet is its
         own feedback, and a failure already said so. */
      return r;
    });
  }
  function downloadCard(prepared) { return deliverCard(prepared, 'download'); }
  function shareCard(prepared) { return deliverCard(prepared, 'share'); }

  /* =====================================================================
     UI — existing tokens and classes, one injected sheet
     ===================================================================== */
  var CSS = [
    '.ps-tabs{margin-top:18px}',
    '.ps-tabs button{font-size:13px;padding:8px 12px}',
    '@media(max-width:360px){.ps-tabs{grid-auto-flow:row;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}',
    '.ps-stack>*+*{margin-top:16px}',
    '.ps-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}',
    '.ps-chip{min-height:44px;padding:8px 16px;border-radius:999px;border:1px solid var(--line);background:var(--panel2);color:var(--muted);font-weight:700;font-size:13px;cursor:pointer}',
    '.ps-chip.selected{background:var(--selected);color:var(--mint);border-color:var(--accent-line)}',
    '.ps-answer{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-top:2px}',
    '.ps-answer strong{font-size:24px;line-height:1.15;letter-spacing:-.02em;font-weight:700}',
    '.ps-answer span{color:var(--muted);font-size:14px;font-weight:600}',
    '.ps-row{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--divider);min-height:52px}',
    '.ps-row:last-child{border-bottom:0}',
    '.ps-row-main{flex:1;min-width:0}',
    '.ps-row-main strong{display:block;font-size:15px;line-height:1.35;overflow-wrap:break-word}',
    '.ps-row-main span{display:block;color:var(--muted);font-size:13px;line-height:1.45;margin-top:2px}',
    '.ps-row-num{flex:0 0 auto;text-align:right;font-weight:700;font-size:15px;color:var(--mint);white-space:nowrap}',
    '.ps-row-num small{display:block;color:var(--muted2);font-size:12px;font-weight:600;margin-top:2px}',
    '.ps-bar{height:8px;border-radius:20px;background:var(--track);overflow:hidden;margin-top:8px}',
    '.ps-bar i{display:block;height:100%;border-radius:20px;background:var(--mint)}',
    '.ps-badges{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}',
    '.ps-cardbtns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px}',
    '@media(max-width:380px){.ps-cardbtns{grid-template-columns:minmax(0,1fr)}}',
    '.ps-cardbtns .btn{min-height:50px;width:100%}',
    /* Calendar. Seven columns cannot be 44px at 320px — 7×44 plus gaps
       and padding is 380px of phone that does not exist — so the cell
       is the whole tap target (no small button inside a big square),
       about 32px at 320px wide and growing with the screen, 44px and
       up wherever the width allows. Rest is neutral, never red. */
    '.ps-months{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;margin-top:16px}',
    '@media(min-width:820px){.ps-months{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '@media(min-width:1220px){.ps-months{grid-template-columns:repeat(3,minmax(0,1fr))}}',
    '.ps-month{background:var(--panel);border:1px solid var(--divider);border-radius:18px;padding:16px;box-shadow:var(--shadow-sm)}',
    '.ps-month-head{display:flex;align-items:baseline;justify-content:space-between;gap:4px 10px;margin-bottom:12px;flex-wrap:wrap}',
    '.ps-month-head h3{font-size:16px}',
    '.ps-month-head span{color:var(--muted);font-size:13px;font-weight:600;white-space:nowrap;margin-left:auto}',
    '.ps-dow,.ps-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}',
    '.ps-dow span{text-align:center;color:var(--muted2);font-size:11px;font-weight:700;letter-spacing:.05em;padding-bottom:6px}',
    '.ps-day{position:relative;aspect-ratio:1;min-height:30px;border-radius:9px;display:grid;place-items:center;font-size:13px;font-weight:700;color:var(--muted2);background:var(--panel2);border:1px solid transparent;padding:0}',
    '@media(min-width:480px){.ps-day{min-height:40px;font-size:13px}}',
    'button.ps-day{cursor:pointer;font-family:inherit}',
    '.ps-day.ps-blank{background:none}',
    '.ps-day.ps-future{background:none;color:var(--muted2);opacity:.45}',
    '.ps-day.ps-before{opacity:.55}',
    /* Four steps a person can actually tell apart, in both themes:
       the soft token tints were near-identical at cell size. */
    '.ps-day.ps-l1{background:rgba(146,232,42,.20);color:var(--text)}',
    '.ps-day.ps-l2{background:rgba(146,232,42,.42);color:var(--text)}',
    '.ps-day.ps-l3{background:#457400;color:#fff}',
    '.ps-day.ps-l4{background:#92E82A;color:#14260A;font-weight:700}',
    'html[data-theme="light"] .ps-day.ps-l1{background:rgba(85,141,0,.16)}',
    'html[data-theme="light"] .ps-day.ps-l2{background:rgba(85,141,0,.34)}',
    'html[data-theme="light"] .ps-day.ps-l3{background:#457400;color:#fff}',
    'html[data-theme="light"] .ps-day.ps-l4{background:#2F5D00;color:#fff}',
    '.ps-day.ps-today{border-color:var(--mint);box-shadow:inset 0 0 0 1px var(--mint)}',
    '.ps-day .ps-dot{position:absolute;bottom:3px;left:50%;transform:translateX(-50%);width:4px;height:4px;border-radius:50%;background:currentColor;opacity:.85}',
    '.ps-legend{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:14px;color:var(--muted);font-size:13px;font-weight:600}',
    '.ps-swatch{width:16px;height:16px;min-height:16px;aspect-ratio:auto;border-radius:5px;flex:0 0 auto}',
    '.ps-stack>:first-child{margin-top:0!important}',
    '.ps-preview{display:block;width:100%;max-width:400px;margin:14px auto 0;border-radius:16px;border:1px solid var(--divider)}',
    '.ps-chooser .btn{width:100%;justify-content:flex-start;text-align:left;min-height:52px}',
    '.ps-std-seg{margin-top:12px}',
    '.ps-detail-seg{margin-top:14px}',
    '.ps-preview--tall{max-width:360px}'
  ].join('\n');
  function ensureCss() {
    if (typeof document === 'undefined' || document.getElementById('proof-story-css')) return;
    var el = document.createElement('style');
    el.id = 'proof-story-css';
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  function infoMore(summary, body) {
    return '<details class="info-more"><summary>' + E(summary) + '</summary><p>' + body + '</p></details>';
  }
  function statItem(label, value, sub) {
    return '<div class="statitem"><span>' + E(label) + '</span><strong>' + E(value) + '</strong>' +
      (sub ? '<span>' + E(sub) + '</span>' : '') + '</div>';
  }
  function emptyCard(title, body, action, label) {
    return '<section class="card" style="margin-top:16px"><div class="cardhead"><h3>' + IC('dumbbell') + ' ' + E(title) +
      '</h3></div><p class="sub">' + E(body) + '</p>' +
      (action ? '<div class="actions"><button class="btn" data-action="' + E(action) + '">' + E(label) + '</button></div>' : '') +
      '</section>';
  }

  /* ---------------- Story tab ---------------- */
  function shareCardHtml() {
    var labels = {
      latest: ['Latest workout', 'dumbbell'], pr: ['Latest record', 'star'],
      week: ['Last 7 days', 'calendar'], story: ['All time', 'trending']
    };
    var avail = availableCards();
    if (!avail.length) return '';
    return '<section class="card"><div class="cardhead"><h3>' + IC('upload') + ' Share a card</h3>' +
      '<span class="tag gray">MADE ON THIS DEVICE</span></div>' +
      '<p class="sub">A picture of the training, nothing else. No health data, no bodyweight, no notes and no name ever go on a card.</p>' +
      '<div class="ps-cardbtns">' + avail.map(function (t) {
        return '<button class="btn secondary" data-action="pstory-card-' + t + '">' + IC(labels[t][1]) + ' ' + E(labels[t][0]) + '</button>';
      }).join('') + '</div>' +
      (avail.indexOf('pr') < 0
        ? '<p class="hint" style="margin-top:12px">A PR card appears here after your first estimated 1-rep max record — the first time you log a lift sets the baseline it has to beat.</p>' : '') +
      '</section>';
  }

  function storyHtml() {
    var st = storyStats({ period: period });
    if (st.empty) {
      return emptyCard('Your story starts with one session',
        'Finish a workout and this page fills itself in — sessions, total volume, records, milestones and a calendar of every day you showed up. Nothing to set up, and nothing leaves this device.',
        'pstory-go-plan', 'See your program');
    }
    period = st.period;
    var u = st.unit, year = st.period !== 'all' ? st.period : null;
    var out = [];

    if (st.years.length > 1) {
      out.push('<div class="ps-chips" role="group" aria-label="Period">' +
        ['all'].concat(st.years.slice().reverse()).map(function (p) {
          return '<button class="ps-chip' + (st.period === p ? ' selected' : '') + '" data-action="pstory-period-' + p +
            '" aria-pressed="' + (st.period === p) + '">' + (p === 'all' ? 'All time' : p) + '</button>';
        }).join('') + '</div>');
    }

    var since = year
      ? (st.sessions ? fDayYear(st.periodFirst) + ' – ' + fDayYear(st.periodLast) : year)
      : 'Since ' + fDayYear(st.firstDate);
    out.push('<section class="card"><div class="cardhead"><h3>' + IC('trending') + ' ' +
      (year ? 'Your ' + E(year) : 'Your story so far') + '</h3>' + (year ? '<span class="tag gray">' + E(since.toUpperCase()) + '</span>' : '') + '</div>' +
      '<div class="ps-answer"><strong>' + E(fVol(st.tonnageLb, u)) + '</strong><span>moved' +
      (year ? ' in ' + E(year) : ' in total') + ', warm-ups excluded</span></div>' +
      (st.equivalent ? '<p class="sub" style="margin-top:8px">That is ' + E(st.equivalent.text) + '.</p>' : '') +
      '<div class="statrow statrow--stack-sm" style="margin-top:16px">' +
      statItem('Sessions', String(st.sessions), st.trainingDays + ' training ' + plural(st.trainingDays, 'day')) +
      statItem('Strength PRs', String(st.prCount), st.prCount ? 'Estimated 1-rep max records, the same count the coach uses' : 'Baselines are set — records come next') +
      statItem('Working sets', n0(st.workingSets), st.dropSets ? 'Plus ' + n0(st.dropSets) + ' drop ' + plural(st.dropSets, 'set') : 'Warm-ups excluded') +
      statItem('Reps', n0(st.reps), st.dropSets ? 'Drop sets included' : 'Every finished rep') +
      statItem('Days a week', String(st.daysPerWeek), year ? 'Across ' + year + ' so far' : 'Since your first session') +
      statItem('Best streak', st.streaks.best ? String(st.streaks.best) : '—',
        st.streaks.current ? st.streaks.current + ' and counting' : (year ? 'All time, schedule-aware' : 'Schedule-aware')) +
      (st.cardioMin ? statItem('Cardio', n0(st.cardioMin) + ' min', 'As logged') : '') +
      (st.durationSessions ? statItem('Time training', st.durationMin >= 120 ? (Math.round(st.durationMin / 6) / 10) + ' hrs' : n0(st.durationMin) + ' min',
        'Across ' + st.durationSessions + ' timed ' + plural(st.durationSessions, 'session')) : '') +
      '</div>' +
      infoMore('How these are counted',
        'Finished sessions only, never the workout in progress, and never a future date. Volume is every finished set that is not a warm-up — drop sets included, because they are real work — counting external load only: unloaded bodyweight reps are reps, not pounds, plank seconds are seconds, and assisted help is help. Dumbbells count as logged, per dumbbell. Working sets are main and failure sets, the same number Progress shows. A PR is a session where a lift\'s best estimated 1-rep max (main sets of 1–10 reps) beat every session before it; the first time you log a lift is a baseline, not a record, and a record in January still has to beat last year. Bodyweight rep records and assisted pull-ups are not counted as estimated 1-rep max PRs. Streaks follow your program schedule: optional days only add, and today not done yet never breaks one.') +
      '</section>');

    if (st.improvements.length) {
      out.push('<section class="card"><div class="cardhead"><h3>' + IC('star') + ' Biggest gains</h3>' +
        '<span class="tag gray">EST. 1-REP MAX</span></div>' +
        st.improvements.slice(0, 3).map(function (x) {
          return '<div class="ps-row"><div class="ps-row-main"><strong>' + E(x.name) + '</strong><span>' +
            E(fLoad0(x.firstLb, u)) + ' on ' + E(fDayYear(x.firstDate)) + ' to ' + E(fLoad0(x.bestLb, u)) +
            ' on ' + E(fDayYear(x.bestDate)) + '</span></div>' +
            '<div class="ps-row-num">+' + E(fLoad0(x.gainLb, u)) + '<small>+' + (Math.round(x.gainPct * 10) / 10) + '%</small></div></div>';
        }).join('') +
        '<p class="hint" style="margin-top:10px">First logged estimate against the best since, from main sets of 1–10 reps. An estimate, not a tested max — the direction is the point.</p></section>');
    }

    if (st.mostMuscle || st.mostExercise) {
      out.push('<section class="card"><div class="cardhead"><h3>' + IC('target') + ' Where the work went</h3></div>' +
        (st.mostMuscle ? '<div class="ps-row"><div class="ps-row-main"><strong>' + E(st.mostMuscle.label) + '</strong><span>Most-trained muscle</span></div><div class="ps-row-num">' + n0(st.mostMuscle.sets) + '<small>finished sets</small></div></div>' : '') +
        (st.mostExercise ? '<div class="ps-row"><div class="ps-row-main"><strong>' + E(st.mostExercise.name) + '</strong><span>Most-trained exercise</span></div><div class="ps-row-num">' + st.mostExercise.sessions + '<small>' + plural(st.mostExercise.sessions, 'session') + '</small></div></div>' : '') +
        '</section>');
    }

    var badges = [];
    st.milestones.forEach(function (m) { if (m.latest) badges.push(m.latest.label); });
    out.push('<section class="card"><div class="cardhead"><h3>' + IC('flame') + ' Milestones</h3>' +
      '<span class="tag gray">ALL TIME</span></div>' +
      (badges.length
        ? '<div class="ps-badges">' + badges.map(function (b) {
            return '<span class="tag">' + IC('check') + ' ' + E(b.toUpperCase()) + '</span>';
          }).join('') + '</div>'
        : '<p class="sub">The first one is close.</p>') +
      '<div style="margin-top:14px">' + st.milestones.map(function (m) {
        if (!m.next) return '<div class="ps-row"><div class="ps-row-main"><strong>' + E(m.latest ? m.latest.label : '') +
          '</strong><span>Every milestone in this row is done. Genuinely.</span></div></div>';
        var toGo = m.kind === 'tonnage' ? n0(m.next.toGo) + ' ' + u + ' to go'
          : n0(m.next.toGo) + ' to go';
        return '<div class="ps-row"><div class="ps-row-main"><strong>Next: ' + E(m.next.label) + '</strong>' +
          '<span>' + E(toGo) + '</span><div class="ps-bar" role="img" aria-label="' + E(Math.round(m.next.pct) + ' percent of the way to ' + m.next.label) +
          '"><i style="width:' + Math.round(m.next.pct) + '%"></i></div></div>' +
          '<div class="ps-row-num">' + Math.round(m.next.pct) + '%</div></div>';
      }).join('') + '</div></section>');

    out.push(shareCardHtml());
    return '<div class="ps-stack" style="margin-top:16px">' + out.filter(Boolean).join('') + '</div>';
  }

  /* ---------------- Calendar tab ---------------- */
  function calendarHtml() {
    var cal = calendarData({ all: calAll });
    if (!cal.firstDate) {
      return emptyCard('No training days yet',
        'Finish a session and it lands here, brighter the more you moved that day. Rest days stay quiet — they are part of training, not a gap in it.',
        'pstory-go-plan', 'See your program');
    }
    var u = cal.unit, s = cal.summary;
    var out = [];
    out.push('<section class="card" style="margin-top:16px"><div class="cardhead"><h3>' + IC('calendar') +
      ' Showing up</h3><span class="tag gray">' + E((calAll ? 'EVERY MONTH' : cal.months.length + ' ' + plural(cal.months.length, 'MONTH')).toUpperCase()) + '</span></div>' +
      '<div class="ps-answer"><strong>' + s.thisMonthSessions + '</strong><span>' +
      plural(s.thisMonthSessions, 'session') + ' this month' +
      (s.thisMonthDays && s.thisMonthDays !== s.thisMonthSessions ? ', across ' + s.thisMonthDays + ' days' : '') + '</span></div>' +
      '<div class="statrow statrow--stack-sm" style="margin-top:16px">' +
      statItem('Streak now', s.streaks.current ? String(s.streaks.current) : '—', 'Today not done yet never breaks it') +
      statItem('Best streak', s.streaks.best ? String(s.streaks.best) : '—', 'Same schedule-aware rules') +
      statItem(calAll ? 'Days, all time' : 'Days shown', String(s.shownDays),
        s.shownSessions + ' ' + plural(s.shownSessions, 'session')) +
      statItem('Month volume', fVol(s.thisMonthVolumeLb, u), 'Warm-ups excluded') +
      '</div>' +
      '<div class="ps-legend"><span>Quieter day</span>' +
      [1, 2, 3, 4].map(function (l) { return '<span class="ps-swatch ps-day ps-l' + l + '" aria-hidden="true"></span>'; }).join('') +
      '<span>Bigger day</span><span class="ps-swatch ps-day" aria-hidden="true"></span><span>Rest</span></div>' +
      '<p class="hint" style="margin-top:10px">Brighter means more total volume that day, measured against your own sessions — never against anyone else. Pale days are rest, and a dot means more than one session. Tap a training day to open it.</p>' +
      (cal.truncated || calAll
        ? '<div class="actions"><button class="btn secondary" data-action="pstory-cal-toggle">' +
          (calAll ? 'Show the last 12 months' : 'Show every month since you started') + '</button></div>' : '') +
      '</section>');

    var dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    out.push('<div class="ps-months">' + cal.months.slice().reverse().map(function (m) {
      return '<section class="ps-month" aria-label="' + E(m.label) + '">' +
        '<div class="ps-month-head"><h3>' + E(m.label) + '</h3><span>' +
        (m.sessions ? m.sessions + ' ' + plural(m.sessions, 'session') + ', ' + E(fVol(m.volumeLb, u)) : 'No sessions') +
        '</span></div>' +
        '<div class="ps-dow" aria-hidden="true">' + dow.map(function (d) { return '<span>' + d.slice(0, 1) + '</span>'; }).join('') + '</div>' +
        '<div class="ps-grid">' + m.cells.map(function (cell) {
          if (!cell) return '<span class="ps-day ps-blank" aria-hidden="true"></span>';
          var cls = 'ps-day' + (cell.isToday ? ' ps-today' : '');
          if (cell.sessions) {
            var label = fLong(cell.date) + ': ' + cell.sessions + ' ' + plural(cell.sessions, 'session') +
              (cell.sets ? ', ' + cell.sets + ' working sets' : '') +
              (cell.volumeLb > 0 ? ', ' + fVol(cell.volumeLb, u) + ' moved' : '') +
              (cell.isToday ? '. Today' : '') + '. Open it.';
            return '<button class="' + cls + ' ps-l' + cell.level + '" data-action="pstory-day-' + cell.date +
              '" aria-label="' + E(label) + '">' + cell.day +
              (cell.sessions > 1 ? '<span class="ps-dot" aria-hidden="true"></span>' : '') + '</button>';
          }
          if (cell.future) return '<span class="' + cls + ' ps-future" aria-hidden="true">' + cell.day + '</span>';
          return '<span class="' + cls + (cell.beforeFirst ? ' ps-before' : '') + '" role="img" aria-label="' +
            E(fLong(cell.date) + (cell.isToday ? ': today, no session yet' : cell.beforeFirst ? ': before your first session' : ': rest day')) +
            '">' + cell.day + '</span>';
        }).join('') + '</div></section>';
    }).join('') + '</div>');
    return out.join('');
  }

  /* ---------------- Body tab: measurements + standards ---------------- */
  function standardsHtml() {
    var st = standards();
    var u = st.unit;
    var seg = '<div class="segmented ps-std-seg" role="group" aria-label="Which published standards to compare against">' +
      [['men', 'Men'], ['women', 'Women']].map(function (x) {
        return '<button class="' + (st.set === x[0] ? 'selected' : '') + '" data-action="pstory-std-' + x[0] +
          '" aria-pressed="' + (st.set === x[0]) + '">' + x[1] + '</button>';
      }).join('') + '</div>';
    var head = '<section class="card"><div class="cardhead"><h3>' + IC('scale') + ' Strength standards</h3>' +
      '<span class="tag gray">ROUGH, ON PURPOSE</span></div>';
    var caveat = infoMore('Where these come from, and what they cannot tell you',
      'Rounded bodyweight multiples in the style of the widely published Rippetoe and Kilgore tables (Practical Programming), read at mid bodyweights and rounded hard. They are not percentiles — nobody has measured everybody, so any app quoting you one is guessing with a decimal point. The published tables slide with bodyweight, expecting lighter lifters to hit higher multiples, and they know nothing about your age, your levers, your injury history or how long you have trained, so a heavier or older lifter is graded harshly here. Your number is an estimated 1-rep max from a set of 1–10 reps, not a tested max, and only the four barbell lifts the tables actually cover are graded — a Romanian deadlift is never dressed up as a deadlift. Treat a level as a landmark on a long road, not a verdict. Your bodyweight is read on this device and never leaves it.');

    if (!st.set) {
      return head + '<p class="sub">Where your big lifts sit against rough published standards. The app does not store your sex, so pick which published set to compare against — that one word is kept on this device only, and you can change it any time.</p>' +
        seg + caveat + '</section>';
    }
    if (!st.bodyweight) {
      return head + '<p class="sub">These standards are bodyweight multiples, so they need one bodyweight to work from. Log it in Health and this card fills in — it stays on this device, and it never appears on a share card.</p>' +
        seg + '<div class="actions"><button class="btn secondary" data-action="pstory-go-health">Log a bodyweight</button></div>' +
        caveat + '</section>';
    }
    var graded = st.rows.filter(function (r) { return r.level; });
    var bwText = fLoad(st.bodyweight.lb, u) +
      (st.bodyweight.date ? ', logged ' + fDayYear(st.bodyweight.date) : ', from your diet details');
    return head +
      '<p class="sub">' + (graded.length
        ? 'Est. 1-rep max against ' + E(bwText) + '. Rough published standards, not percentiles.'
        : 'No barbell squat, bench, deadlift or overhead press logged yet with a main set of 1–10 reps. Log one and it is graded here against ' + E(bwText) + '.') + '</p>' +
      seg +
      '<div style="margin-top:8px">' + st.rows.map(function (r) {
        if (!r.level) {
          return '<div class="ps-row"><div class="ps-row-main"><strong>' + E(r.label) + '</strong>' +
            '<span>Not logged yet, or not with a main set of 1–10 reps.</span></div>' +
            '<div class="ps-row-num" style="color:var(--muted2)">—</div></div>';
        }
        return '<div class="ps-row"><div class="ps-row-main"><strong>' + E(r.label) + ': ' + E(r.level) + '</strong>' +
          '<span>' + E(fLoad0(r.e1rmLb, u)) + ' estimated 1-rep max (' + (Math.round(r.ratio * 100) / 100) + '× bodyweight), from ' +
          E(fLoad(r.fromSet.weightLb, u)) + ' × ' + r.fromSet.reps + ' on ' + E(fDayYear(r.e1rmDate)) + '.' +
          (r.next ? ' Next, ' + E(r.next.level) + ' at ' + E(fLoad0(r.next.targetLb, u)) + ' — ' + E(fLoad0(r.next.toGoLb, u)) + ' to go.'
                  : ' Past the last published landmark here.') + '</span>' +
          (r.next ? '<div class="ps-bar" role="img" aria-label="' + E(Math.round(r.pctToNext) + ' percent of the way from ' + r.level + ' to ' + r.next.level) +
            '"><i style="width:' + Math.round(r.pctToNext) + '%"></i></div>' : '') +
          '</div><div class="ps-row-num">' + (Math.round(r.ratio * 100) / 100) + '×</div></div>';
      }).join('') + '</div>' + caveat + '</section>';
  }

  function photosModule() {
    return (root && root.ProofPhotos && typeof root.ProofPhotos === 'object') ? root.ProofPhotos : null;
  }
  function safeSection(fn, fallback) {
    try { var h = fn(); return (typeof h === 'string' && h) ? h : fallback; }
    catch (e) { return fallback; }
  }

  /* ---------------- the view ---------------- */
  /* Tabs assemble sections through safeSection, so one section faulting
     (a missing photos module, an odd history) degrades to a missing
     card, never a blank view. All numbers come from the app's own
     counting helpers and Coach -- this module never invents a second
     streak, tonnage or record definition, because two screens
     disagreeing about the same history destroys trust in both. */
  function renderProof() {
    ensureCss();
    var st = storyStats({ period: 'all' });
    var tabs = [['story', 'Highlights'], ['calendar', 'Calendar'], ['photos', 'Photos'], ['body', 'Body']];
    if (tabs.map(function (t) { return t[0]; }).indexOf(tab) < 0) tab = 'story';
    var answer = st.empty
      ? 'Every finished session becomes evidence here — the story, the calendar, the photos and the numbers behind them.'
      : st.sessions + ' ' + plural(st.sessions, 'session') + ', ' + fVol(st.tonnageLb, st.unit) + ' moved and ' +
        st.prCount + ' ' + plural(st.prCount, 'PR') + ' since ' + fDayYear(st.firstDate) + '.';
    var body = '';
    if (tab === 'story') body = storyHtml();
    else if (tab === 'calendar') body = calendarHtml();
    else if (tab === 'photos') {
      var P = photosModule();
      body = (P && typeof P.sectionHtml === 'function')
        ? '<div style="margin-top:16px">' + safeSection(function () { return P.sectionHtml(); },
            emptyCard('Progress photos', 'Photos could not be opened just now. Your training history is untouched.', '', '')) + '</div>'
        : emptyCard('Progress photos are on their way',
            'This build does not have the photo timeline yet. Your story, calendar and standards are all here, and nothing about your history depends on a photo.', '', '');
    } else {
      var P2 = photosModule();
      var measures = (P2 && typeof P2.measurementsHtml === 'function')
        ? safeSection(function () { return P2.measurementsHtml(); }, '') : '';
      body = '<div class="ps-stack" style="margin-top:16px">' +
        (measures || emptyCard('Measurements are on their way',
          'This build does not have the measurement log yet. Your strength standards below work from the bodyweight already on this device.', '', '')) +
        standardsHtml() + '</div>';
    }
    return '<div class="eyebrow">YOUR MILESTONES</div><h1 style="margin-top:7px">Milestones, not promises.</h1>' +
      '<p class="sub">' + E(answer) + '</p>' +
      '<div class="segmented ps-tabs" role="group" aria-label="Milestones sections">' + tabs.map(function (t) {
        return '<button class="' + (tab === t[0] ? 'selected' : '') + '" data-action="pstory-tab-' + t[0] +
          '" aria-pressed="' + (tab === t[0]) + '">' + t[1] + '</button>';
      }).join('') + '</div>' + body;
  }

  /* ---------------- modals ---------------- */
  function sheet(label, inner) {
    return '<div class="overlay" role="presentation" data-action="cancel-modal">' +
      '<div class="modal sheet" role="dialog" aria-modal="true" aria-label="' + E(label) + '" data-action="noop">' +
      '<div class="sheet-head"><div class="sheet-grab"></div>' +
      '<button class="sheet-close" data-action="cancel-modal" aria-label="Close">' + IC('x') + '</button></div>' +
      inner + '</div></div>';
  }
  function modalHtml(m) {
    if (!m || typeof m.type !== 'string' || m.type.indexOf('pstory-') !== 0) return null;
    ensureCss();

    if (m.type === 'pstory-day') {
      var c = ctx();
      var list = c.sessions.filter(function (s) { return s.date === m.date; });
      if (!list.length) {
        return sheet('Training day', '<h2>' + IC('calendar') + ' Nothing on this day</h2>' +
          '<p>That session is no longer in your history.</p>' +
          '<div class="modal-buttons"><button class="btn smallbtn" data-action="cancel-modal">Done</button></div>');
      }
      return sheet('Choose a session', '<h2>' + IC('calendar') + ' ' + E(fLong(m.date)) + '</h2>' +
        '<p>' + list.length + ' sessions that day. Which one?</p>' +
        '<div class="ps-stack ps-chooser" style="margin-top:14px">' + list.map(function (s) {
          var t = sessionTotals(s, c.unit);
          return '<button class="btn secondary" data-action="pstory-open-' + E(s.id) + '">' + IC('dumbbell') + ' ' +
            E(sessionTitle(s)) + ', ' + t.workingSets + ' sets' +
            (t.volumeLb > 0 ? ', ' + E(fVol(t.volumeLb, c.unit)) : '') + '</button>';
        }).join('') + '</div>');
    }

    if (m.type === 'pstory-share') {
      var prepared = (cardCache && cardCache.type === m.card &&
        (m.card !== 'latest' || (cardCache.detail === cardDetailPref() &&
          (cardCache.format || 'poster') === cardFormatPref()))) ? cardCache : prepareCard(m.card);
      if (!prepared) {
        return sheet('Share a card', '<h2>' + IC('upload') + ' Nothing to put on a card yet</h2>' +
          '<p>Finish a session first — or, for a PR card, beat a baseline you have already set.</p>' +
          '<div class="modal-buttons"><button class="btn smallbtn" data-action="cancel-modal">Done</button></div>');
      }
      var path = cardPath(prepared);
      var shareable = canShareFiles(prepared);
      var isLatest = m.card === 'latest';
      var detail = prepared.detail || cardDetailPref();
      var omitted = prepared.layout ? prepared.layout.omitted : 0;
      /* v60 copy, v59 standard: one short line up top, the rest on tap,
         and buttons that name what will actually happen on this device.
         On an iPhone there is no Download button at all, because an
         installed iPhone app cannot download: the share sheet is the
         save button, and the hint says which row to pick. */
      var buttons = path === 'share'
        ? '<button class="btn" data-action="pstory-share-send">' + IC('upload') + ' Share or save</button>'
        : path === 'fallback'
          ? '<button class="btn" data-action="pstory-share-download">' + IC('download') + ' Save the picture</button>'
          : '<button class="btn" data-action="pstory-share-download">' + IC('download') + ' Download picture</button>' +
            (shareable ? '<button class="btn secondary" data-action="pstory-share-send">' + IC('upload') + ' Share</button>' : '');
      var hint = path === 'share'
        ? 'Pick Save Image to keep it in Photos. You choose where it goes.'
        : path === 'fallback'
          ? 'This device cannot download from an installed app, so the next screen lets you press and hold the picture to save it.'
          : prepared.width + ' × ' + prepared.height + ', made on this device.';
      return sheet('Share a card', '<h2>' + IC('upload') + ' Your card</h2>' +
        '<p>Training numbers only. No health data or notes.</p>' +
        infoMore('What stays off the card',
          'Health data, bodyweight, notes, effort ratings and your name never go on a card, in either version. ' +
          'The picture is made on this device and nothing is uploaded to make it.') +
        (isLatest
          ? '<div class="segmented ps-detail-seg" role="group" aria-label="How much of the workout to show">' +
            [['full', 'Full workout'], ['summary', 'Summary']].map(function (x) {
              return '<button class="' + (detail === x[0] ? 'selected' : '') +
                '" data-action="pstory-card-detail-' + x[0] + '" aria-pressed="' + (detail === x[0]) + '">' + x[1] + '</button>';
            }).join('') + '</div>'
          : '') +
        (isLatest && detail === 'summary'
          ? '<div class="segmented ps-detail-seg" role="group" aria-label="Card shape">' +
            [['poster', 'Poster'], ['story', 'Story']].map(function (x) {
              var fmt = prepared.format || cardFormatPref();
              return '<button class="' + (fmt === x[0] ? 'selected' : '') +
                '" data-action="pstory-card-format-' + x[0] + '" aria-pressed="' + (fmt === x[0]) + '">' + x[1] + '</button>';
            }).join('') + '</div>'
          : '') +
        '<img class="ps-preview' + (prepared.height > 1600 ? ' ps-preview--tall' : '') + '" src="' + prepared.dataUrl + '" alt="' +
        E('Preview of your ' + prepared.model.eyebrow.toLowerCase() + ' card: ' + prepared.model.title + ', ' +
          prepared.model.hero.value + ' ' + prepared.model.hero.label) + '">' +
        (omitted ? '<p class="hint" style="margin-top:12px">' + omitted + ' more ' +
          plural(omitted, 'exercise') + ' did not fit on one card, and the card says so too.</p>' : '') +
        '<div class="actions' + (path === 'download' && shareable ? '' : ' actions--stack') + '">' + buttons + '</div>' +
        '<p class="hint" style="margin-top:12px">' + E(hint) + '</p>');
    }
    return null;
  }

  /* ---------------- actions ---------------- */
  function openSession(id) {
    var found = (appState().sessions || []).some(function (s) { return s && s.id === id; });
    if (!found) { toast('That session is no longer in your history.'); return; }
    if (typeof modal !== 'undefined') modal = null;
    historyDetail = id;                 /* the app's own detail screen, back button and all */
    if (typeof navigate === 'function') navigate('history'); else rerender();
  }
  function action(name, targetEl) {
    if (typeof name !== 'string' || name.indexOf('pstory-') !== 0) return false;
    var rest = name.slice(7);

    if (rest.indexOf('tab-') === 0) {
      var t = rest.slice(4);
      if (['story', 'calendar', 'photos', 'body'].indexOf(t) >= 0) { tab = t; rerender(); }
      return true;
    }
    if (rest.indexOf('period-') === 0) {
      var p = rest.slice(7);
      period = (p === 'all' || /^\d{4}$/.test(p)) ? p : 'all';
      rerender(); return true;
    }
    if (rest === 'cal-toggle') { calAll = !calAll; rerender(); return true; }
    if (rest.indexOf('day-') === 0) {
      var date = rest.slice(4);
      if (!isRealDate(date)) return true;
      var list = ctx().sessions.filter(function (s) { return s.date === date; });
      if (!list.length) return true;
      if (list.length === 1) openSession(list[0].id);
      else {
        modal = { type: 'pstory-day', date: date };
        if (typeof renderModal === 'function') renderModal();
      }
      return true;
    }
    if (rest.indexOf('open-') === 0) { openSession(rest.slice(5)); return true; }
    if (rest === 'card-detail-full' || rest === 'card-detail-summary') {
      var want = rest.slice(12);
      if (typeof state !== 'undefined' && state) {
        state.shareCardDetail = want;
        if (typeof save === 'function') save();
      }
      cardCache = null;
      if (!prepareCard('latest')) { toast('Nothing to put on that card yet.'); return true; }
      if (typeof renderModal === 'function') renderModal();
      return true;
    }
    if (rest === 'card-format-poster' || rest === 'card-format-story') {
      var wantF = rest.slice(12);
      if (typeof state !== 'undefined' && state) {
        state.shareCardFormat = wantF;
        if (typeof save === 'function') save();
      }
      cardCache = null;
      if (!prepareCard('latest')) { toast('Nothing to put on that card yet.'); return true; }
      if (typeof renderModal === 'function') renderModal();
      return true;
    }
    if (rest.indexOf('card-') === 0) {
      var type = rest.slice(5);
      if (CARD_TYPES.indexOf(type) < 0) return true;
      if (!prepareCard(type)) { toast('Nothing to put on that card yet.'); return true; }
      modal = { type: 'pstory-share', card: type };
      if (typeof renderModal === 'function') renderModal();
      return true;
    }
    if (rest === 'share-send') { shareCard(cardCache); return true; }
    if (rest === 'share-download') { downloadCard(cardCache); return true; }
    if (rest === 'std-men' || rest === 'std-women') {
      saveStandardsSet(rest.slice(4)); rerender(); return true;
    }
    if (rest === 'std-clear') { saveStandardsSet(null); rerender(); return true; }
    if (rest === 'go-health') { if (typeof navigate === 'function') navigate('health'); return true; }
    if (rest === 'go-plan') { if (typeof navigate === 'function') navigate('plan'); return true; }
    return true; /* ours, unknown, and safely swallowed */
  }

  root.ProofStory = {
    renderProof: renderProof,
    action: action,
    modalHtml: modalHtml,
    _test: {
      storyStats: storyStats,
      calendarData: calendarData,
      cardLines: cardLines,
      cardModel: cardModel,
      availableCards: availableCards,
      standards: standards,
      standardsRatios: STD_RATIOS,
      standardsLevels: STD_LEVELS,
      strengthWalk: function (opts) { return strengthWalk(ctx(opts)); },
      equivalent: equivalent,
      milestonesFor: milestonesFor,
      drawCard: drawCard,
      prepareCard: prepareCard,
      cardPath: cardPath,
      deliverCard: deliverCard,
      cardDetailPref: cardDetailPref,
      cardFormatPref: cardFormatPref,
      cardLayout: function (type, opts) {
        var model = cardModel(type, opts);
        if (!model || !model.full || typeof document === 'undefined') return null;
        return layoutFullCard(document.createElement('canvas').getContext('2d'), model);
      },
      summaryLayout: function (type, opts) {
        var m2 = cardModel(type, opts);
        return (m2 && !m2.full) ? layoutSummary(m2) : null;
      },
      standardsStorageKey: STD_KEY,
      reset: function () { tab = 'story'; period = 'all'; calAll = false; cardCache = null; },
      setTab: function (t) { tab = t; }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
