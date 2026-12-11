/* =============================================================================
   Coach — Wave 1 pure algorithm engine for the Jarvis Workout Tracker
   =============================================================================
   Our own implementation of published training science (Epley / Brzycki
   estimated-1RM equations, double progression, fitness-fatigue decay,
   published volume-landmark concepts) and standard, publicly observable
   app patterns. No proprietary code or content. Constants marked
   "heuristic" in the spec are our engineering choices, not physiology;
   the UI must never present them as medical fact.

   PURE: no DOM, no localStorage, no network, no reads of index.html
   globals. Everything needed is passed in. Deterministic for the same
   inputs (pass `today` / `now` in; they only default to the clock when
   omitted). Defensive: malformed / null input yields a safe default,
   never a throw.

   Browser: defines one global, `Coach`. Node: also `module.exports`.

   ---- Data shapes (verified against index.html, 2026-12-10) --------------
   set       {weightLb:number|null, reps:number|null, done:boolean,
              type?:'warmup'}          weights ALWAYS stored in lb;
                                         dumbbells are per dumbbell;
                                         bodyweight = 0 / null added load
   item      {id, sets, low, high, reps, rest, restSec, tm?, abs?}
                                         (template / prescription)
   record    {id, sets:[set]}          one per exercise per session
   session   {date:'YYYY-MM-DD', startedAt, finishedAt, exercises:[record],
              dayExercises?, absExercises?, cardioMin?, durationMin?, ...}
   meta      SWAP_INFO[id] = {part, body, equip, equipKey,
              type:'compound'|'isolation'}
              parts: quads hamstrings glutes calves chest-mid, upper, lower
              back-lats back-upper shoulders-front/side/rear biceps triceps
              forearms abs-upper abs-lower abs-obliques core-stability
              equipKey: Barbell Dumbbells Machine Cable Kettlebell
              Bodyweight Other
   unit      'lb' | 'kg'                LB_PER_KG = 2.20462262, the exact
                                         constant index.html uses in
                                         fromLb/toLb. Display rounding here
                                         mirrors fromLb (1 decimal).
   settings  state.coach — see defaultCoachSettings(). NOTE: increment
              overrides in settings.increments are stored in LB (like every
              other weight in the app); the UI must convert a kg entry
              with toLb before saving. settings.plates are lb plate
              denominations, settings.platesKg the kg set.

   ---- API -----------------------------------------------------------------
   Coach.LB_PER_KG, Coach.BIG_LIFT_IDS, Coach.VERSION
   Coach.toDisplay(lb, unit) -> number|null     lb -> display, 1dp
   Coach.fromDisplay(value, unit) -> number|null
   Coach.formatWeight(lb, unit) -> '135 lb' | '62.5 kg' | ''

   Coach.e1rm(weightLb, reps) -> lb|null
        r=1 -> w; 2-12 -> mean(Epley, Brzycki); r>12 or bad input -> null.
        11-12 reps ARE returned (showable) but are not headline-valid.
   Coach.e1rmValid(weightLb, reps) -> boolean
        true only for 1-10 reps with a positive load: the range allowed
        into headline PRs, strength series and training maxes.

   Coach.workingSets(sets)      -> sets minus type:'warmup' (and junk)
   Coach.doneWorkingSets(sets)  -> working, done, reps >= 1
   Coach.exposuresFor(sessions, exerciseId, opts?)
        -> [{date, sessionId, finishedAt, sets:[done working]}]
           chronological; only exposures with >=1 done working set.
           opts.skipExempt skips deload/coachExempt sessions and
           exposures whose template item was TM-driven.

   Coach.exerciseRecords(sessions, exerciseId)
        -> {exerciseId, exposures, firstDate, lastDate,
            heaviest:{weightLb,reps,date}|null,
            bestE1rm:{e1rmLb,weightLb,reps,date}|null,       (1-10 reps)
            bestSetVolume:{volumeLb,weightLb,reps,date}|null,
            bestSessionVolume:{volumeLb,sets,date}|null,
            repRecords:{1..12:{weightLb,reps,date}},
            bodyweight:{bestSetReps:{reps,date}|null,
                        bestSessionReps:{reps,sets,date}|null}}
           Warm-ups never count. Ties keep the EARLIEST date.
   Coach.detectPRs(priorSessions, exerciseId, set, currentSessionSets?)
        -> [{type, live, valueLb?|value?, previousLb?|previous?, reps?,
             weightLb?}]  types: 'heaviest' 'e1rm' 'set-volume'
             'session-volume' 'rep-record' (live:false — table only, no
             banner) 'best-set-reps' 'session-reps' (bodyweight).
           `priorSessions` must EXCLUDE the session in progress.
           `currentSessionSets` = this exercise's sets done so far
           INCLUDING `set` (defaults to [set]); used for session PRs.
           Strictly-greater only; ties are not PRs; a warm-up set, an
           undone/repless set, or the first-ever exposure -> [] (the
           first exposure sets baselines silently). A record type with
           no prior value (e.g. first weighted set after bodyweight
           history, or a rep count never done before) is a new baseline,
           not a beaten PR, so it is not reported.
   Coach.strengthSeries(sessions, exerciseId)
        -> [{date, e1rmLb|null, heaviestLb|null, sets}] chronological,
           best headline-valid e1RM per session.

   Coach.incrementFor(meta, currentLb, unit, settings, exerciseId)
        -> increment in LB (number). Spec table, computed in the display
           unit: barbell 5 lb/2.5 kg; BIG_LIFT_IDS (back/front/box/hack/
           smith squat, deadlift, Romanian & stiff-legged deadlift, leg
           press) 10 lb/5 kg; dumbbells 2.5 lb per dumbbell under 25 lb
           else 5 (1 kg / 2.5 kg); machine/cable 5/2.5; kettlebell 5 lb
           (2.5 kg); bodyweight added load & other 5/2.5.
           settings.increments[exerciseId] (lb) wins over everything.
           Deviation, allowed by the spec ("or simply make it a
           per-exercise setting with these defaults"): big lifts default
           to 10 lb/5 kg outright, with no e1RM-trend condition.

   Coach.suggestProgression({item, exerciseId?, meta, sessions?|history?,
                              unit, settings, today, exempt, contextByDate?})
        -> {weightLb:number|null, weightsLb:[number|null per set],
            repTargets:[int per set], reason:string (one plain line, in
            the display unit), kind, incrementLb, lastDate|null,
            lastSets:[{weightLb,reps}], gapDays|null,
            suggestedAddedLb?}
           kind: 'first-time' 'increase' 'big-jump' 'ease-off' 'bad-day' 'assisted'
                 'hold' 'in-range' 'comeback' 'bodyweight' 'add-load'
                 'no-progress' 'exempt'
           Double progression per spec 3.1 — see the function for the
           full decision order and the multi-weight (pyramid) rule.
           `history` may be exposuresFor() output instead of sessions.
           Caller sets exempt:true for TM sets / deload weeks / cardio.
           Sessions flagged deload/coachExempt, and TM template items,
           are skipped as history automatically.

   Coach.warmupSets({firstWorkLb, meta, item, exerciseId?, unit, settings,
                     sameMuscleEarlier})
        -> [{weightLb:number|null, reps, type:'warmup', done:false}]
           Spec 3.3 ramp; steps within one increment of a neighbour or
           of the work set are skipped; loads rounded to loadable steps.

   Coach.platesPerSide(targetLb, {barLb, collarsLb, plates, unit, settings})
        -> {plates:[display-unit denominations, heaviest first],
            achievedLb, exact, targetLb, barLb, differenceLb}
           Bounded search (not greedy): exact, then closest, then fewest
           plates, then not-over. `plates` are denominations in the
           DISPLAY unit. Defaults: 45 lb bar, 45/35/25/10/5/2.5;
           kg: 20 kg bar, 25/20/15/10/5/2.5/1.25.

   Coach.recoveryByMuscle(sessions, swapInfo, now, overrides?)
        -> {part: {part, recovery (int %), recoveryExact, fatigue, band
                   ('fresh'|'ready'|'fatigued'|'cooked'), hardSets7d,
                   lastTrainedAt, lastDate}}
           Spec 3.5 recent-load model, direct sets only, last 7 days,
           warm-ups cost 0, keyed by MUSCLE (see MUSCLE_GROUPS: one
           chest, not three). finishedAt is trusted only when it agrees
           with the session date to within a day — backfilled workouts
           carry timestamps a week late — else date-at-noon. Overrides
           {muscleOrPart:{value,at}} blend back to the model over 48 h.
           Only muscles trained in the window (or overridden) appear;
           a missing muscle is fully fresh. Label it an estimate.

   Coach.volumeBands(sessions, swapInfo, today, historyWeeks?)
        -> [{key, parts:[...], sets, tonnageLb, bodyweightReps, zone
             ('low'|'minimum'|'growth'|'high'|'very-high'), label,
             band:{minimum, growth:[lo,hi], high:[lo,hi]}, softened}]
           Rolling 7 calendar days including today (matching the app's
           existing weekly-volume card), done working sets, direct only,
           sorted by sets vs the growth floor, sets primary / tonnage
           secondary. DEVIATION, deliberate: the spec's bands are
           per-MUSCLE, but SWAP_INFO parts are sub-parts, so chest, back,
           shoulders (front/side/rear) and core aggregate; quads,
           hamstrings, glutes, calves, biceps, triceps, forearms keep
           their keys. 10-18 sets per chest sub-part would triple the
           target, and 2+2+2 delts is 6 shoulder sets, not three failing
           muscles. No separate side-delt row, so shoulders take the
           spec's tolerant 10-20. `parts` says what was folded in.
           historyWeeks < 8 softens the low-end label (beginners grow
           on less); pass it or it is derived from the oldest session.

   Coach.rankSwaps(candidates, currentMeta, todayIds, hidden, opts?)
        candidates: [{id, name?, meta, hasHistory?, lastDate?,
                      lastSet?:{weightLb,reps}}]  (same part, caller
                      filtered; `meta` may also arrive as .swapInfo, or
                      pass opts.swapInfo and bare {id}s)
        opts: {today, unit, swapInfo}
        -> [{id, name, meta, score, recommended (top 4), why,
             reasonParts:[...], hasHistory, lastDate, lastSet}]
           Spec 3.7 scoring. Hidden ids are removed; ids already in
           today's workout score -15 if the caller did not exclude them.

   Coach.estimateDuration(items, {swapInfo, cardioMin, absItems,
                                   warmupCount, paceFactor})
        -> {minutes (rounded), minutesExact, seconds,
            breakdown:{liftingMin, warmupMin, absMin, cardioMin}}
           Spec 3.8 model. Pace scales the lifting/warm-up/abs time;
           cardio minutes are cardio minutes.
   Coach.paceFactor(sessions, estimateFn) -> number in [0.8, 1.3]
           estimateFn(session) -> minutes | {minutesExact|minutes}.
           Median actual/estimate over the last 10 usable sessions, with
           real-history armour: off-date timestamps dropped, 15-150 min
           only, ratios outside 0.5-2 dropped, then anything 35% from
           the median dropped and the median taken again (actual logs
           hold 2, 1791 and 112-127 min beside a believable 49-58).
           1 when there is nothing to learn from.
   Coach.trimPlan(items, budgetMin, opts)   opts as estimateDuration
        -> {needed, budgetMin, estimateMin, estimatedAfterMin,
            stillOverMin, trims:[{type:'isolation-set'|'abs'|'cardio',
            id?, setsRemoved?|minutesRemoved?, savingMin, label}],
            items (trimmed copies), absItems, cardioMin}
           Last isolation sets first (never below 1 set), then the abs
           finisher last-first, then cardio minutes. Compounds and TM
           work are NEVER trimmed. A suggestion for the draft only.

   Coach.defaultCoachSettings() / Coach.cleanCoachSettings(raw)
        state.coach defaults + a defensive normalizer (toggles,
        increments, noProgress, hiddenSwaps, barLb, collarsLb, plates,
        platesKg, budgetMin, recoveryOverrides). Unknown keys dropped.
   ============================================================================= */
(function (root) {
  'use strict';

  var LB_PER_KG = 2.20462262; // exact constant used by index.html fromLb/toLb
  var DAY_MS = 86400000;

  /* Squat / deadlift / leg-press patterns that take the big increment.
     Verified ids from SWAP_INFO in index.html (2026-12-10). Unilateral
     and goblet variants are deliberately NOT here — 10 lb is a lot on a
     Bulgarian split squat. */
  var BIG_LIFT_IDS = [
    'barbell-back-squat', 'front-squat', 'box-squat', 'hack-squat',
    'smith-machine-squat', 'barbell-deadlift', 'romanian-deadlift',
    'stiff-legged-deadlift', 'leg-press'
  ];

  /* Assistance is not load: on an assisted pull-up MORE logged weight can
     mean an EASIER set, and real history logs a flat 35.5 lb with no way
     to tell which direction it means. Never move that number for the
     lifter — reps only, and say why. Callers can also pass assisted:true. */
  var ASSISTED_IDS = ['pull-up-assisted-pulldown'];

  /* ---------- tiny defensive helpers ---------- */
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function arr(x) { return Array.isArray(x) ? x : []; }
  function num(x) { var n = Number(x); return Number.isFinite(n) ? n : null; }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function unitOf(u) { return u === 'kg' ? 'kg' : 'lb'; }
  function repsOf(s) {
    if (!isObj(s)) return null;
    var r = num(s.reps);
    if (r == null || r < 1 || r > 500) return null;
    return Math.round(r);
  }
  function weightOf(s) {
    if (!isObj(s)) return null;
    var w = num(s.weightLb);
    if (w == null || w < 0 || w > 2000) return null;
    return w;
  }
  function round1(n) { return Math.round(n * 10) / 10; }
  function toDisplay(lb, unit) {
    var w = num(lb); if (w == null) return null;
    return round1(unitOf(unit) === 'kg' ? w / LB_PER_KG : w);
  }
  function fromDisplay(v, unit) {
    var n = num(v); if (n == null) return null;
    return unitOf(unit) === 'kg' ? n * LB_PER_KG : n;
  }
  function trimNum(n) { return String(round1(n)).replace(/\.0$/, ''); }
  function formatWeight(lb, unit) {
    var d = toDisplay(lb, unit);
    return d == null ? '' : trimNum(d) + ' ' + unitOf(unit);
  }

  /* Dates: accept 'YYYY-MM-DD', a Date, or epoch ms. Calendar math is done
     on the date string / local calendar so a workout "yesterday" is never
     0.6 days ago. */
  function dateKey(x) {
    if (typeof x === 'string') {
      var m = x.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) {
        var mo = +m[2], d = +m[3];
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return m[1] + '-' + m[2] + '-' + m[3];
      }
      var t = Date.parse(x); return Number.isFinite(t) ? dateKey(t) : null;
    }
    if (x instanceof Date) x = x.getTime();
    var n = num(x); if (n == null) return null;
    var dt = new Date(n); if (!Number.isFinite(dt.getTime())) return null;
    function p(v) { return String(v).padStart(2, '0'); }
    return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
  }
  function keyToUTC(key) {
    if (!key) return null;
    var p = key.split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }
  function daysBetween(fromKey, toKey) {
    var a = keyToUTC(fromKey), b = keyToUTC(toKey);
    if (a == null || b == null) return null;
    return Math.round((b - a) / DAY_MS);
  }
  function shiftKey(key, days) {
    var t = keyToUTC(key); if (t == null) return null;
    var d = new Date(t + days * DAY_MS);
    function p(v) { return String(v).padStart(2, '0'); }
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }
  function nowMs(now) {
    if (now instanceof Date) return now.getTime();
    if (typeof now === 'string') {
      var k = dateKey(now);
      if (k && /^\d{4}-\d{2}-\d{2}$/.test(now)) return keyNoonMs(k);
      var t = Date.parse(now); if (Number.isFinite(t)) return t;
    }
    var n = num(now);
    return n == null ? Date.now() : n;
  }
  function keyNoonMs(key) {
    var p = String(key).split('-');
    return new Date(+p[0], +p[1] - 1, +p[2], 12, 0, 0, 0).getTime();
  }
  function sessionTimeMs(s) {
    var f = num(s && s.finishedAt);
    var k = dateKey(s && s.date);
    if (f != null && f > 0) {
      /* Real history has backfilled sessions whose finishedAt is 8 days
         after the workout, and one finished the next day. The DATE is
         what the lifter meant; trust finishedAt only when it agrees
         with it to within a day. */
      if (!k) return f;
      var drift = daysBetween(k, dateKey(f));
      if (drift != null && Math.abs(drift) <= 1) return f;
      return keyNoonMs(k);
    }
    return k ? keyNoonMs(k) : null;
  }
  function sortedSessions(sessions) {
    return arr(sessions).filter(isObj).slice().sort(function (a, b) {
      var da = dateKey(a.date) || '', db = dateKey(b.date) || '';
      if (da !== db) return da < db ? -1 : 1;
      return (num(a.finishedAt) || 0) - (num(b.finishedAt) || 0);
    });
  }

  /* ---------- e1RM (spec 3.2) ---------- */
  /* Mean of Epley w(1+r/30) and Brzycki 36w/(37-r), expressed as a
     multiplier so the same curve can be inverted for load suggestions.
     r=1 is defined as exactly w. Never change this later: consistency
     over time matters more than the choice of equation. */
  function e1rmFactor(r) {
    if (r === 1) return 1;
    return ((1 + r / 30) + 36 / (37 - r)) / 2;
  }
  function e1rm(weightLb, reps) {
    var w = num(weightLb), r = num(reps);
    if (w == null || r == null || w <= 0) return null;
    r = Math.round(r);
    if (r < 1 || r > 12) return null; // equations diverge badly past 12
    return w * e1rmFactor(r);
  }
  function e1rmValid(weightLb, reps) {
    var w = num(weightLb), r = num(reps);
    if (w == null || r == null || w <= 0) return false;
    r = Math.round(r);
    return r >= 1 && r <= 10; // 11-12: showable, never a headline PR
  }
  /* Internal only: strength estimate for a below-range set that may sit
     outside the headline window (e.g. 13 reps against a 15-20 range).
     Used to size a load cut, never displayed as an e1RM. Capped at 20
     reps, where the mean curve is still sane for a direction-of-travel
     adjustment that is then capped at -10% anyway. */
  function strengthEstimate(w, r) {
    if (!(w > 0) || !(r >= 1)) return null;
    return w * e1rmFactor(clamp(Math.round(r), 1, 20));
  }
  function loadForReps(estimateLb, reps) {
    if (!(estimateLb > 0)) return null;
    return estimateLb / e1rmFactor(clamp(Math.round(reps), 1, 20));
  }

  /* ---------- set / history helpers ---------- */
  function workingSets(sets) {
    return arr(sets).filter(function (s) { return isObj(s) && s.type !== 'warmup'; });
  }
  function doneWorkingSets(sets) {
    return workingSets(sets).filter(function (s) { return !!s.done && repsOf(s) != null; });
  }
  function cleanSetView(s) { return { weightLb: weightOf(s), reps: repsOf(s) }; }

  function exposuresFor(sessions, exerciseId, opts) {
    opts = isObj(opts) ? opts : {};
    if (!exerciseId) return [];
    var out = [];
    sortedSessions(sessions).forEach(function (s) {
      var key = dateKey(s.date);
      if (!key) return;
      if (opts.skipExempt && (s.programDeload || s.deload || s.coachExempt)) return; // app snapshot field is programDeload (v45 integration)
      var tpl = arr(s.dayExercises).concat(arr(s.absExercises))
        .filter(isObj).find(function (t) { return t.id === exerciseId; });
      if (opts.skipExempt && tpl && tpl.tm) return; // TM work never drives progression
      /* v52: an exercise eased around a cranky joint does not drive its
         next progression. Precise on purpose — only the listed exercise
         in that session is skipped, the rest of the day still counts,
         and records/PRs (skipExempt off) still see the work that was
         actually done. */
      if (opts.skipExempt && isObj(s.adjustment) && arr(s.adjustment.pain)
          .some(function (x) { return isObj(x) && x.exerciseId === exerciseId; })) return;
      var rec = arr(s.exercises).filter(isObj)
        .find(function (e) { return e.id === exerciseId; });
      if (!rec) return;
      var sets = doneWorkingSets(rec.sets);
      if (!sets.length) return;
      out.push({
        date: key,
        sessionId: s.id != null ? s.id : null,
        finishedAt: num(s.finishedAt),
        /* What THAT day prescribed: leg curl is 2 sets Monday, 3
           Wednesday, and finishing Monday's 2 is not "fewer sets". */
        prescribedSets: tpl && num(tpl.sets) > 0 ? Math.round(num(tpl.sets)) : null,
        sets: sets.map(cleanSetView)
      });
    });
    return out;
  }

  /* ---------- records & PRs (spec 3.2) ---------- */
  function exerciseRecords(sessions, exerciseId) {
    var exps = exposuresFor(sessions, exerciseId);
    var rec = {
      exerciseId: exerciseId || null,
      exposures: exps.length,
      firstDate: exps.length ? exps[0].date : null,
      lastDate: exps.length ? exps[exps.length - 1].date : null,
      heaviest: null, bestE1rm: null, bestSetVolume: null,
      bestSessionVolume: null, repRecords: {},
      bodyweight: { bestSetReps: null, bestSessionReps: null }
    };
    exps.forEach(function (ex) {
      var sessVol = 0, sessWeighted = 0, sessReps = 0, sessBwSets = 0;
      ex.sets.forEach(function (s) {
        var w = s.weightLb, r = s.reps;
        if (w != null && w > 0) {
          if (!rec.heaviest || w > rec.heaviest.weightLb)
            rec.heaviest = { weightLb: w, reps: r, date: ex.date };
          if (e1rmValid(w, r)) {
            var e = e1rm(w, r);
            if (!rec.bestE1rm || e > rec.bestE1rm.e1rmLb)
              rec.bestE1rm = { e1rmLb: e, weightLb: w, reps: r, date: ex.date };
          }
          var v = w * r;
          if (!rec.bestSetVolume || v > rec.bestSetVolume.volumeLb)
            rec.bestSetVolume = { volumeLb: v, weightLb: w, reps: r, date: ex.date };
          if (r >= 1 && r <= 12) {
            var cur = rec.repRecords[r];
            if (!cur || w > cur.weightLb)
              rec.repRecords[r] = { weightLb: w, reps: r, date: ex.date };
          }
          sessVol += v; sessWeighted++;
        } else {
          if (!rec.bodyweight.bestSetReps || r > rec.bodyweight.bestSetReps.reps)
            rec.bodyweight.bestSetReps = { reps: r, date: ex.date };
          sessReps += r; sessBwSets++;
        }
      });
      /* Strict > throughout, chronological walk: ties keep the earliest. */
      if (sessWeighted && (!rec.bestSessionVolume || sessVol > rec.bestSessionVolume.volumeLb))
        rec.bestSessionVolume = { volumeLb: sessVol, sets: sessWeighted, date: ex.date };
      if (sessBwSets && (!rec.bodyweight.bestSessionReps || sessReps > rec.bodyweight.bestSessionReps.reps))
        rec.bodyweight.bestSessionReps = { reps: sessReps, sets: sessBwSets, date: ex.date };
    });
    return rec;
  }

  function detectPRs(priorSessions, exerciseId, set, currentSessionSets) {
    if (!isObj(set) || set.type === 'warmup' || !set.done) return [];
    var r = repsOf(set); if (r == null) return [];
    var w = weightOf(set);
    var rec = exerciseRecords(priorSessions, exerciseId);
    if (!rec.exposures) return []; // first-ever exposure: baselines, silently
    var current = doneWorkingSets(
      Array.isArray(currentSessionSets) && currentSessionSets.length
        ? currentSessionSets : [set]).map(cleanSetView);
    var prs = [];
    if (w != null && w > 0) {
      if (rec.heaviest && w > rec.heaviest.weightLb)
        prs.push({ type: 'heaviest', live: true, valueLb: w, previousLb: rec.heaviest.weightLb, weightLb: w, reps: r });
      if (e1rmValid(w, r) && rec.bestE1rm) {
        var e = e1rm(w, r);
        if (e > rec.bestE1rm.e1rmLb)
          prs.push({ type: 'e1rm', live: true, valueLb: e, previousLb: rec.bestE1rm.e1rmLb, weightLb: w, reps: r });
      }
      var v = w * r;
      if (rec.bestSetVolume && v > rec.bestSetVolume.volumeLb)
        prs.push({ type: 'set-volume', live: true, valueLb: v, previousLb: rec.bestSetVolume.volumeLb, weightLb: w, reps: r });
      if (r >= 1 && r <= 12 && rec.repRecords[r] && w > rec.repRecords[r].weightLb)
        prs.push({ type: 'rep-record', live: false, valueLb: w, previousLb: rec.repRecords[r].weightLb, weightLb: w, reps: r });
      var sessVol = current.reduce(function (a, s) {
        return a + (s.weightLb > 0 ? s.weightLb * s.reps : 0);
      }, 0);
      if (rec.bestSessionVolume && sessVol > rec.bestSessionVolume.volumeLb)
        prs.push({ type: 'session-volume', live: true, valueLb: sessVol, previousLb: rec.bestSessionVolume.volumeLb, weightLb: w, reps: r });
    } else {
      var bw = rec.bodyweight;
      if (bw.bestSetReps && r > bw.bestSetReps.reps)
        prs.push({ type: 'best-set-reps', live: true, value: r, previous: bw.bestSetReps.reps, reps: r });
      var sessReps = current.reduce(function (a, s) {
        return a + (s.weightLb > 0 ? 0 : s.reps);
      }, 0);
      if (bw.bestSessionReps && sessReps > bw.bestSessionReps.reps)
        prs.push({ type: 'session-reps', live: true, value: sessReps, previous: bw.bestSessionReps.reps, reps: r });
    }
    return prs;
  }

  function strengthSeries(sessions, exerciseId) {
    return exposuresFor(sessions, exerciseId).map(function (ex) {
      var best = null, heavy = null;
      ex.sets.forEach(function (s) {
        if (s.weightLb > 0) {
          if (heavy == null || s.weightLb > heavy) heavy = s.weightLb;
          if (e1rmValid(s.weightLb, s.reps)) {
            var e = e1rm(s.weightLb, s.reps);
            if (best == null || e > best) best = e;
          }
        }
      });
      return { date: ex.date, e1rmLb: best, heaviestLb: heavy, sets: ex.sets.length };
    });
  }

  /* ---------- increments (spec 3.1) ---------- */
  function incrementDisplay(meta, currentLb, unit, settings, exerciseId) {
    var u = unitOf(unit);
    var s = isObj(settings) ? settings : {};
    var override = isObj(s.increments) ? num(s.increments[exerciseId]) : null;
    if (override != null && override > 0 && override <= 100)
      return u === 'kg' ? override / LB_PER_KG : override;
    var equip = isObj(meta) ? String(meta.equipKey || '') : '';
    if (exerciseId && BIG_LIFT_IDS.indexOf(exerciseId) >= 0)
      return u === 'kg' ? 5 : 10;
    if (equip === 'Dumbbells') {
      var cur = num(currentLb);
      var light = cur == null || cur < 25; // per dumbbell, lb threshold
      return u === 'kg' ? (light ? 1 : 2.5) : (light ? 2.5 : 5);
    }
    if (equip === 'Kettlebell') return u === 'kg' ? 2.5 : 5;
    /* Barbell, Machine, Cable, Bodyweight (added load), Other/unknown. */
    return u === 'kg' ? 2.5 : 5;
  }
  function incrementFor(meta, currentLb, unit, settings, exerciseId) {
    var d = incrementDisplay(meta, currentLb, unit, settings, exerciseId);
    return unitOf(unit) === 'kg' ? d * LB_PER_KG : d;
  }
  /* Round a lb load onto the loadable grid of the DISPLAY unit, so a kg
     user is offered 62.5 kg, never 62.37. Epsilon keeps 135.0000001
     from rounding a whole increment away. */
  function roundToIncrement(lb, incDisplay, unit, mode) {
    var w = num(lb); if (w == null || !(incDisplay > 0)) return null;
    var d = unitOf(unit) === 'kg' ? w / LB_PER_KG : w;
    var q = d / incDisplay, n;
    if (mode === 'down') n = Math.floor(q + 1e-9);
    else if (mode === 'up') n = Math.ceil(q - 1e-9);
    else n = Math.round(q);
    var out = n * incDisplay;
    return unitOf(unit) === 'kg' ? out * LB_PER_KG : out;
  }

  /* ---------- smart progression (spec 3.1) ---------- */
  /* Decision order (first match wins), after first-time / exempt:
       comeback (>21 d) -> bodyweight rules -> below range (with the
       bad-day guard) -> fewer sets than prescribed -> all at top
       (increase, or earn +2 reps when the jump is big) -> in range.
     Comeback outranks performance: three weeks away is three weeks away
     however good the last session was. Below-range outranks fewer-sets:
     one set of 4 against 8-12 is a load problem, not a volume problem.

     RAMPS (real-history backtest, 2026-12-10): ramping sets with a
     feeder logged as working are the norm — bench 135x10/155x6/175x5
     against 3x4-6. A spread over 5% of the top load is a ramp; sets
     within 10% of the top are the DECIDING sets and every rule reads
     only those, so a 10-rep feeder neither earns a jump nor masks a
     top set of 3. Feeders keep their own rep target and scale with the
     ramp when it moves (squat 165/185/175 +10 -> 175/195/185). Straight
     sets are the same code with every set deciding: spec double
     progression exactly, base = modal load, ties heaviest. Assisted
     work never has its number moved (help is not load); a blank weight
     on a cable move is reps-only without being called bodyweight;
     finishing what THAT day prescribed counts as finishing. */
  function suggestProgression(input) {
    input = isObj(input) ? input : {};
    var item = isObj(input.item) ? input.item : {};
    var id = input.exerciseId || item.id || null;
    var meta = isObj(input.meta) ? input.meta : {};
    var unit = unitOf(input.unit);
    var settings = isObj(input.settings) ? input.settings : {};
    var nSets = clamp(Math.round(num(item.sets) || 3), 1, 20);
    var low = clamp(Math.round(num(item.low) || 8), 1, 100);
    var high = clamp(Math.round(num(item.high) || Math.max(low, 12)), low, 120);
    var todayKey = dateKey(input.today) || dateKey(Date.now());

    var history = Array.isArray(input.history)
      ? input.history.filter(function (h) {
          return isObj(h) && dateKey(h.date) && arr(h.sets).length;
        }).map(function (h) {
          return { date: dateKey(h.date), sets: arr(h.sets)
            .filter(function (s) { return isObj(s) && s.type !== 'warmup' && repsOf(s) != null && s.done !== false; })
            .map(cleanSetView) };
        }).filter(function (h) { return h.sets.length; })
        .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      : exposuresFor(input.sessions, id, { skipExempt: true });
    /* Never progress off a future-dated log. */
    history = history.filter(function (h) { return h.date <= todayKey; });

    var isRamp = false;
    function fill(v) { return Array.from({ length: nSets }, function () { return v; }); }
    function result(kind, weightLb, weightsLb, repTargets, reason, extra) {
      var out = {
        kind: kind, ramp: isRamp, weightLb: weightLb == null ? null : weightLb,
        weightsLb: weightsLb, repTargets: repTargets, reason: reason,
        incrementLb: incrementFor(meta, weightLb, unit, settings, id),
        lastDate: history.length ? history[history.length - 1].date : null,
        lastSets: history.length ? history[history.length - 1].sets : [],
        gapDays: history.length ? daysBetween(history[history.length - 1].date, todayKey) : null
      };
      if (isObj(extra)) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
      return out;
    }

    if (!history.length) {
      var bwFirst = meta.equipKey === 'Bodyweight';
      return result('first-time', null, fill(null), fill(low),
        bwFirst
          ? 'First time — aim for ' + low + 's and stop a couple of reps shy of failure.'
          : 'First time — pick a weight you could do ~2 more reps with.');
    }

    var last = history[history.length - 1];
    var before = history.length > 1 ? history[history.length - 2] : null;
    var gap = daysBetween(last.date, todayKey);

    /* Extra sets: judge on the prescribed count, HEAVIEST sets first
       (reps break ties), then restore the order they were done in. Reps
       first would keep a 10-rep feeder and throw the top set away. */
    var judged = last.sets.map(function (s, i) { return { s: s, i: i }; });
    if (judged.length > nSets) {
      judged = judged.slice().sort(function (a, b) {
        return ((b.s.weightLb || 0) - (a.s.weightLb || 0)) || (b.s.reps - a.s.reps) || (a.i - b.i);
      }).slice(0, nSets).sort(function (a, b) { return a.i - b.i; });
    }
    var sets = judged.map(function (x) { return x.s; });
    var weighted = sets.filter(function (s) { return s.weightLb > 0; });
    var isBodyweight = weighted.length === 0;
    var repsList = sets.map(function (s) { return s.reps; });
    /* Finishing what THAT day prescribed counts as finishing, even if
       today asks for a set more (leg curl: 2 Monday, 3 Wednesday). */
    var lastPrescribed = num(last.prescribedSets) > 0 ? Math.round(num(last.prescribedSets)) : nSets;
    var allDone = last.sets.length >= lastPrescribed;

    /* ---- Ramps are the norm, not the exception -------------------------
       Real history (2026-12-10 backtest): bench 135x10 / 155x6 / 175x5
       against 3x4-6, squat 165x10 / 185x6 / 175x6. The first set is a
       feeder logged as working — it blows past the top of the range and
       must decide NOTHING. So:
         RAMP       spread over 5% of the top load.
         DECIDING   sets within 10% of the top load (all of them, on
                    straight sets). Every rule below — at the top, below
                    range, bad day, big jump — reads these and only these.
         FEEDERS    everything lighter. They keep their own rep target
                    (a 10-rep feeder is never told to aim for 4), and when
                    the ramp moves they scale by the same ratio, rounded
                    to a loadable step, so the shape survives: squat
                    165/185/175 earning +10 becomes 175/195/185, never
                    three sets of 195 and never a frozen 165 forever.
       Straight sets fall out of the same code with every set deciding,
       which is the spec's double progression exactly. */
    function decidingOf(list) {
      var w = list.filter(function (s) { return s.weightLb > 0; });
      if (!w.length) return { ramp: false, top: null, sets: list };
      var top = Math.max.apply(null, w.map(function (s) { return s.weightLb; }));
      var bottom = Math.min.apply(null, w.map(function (s) { return s.weightLb; }));
      var ramp = top - bottom > top * 0.05;
      return {
        ramp: ramp, top: top,
        sets: ramp ? w.filter(function (s) { return s.weightLb >= top * 0.90; }) : w
      };
    }
    var shape = decidingOf(sets);
    isRamp = shape.ramp;
    var deciding = shape.sets;
    var best = Math.max.apply(null, deciding.map(function (s) { return s.reps; }));
    function isDeciding(i) {
      if (!sets[i]) return true; // a set with no counterpart is a work set
      return deciding.indexOf(sets[i]) >= 0;
    }

    /* Base load: the top of a ramp; on straight sets the modal working
       weight, ties to the heaviest (a dropped last set changes nothing). */
    var base = null;
    if (weighted.length && isRamp) {
      base = shape.top;
    } else if (weighted.length) {
      var groups = {};
      weighted.forEach(function (s) {
        /* Group by the displayed tenth, but keep the EXACT stored load:
           60 kg is 132.277... lb, and rounding it to 132.3 would make
           every kg suggestion drift a little further off the grid. */
        var k = String(round1(s.weightLb));
        if (!groups[k]) groups[k] = { weightLb: s.weightLb, n: 0 };
        groups[k].n++;
      });
      var bestGroup = null;
      Object.keys(groups).forEach(function (k) {
        var g = groups[k];
        if (!bestGroup || g.n > bestGroup.n ||
            (g.n === bestGroup.n && g.weightLb > bestGroup.weightLb)) bestGroup = g;
      });
      base = bestGroup.weightLb;
    }
    var incD = incrementDisplay(meta, base, unit, settings, id);
    var incLb = unit === 'kg' ? incD * LB_PER_KG : incD;
    /* The smallest step that actually loads. A squat progresses in 10s
       but loads in 5s, so a scaled feeder or a comeback cut rounds to
       5 — rounding a -10% comeback down a 10 lb grid is a -14% cut. */
    var loadableD = Math.min(incD, unit === 'kg' ? 2.5 : 5);
    var lastWeights = Array.from({ length: nSets }, function (_, i) {
      return sets[i] && sets[i].weightLb > 0 ? sets[i].weightLb : base;
    });
    function scaledWeights(ratio, exactBase) {
      return lastWeights.map(function (w, i) {
        if (w == null) return null;
        if (exactBase != null && sets[i] && round1(sets[i].weightLb || 0) === round1(base))
          return exactBase;
        return Math.max(0, roundToIncrement(w * ratio, loadableD, unit, 'down'));
      });
    }
    /* Rep targets: deciding sets get the rule, feeders keep their own. */
    function targetsFrom(fn) {
      return Array.from({ length: nSets }, function (_, i) {
        if (sets[i] && !isDeciding(i)) return sets[i].reps;
        return fn(sets[i] ? sets[i].reps : null, i);
      });
    }
    var repsText = repsList.join('/');
    var topText = deciding.map(function (s) { return s.reps; }).join('/');
    var topNoun = deciding.length > 1 ? 'Top sets' : 'Top set';

    /* Exempt / opted out: hand last time back untouched, say so plainly. */
    var noProgress = isObj(settings.noProgress) && !!settings.noProgress[id];
    if (input.exempt || item.tm || noProgress || settings.progression === false) {
      var why = (input.exempt || item.tm)
        ? 'Programmed load — the plan sets this one, not the coach.'
        : noProgress
          ? 'Progression is off for this exercise — last time, unchanged.'
          : 'Smart progression is off — last time, unchanged.';
      return result((input.exempt || item.tm) ? 'exempt' : 'no-progress',
        base, isBodyweight ? fill(null) : lastWeights,
        targetsFrom(function (r) { return r == null ? low : clamp(r, 1, high); }), why);
    }

    /* Assisted work: the logged number may be help, not load, so moving
       it in either direction — including a comeback "cut", which would
       make an assisted pull-up HARDER — is a coin flip. Reps only. */
    if (!isBodyweight && (input.assisted || meta.assisted || ASSISTED_IDS.indexOf(id) >= 0)) {
      if (gap != null && gap > 21)
        return result('assisted', base, lastWeights, targetsFrom(function () { return low; }),
          gap + ' days since this one — same ' + formatWeight(base, unit) +
          ', easing back in at ' + low + 's.');
      var earned = allDone && deciding.every(function (s) { return s.reps >= high; });
      return result('assisted', base, lastWeights,
        targetsFrom(function (r) { return r == null ? low : Math.min(high + 4, r + 1); }),
        earned
          ? 'Hit ' + topText + ' at ' + formatWeight(base, unit) +
            ' — if that number is machine help, less of it is the progression, so I won’t move it for you. Drop the assistance a notch, or chase reps.'
          : 'Logged at ' + formatWeight(base, unit) +
            ' — assistance can mean help rather than load, so the weight stays yours to set. Beat ' +
            repsText + ' by a rep.');
    }

    /* Comeback (heuristic): >21 days -10%, >42 days -20%, rounded down.
       The whole ramp scales; feeders keep their reps. */
    if (gap != null && gap > 21) {
      var cutPct = gap > 42 ? 20 : 10;
      if (isBodyweight)
        return result('comeback', null, fill(null), fill(low),
          gap + ' days since this one — easing back in at ' + low + 's.');
      var eased = Math.max(0, roundToIncrement(base * (1 - cutPct / 100), loadableD, unit, 'down'));
      return result('comeback', eased, scaledWeights(1 - cutPct / 100, eased),
        targetsFrom(function () { return low; }),
        gap + ' days since this one — easing in ' + cutPct + '% lighter at ' +
        formatWeight(eased, unit) + (isRamp ? ' on top' : '') + ', aim for ' + low + 's' +
        (isRamp ? ' there.' : '.'));
    }

    /* No load logged: bodyweight, or a cable crunch / pallof logged with
       the weight left blank (both happen in real history). Reps only
       either way, but the reason must not call a cable stack bodyweight.
       Targets may run past `high` up to high+4 — otherwise high+4 could
       never be earned — and at high+4 the coach suggests load rather
       than auto-adding it. */
    if (isBodyweight) {
      var trulyBw = meta.equipKey === 'Bodyweight';
      if (allDone && sets.every(function (s) { return s.reps >= high + 4; })) {
        var added = unit === 'kg' ? 5 * LB_PER_KG : 10;
        return result('add-load', null, fill(null), fill(low),
          trulyBw
            ? 'Hit ' + repsText + ' last time — time to add weight. Try +' +
              formatWeight(added, unit) + ' and aim for ' + low + 's.'
            : 'Hit ' + repsText + ' with no weight logged — put a number on it this time, a little heavier, and aim for ' + low + 's.',
          trulyBw ? { suggestedAddedLb: added } : {});
      }
      if (!allDone)
        return result('hold', null, fill(null),
          targetsFrom(function (r) { return r == null ? low : r; }),
          'Only ' + last.sets.length + ' of ' + lastPrescribed + ' sets last time — same targets, finish them all.');
      return result('bodyweight', null, fill(null),
        targetsFrom(function (r) { return r == null ? low : Math.min(high + 4, r + 1); }),
        (trulyBw ? 'Bodyweight' : 'No weight logged last time, so reps only') +
        ' — beat ' + repsText + ' by a rep.');
    }

    /* Below range, judged on the deciding sets: a 10-rep feeder must not
       mask a top set of 3. Too heavy, or one bad day — the guard reads
       the spec's own rule: never cut on a single exposure if the
       exposure before was in range (its deciding sets reached `low`).
       Reverse pec deck 70x11/10 after 70x12/10 is exactly this case, and
       it keeps its weight. Two consecutive below-range exposures, or no
       earlier exposure to vouch for the load, and the cut happens: e1RM
       from the best deciding set, inverted to low+1 reps, rounded down,
       cut capped at -10%. */
    if (best < low) {
      var beforeBest = before
        ? Math.max.apply(null, decidingOf(before.sets).sets.map(function (s) { return s.reps; }))
        : null;
      /* v47 bad-day context, and only this: how the user said they felt
         that day, and whether that night was short FOR THEM (the app
         works both out; the engine sees two facts, never raw health
         data). It can stop a cut that one wrecked session would have
         caused on its own, and it can say why more honestly. It can
         never lower a weight, never block an increase, never override
         two below-range exposures in a row, and with no context at all
         every branch and every word below is exactly what it was. */
      var ctx = (isObj(input.contextByDate) && isObj(input.contextByDate[last.date]))
        ? input.contextByDate[last.date] : null;
      var roughDay = !!(ctx && (ctx.feeling === 'rough' || ctx.shortSleep));
      var roughWhy = ctx && ctx.feeling === 'rough' && ctx.shortSleep
        ? 'you checked in Rough after a short night'
        : ctx && ctx.feeling === 'rough' ? 'you checked in Rough that day'
        : 'sleep was short for you that night';
      if (beforeBest != null && beforeBest >= low)
        return result('bad-day', base, lastWeights, targetsFrom(function () { return low; }),
          (isRamp ? topNoun + ' topped out at ' : 'Last time topped out at ') + best +
          (roughDay
            ? ', but ' + roughWhy + ' and the time before was in range — one rough day doesn’t cut the weight. Same '
            : ', but the time before was in range — one bad day doesn’t cut the weight. Same ') +
          (isRamp ? 'ramp' : 'load') + ', own the ' + low + 's.');
      if (!before && roughDay)
        return result('bad-day', base, lastWeights, targetsFrom(function () { return low; }),
          (isRamp ? topNoun + ' topped out at ' : 'Last time topped out at ') + best +
          ', but ' + roughWhy + ' — one rough day on its own doesn’t cut the weight. Same ' +
          (isRamp ? 'ramp' : 'load') + ', own the ' + low + 's.');
      var bestSet = deciding.slice().sort(function (a, b) {
        return (strengthEstimate(b.weightLb || 0, b.reps) || 0) -
               (strengthEstimate(a.weightLb || 0, a.reps) || 0);
      })[0];
      var inverted = loadForReps(strengthEstimate(bestSet.weightLb, bestSet.reps), low + 1);
      var target = roundToIncrement(base * (inverted / bestSet.weightLb), loadableD, unit, 'down');
      var floorLb = base * 0.90; // cap the cut at -10%
      if (target == null || target < floorLb)
        target = roundToIncrement(floorLb, loadableD, unit, 'up');
      if (target >= base) target = Math.max(0, roundToIncrement(base - incLb, loadableD, unit, 'down'));
      return result('ease-off', target, scaledWeights(target / base, target),
        targetsFrom(function () { return low; }),
        (isRamp ? topNoun + ' topped out at ' : 'Last time topped out at ') + best +
        ' — easing ' + (isRamp ? 'the ramp ' : '') + 'to ' + formatWeight(target, unit) +
        (isRamp ? ' on top' : '') + ' so you own the range.');
    }

    /* Fewer sets than that day prescribed: no increase, whatever the
       reps were. */
    if (!allDone)
      return result('hold', base, lastWeights,
        targetsFrom(function (r) { return r == null ? low : Math.min(high, r); }),
        'Only ' + last.sets.length + ' of ' + lastPrescribed + ' sets last time — same weight, same targets, finish them all.');

    /* Everything prescribed done, and every DECIDING set at or past the
       top. On straight sets that is every set, as the spec has it; on a
       ramp the feeder's 10 reps neither earn the jump nor block it. */
    if (deciding.every(function (s) { return s.reps >= high; })) {
      /* Big-jump guard: one increment over 7.5% of the load (light
         dumbbells, lateral raises) is earned with +2 reps first. Once
         every deciding set has those reps, the jump goes through — the
         guard delays progression, it must never block it forever. */
      if (base > 0 && incLb / base > 0.075 &&
          !deciding.every(function (s) { return s.reps >= high + 2; }))
        return result('big-jump', base, lastWeights,
          targetsFrom(function (r) { return Math.min(high + 2, (r == null ? high : r) + 1); }),
          'Hit ' + (isRamp ? topText + ' on top' : repsText) + ', but the next jump is ' +
          formatWeight(incLb, unit) + ' on ' + formatWeight(base, unit) +
          ' — earn ' + (high + 2) + 's first.');
      /* One increment, never more: that IS the ~5% cap, unless the
         increment table itself forces a bigger step. Deciding sets take
         the increment; feeders scale with the ramp. */
      var up = base + incLb;
      var upWeights = lastWeights.map(function (w, i) {
        if (w == null) return up;
        if (isDeciding(i)) return w + incLb;
        return roundToIncrement(w * up / base, loadableD, unit, 'nearest');
      });
      /* A feeder that just got heavier must not be asked for the same
         reps: 165x10 scaled to 175x10 is a PR-effort set BEFORE the top
         set it is feeding (caught in the 2026-12-10 backtest). Ease its
         target to the most reps whose strength estimate does not beat
         what was actually done -- 175x8 there, same effort, fresh legs. */
      var upTargets = Array.from({ length: nSets }, function (_, i) {
        if (!sets[i] || isDeciding(i)) return low;
        var doneEst = strengthEstimate(sets[i].weightLb, sets[i].reps);
        var r = sets[i].reps;
        while (r > 1 && doneEst && strengthEstimate(upWeights[i], r) > doneEst) r--;
        return r;
      });
      return result('increase', up, upWeights, upTargets,
        isRamp
          ? topNoun + ' hit ' + topText + ' (' + formatWeight(base, unit) +
            ' on top) — whole ramp up ' + formatWeight(incLb, unit) + ', ' +
            formatWeight(up, unit) + ' on top, aim for ' + low + 's there.'
          : 'Hit ' + repsText + ' last time — up ' + formatWeight(incLb, unit) +
            ' to ' + formatWeight(up, unit) + ', aim for ' + low + 's.');
    }

    /* In range: same loads, chase a rep where it counts. */
    return result('in-range', base, lastWeights,
      targetsFrom(function (r) { return r == null ? low : Math.min(high, r + 1); }),
      isRamp
        ? (deciding.length === 1
            ? 'Top set ' + formatWeight(base, unit) + ' × ' + deciding[0].reps +
              ' — same ramp, chase ' + Math.min(high, deciding[0].reps + 1) + ' on top.'
            : 'Top sets ' + topText + ' (' + formatWeight(base, unit) +
              ' on top) — same ramp, beat them by a rep.')
        : 'Same weight — beat ' + repsText + ' by a rep.');
  }

  /* ---------- warm-up generator (spec 3.3) ---------- */
  function warmupSets(input) {
    input = isObj(input) ? input : {};
    var meta = isObj(input.meta) ? input.meta : {};
    var item = isObj(input.item) ? input.item : {};
    var id = input.exerciseId || item.id || null;
    var unit = unitOf(input.unit);
    var settings = isObj(input.settings) ? input.settings : {};
    var work = num(input.firstWorkLb);
    var feeder = [{ weightLb: null, reps: 6, type: 'warmup', done: false }];
    if (work == null || work <= 0) return feeder; // bodyweight: one feeder set

    var incD = incrementDisplay(meta, work, unit, settings, id);
    var incLb = unit === 'kg' ? incD * LB_PER_KG : incD;
    var equip = String(meta.equipKey || '');
    var barLb = num(settings.barLb);
    if (barLb == null || barLb < 0) barLb = unit === 'kg' ? 20 * LB_PER_KG : 45;

    /* Light machine / cable work needs a feeder, not a four-step ramp.
       Heuristic threshold: the whole work set is within ~8 increments. */
    if ((equip === 'Machine' || equip === 'Cable') && work <= 8 * incLb) {
      var f = roundToIncrement(work * 0.5, incD, unit, 'nearest');
      return f > 0 && work - f > incLb
        ? [{ weightLb: f, reps: 8, type: 'warmup', done: false }] : [];
    }

    var steps;
    if (meta.type === 'isolation' || input.sameMuscleEarlier) {
      steps = [{ pct: 0.50, reps: 7 }, { pct: 0.75, reps: 4 }];
    } else {
      steps = [
        equip === 'Barbell' ? { lb: barLb, reps: 9 } : { pct: 0.25, reps: 9 },
        { pct: 0.40, reps: 6 }, { pct: 0.60, reps: 4 }, { pct: 0.80, reps: 2 }
      ];
      var low = num(item.low);
      if (low != null && low <= 5) steps.push({ pct: 0.90, reps: 1 }); // heavy top set
    }

    var out = [];
    steps.forEach(function (st) {
      var raw = st.lb != null ? st.lb : work * st.pct;
      /* Dumbbells round to the step that exists at THAT load (2.5 lb
         steps under 25 lb, 5 above), not the work set's step. */
      var stepIncD = equip === 'Dumbbells'
        ? incrementDisplay(meta, raw, unit, settings, id) : incD;
      var w = st.lb != null ? st.lb : roundToIncrement(raw, stepIncD, unit, 'nearest');
      if (!(w > 0)) return;
      if (equip === 'Barbell' && w < barLb) return;      // can't load under the bar
      if (work - w <= incLb + 1e-9) return;               // within an increment of work
      if (out.length && w - out[out.length - 1].weightLb <= incLb + 1e-9) return;
      out.push({ weightLb: w, reps: st.reps, type: 'warmup', done: false });
    });
    return out;
  }

  /* ---------- plate calculator (spec 3.4) ---------- */
  /* Bounded search over per-side sums, not greedy: greedy fails real
     gyms (no 35s, odd targets). Objective: exact, then closest, then
     fewest plates, then under rather than over. Plate denominations are
     assumed available in pairs without a stated count limit — the
     settings toggles say which plates EXIST, not how many. */
  function platesPerSide(targetLb, opts) {
    opts = isObj(opts) ? opts : {};
    var unit = unitOf(opts.unit);
    var settings = isObj(opts.settings) ? opts.settings : {};
    var bar = num(opts.barLb);
    if (bar == null) bar = num(settings.barLb);
    if (bar == null || bar < 0) bar = unit === 'kg' ? 20 * LB_PER_KG : 45;
    var collars = num(opts.collarsLb);
    if (collars == null) collars = num(settings.collarsLb) || 0;
    collars = Math.max(0, collars);
    var target = num(targetLb);
    var denoms = arr(opts.plates).length ? arr(opts.plates)
      : (unit === 'kg' ? arr(settings.platesKg) : arr(settings.plates));
    if (!denoms.length)
      denoms = unit === 'kg' ? [25, 20, 15, 10, 5, 2.5, 1.25] : [45, 35, 25, 10, 5, 2.5];
    denoms = denoms.map(num).filter(function (d) { return d != null && d >= 0.25 && d <= 200; })
      .sort(function (a, b) { return b - a; })
      .filter(function (d, i, a) { return a.indexOf(d) === i; });

    function answer(plates, achieved) {
      return {
        plates: plates, achievedLb: achieved,
        /* Stored loads are rounded lb (80 kg = 176.3698), so exactness
           needs a real-world tolerance, not float equality: 82.5 kg on
           a 20 kg bar IS exact, and must never say "closest option". */
        exact: target != null && Math.abs(achieved - target) < 0.05,
        targetLb: target, barLb: bar,
        differenceLb: target == null ? null : achieved - target
      };
    }
    if (target == null || target <= bar + collars || !denoms.length)
      return answer([], bar + collars);

    var perSideLb = (target - bar - collars) / 2;
    var perSide = unit === 'kg' ? perSideLb / LB_PER_KG : perSideLb;
    var SCALE = 100; // 1.25 kg and 2.5 lb both land on integers
    var goal = Math.round(perSide * SCALE);
    var maxPlate = Math.round(denoms[0] * SCALE);
    var cap = goal + maxPlate; // searching past one plate over is never useful

    /* DP: sum -> best combo — fewest plates, and on a tie the combo
       built from heavier plates (45+25, not 35+35: fewer trips to the
       tree, and it is how people actually load a bar). */
    function betterCombo(a, b) {
      if (!b) return true;
      if (a.length !== b.length) return a.length < b.length;
      var x = a.slice().sort(function (m, n) { return n - m; });
      var y = b.slice().sort(function (m, n) { return n - m; });
      for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
      return false;
    }
    var best = { 0: [] };
    denoms.forEach(function (d) {
      var step = Math.round(d * SCALE);
      if (step <= 0) return;
      var copies = Math.floor(cap / step);
      for (var c = 0; c < copies; c++) {
        var sums = Object.keys(best).map(Number).sort(function (a, b) { return b - a; });
        var changed = false;
        sums.forEach(function (sum) {
          var next = sum + step;
          if (next > cap) return;
          var combo = best[sum].concat([d]);
          if (betterCombo(combo, best[next])) {
            best[next] = combo; changed = true;
          }
        });
        if (!changed) break;
      }
    });

    var winner = null;
    Object.keys(best).map(Number).forEach(function (sum) {
      var cand = { sum: sum, plates: best[sum], dist: Math.abs(sum - goal) };
      if (!winner || cand.dist < winner.dist ||
          (cand.dist === winner.dist && cand.plates.length < winner.plates.length) ||
          (cand.dist === winner.dist && cand.plates.length === winner.plates.length &&
           cand.sum < winner.sum)) winner = cand;
    });
    var plates = (winner ? winner.plates : []).slice().sort(function (a, b) { return b - a; });
    var sideDisplay = plates.reduce(function (a, p) { return a + p; }, 0);
    var achieved = bar + collars + 2 * (unit === 'kg' ? sideDisplay * LB_PER_KG : sideDisplay);
    return answer(plates, achieved);
  }

  /* SWAP_INFO parts are sub-parts; landmarks and recovery are about
     muscles. Chest-mid/upper/lower are one chest, lats + upper back one
     back, front/side/rear delts one pair of shoulders, the four core
     parts one core. Quads, hamstrings, glutes, calves, biceps, triceps
     and forearms are already muscles and keep their keys. Without this,
     a perfectly good week reads as three muscles doing 4 sets each.
     Direct sets only, still: presses do not secretly count as triceps.
     Deviation from spec 3.6 that follows: there is no separate side-delt
     band, because there is no separate side-delt row — shoulders take
     the tolerant 10-20 the spec gave side delts. */
  var MUSCLE_GROUPS = {
    'chest-mid': 'chest', 'chest-upper': 'chest', 'chest-lower': 'chest',
    'back-lats': 'back', 'back-upper': 'back',
    'shoulders-front': 'shoulders', 'shoulders-side': 'shoulders',
    'shoulders-rear': 'shoulders',
    'abs-upper': 'core', 'abs-lower': 'core', 'abs-obliques': 'core',
    'core-stability': 'core'
  };
  function muscleOfPart(part) { return MUSCLE_GROUPS[part] || part; }

  /* ---------- recovery estimate (spec 3.5, heuristic) ---------- */
  function recoveryBand(pct) {
    return pct >= 85 ? 'fresh' : pct >= 60 ? 'ready' : pct >= 40 ? 'fatigued' : 'cooked';
  }
  function recoveryByMuscle(sessions, swapInfo, now, overrides) {
    swapInfo = isObj(swapInfo) ? swapInfo : {};
    var at = nowMs(now);
    var parts = {};
    sortedSessions(sessions).forEach(function (s) {
      var t = sessionTimeMs(s);
      if (t == null) return;
      var hours = (at - t) / 3600000;
      if (hours < 0 || hours > 7 * 24) return;
      var setsByPart = {};
      arr(s.exercises).filter(isObj).forEach(function (e) {
        var part = isObj(swapInfo[e.id]) ? swapInfo[e.id].part : null;
        if (!part) return;
        part = muscleOfPart(part); // one chest, not three
        var hard = doneWorkingSets(e.sets).length; // warm-ups cost 0
        if (hard) setsByPart[part] = (setsByPart[part] || 0) + hard;
      });
      Object.keys(setsByPart).forEach(function (part) {
        var hard = setsByPart[part];
        var impact = 85 * (1 - Math.exp(-hard / 4));
        var p = parts[part] || (parts[part] =
          { part: part, fatigue: 0, hardSets7d: 0, lastTrainedAt: null, lastDate: null });
        p.fatigue += impact * Math.exp(-hours / 48);
        p.hardSets7d += hard;
        if (p.lastTrainedAt == null || t > p.lastTrainedAt) {
          p.lastTrainedAt = t; p.lastDate = dateKey(s.date);
        }
      });
    });
    /* Manual overrides blend back to the model over 48 h: "my quads are
       fine, actually" is believed today and forgotten by the weekend. */
    if (isObj(overrides)) Object.keys(overrides).forEach(function (key) {
      var o = overrides[key];
      var part = muscleOfPart(key); // overrides may name a part or a muscle
      if (!isObj(o) || num(o.value) == null || num(o.at) == null) return;
      if (!parts[part])
        parts[part] = { part: part, fatigue: 0, hardSets7d: 0, lastTrainedAt: null, lastDate: null };
      parts[part]._override = o;
    });
    Object.keys(parts).forEach(function (part) {
      var p = parts[part];
      var model = clamp(100 - p.fatigue, 0, 100);
      var value = model;
      if (p._override) {
        var ageH = (at - num(p._override.at)) / 3600000;
        var weight = ageH < 0 ? 1 : clamp(1 - ageH / 48, 0, 1);
        value = model * (1 - weight) + clamp(num(p._override.value), 0, 100) * weight;
        delete p._override;
      }
      p.recoveryExact = clamp(value, 0, 100);
      p.recovery = Math.round(p.recoveryExact);
      p.band = recoveryBand(p.recoveryExact);
    });
    return parts;
  }

  /* ---------- volume landmarks (spec 3.6) ---------- */
  /* (mapping lives with recovery, above: MUSCLE_GROUPS) */
  var GROWTH_BANDS = {
    hamstrings: [8, 16], glutes: [8, 16], triceps: [8, 16],
    shoulders: [10, 20], calves: [10, 20], core: [10, 20], back: [10, 20]
  };
  var ZONE_LABELS = {
    'low': 'Probably not enough to grow',
    'minimum': 'Minimum effective',
    'growth': 'In the growth zone',
    'high': 'High — watch recovery',
    'very-high': 'Very high'
  };
  function volumeBands(sessions, swapInfo, today, historyWeeks) {
    swapInfo = isObj(swapInfo) ? swapInfo : {};
    var todayKey = dateKey(today) || dateKey(Date.now());
    var from = shiftKey(todayKey, -6); // 7 calendar days including today
    var sorted = sortedSessions(sessions);
    var weeks = num(historyWeeks);
    if (weeks == null) {
      var first = sorted.map(function (s) { return dateKey(s.date); }).filter(Boolean)[0];
      weeks = first ? Math.max(0, (daysBetween(first, todayKey) || 0) / 7) : 0;
    }
    var softened = weeks < 8;
    var groups = {};
    sorted.forEach(function (s) {
      var key = dateKey(s.date);
      if (!key || key < from || key > todayKey) return;
      arr(s.exercises).filter(isObj).forEach(function (e) {
        var part = isObj(swapInfo[e.id]) ? swapInfo[e.id].part : null;
        if (!part) return;
        var sets = doneWorkingSets(e.sets);
        if (!sets.length) return;
        var gk = MUSCLE_GROUPS[part] || part;
        var g = groups[gk] || (groups[gk] =
          { key: gk, parts: [], sets: 0, tonnageLb: 0, bodyweightReps: 0 });
        if (g.parts.indexOf(part) < 0) g.parts.push(part);
        sets.forEach(function (st) {
          var w = weightOf(st), r = repsOf(st);
          g.sets++;
          if (w > 0) g.tonnageLb += w * r; else g.bodyweightReps += r;
        });
      });
    });
    return Object.keys(groups).map(function (k) {
      var g = groups[k];
      var band = growthBandFor(k); // one table, shared with the muscle map
      var growth = band.growth;
      var minimum = band.minimum; // 6 for the standard 10-18 band
      var zone = g.sets < minimum ? 'low'
        : g.sets < growth[0] ? 'minimum'
        : g.sets <= growth[1] ? 'growth'
        : g.sets <= growth[1] + 4 ? 'high' : 'very-high';
      g.zone = zone;
      g.band = band;
      g.softened = softened && zone === 'low';
      g.label = g.softened
        ? 'Building up — plenty for now, typical range is higher'
        : ZONE_LABELS[zone];
      return g;
    }).sort(function (a, b) {
      /* Sets against the band, not tonnage: leg press no longer "wins"
         every week just for being leg press. */
      return (b.sets / b.band.growth[0] - a.sets / a.band.growth[0]) ||
             (b.sets - a.sets) || (a.key < b.key ? -1 : 1);
    });
  }

/* ---------- muscle map sources (v50) ----------
     The heatmap must show all eleven muscles, including the ones with
     zero sets this week — but volumeBands only returns trained muscles,
     and a second copy of the growth table in the UI would drift. So the
     keys and the band lookup are exported from here, the one place the
     table lives, and volumeBands itself now reads through growthBandFor.
     lastTrainedByMuscle is its own full-history scan because recovery
     deliberately only looks back 7 days: "neglected for three weeks"
     cannot be answered from a 7-day window. Same rules as everywhere
     else: done working sets only (warm-ups never count), direct sets
     only, sub-parts aggregated to muscles, future sessions ignored. */
  var MUSCLE_KEYS = ['chest', 'back', 'shoulders', 'core', 'quads',
    'hamstrings', 'glutes', 'calves', 'biceps', 'triceps', 'forearms'];
  function growthBandFor(key) {
    var growth = (GROWTH_BANDS[key] || [10, 18]).slice();
    return { minimum: growth[0] - 4, growth: growth,
             high: [growth[1] + 1, growth[1] + 4] };
  }
  function lastTrainedByMuscle(sessions, swapInfo, today) {
    swapInfo = isObj(swapInfo) ? swapInfo : {};
    var todayKey = dateKey(today) || dateKey(Date.now());
    var out = {};
    MUSCLE_KEYS.forEach(function (k) {
      out[k] = { key: k, lastDate: null, daysSince: null };
    });
    sortedSessions(sessions).forEach(function (s) {
      var key = dateKey(s.date);
      if (!key || key > todayKey) return; // never the future
      arr(s.exercises).filter(isObj).forEach(function (e) {
        var part = isObj(swapInfo[e.id]) ? swapInfo[e.id].part : null;
        if (!part) return;
        var gk = muscleOfPart(part);
        if (!out[gk]) return; // unknown / other: not a mapped muscle
        if (!doneWorkingSets(e.sets).length) return;
        if (!out[gk].lastDate || key > out[gk].lastDate) out[gk].lastDate = key;
      });
    });
    MUSCLE_KEYS.forEach(function (k) {
      if (out[k].lastDate) out[k].daysSince = daysBetween(out[k].lastDate, todayKey);
    });
    return out;
  }

  /* ---------- ranked swaps (spec 3.7, heuristic) ---------- */
  function idSet(x) {
    var out = {};
    if (Array.isArray(x) || (typeof Set !== 'undefined' && x instanceof Set))
      x.forEach(function (v) { out[v] = true; });
    else if (isObj(x)) Object.keys(x).forEach(function (k) { if (x[k]) out[k] = true; });
    return out;
  }
  function rankSwaps(candidates, currentMeta, todayIds, hidden, opts) {
    opts = isObj(opts) ? opts : {};
    var cur = isObj(currentMeta) ? currentMeta : {};
    var unit = unitOf(opts.unit);
    var todayKey = dateKey(opts.today) || dateKey(Date.now());
    var inToday = idSet(todayIds), isHidden = idSet(hidden);
    var swapInfo = isObj(opts.swapInfo) ? opts.swapInfo : {};
    var ranked = arr(candidates).filter(isObj)
      .filter(function (c) { return c.id && !isHidden[c.id]; })
      .map(function (c) {
        var meta = isObj(c.meta) ? c.meta
          : isObj(c.swapInfo) ? c.swapInfo
          : isObj(swapInfo[c.id]) ? swapInfo[c.id] : {};
        var lastDate = dateKey(c.lastDate);
        var hasHistory = c.hasHistory != null ? !!c.hasHistory : !!(lastDate || isObj(c.lastSet));
        var score = 0, parts = ['Same muscle'];
        if (meta.type && cur.type && meta.type === cur.type) {
          score += 30; parts.push(meta.type);
        }
        if (meta.equipKey && cur.equipKey && meta.equipKey === cur.equipKey) {
          score += 20; parts.push(String(meta.equipKey).toLowerCase());
        } else if (cur.equipKey === 'Barbell' &&
                   (meta.equipKey === 'Machine' || meta.equipKey === 'Cable')) {
          score += 5; // busy-rack logic
          parts.push(String(meta.equipKey).toLowerCase() + ' — no rack needed');
        } else if (meta.equipKey) {
          parts.push(String(meta.equipKey).toLowerCase());
        }
        if (hasHistory) score += 15;
        var age = lastDate ? daysBetween(lastDate, todayKey) : null;
        if (age != null && age >= 0 && age <= 56) score += 10; // familiar: last 8 weeks
        if (inToday[c.id]) { score -= 15; parts.push('already in today’s workout'); }
        if (hasHistory && isObj(c.lastSet) && repsOf(c.lastSet) != null) {
          var w = weightOf(c.lastSet);
          parts.push('you did ' + (w > 0 ? formatWeight(w, unit) + ' × ' : '') +
            repsOf(c.lastSet) + (lastDate ? ' on ' + lastDate : ''));
        } else if (hasHistory) {
          parts.push('you’ve done it before');
        }
        return {
          id: c.id, name: c.name || null, meta: meta, score: score,
          recommended: false, why: parts.join(' · '), reasonParts: parts,
          hasHistory: hasHistory, lastDate: lastDate,
          lastSet: isObj(c.lastSet) ? cleanSetView(c.lastSet) : null
        };
      })
      .sort(function (a, b) {
        return (b.score - a.score) || ((b.hasHistory ? 1 : 0) - (a.hasHistory ? 1 : 0)) ||
          String(a.name || a.id).localeCompare(String(b.name || b.id));
      });
    ranked.forEach(function (r, i) { r.recommended = i < 4; });
    return ranked;
  }

  /* ---------- duration + time budget (spec 3.8) ---------- */
  function itemMeta(item, swapInfo) {
    if (isObj(item.meta)) return item.meta;
    return isObj(swapInfo) && isObj(swapInfo[item.id]) ? swapInfo[item.id] : {};
  }
  function itemSetCount(item) {
    if (Array.isArray(item.sets)) return workingSets(item.sets).length;
    return clamp(Math.round(num(item.sets) || 0), 0, 30);
  }
  function itemRestSec(item) {
    var r = num(item.restSec);
    return r == null ? 90 : clamp(r, 0, 1800);
  }
  function itemSeconds(item, swapInfo) {
    var meta = itemMeta(item, swapInfo);
    var work = meta.type === 'compound' ? 40 : 30;
    var sets = itemSetCount(item);
    if (!sets) return 0;
    /* Transition + every set's work and prescribed rest. Paired items
       carry restSec 0 already, which the model naturally rewards. */
    return 90 + sets * (work + itemRestSec(item));
  }
  function estimateDuration(items, opts) {
    opts = isObj(opts) ? opts : {};
    var swapInfo = isObj(opts.swapInfo) ? opts.swapInfo : {};
    var pace = clamp(num(opts.paceFactor) == null ? 1 : num(opts.paceFactor), 0.5, 2);
    var lifting = arr(items).filter(isObj)
      .reduce(function (a, it) { return a + itemSeconds(it, swapInfo); }, 0);
    var warmups = clamp(Math.round(num(opts.warmupCount) || 0), 0, 60);
    arr(items).filter(isObj).forEach(function (it) {
      if (Array.isArray(it.warmupSets)) warmups += it.warmupSets.length;
      else if (num(it.warmupCount) > 0) warmups += Math.round(num(it.warmupCount));
    });
    var warmupSec = warmups * (30 + 60);
    var absSec = arr(opts.absItems).filter(isObj)
      .reduce(function (a, it) { return a + itemSeconds(it, swapInfo); }, 0);
    var cardioMin = clamp(num(opts.cardioMin) || 0, 0, 600);
    var seconds = (lifting + warmupSec + absSec) * pace + cardioMin * 60;
    return {
      minutes: Math.round(seconds / 60),
      minutesExact: seconds / 60,
      seconds: seconds,
      breakdown: {
        liftingMin: lifting * pace / 60,
        warmupMin: warmupSec * pace / 60,
        absMin: absSec * pace / 60,
        cardioMin: cardioMin
      }
    };
  }
  function paceFactor(sessions, estimateFn) {
    if (typeof estimateFn !== 'function') return 1;
    /* Real durations are partly garbage: 2 min (backfilled), 1791 min
       (finished the next day), 112-127 beside a believable 49-58. A
       plain mean would teach the 50-minute budget nonsense, so: drop
       sessions whose timestamps disagree with their date, drop anything
       outside 15-150 min or half-to-double the estimate, take the
       median, throw out ratios more than 35% from it, median again. */
    var ratios = [];
    sortedSessions(sessions).slice().reverse().forEach(function (s) {
      if (ratios.length >= 10) return;
      var key = dateKey(s.date);
      var stamps = [num(s.startedAt), num(s.finishedAt)].filter(function (t) { return t > 0; });
      if (key && stamps.some(function (t) {
        var d = daysBetween(key, dateKey(t));
        return d == null || Math.abs(d) > 1;
      })) return; // backfilled or left running: its duration means nothing
      var actual = num(s.durationMin);
      if (actual == null && num(s.startedAt) > 0 && num(s.finishedAt) > num(s.startedAt))
        actual = (num(s.finishedAt) - num(s.startedAt)) / 60000;
      if (actual == null || actual < 15 || actual > 150) return;
      var est;
      try { est = estimateFn(s); } catch (e) { return; }
      var estMin = isObj(est) ? (num(est.minutesExact) != null ? num(est.minutesExact) : num(est.minutes))
        : num(est);
      if (!(estMin > 0)) return;
      var ratio = actual / estMin;
      if (ratio < 0.5 || ratio > 2) return;
      ratios.push(ratio);
    });
    if (!ratios.length) return 1;
    function median(list) {
      var v = list.slice().sort(function (a, b) { return a - b; });
      var mid = Math.floor(v.length / 2);
      return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
    }
    var first = median(ratios);
    var kept = ratios.filter(function (r) { return Math.abs(r - first) <= first * 0.35; });
    return clamp(median(kept.length ? kept : ratios), 0.8, 1.3);
  }
  function trimPlan(items, budgetMin, opts) {
    opts = isObj(opts) ? opts : {};
    var budget = clamp(num(budgetMin) == null ? 55 : num(budgetMin), 10, 600);
    var swapInfo = isObj(opts.swapInfo) ? opts.swapInfo : {};
    var work = arr(items).filter(isObj).map(function (it) {
      var copy = {}; Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
      copy.sets = itemSetCount(it); return copy;
    });
    var abs = arr(opts.absItems).filter(isObj).map(function (it) {
      var copy = {}; Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
      copy.sets = itemSetCount(it); return copy;
    });
    var cardio = clamp(num(opts.cardioMin) || 0, 0, 600);
    function estimate() {
      return estimateDuration(work, {
        swapInfo: swapInfo, absItems: abs, cardioMin: cardio,
        warmupCount: opts.warmupCount, paceFactor: opts.paceFactor
      }).minutesExact;
    }
    var start = estimate(), trims = [];
    if (start <= budget)
      return { needed: false, budgetMin: budget, estimateMin: start,
               estimatedAfterMin: start, stillOverMin: 0, trims: trims,
               items: work, absItems: abs, cardioMin: cardio };

    /* 1. Last isolation sets, last exercise first, never below one set.
          Compounds and TM work are untouchable — that is the workout. */
    for (var i = work.length - 1; i >= 0 && estimate() > budget; i--) {
      var it = work[i], meta = itemMeta(it, swapInfo);
      if (it.tm || it.abs || meta.type !== 'isolation') continue;
      var removed = 0, before = estimate();
      /* Sets already logged today are never even proposed for cutting:
         a sheet that promises to drop a finished set, then quietly
         keeps it, lies about the saving too. */
      var floorSets = Math.max(1, Math.round(num(it.lockedSets) || 0));
      while (it.sets > floorSets && estimate() > budget) { it.sets--; removed++; }
      if (removed) trims.push({
        type: 'isolation-set', id: it.id || null, setsRemoved: removed,
        savingMin: before - estimate(),
        label: 'Drop ' + removed + ' set' + (removed > 1 ? 's' : '') + ' of ' + (it.name || it.id)
      });
    }
    /* 2. The abs finisher, last move first. */
    for (var j = abs.length - 1; j >= 0 && estimate() > budget; j--) {
      if (num(abs[j].lockedSets) > 0) continue; // logged abs stay
      var b = estimate(), dropped = abs.splice(j, 1)[0];
      trims.push({
        type: 'abs', id: dropped.id || null, savingMin: b - estimate(),
        label: 'Skip ' + (dropped.name || dropped.id) + ' in the abs finisher'
      });
    }
    /* 3. Cardio minutes, only as many as it takes. */
    if (cardio > 0 && estimate() > budget) {
      var cut = Math.min(cardio, Math.ceil(estimate() - budget));
      cardio -= cut;
      trims.push({ type: 'cardio', minutesRemoved: cut, savingMin: cut,
                   label: 'Cut cardio by ' + cut + ' min' });
    }
    var after = estimate();
    return {
      needed: true, budgetMin: budget, estimateMin: start,
      estimatedAfterMin: after, stillOverMin: Math.max(0, after - budget),
      trims: trims, items: work, absItems: abs, cardioMin: cardio
    };
  }

  /* ---------- settings ---------- */
  function defaultCoachSettings() {
    return {
      enabled: true, progression: true, prs: true, warmups: true,
      recovery: true, volume: true, rankedSwaps: true, duration: true,
      increments: {},        // {exerciseId: lb}
      noProgress: {},        // {exerciseId: true}
      hiddenSwaps: {},       // {exerciseId: true}
      barLb: 45, collarsLb: 0,
      plates: [45, 35, 25, 10, 5, 2.5],
      platesKg: [25, 20, 15, 10, 5, 2.5, 1.25],
      budgetMin: 55,
      recoveryOverrides: {}  // {part: {value, at}}
    };
  }
  function cleanCoachSettings(raw) {
    var d = defaultCoachSettings();
    if (!isObj(raw)) return d;
    ['enabled', 'progression', 'prs', 'warmups', 'recovery', 'volume',
     'rankedSwaps', 'duration'].forEach(function (k) {
      if (typeof raw[k] === 'boolean') d[k] = raw[k];
    });
    if (isObj(raw.increments)) Object.keys(raw.increments).forEach(function (k) {
      var v = num(raw.increments[k]);
      if (k && v != null && v > 0 && v <= 100) d.increments[k] = v;
    });
    ['noProgress', 'hiddenSwaps'].forEach(function (k) {
      var set = idSet(raw[k]);
      Object.keys(set).forEach(function (id) { if (id) d[k][id] = true; });
    });
    var bar = num(raw.barLb); if (bar != null) d.barLb = clamp(bar, 0, 150);
    var collars = num(raw.collarsLb); if (collars != null) d.collarsLb = clamp(collars, 0, 50);
    [['plates', 200], ['platesKg', 100]].forEach(function (pair) {
      if (Array.isArray(raw[pair[0]])) {
        var clean = raw[pair[0]].map(num)
          .filter(function (p) { return p != null && p >= 0.25 && p <= pair[1]; })
          .sort(function (a, b) { return b - a; })
          .filter(function (p, i, a) { return a.indexOf(p) === i; });
        if (clean.length) d[pair[0]] = clean;
      }
    });
    var budget = num(raw.budgetMin);
    if (budget != null) d.budgetMin = clamp(Math.round(budget), 15, 240);
    if (isObj(raw.recoveryOverrides))
      Object.keys(raw.recoveryOverrides).forEach(function (part) {
        var o = raw.recoveryOverrides[part];
        if (isObj(o) && num(o.value) != null && num(o.at) > 0)
          d.recoveryOverrides[part] = { value: clamp(num(o.value), 0, 100), at: num(o.at) };
      });
    return d;
  }

  var Coach = {
    VERSION: 3,
    LB_PER_KG: LB_PER_KG,
    BIG_LIFT_IDS: BIG_LIFT_IDS.slice(), ASSISTED_IDS: ASSISTED_IDS.slice(),
    toDisplay: toDisplay, fromDisplay: fromDisplay, formatWeight: formatWeight,
    e1rm: e1rm, e1rmValid: e1rmValid,
    workingSets: workingSets, doneWorkingSets: doneWorkingSets,
    exposuresFor: exposuresFor,
    exerciseRecords: exerciseRecords, detectPRs: detectPRs,
    strengthSeries: strengthSeries,
    incrementFor: incrementFor,
    suggestProgression: suggestProgression,
    warmupSets: warmupSets,
    platesPerSide: platesPerSide,
    recoveryByMuscle: recoveryByMuscle,
    volumeBands: volumeBands,
    MUSCLE_KEYS: MUSCLE_KEYS.slice(), growthBandFor: growthBandFor,
    lastTrainedByMuscle: lastTrainedByMuscle,
    rankSwaps: rankSwaps,
    estimateDuration: estimateDuration, paceFactor: paceFactor, trimPlan: trimPlan,
    defaultCoachSettings: defaultCoachSettings,
    cleanCoachSettings: cleanCoachSettings
  };

  root.Coach = Coach;
  if (typeof module !== 'undefined' && module.exports) module.exports = Coach;
})(typeof window !== 'undefined' ? window : globalThis);
