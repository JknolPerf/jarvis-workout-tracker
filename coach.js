/* =============================================================================
   Coach — Wave 1 + Wave 2 pure algorithm engine for the Jarvis Workout Tracker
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
              type?:'warmup'|'drop'|'failure'}  absent = ordinary working;
                                         weights ALWAYS stored in lb;
                                         dumbbells are per dumbbell;
                                         bodyweight = 0 / null added load
   item      {id, sets, low, high, reps, rest, restSec, tm?, abs?}
                                         (template / prescription)
   record    {id, sets:[set], rir?:0|1.5|3.5}
                                         one per exercise per session.
                                         rir is the OPTIONAL one-tap effort
                                         on the hardest set: 0 nothing left,
                                         1.5 = 1-2 left, 3.5 = 3+ left. Any
                                         other value is ignored, and a done
                                         failure set is 0 RIR evidence even
                                         if the chips were skipped/tapped
                                         differently.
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

   Coach.exerciseRecords(sessions, exerciseId, opts?)
        -> {exerciseId, exposures, firstDate, lastDate,
            heaviest:{weightLb,reps,date}|null,
            bestE1rm:{e1rmLb,weightLb,reps,date}|null,       (1-10 reps)
            bestSetVolume:{volumeLb,weightLb,reps,date}|null,
            bestSessionVolume:{volumeLb,sets,date}|null,
            repRecords:{1..12:{weightLb,reps,date}},
            bodyweight:{bestSetReps:{reps,date}|null,
                        bestSessionReps:{reps,sets,date}|null}}
           Warm-ups never count. Ties keep the EARLIEST date.
   Coach.detectPRs(priorSessions, exerciseId, set, currentSessionSets?,
                   opts?)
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
   Coach.strengthSeries(sessions, exerciseId, opts?)
        -> [{date, e1rmLb|null, heaviestLb|null, sets}] chronological,
           best headline-valid e1RM per session.
           ASSISTED exercises (ASSISTED_IDS): the logged number is
           help, not load. With opts.bodyweightLb the records, PRs,
           series and plateau line are judged on effective load
           (bodyweight - help) and carry assistanceLb; without one
           they invert (least help wins) and no load is invented.
           Session-volume records never count assisted work.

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

   ---- Wave 2 (effort, set types, insight) -----------------------------
   SET COUNTING, one rule everywhere in this file (Coach.SET_COUNTING):
     warmup   counts for nothing except warm-up time.
     drop     counts for weekly sets/tonnage, recovery, last-trained and
              a little session time; NEVER progression, PRs, records
              (including best-session-volume), e1RM, strength series,
              plateau or training-max evidence.
     failure  an ordinary working set for every count above, plus 0 RIR
              evidence for its exercise record.
     working  (absent type) counts normally.
   workingSets/doneWorkingSets keep their Wave 1 meaning (everything
   that is not a warm-up, so drops included); gatingSets/
   doneGatingSets are the progression/PR/e1RM view (drops out);
   volumeSets/doneVolumeSets name the volume view explicitly.
   Coach.setType(set), Coach.cleanRir(v), Coach.rirOf(recordOrValue),
   Coach.effortLabel(rir), Coach.effortMultiplier(rir) (0 -> 1.2,
   3.5 -> 0.85, else 1; recovery impact only, hardSets7d stays a real
   count), Coach.effortAdjustedE1rm(lb, reps, rir) — DETAIL ONLY.
   Headline e1RM/PRs/plateau deliberately stay on LOGGED reps: RIR is
   optional, and a headline that jumps when a chip is tapped and sags
   when it is skipped would make screens disagree. Adjusted = reps+rir
   capped at 12, null without a valid rir.
   Effort in suggestProgression (weighted work only; no rir = Wave 1
   word for word): top of range with nothing left earns reps first
   when the increment is over 5% of the load (kind 'effort-reps', or
   'big-jump' past 7.5%), a small step still goes through; every
   deciding set in range with 3+ left twice running at the same load
   takes one increment early ('effort-increase', big jumps still earn
   reps); nothing left and any deciding set under the range never adds
   load ('effort-hold' when the best set was in range, the existing
   bad-day/ease-off rules otherwise). Comeback, exempt, assisted,
   bodyweight and the bad-day/health guard keep their Wave 1 priority.
   Coach.plateauFor(sessions, id, {today, adherencePct|adherence,
                     unit, meta}) / Coach.plateauScan(sessions,
                     ids|swapInfo|null, opts)
        -> {status:'insufficient'|'progressing'|'watch'|'plateau'|
            'regressing', flagged, exposures, spanDays, changePct,
            smoothedStartLb, smoothedEndLb, bestE1rmLb, lastE1rmLb,
            noNewBest, adherencePct, series, suggestions, reason,
            autoApply:false}
           >=6 headline-e1RM exposures spanning >=28 days (smallest
           recent suffix that qualifies), median-of-3 ends, plateau =
           within +/-1.5% with no new best in the last 3, regressing =
           down >=3%, adherence under 80% (when supplied) is silence.
           Deload/TM/pain-eased, warm-ups and drops never enter.
   Coach.assessDeload({sessions, swapInfo, today, now, majorLiftIds,
                        plateauResults, context})
        context (all optional, UI-owned so no health coupling here):
          {regressingLifts|regressingCount, consecutiveBelowRangeSessions,
           cookedMuscles, fatiguedMuscles, lowEnergy|lowEnergySessions,
           roughCheckins, shortSleepNights, jointFlags|jointFlagSessions,
           weeksSinceDeload, risingExertion}
        -> {suggested, status, signals:[{id,present,label,detail}],
            signalCount, reason, preview|null, autoApply:false}
           Suggests only on >=2 converging signals; never forces.
   Coach.deloadPreview(items, {unit, setMultiplier, loadMultiplier})
        -> {items (copies: ~60% of sets, 95% load, deload:true),
            params, reason, autoApply:false}
   Coach.suggestRest({item, meta, exerciseId, sessions|history, rir,
                       goal, prescribedRestSec, overrideRestSec,
                       userOverride})
        -> {restSec, baseRestSec, prescribedRestSec, changed, kind,
            reason, adjustments, dropEvents}  Override always wins;
           reps falling >20% at the same load twice in the last two
           exposures suggests +30 s, nothing-left +30 s (capped),
           3+ left with no fall-off -15 s, sane floors/ceilings.
   Coach.proposeTrainingMax({currentTmLb, topSet|cycle, minimumReps,
                              exerciseId, meta, unit, lowerBody})
        -> {kind:'increase'|'hold'|'reduce'|'insufficient',
            currentTmLb, proposedTmLb, changeLb, e1rmLb, decisive,
            reason, autoApply:false}  Beat the decisive minimum by 2+
           -> +5 lb upper / +10 lb lower (2.5/5 kg); any miss ->
           -5% (one rep short) or -10%; otherwise hold. Preview only.
   Supersets in estimateDuration/trimPlan: items sharing a non-empty
   supersetId (aliases supersetGroup/pairId) pay one transition, the
   work of every set, 15 s per switch per round and ONE shared rest
   per round (the longest prescribed, 60 s if all zero) instead of a
   rest per exercise. Drop sets in a sets array add 20 s, no rest.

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

  /* v94: the bodyweight an assisted set is scored against. Callers
     pass the app's own profile weight (the value the latest weigh-in
     keeps current); anything else — unset, zero, junk — means no
     bodyweight, and assisted records fall back to least-help rather
     than inventing a load. */
  function assistedBw(opts) {
    var bw = isObj(opts) ? num(opts.bodyweightLb) : null;
    return bw != null && bw > 0 ? bw : null;
  }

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
        /* v63: a real calendar day only — 2026-02-31 is not a date */
        var dt = new Date(Date.UTC(+m[1], mo - 1, d));
        if (dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d)
          return m[1] + '-' + m[2] + '-' + m[3];
        return null;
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
  /* Copy only: '2026-12-02' is a storage key, not something to read
     at the gym. UTC because the key is a calendar day, not a moment. */
  function displayDate(key) {
    var t = keyToUTC(key); if (t == null) return key;
    return new Date(t).toLocaleDateString(undefined,
      { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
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

  /* ---------- set / history helpers (Wave 2 counting rules) ----------
     One table, read by every consumer in this file, so no two screens
     can count a set differently. A drop set is real work — it belongs
     in weekly volume, tonnage and recovery — but it was done tired at
     a reduced load on purpose, so letting it gate progression, set a
     PR or move an e1RM would punish people for using it. A failure
     set is the opposite: a full working set that also tells us the
     effort was 0 reps in reserve. Warm-ups still count for nothing. */
  var SET_COUNTING = {
    warmup:  { volume: false, recovery: false, progression: false, prs: false, e1rm: false },
    drop:    { volume: true,  recovery: true,  progression: false, prs: false, e1rm: false },
    failure: { volume: true,  recovery: true,  progression: true,  prs: true,  e1rm: true },
    working: { volume: true,  recovery: true,  progression: true,  prs: true,  e1rm: true }
  };
  function setType(s) {
    if (!isObj(s)) return null;
    var t = String(s.type || '');
    return (t === 'warmup' || t === 'drop' || t === 'failure') ? t : 'working';
  }
  /* Wave 1 meaning kept exactly: everything that is not a warm-up,
     drops and failure included. Volume/recovery callers want this. */
  function workingSets(sets) {
    return arr(sets).filter(function (s) { return isObj(s) && setType(s) !== 'warmup'; });
  }
  function doneWorkingSets(sets) {
    return workingSets(sets).filter(function (s) { return !!s.done && repsOf(s) != null; });
  }
  function volumeSets(sets) { return workingSets(sets); }
  function doneVolumeSets(sets) { return doneWorkingSets(sets); }
  /* The gating view: what progression, PRs, records, e1RM, plateau and
     training maxes are allowed to see. */
  function gatingSets(sets) {
    return arr(sets).filter(function (s) {
      var t = setType(s); return t === 'working' || t === 'failure';
    });
  }
  function doneGatingSets(sets) {
    return gatingSets(sets).filter(function (s) { return !!s.done && repsOf(s) != null; });
  }
  function cleanSetView(s) {
    var out = { weightLb: weightOf(s), reps: repsOf(s) };
    var t = setType(s);
    if (t && t !== 'working') out.type = t; // ordinary sets keep the Wave 1 shape
    return out;
  }

  /* Effort: three chips, stored as their RIR midpoints. Anything else
     (a stray 2, a string from a hand-edited backup) is no signal at
     all rather than a guessed one. */
  function cleanRir(v) {
    /* num(null) is 0, and 0 is a real chip ("nothing left") — an
       absent rir must never be read as a maxed-out session. */
    if (v == null || v === '' || typeof v === 'boolean') return null;
    var n = num(v); if (n == null) return null;
    var allowed = [0, 1.5, 3.5];
    for (var i = 0; i < allowed.length; i++)
      if (Math.abs(n - allowed[i]) < 0.01) return allowed[i];
    return null;
  }
  /* Effective RIR for a record/exposure, or a bare value cleaned. A
     done failure set outranks the chips: the set itself is the evidence. */
  function rirOf(x) {
    if (!isObj(x)) return cleanRir(x);
    var failed = arr(x.sets).concat(arr(x.gatingSets)).some(function (s) {
      return isObj(s) && setType(s) === 'failure' && s.done !== false && repsOf(s) != null;
    });
    if (failed || x.failure === true) return 0;
    return cleanRir(x.rir);
  }
  function effortLabel(rir) {
    var r = cleanRir(rir);
    return r === 0 ? 'nothing left' : r === 1.5 ? '1-2 left' : r === 3.5 ? '3+ left' : null;
  }
  /* Recovery impact only (heuristic): a nothing-left exercise costs a
     little more, a 3+-left one a little less. Set COUNTS never move. */
  function effortMultiplier(rir) {
    var r = cleanRir(rir);
    return r === 0 ? 1.2 : r === 3.5 ? 0.85 : 1;
  }
  /* Detail-screen curiosity, never a headline: logged reps + reserve,
     capped where the equations still mean something. Headline e1RM,
     PRs and plateau stay on logged reps (see header) so an optional
     chip can never make two screens disagree. */
  function effortAdjustedE1rm(weightLb, reps, rir) {
    var w = num(weightLb), r = num(reps), reserve = cleanRir(rir);
    if (w == null || r == null || reserve == null || w <= 0) return null;
    r = Math.round(r);
    if (r < 1 || r > 12) return null;
    var total = Math.min(12, r + reserve);
    return total <= 1 ? w : w * e1rmFactor(total);
  }
  function medianOf(list) {
    var v = arr(list).filter(function (n) { return num(n) != null; })
      .slice().sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    var mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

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
      /* v127: the equipment picker. An exposure's implement is the
         record's own equipUsed stamp when it carries one, else the
         caller's equipDefault (the exercise's library tag) — legacy
         history has no stamp, and the tag is what it meant. When the
         caller names an implement (opts.equip), exposures trained
         with any other implement are not comparable and drop out:
         targets, records, PRs, plateaus and strength lines are all
         per implement, and loads are never converted between them.
         Volume never comes through here with an equip filter, so
         tonnage stays pooled. */
      var equip = rec.equipUsed != null && String(rec.equipUsed) !== ''
        ? String(rec.equipUsed)
        : (opts.equipDefault != null ? String(opts.equipDefault) : null);
      if (opts.equip != null && equip !== String(opts.equip)) return;
      var sets = doneWorkingSets(rec.sets);
      if (!sets.length) return;
      out.push({
        /* rir is EFFECTIVE (a failure set makes it 0); loggedRir is
           the chip as stored. sets = volume view (drops in),
           gatingSets = progression/PR/e1RM view (drops out). */
        rir: rirOf(rec),
        equip: equip,
        loggedRir: cleanRir(rec.rir),
        failure: sets.some(function (st) { return setType(st) === 'failure'; }),
        gatingSets: doneGatingSets(rec.sets).map(cleanSetView),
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
  function exerciseRecords(sessions, exerciseId, opts) {
    var exps = exposuresFor(sessions, exerciseId,
      isObj(opts) ? { equip: opts.equip, equipDefault: opts.equipDefault } : {});
    /* v94: assisted work is scored on effective load when a
       bodyweight is known, on least help when it is not. */
    var assisted = ASSISTED_IDS.indexOf(exerciseId) >= 0;
    var abw = assisted ? assistedBw(opts) : null;
    var rec = {
      exerciseId: exerciseId || null,
      exposures: exps.length,
      firstDate: exps.length ? exps[0].date : null,
      lastDate: exps.length ? exps[exps.length - 1].date : null,
      heaviest: null, bestE1rm: null, bestSetVolume: null,
      bestSessionVolume: null, repRecords: {},
      bodyweight: { bestSetReps: null, bestSessionReps: null }
    };
    if (assisted) rec.assisted = { bodyweightLb: abw, leastHelp: null, repHelp: {} };
    exps.forEach(function (ex) {
      var sessVol = 0, sessWeighted = 0, sessReps = 0, sessBwSets = 0;
      /* Records read the gating view: a drop set sets no record of
         any kind, best-session-volume included (its tonnage still
         counts in volumeBands, which is a week, not a record). */
      (ex.gatingSets || ex.sets).forEach(function (s) {
        var w = s.weightLb, r = s.reps;
        if (assisted) {
          /* v94: the logged number is help. A blank weight stays a
             reps-only set, exactly as before; a scored set never
             builds session tonnage (help is not load). */
          if (w == null || (abw == null && w === 0)) {
            if (!rec.bodyweight.bestSetReps || r > rec.bodyweight.bestSetReps.reps)
              rec.bodyweight.bestSetReps = { reps: r, date: ex.date };
            sessReps += r; sessBwSets++;
            return;
          }
          if (abw != null) {
            var eff = abw - w;
            if (eff > 0) {
              if (!rec.heaviest || eff > rec.heaviest.weightLb)
                rec.heaviest = { weightLb: eff, reps: r, date: ex.date, assistanceLb: w };
              if (e1rmValid(eff, r)) {
                var ae = e1rm(eff, r);
                if (!rec.bestE1rm || ae > rec.bestE1rm.e1rmLb)
                  rec.bestE1rm = { e1rmLb: ae, weightLb: eff, reps: r, date: ex.date, assistanceLb: w };
              }
              var av = eff * r;
              if (!rec.bestSetVolume || av > rec.bestSetVolume.volumeLb)
                rec.bestSetVolume = { volumeLb: av, weightLb: eff, reps: r, date: ex.date, assistanceLb: w };
              if (r >= 1 && r <= 12) {
                var acur = rec.repRecords[r];
                if (!acur || eff > acur.weightLb)
                  rec.repRecords[r] = { weightLb: eff, reps: r, date: ex.date, assistanceLb: w };
              }
              return;
            }
          }
          if (w > 0) {
            var lh = rec.assisted.leastHelp;
            if (!lh || w < lh.assistanceLb || (w === lh.assistanceLb && r > lh.reps))
              rec.assisted.leastHelp = { assistanceLb: w, reps: r, date: ex.date };
            if (r >= 1 && r <= 12) {
              var rh = rec.assisted.repHelp[r];
              if (!rh || w < rh.assistanceLb)
                rec.assisted.repHelp[r] = { assistanceLb: w, reps: r, date: ex.date };
            }
          }
          return;
        }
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

  function detectPRs(priorSessions, exerciseId, set, currentSessionSets, opts) {
    if (!isObj(set) || setType(set) === 'warmup' || setType(set) === 'drop' || !set.done) return []; // drops never PR; failure sets can
    var r = repsOf(set); if (r == null) return [];
    var w = weightOf(set);
    var rec = exerciseRecords(priorSessions, exerciseId, opts);
    if (!rec.exposures) return []; // first-ever exposure: baselines, silently
    var current = doneGatingSets(
      Array.isArray(currentSessionSets) && currentSessionSets.length
        ? currentSessionSets : [set]).map(cleanSetView);
    var prs = [];
    if (ASSISTED_IDS.indexOf(exerciseId) >= 0) {
      /* v94: an assisted set PRs on the load actually pulled, or —
         with no bodyweight on file — on taking less help. More help
         is never a record. Blank and zero-help sets fall through to
         the reps path below, as they always have. */
      var abw2 = assistedBw(opts);
      if (w != null && abw2 != null) {
        var eff2 = abw2 - w;
        if (eff2 > 0) {
          if (rec.heaviest && eff2 > rec.heaviest.weightLb)
            prs.push({ type: 'heaviest', live: true, assisted: true, valueLb: eff2, previousLb: rec.heaviest.weightLb, weightLb: eff2, reps: r, assistanceLb: w });
          if (e1rmValid(eff2, r) && rec.bestE1rm) {
            var e2 = e1rm(eff2, r);
            if (e2 > rec.bestE1rm.e1rmLb)
              prs.push({ type: 'e1rm', live: true, assisted: true, valueLb: e2, previousLb: rec.bestE1rm.e1rmLb, weightLb: eff2, reps: r, assistanceLb: w });
          }
          var v2 = eff2 * r;
          if (rec.bestSetVolume && v2 > rec.bestSetVolume.volumeLb)
            prs.push({ type: 'set-volume', live: true, assisted: true, valueLb: v2, previousLb: rec.bestSetVolume.volumeLb, weightLb: eff2, reps: r, assistanceLb: w });
          if (r >= 1 && r <= 12 && rec.repRecords[r] && eff2 > rec.repRecords[r].weightLb)
            prs.push({ type: 'rep-record', live: false, assisted: true, valueLb: eff2, previousLb: rec.repRecords[r].weightLb, weightLb: eff2, reps: r, assistanceLb: w });
        }
        return prs;
      }
      if (w != null && w > 0 && rec.assisted) {
        var lh2 = rec.assisted.leastHelp;
        if (lh2 && (w < lh2.assistanceLb || (w === lh2.assistanceLb && r > lh2.reps)))
          prs.push({ type: 'least-help', live: true, assisted: true, valueLb: w, previousLb: lh2.assistanceLb, weightLb: w, reps: r, assistanceLb: w });
        else if (r >= 1 && r <= 12 && rec.assisted.repHelp[r] && w < rec.assisted.repHelp[r].assistanceLb)
          prs.push({ type: 'rep-record', live: true, assisted: true, valueLb: w, previousLb: rec.assisted.repHelp[r].assistanceLb, weightLb: w, reps: r, assistanceLb: w });
        return prs;
      }
    }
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

  function strengthSeries(sessions, exerciseId, opts) {
    /* v94: the assisted line is effective load, or nothing — a line
       that rises with the help taken would say the opposite of the
       truth. */
    var assistedS = ASSISTED_IDS.indexOf(exerciseId) >= 0;
    var sbw = assistedS ? assistedBw(opts) : null;
    return exposuresFor(sessions, exerciseId,
      isObj(opts) ? { equip: opts.equip, equipDefault: opts.equipDefault } : {}).map(function (ex) {
      var best = null, heavy = null;
      var gating = ex.gatingSets || ex.sets; // drops move no strength line
      gating.forEach(function (s) {
        if (assistedS) {
          if (sbw == null || s.weightLb == null) return;
          var seff = sbw - s.weightLb;
          if (seff <= 0) return;
          if (heavy == null || seff > heavy) heavy = seff;
          if (e1rmValid(seff, s.reps)) {
            var se = e1rm(seff, s.reps);
            if (best == null || se > best) best = se;
          }
          return;
        }
        if (s.weightLb > 0) {
          if (heavy == null || s.weightLb > heavy) heavy = s.weightLb;
          if (e1rmValid(s.weightLb, s.reps)) {
            var e = e1rm(s.weightLb, s.reps);
            if (best == null || e > best) best = e;
          }
        }
      });
      return { date: ex.date, e1rmLb: best, heaviestLb: heavy, sets: gating.length,
               volumeSets: ex.sets.length, rir: ex.rir != null ? ex.rir : null };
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
          /* Progression reads gating sets only, whether the caller
             handed us exposuresFor() output or raw-ish history. */
          var raw = Array.isArray(h.gatingSets) && h.gatingSets.length ? h.gatingSets : arr(h.sets);
          return { date: dateKey(h.date),
            prescribedSets: num(h.prescribedSets) > 0 ? Math.round(num(h.prescribedSets)) : null,
            rir: rirOf(h), failure: !!h.failure,
            sets: raw
              .filter(function (st) { var t = setType(st); return (t === 'working' || t === 'failure') && repsOf(st) != null && st.done !== false; })
              .map(cleanSetView) };
        }).filter(function (h) { return h.sets.length; })
        .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      : exposuresFor(input.sessions, id, { skipExempt: true,
          equip: input.equip, equipDefault: input.equipDefault })
          .map(function (h) { h.sets = h.gatingSets || h.sets; return h; })
          .filter(function (h) { return h.sets.length; }); // a drop-only day decides nothing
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
        gapDays: history.length ? daysBetween(history[history.length - 1].date, todayKey) : null,
        lastRir: history.length && history[history.length - 1].rir != null
          ? history[history.length - 1].rir : null
      };
      if (isObj(extra)) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
      return out;
    }

    if (!history.length) {
      var bwFirst = meta.equipKey === 'Bodyweight';
      return result('first-time', null, fill(null), fill(low),
        bwFirst
          ? 'First time — aim for ' + low + 's and stop a couple of reps shy of failure.'
          : 'First time — pick a weight you could do about 2 more reps with.');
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
    /* v59 QA BUG-14: a kg user whose history was logged in pounds was
       offered 88.9 / 84.4 kg -- converted pounds, not loadable loads.
       Snap the base and the ramp onto the kg grid BEFORE any rule or
       reason reads them, so numbers, copy and plates all agree. Pounds
       are untouched (history already lives on that grid). */
    if (unit === 'kg' && base != null) {
      base = roundToIncrement(base, loadableD, unit, 'nearest');
      lastWeights = lastWeights.map(function (w) {
        return w == null ? w : roundToIncrement(w, loadableD, unit, 'nearest');
      });
    }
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
    /* Wave 2 effort. null (chips skipped, old history) must reproduce
       Wave 1 exactly, reasons included, so every effort branch below
       is gated on an explicit 0 or 3.5. 1.5 is "about right" and
       deliberately changes nothing either. */
    var lastRir = rirOf(last);
    var beforeRir = before ? rirOf(before) : null;
    /* One increment, whole ramp, feeders eased so a heavier feeder is
       never asked for the same reps (the 2026-12-10 backtest catch).
       Shared by the earned increase and the effort early increase so
       the two can never drift apart. */
    function makeIncrease(kind, reasonFor) {
      var up = base + incLb;
      var upWeights = lastWeights.map(function (w, i) {
        if (w == null) return up;
        if (isDeciding(i)) return w + incLb;
        return roundToIncrement(w * up / base, loadableD, unit, 'nearest');
      });
      var upTargets = Array.from({ length: nSets }, function (_, i) {
        if (!sets[i] || isDeciding(i)) return low;
        var doneEst = strengthEstimate(sets[i].weightLb, sets[i].reps);
        var r = sets[i].reps;
        while (r > 1 && doneEst && strengthEstimate(upWeights[i], r) > doneEst) r--;
        return r;
      });
      return result(kind, up, upWeights, upTargets, reasonFor(up));
    }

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
        (lastRir === 0 ? ' with nothing left' : '') +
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
         guard delays progression, it must never block it forever.
         Wave 2: hitting the top with NOTHING LEFT lowers that bar to
         5% — the reps were earned, but there was no reserve behind
         them, so a chunky jump waits for two cleaner reps. A small
         step (5% or under) still goes through: double progression
         already resets the reps to the bottom of the range. */
      var guardPct = lastRir === 0 ? 0.05 : 0.075;
      if (base > 0 && incLb / base > guardPct &&
          !deciding.every(function (s) { return s.reps >= high + 2; }))
        return result(lastRir === 0 && incLb / base <= 0.075 ? 'effort-reps' : 'big-jump',
          base, lastWeights,
          targetsFrom(function (r) { return Math.min(high + 2, (r == null ? high : r) + 1); }),
          lastRir === 0
            ? 'Hit ' + (isRamp ? topText + ' on top' : repsText) +
              ' with nothing left, and the next jump is ' + formatWeight(incLb, unit) +
              ' on ' + formatWeight(base, unit) + ' — same load, earn ' + (high + 2) +
              's with something in reserve first.'
            : 'Hit ' + (isRamp ? topText + ' on top' : repsText) + ', but the next jump is ' +
              formatWeight(incLb, unit) + ' on ' + formatWeight(base, unit) +
              ' — earn ' + (high + 2) + 's first.');
      return makeIncrease('increase', function (up) {
        if (lastRir === 0)
          return 'Hit ' + (isRamp ? topText + ' on top' : repsText) +
            ' with nothing left — the next step is a small one, so up ' +
            formatWeight(incLb, unit) + ' to ' + formatWeight(up, unit) +
            (isRamp ? ' on top' : '') + ' and back to ' + low + 's.';
        return isRamp
          ? topNoun + ' hit ' + topText + ' (' + formatWeight(base, unit) +
            ' on top) — whole ramp up ' + formatWeight(incLb, unit) + ', ' +
            formatWeight(up, unit) + ' on top, aim for ' + low + 's there.'
          : 'Hit ' + repsText + ' last time — up ' + formatWeight(incLb, unit) +
            ' to ' + formatWeight(up, unit) + ', aim for ' + low + 's.';
      });
    }

    /* Wave 2: nothing left and part of the range missed. The best set
       was in range (below-range is handled above), so this is not a
       cut — but load is never added on a session that ran dry and
       still missed. Same loads, tidy the short sets up a rep, leave
       the sets that were in range where they were. */
    if (lastRir === 0 && deciding.some(function (s) { return s.reps < low; }))
      return result('effort-hold', base, lastWeights,
        targetsFrom(function (r) {
          if (r == null) return low;
          return r < low ? Math.min(low, r + 1) : Math.min(high, r);
        }),
        (isRamp ? topNoun + ' ' + topText : 'Hit ' + repsText) +
        ' with nothing left and part of the range missed — no load added on that. Same ' +
        (isRamp ? 'ramp' : 'weight') + ', bring the short sets up first.');

    /* Wave 2: 3+ left twice running. Strict on purpose — every
       deciding set in range both times, the same top load both times
       (a lighter session two weeks ago proves nothing about this
       load), everything prescribed finished. Then one increment
       early instead of weeks of easy reps; a big jump still earns
       reps first, just two at a time. */
    if (lastRir === 3.5 && before && beforeRir === 3.5 && base > 0 &&
        deciding.every(function (s) { return s.reps >= low; })) {
      var beforeShape = decidingOf(before.sets);
      var sameLoad = beforeShape.top != null && shape.top != null &&
        Math.abs(beforeShape.top - shape.top) <= shape.top * 0.01;
      var beforeInRange = beforeShape.sets.length &&
        beforeShape.sets.every(function (s) { return s.reps >= low; });
      if (sameLoad && beforeInRange) {
        if (incLb / base > 0.075)
          return result('effort-reps', base, lastWeights,
            targetsFrom(function (r) { return Math.min(high + 2, (r == null ? low : r) + 2); }),
            '3+ left twice running at ' + formatWeight(base, unit) +
            ', but the next jump is ' + formatWeight(incLb, unit) +
            ' — same load, chase two reps a set and it is yours soon.');
        return makeIncrease('effort-increase', function (up) {
          return 'In range with 3+ left twice running at ' + formatWeight(base, unit) +
            ' — no sense waiting, up ' + formatWeight(incLb, unit) + ' to ' +
            formatWeight(up, unit) + (isRamp ? ' on top' : '') + ', aim for ' + low + 's.';
        });
      }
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
      /* v59 QA BUG-22: dumbbell warm-ups land on rack steps (5 lb /
         2.5 kg) at every load -- a 22.5 lb dumbbell is not on a normal
         rack, and warm-ups never need the fine progression step. */
      var stepIncD = equip === 'Dumbbells' ? (unit === 'kg' ? 2.5 : 5) : incD;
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
    /* v59 QA BUG-15: band the number the user SEES. 84.6 displays as
       85%, so it must read Fresh under a "Fresh 85%+" legend. */
    pct = Math.round(pct);
    return pct >= 85 ? 'fresh' : pct >= 60 ? 'ready' : pct >= 40 ? 'fatigued' : 'cooked';
  }
  /* A recent-load heuristic, not a measurement. The constants (impact
     ceiling, 48-hour decay, 7-day window, effort multipliers) were
     chosen so ordinary training reads sensibly -- fresh after a rest
     day, cooked after a genuinely hard session -- and the UI shows
     words and an estimate label for exactly that reason. Tuning one
     constant moves every band on every screen, so change them only
     with fixture histories in hand, and never let the result gate a
     workout: heads-up only, manual override always available. */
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
        /* Warm-ups cost 0; drops and failure sets are real fatigue.
           Effort weights the IMPACT only (nothing left x1.2, 3+ left
           x0.85) — hardSets7d below stays an honest set count, and a
           session with no chips tapped is the Wave 1 model exactly. */
        var hard = doneWorkingSets(e.sets).length;
        if (!hard) return;
        var bucket = setsByPart[part] || (setsByPart[part] = { sets: 0, weighted: 0 });
        bucket.sets += hard;
        bucket.weighted += hard * effortMultiplier(rirOf(e));
      });
      Object.keys(setsByPart).forEach(function (part) {
        var hard = setsByPart[part].sets;
        var impact = 85 * (1 - Math.exp(-setsByPart[part].weighted / 4));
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
        var weight = ageH < 0 ? 0 : clamp(1 - ageH / 48, 0, 1); // v63: a future override is a clock error, not eternal truth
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
    'low': 'Probably under-dosed',
    'minimum': 'Most growth per set',
    'growth': 'Productive range',
    'high': 'Diminishing returns — watch recovery',
    'very-high': 'Diminishing returns'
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
          g.sets++; g.directSets = (g.directSets || 0) + 1;
          if (w > 0 && e.id !== 'plank' && e.id !== 'side-plank' &&
              ASSISTED_IDS.indexOf(e.id) < 0) g.tonnageLb += w * r;
          else if (!(w > 0)) g.bodyweightReps += r;
        });
        /* v63 fractional sets (Pelland et al., Sports Medicine: counting
           indirect work as half a set fit the data best). Compounds only,
           by movement pattern; isolation stays direct. Displayed sets are
           fractional, directSets keeps the raw count. */
        if (isObj(swapInfo[e.id]) && swapInfo[e.id].type === 'compound') {
          var INDIRECT = { chest: ['triceps', 'shoulders'], back: ['biceps'],
            shoulders: ['triceps'], quads: ['glutes'], hamstrings: ['glutes', 'back'],
            glutes: ['hamstrings'] };
          (INDIRECT[gk] || []).forEach(function (ik) {
            var ig = groups[ik] || (groups[ik] =
              { key: ik, parts: [], sets: 0, tonnageLb: 0, bodyweightReps: 0, directSets: 0 });
            ig.sets += sets.length * 0.5;
          });
        }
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
  /* Swap reasons read as one plain list, no dot separators: "Same
     muscle, compound, machine — no rack needed, and you did ...".
     No closing period — callers embed this in their own sentence. */
  function reasonList(parts) {
    if (parts.length < 3) return parts.join(' and ');
    return parts.slice(0, -1).join(', ') + ', and ' + parts[parts.length - 1];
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
            repsOf(c.lastSet) + (lastDate ? ' on ' + displayDate(lastDate) : ''));
        } else if (hasHistory) {
          parts.push('you’ve done it before');
        }
        return {
          id: c.id, name: c.name || null, meta: meta, score: score,
          recommended: false, why: reasonList(parts), reasonParts: parts,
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
    /* Main (gating) sets: a drop set in the array is 20 seconds of
       work with no rest of its own, not another full set-plus-rest. */
    if (Array.isArray(item.sets)) return gatingSets(item.sets).length;
    return clamp(Math.round(num(item.sets) || 0), 0, 30);
  }
  function itemDropCount(item) {
    if (Array.isArray(item.sets))
      return item.sets.filter(function (st) { return setType(st) === 'drop'; }).length;
    if (Array.isArray(item.dropSets)) return clamp(item.dropSets.length, 0, 30);
    var n = item.dropSetCount != null ? num(item.dropSetCount) : num(item.dropSets);
    return clamp(Math.round(n || 0), 0, 30);
  }
  function supersetIdOf(item) {
    var v = item.supersetId != null ? item.supersetId
      : item.supersetGroup != null ? item.supersetGroup : item.pairId;
    return v == null || v === '' || v === false ? null : String(v);
  }
  function itemWorkSec(item, swapInfo) {
    return itemMeta(item, swapInfo).type === 'compound' ? 40 : 30;
  }
  function itemRestSec(item) {
    var r = num(item.restSec);
    return r == null ? 90 : clamp(r, 0, 1800);
  }
  function itemSeconds(item, swapInfo) {
    var sets = itemSetCount(item), drops = itemDropCount(item);
    if (!sets && !drops) return 0;
    /* Transition + every set's work and prescribed rest, drops at
       20 s with no rest of their own. */
    return 90 + sets * (itemWorkSec(item, swapInfo) + itemRestSec(item)) + drops * 20;
  }
  /* Wave 2 supersets. Items sharing a supersetId are one station:
     one 90 s transition instead of one each, the work of every set,
     15 s to switch moves inside each round, and ONE shared rest per
     round — the longest rest anyone in the group prescribed (60 s if
     the template zeroed them all, because nobody supersets with no
     rest at all). Rounds = the most sets in the group, so a 3+2 group
     still rests three times. Unpaired items are the Wave 1 model. */
  function secondsForItems(items, swapInfo) {
    var list = arr(items).filter(isObj);
    var groups = {};
    list.forEach(function (it) {
      var g = supersetIdOf(it);
      if (g != null) (groups[g] = groups[g] || []).push(it);
    });
    var done = {}, total = 0;
    list.forEach(function (it) {
      var g = supersetIdOf(it);
      if (g == null || !groups[g] || groups[g].length < 2) {
        total += itemSeconds(it, swapInfo); return;
      }
      if (done[g]) return;
      done[g] = true;
      var members = groups[g].filter(function (m) {
        return itemSetCount(m) > 0 || itemDropCount(m) > 0;
      });
      if (!members.length) return;
      if (members.length < 2) { total += itemSeconds(members[0], swapInfo); return; }
      var rounds = Math.max.apply(null, members.map(itemSetCount));
      var work = members.reduce(function (a, m) {
        return a + itemSetCount(m) * itemWorkSec(m, swapInfo) + itemDropCount(m) * 20;
      }, 0);
      var sharedRest = Math.max.apply(null, members.map(itemRestSec));
      if (!(sharedRest > 0)) sharedRest = 60;
      total += 90 + work + rounds * ((members.length - 1) * 15 + sharedRest);
    });
    return total;
  }
  function estimateDuration(items, opts) {
    opts = isObj(opts) ? opts : {};
    var swapInfo = isObj(opts.swapInfo) ? opts.swapInfo : {};
    var pace = clamp(num(opts.paceFactor) == null ? 1 : num(opts.paceFactor), 0.5, 2);
    var lifting = secondsForItems(items, swapInfo);
    var warmups = clamp(Math.round(num(opts.warmupCount) || 0), 0, 60);
    arr(items).filter(isObj).forEach(function (it) {
      if (Array.isArray(it.warmupSets)) warmups += it.warmupSets.length;
      else if (num(it.warmupCount) > 0) warmups += Math.round(num(it.warmupCount));
    });
    var warmupSec = warmups * (30 + 60);
    var absSec = secondsForItems(opts.absItems, swapInfo);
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
      /* v63: pace never scales cardio, so cardio leaves both sides of
         the ratio — a long bike ride no longer makes you a slow lifter. */
      var cardio = isObj(est) && isObj(est.breakdown) ? (num(est.breakdown.cardioMin) || 0)
        : (num(s.cardioMin) || 0);
      actual -= cardio; estMin -= cardio;
      if (!(estMin > 0) || actual < 10) return;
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
      copy.sets = itemSetCount(it); copy.dropSetCount = itemDropCount(it); return copy;
    });
    var abs = arr(opts.absItems).filter(isObj).map(function (it) {
      var copy = {}; Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
      copy.sets = itemSetCount(it); copy.dropSetCount = itemDropCount(it); return copy;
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
        label: 'Skip ' + (dropped.name || dropped.id) + ' from abs'
      });
    }
    /* 3. Cardio minutes, only as many as it takes. */
    if (cardio > 0 && estimate() > budget) {
      var cut = Math.min(cardio, Math.ceil(estimate() - budget));
      cardio -= cut;
      trims.push({ type: 'cardio', minutesRemoved: cut, savingMin: cut,
                   label: 'Cut cardio by ' + cut + ' minute' + (cut === 1 ? '' : 's') });
    }
    var after = estimate();
    return {
      needed: true, budgetMin: budget, estimateMin: start,
      estimatedAfterMin: after, stillOverMin: Math.max(0, after - budget),
      trims: trims, items: work, absItems: abs, cardioMin: cardio
    };
  }

  /* ---------- plateau / regression (spec 4.2, heuristic) ----------
     Silence is the default. A lifter three weeks into a program, a
     move done five times, a bodyweight move with no headline e1RM and
     a stretch where half the sessions were skipped all get
     'insufficient', never a diagnosis. What can be flagged: the
     smallest recent suffix holding >=6 headline-e1RM exposures over
     >=28 days, judged by the median of its first three against the
     median of its last three (one great or awful day moves neither),
     with no new e1RM best in those last three. Within +/-1.5% is a
     possible plateau, down 3% or more is regression, in between is a
     quiet 'watch' the UI need not show. Deload, TM and pain-eased
     exposures, warm-ups and drops never enter; logged reps only, so
     optional effort chips cannot bend the line. Suggestions are a
     menu, never an edit. */
  function adherencePctOf(opts) {
    if (opts.adherencePct != null && num(opts.adherencePct) != null)
      return clamp(num(opts.adherencePct), 0, 100);
    if (opts.adherence != null && num(opts.adherence) != null) {
      var a = num(opts.adherence);
      return clamp(a <= 1 ? a * 100 : a, 0, 100);
    }
    return null;
  }
  /* Silence is a feature. The gates -- enough headline exposures, over
     enough weeks, median-smoothed ends, low adherence means no verdict
     -- exist because a flat line is usually missed sessions, a ramp
     logged oddly, or two bad weeks, and telling someone they have
     plateaued on that evidence is worse than saying nothing. Deload,
     training-max and pain-eased work never enter the series. Results
     carry their evidence and autoApply:false; the UI suggests, the
     user decides. Loosening a gate needs backtest histories, not vibes. */
  function plateauFor(sessions, exerciseId, opts) {
    opts = isObj(opts) ? opts : {};
    var unit = unitOf(opts.unit);
    var todayKey = dateKey(opts.today) || dateKey(Date.now());
    var adherence = adherencePctOf(opts);
    var out = {
      exerciseId: exerciseId || null, status: 'insufficient', flagged: false,
      exposures: 0, totalExposures: 0, spanDays: null, changePct: null,
      smoothedStartLb: null, smoothedEndLb: null, bestE1rmLb: null,
      lastE1rmLb: null, noNewBest: null, adherencePct: adherence,
      windowStart: null, windowEnd: null, series: [], suggestions: [],
      reason: 'Not enough data yet — a plateau call needs at least six comparable sessions over four weeks.',
      autoApply: false
    };
    if (!exerciseId) return out;
    /* v94: an assisted lift's strength line is its effective load;
       without a bodyweight there is no line to judge. */
    var pAssisted = ASSISTED_IDS.indexOf(exerciseId) >= 0;
    var pBw = pAssisted ? assistedBw(opts) : null;
    var exps = exposuresFor(sessions, exerciseId, { skipExempt: true,
      equip: opts.equip, equipDefault: opts.equipDefault })
      .filter(function (h) { return h.date <= todayKey; });
    var valid = [];
    exps.forEach(function (ex) {
      var best = null, heavy = null;
      (ex.gatingSets || []).forEach(function (st) {
        var load = pAssisted
          ? (pBw != null && st.weightLb != null ? pBw - st.weightLb : null)
          : st.weightLb;
        if (load != null && load > 0) {
          if (heavy == null || load > heavy) heavy = load;
          if (e1rmValid(load, st.reps)) {
            var e = e1rm(load, st.reps);
            if (best == null || e > best) best = e;
          }
        }
      });
      if (best != null) valid.push({ date: ex.date, e1rmLb: best, heaviestLb: heavy,
                                    sets: (ex.gatingSets || []).length, rir: ex.rir });
    });
    out.totalExposures = valid.length;
    out.series = valid;
    if (valid.length) {
      out.bestE1rmLb = Math.max.apply(null, valid.map(function (v) { return v.e1rmLb; }));
      out.lastE1rmLb = valid[valid.length - 1].e1rmLb;
    }
    if (exerciseId === 'plank' || exerciseId === 'side-plank') {
      out.reason = 'Timed holds are judged in seconds, not estimated 1-rep maxes.';
      return out;
    }
    if (pAssisted && pBw == null) {
      out.reason = 'This move is scored on the help taken, and with no body weight on file there is no strength line to judge it against.';
      return out;
    }
    if (valid.length < 6) return out;
    /* v63 recency gate: a lift last trained over five weeks ago is not
       plateauing today, it is simply not being trained (research: flag
       only comparable recent exposures; two flat sessions is noise). */
    if (daysBetween(valid[valid.length - 1].date, todayKey) > 35) {
      out.reason = 'This lift has not been trained in over five weeks, so there is no current plateau to call. The comeback suggestion will size the return.';
      return out;
    }
    /* Smallest recent suffix that qualifies, so a lift that grew for
       months and then stopped is judged on the stopping, and a
       twice-a-week move still has to show four real weeks. */
    var start = valid.length - 6;
    while (start > 0 && daysBetween(valid[start].date, valid[valid.length - 1].date) < 28) start--;
    var win = valid.slice(start);
    var span = daysBetween(win[0].date, win[win.length - 1].date);
    out.exposures = win.length; out.spanDays = span;
    out.windowStart = win[0].date; out.windowEnd = win[win.length - 1].date;
    if (span == null || span < 28) return out;
    if (adherence != null && adherence < 80) {
      out.reason = 'Too many missed sessions in this stretch to call it a plateau — consistency first, then we will know.';
      return out;
    }
    var startMed = medianOf(win.slice(0, 3).map(function (v) { return v.e1rmLb; }));
    var endMed = medianOf(win.slice(-3).map(function (v) { return v.e1rmLb; }));
    var bestBeforeRecent = Math.max.apply(null,
      valid.slice(0, valid.length - 3).map(function (v) { return v.e1rmLb; }));
    var recentBest = Math.max.apply(null, win.slice(-3).map(function (v) { return v.e1rmLb; }));
    out.smoothedStartLb = startMed; out.smoothedEndLb = endMed;
    out.changePct = startMed > 0 ? (endMed - startMed) / startMed * 100 : null;
    out.noNewBest = recentBest <= bestBeforeRecent + 1e-9;
    var change = out.changePct;
    var weeks = Math.max(4, Math.round(span / 7));
    if (change <= -3 && out.noNewBest) out.status = 'regressing';
    else if (Math.abs(change) <= 1.5 && out.noNewBest) out.status = 'plateau';
    else if (change > 1.5 || !out.noNewBest) out.status = 'progressing';
    else out.status = 'watch'; // down a little, not enough to name
    out.flagged = out.status === 'plateau' || out.status === 'regressing';
    if (out.status === 'plateau')
      out.reason = 'Estimated strength has sat within ' +
        trimNum(Math.abs(change)) + '% for about ' + weeks + ' weeks with no new best — a possible plateau, not a verdict. Pick one change, not all of them.';
    else if (out.status === 'regressing')
      out.reason = 'Estimated strength is down about ' + trimNum(Math.abs(change)) +
        '% over about ' + weeks + ' weeks. That is usually fatigue or life, not lost muscle — an easier week or a small reset beats grinding.';
    else if (out.status === 'progressing')
      out.reason = 'Still moving — no plateau here.';
    else
      out.reason = 'Slightly down, well inside normal week-to-week noise — nothing to change yet.';
    if (out.flagged) {
      var lastHeavy = win[win.length - 1].heaviestLb;
      var incD = incrementDisplay(isObj(opts.meta) ? opts.meta : {}, lastHeavy, unit,
                                   isObj(opts.settings) ? opts.settings : {}, exerciseId);
      var loadableD = Math.min(incD, unit === 'kg' ? 2.5 : 5);
      /* Nearest loadable step, not down: 135 x 0.925 rounded down a
         5 lb grid is 120, an 11% cut wearing a 7.5% label. */
      var resetLb = lastHeavy > 0
        ? Math.max(0, roundToIncrement(lastHeavy * 0.925, loadableD, unit, 'nearest')) : null;
      out.suggestions = [
        { type: 'reset-load', label: 'Reset and rebuild',
          weightLb: resetLb, loadMultiplier: 0.925,
          reason: resetLb ? 'Drop to ' + formatWeight(resetLb, unit) +
            ' (about 7.5% lighter), own every rep, and climb back past it.'
            : 'Drop about 7.5% and rebuild with clean reps.' },
        { type: 'add-set', label: 'Add a set', setsAdded: 1,
          reason: 'One more working set, if the session still fits your time budget.' },
        { type: 'swap-variation', label: 'Swap the variation',
          reason: 'Same muscle, fresh movement for a block — the ranked swap list has the closest matches.' },
        { type: 'widen-range', label: 'Widen the rep range',
          reason: 'Two more reps at the top of the range gives progression somewhere to go.' }
      ];
      if (out.status === 'regressing')
        out.suggestions.unshift({ type: 'deload', label: 'Take an easier week',
          reason: 'About 60% of the sets at about 95% of the load, stopping well short of failure.' });
    }
    return out;
  }
  function plateauScan(sessions, idsOrSwapInfo, opts) {
    opts = isObj(opts) ? opts : {};
    var present = {};
    sortedSessions(sessions).forEach(function (s) {
      arr(s.exercises).filter(isObj).forEach(function (e) { if (e.id) present[e.id] = true; });
    });
    var ids;
    if (Array.isArray(idsOrSwapInfo)) ids = idsOrSwapInfo.filter(Boolean);
    else if (isObj(idsOrSwapInfo))
      ids = Object.keys(present).filter(function (id) { return isObj(idsOrSwapInfo[id]); });
    else ids = Object.keys(present);
    var byExercise = isObj(opts.adherenceByExercise) ? opts.adherenceByExercise : {};
    var results = ids.map(function (id) {
      var o = {}; Object.keys(opts).forEach(function (k) { o[k] = opts[k]; });
      if (byExercise[id] != null) o.adherencePct = byExercise[id];
      if (isObj(idsOrSwapInfo) && isObj(idsOrSwapInfo[id])) o.meta = idsOrSwapInfo[id];
      /* v127: a picker exercise is plateau-judged on the implement in
         effect for it (opts.equipById, resolved by the UI from the
         draft pick or the last-used implement); the suggestion maths
         then reads that implement's increments too. */
      var eb = isObj(opts.equipById) ? opts.equipById[id] : null;
      if (isObj(eb)) {
        o.equip = eb.equip; o.equipDefault = eb.equipDefault;
        if (eb.equip != null && isObj(o.meta))
          o.meta = Object.assign({}, o.meta, { equipKey: eb.equip });
      }
      return plateauFor(sessions, id, o);
    });
    if (opts.onlyFlagged) results = results.filter(function (r) { return r.flagged; });
    var rank = { regressing: 0, plateau: 1, watch: 2, progressing: 3, insufficient: 4 };
    return results.sort(function (a, b) {
      return (rank[a.status] - rank[b.status]) ||
        String(a.exerciseId).localeCompare(String(b.exerciseId));
    });
  }

  /* ---------- reactive deload (spec 4.2, heuristic) ----------
     Scheduled deloads stay primary; this only notices when several
     independent things point the same way at once, and it needs at
     least two. Health-shaped facts (rough check-ins, short nights,
     joint flags) arrive as plain counts in `context` from the UI —
     this engine never reads health data, and with no context at all
     it can still see regression, missed ranges, recovery and time
     since a deload. Evidence does not show deloads boost growth;
     they manage fatigue and joints, and the copy says so. */
  function countOf(v) {
    if (Array.isArray(v)) return v.length;
    if (v === true) return 1;
    if (v == null || v === false) return 0;
    var n = num(v); return n == null ? 0 : Math.max(0, Math.round(n));
  }
  function isDeloadSession(s) { return !!(s && (s.programDeload || s.deload)); }
  function consecutiveBelowRange(sessions, todayKey) {
    /* A session counts as below range when at least half its
       prescribed, comparable moves never reached the bottom of their
       range (gating sets; drops and warm-ups cannot rescue or sink
       it). Sessions with nothing comparable are skipped, deloads
       break the run — lighter on purpose is not a symptom. */
    var run = 0;
    var list = sortedSessions(sessions).filter(function (s) {
      var k = dateKey(s.date); return k && k <= todayKey;
    });
    for (var i = list.length - 1; i >= 0; i--) {
      var s = list[i];
      if (isDeloadSession(s)) break;
      var tpl = {};
      arr(s.dayExercises).concat(arr(s.absExercises)).filter(isObj)
        .forEach(function (t) { if (t.id) tpl[t.id] = t; });
      var evaluated = 0, below = 0;
      arr(s.exercises).filter(isObj).forEach(function (e) {
        var t = tpl[e.id];
        if (!t || t.tm || !(num(t.low) > 0)) return;
        var gating = doneGatingSets(e.sets);
        if (!gating.length) return;
        evaluated++;
        var best = Math.max.apply(null, gating.map(function (st) { return repsOf(st); }));
        if (best < num(t.low)) below++;
      });
      if (!evaluated) continue;
      if (below >= 1 && below / evaluated >= 0.5) run++;
      else break;
    }
    return run;
  }
  function risingExertionOf(sessions, todayKey) {
    /* Effort chips in session order: the last four ratings averaging
       near nothing-left, a full point harder than the four before.
       Fewer than eight ratings is no trend at all. */
    var rirs = [];
    sortedSessions(sessions).forEach(function (s) {
      var k = dateKey(s.date);
      if (!k || k > todayKey || isDeloadSession(s)) return;
      if (daysBetween(k, todayKey) > 56) return; // v63: effort trend is this block, not all of history
      arr(s.exercises).filter(isObj).forEach(function (e) {
        if (!doneGatingSets(e.sets).length) return;
        var r = rirOf(e); if (r != null) rirs.push(r);
      });
    });
    if (rirs.length < 8) return false;
    function avg(list) { return list.reduce(function (a, b) { return a + b; }, 0) / list.length; }
    var recent = avg(rirs.slice(-4)), prior = avg(rirs.slice(-8, -4));
    return recent <= 0.75 && prior - recent >= 1;
  }
  var DELOAD_PARAMS = {
    days: [4, 7], setMultiplier: 0.6, setMultiplierRange: [0.5, 0.7],
    loadMultiplier: 0.95, loadMultiplierRange: [0.9, 1],
    targetRir: [3, 5], freezeProgression: true
  };
  function deloadParams() {
    var o = {}; Object.keys(DELOAD_PARAMS).forEach(function (k) {
      o[k] = Array.isArray(DELOAD_PARAMS[k]) ? DELOAD_PARAMS[k].slice() : DELOAD_PARAMS[k];
    });
    return o;
  }
  function deloadPreview(items, opts) {
    opts = isObj(opts) ? opts : {};
    var unit = unitOf(opts.unit);
    var params = deloadParams();
    if (opts.setMultiplier != null && num(opts.setMultiplier) != null)
      params.setMultiplier = clamp(num(opts.setMultiplier), 0.5, 0.7);
    if (opts.loadMultiplier != null && num(opts.loadMultiplier) != null)
      params.loadMultiplier = clamp(num(opts.loadMultiplier), 0.9, 1);
    var loadableD = unit === 'kg' ? 2.5 : 5;
    function ease(w) {
      return w != null && num(w) > 0 && num(w) <= 2000
        ? Math.max(0, roundToIncrement(num(w) * params.loadMultiplier, loadableD, unit, 'down'))
        : (w == null ? null : w);
    }
    var copies = arr(items).filter(isObj).map(function (it) {
      var copy = {}; Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
      var n = itemSetCount(it);
      copy.sets = n ? clamp(Math.round(n * params.setMultiplier), 1, n) : 0;
      copy.dropSetCount = 0; // an easier week has no drop sets in it
      if (it.weightLb != null) copy.weightLb = ease(it.weightLb);
      if (Array.isArray(it.weightsLb)) copy.weightsLb = it.weightsLb.map(ease);
      copy.deload = true;
      return copy;
    });
    return {
      items: copies, params: params, autoApply: false,
      reason: 'Four to seven days at about 60% of the sets and 95% of the load, stopping 3 to 5 reps short. Progression stays frozen, so an easier week never drags your numbers down.'
    };
  }
  function assessDeload(input) {
    input = isObj(input) ? input : {};
    var ctx = isObj(input.context) ? input.context : {};
    var sessions = arr(input.sessions);
    var todayKey = dateKey(input.today) || dateKey(Date.now());
    var swapInfo = isObj(input.swapInfo) ? input.swapInfo : null;

    /* 1. Major lifts regressing — explicit, from plateau results the
          UI already computed, or derived (compounds when metadata is
          available, otherwise the big barbell patterns). */
    var regressing = null;
    if (ctx.regressingLifts != null) regressing = countOf(ctx.regressingLifts);
    else if (ctx.regressingCount != null) regressing = countOf(ctx.regressingCount);
    else if (Array.isArray(input.plateauResults))
      regressing = input.plateauResults.filter(function (r) {
        return isObj(r) && r.status === 'regressing';
      }).length;
    else if (sessions.length) {
      var majorIds = Array.isArray(input.majorLiftIds) && input.majorLiftIds.length
        ? input.majorLiftIds
        : swapInfo
          ? Object.keys(swapInfo).filter(function (id) {
              return isObj(swapInfo[id]) && swapInfo[id].type === 'compound' &&
                sessions.some(function (s) {
                  return arr(s.exercises).some(function (e) { return isObj(e) && e.id === id; });
                });
            })
          : BIG_LIFT_IDS.concat(['barbell-bench-press', 'barbell-row', 'overhead-press']);
      regressing = plateauScan(sessions, majorIds,
        { today: todayKey, adherencePct: ctx.adherencePct, unit: input.unit })
        .filter(function (r) { return r.status === 'regressing'; }).length;
    } else regressing = 0;

    var belowRun = ctx.consecutiveBelowRangeSessions != null
      ? countOf(ctx.consecutiveBelowRangeSessions)
      : ctx.belowRangeSessions != null ? countOf(ctx.belowRangeSessions)
      : consecutiveBelowRange(sessions, todayKey);

    var cooked = ctx.cookedMuscles != null ? countOf(ctx.cookedMuscles) : null;
    if (cooked == null && isObj(input.recovery))
      cooked = Object.keys(input.recovery).filter(function (k) {
        return isObj(input.recovery[k]) && input.recovery[k].band === 'cooked';
      }).length;
    if (cooked == null && swapInfo && sessions.length) {
      var rec = recoveryByMuscle(sessions, swapInfo,
        input.now != null ? input.now : todayKey);
      cooked = Object.keys(rec).filter(function (k) { return rec[k].band === 'cooked'; }).length;
    }
    if (cooked == null) cooked = 0;
    var rough = countOf(ctx.roughCheckins != null ? ctx.roughCheckins : ctx.rough);
    var shortNights = countOf(ctx.shortSleepNights != null ? ctx.shortSleepNights : ctx.shortSleep);
    var lowEnergy = ctx.lowEnergy === true ? 2
      : countOf(ctx.lowEnergySessions != null ? ctx.lowEnergySessions : ctx.lowEnergy);
    var lowReadiness = rough >= 2 || shortNights >= 2 || lowEnergy >= 2 ||
      (rough >= 1 && shortNights >= 1);

    var joints = Math.max(countOf(ctx.jointFlags), countOf(ctx.jointFlagSessions),
                          countOf(ctx.painFlags));

    var weeks = ctx.weeksSinceDeload != null && num(ctx.weeksSinceDeload) != null
      ? num(ctx.weeksSinceDeload) : null;
    if (weeks == null && sessions.length) {
      var dated = sortedSessions(sessions).filter(function (s) {
        var k = dateKey(s.date); return k && k <= todayKey;
      });
      var lastDeload = null;
      dated.forEach(function (s) { if (isDeloadSession(s)) lastDeload = dateKey(s.date); });
      var from = lastDeload || (dated.length ? dateKey(dated[0].date) : null);
      /* v63: a break of two weeks or more starts a new block — "weeks since
         a deload" must not reach back across a layoff to the first session
         ever logged. */
      for (var gi = 1; gi < dated.length; gi++) {
        if (daysBetween(dateKey(dated[gi - 1].date), dateKey(dated[gi].date)) >= 14 &&
            (!from || dateKey(dated[gi].date) > from)) from = dateKey(dated[gi].date);
      }
      weeks = from ? Math.max(0, (daysBetween(from, todayKey) || 0) / 7) : 0;
    }
    if (weeks == null) weeks = 0;
    var rising = ctx.risingExertion != null ? !!ctx.risingExertion
      : risingExertionOf(sessions, todayKey);

    var signals = [
      { id: 'major-lifts-regressing', present: regressing >= 2,
        label: 'Major lifts going backwards',
        detail: regressing + ' major lift' + (regressing === 1 ? '' : 's') + ' regressing' },
      { id: 'consecutive-below-range', present: belowRun >= 2,
        label: 'Sessions missing the range',
        detail: belowRun + ' session' + (belowRun === 1 ? '' : 's') + ' in a row below range' },
      { id: 'cooked-and-flat', present: cooked >= 2 && lowReadiness,
        label: 'Still cooked, and feeling it',
        detail: cooked + ' muscles cooked' + (lowReadiness ? ', with rough or short-sleep days alongside' : '') },
      { id: 'joint-flags', present: joints >= 2,
        label: 'Joints complaining',
        detail: joints + ' cranky-joint flag' + (joints === 1 ? '' : 's') },
      { id: 'long-block-rising-exertion', present: weeks >= 6 && rising,
        label: 'A long block, getting harder',
        detail: trimNum(Math.round(weeks * 10) / 10) + ' weeks since a deload' +
          (rising ? ', effort trending up' : '') }
    ];
    /* v63 recency gate: fatigue signals from a block that ended weeks ago
       cannot suggest a deload today. Context-only calls (no sessions) keep
       the caller's word. */
    if (sessions.length) {
      var keys = sessions.map(function (s) { return dateKey(s && s.date); })
        .filter(function (k) { return k && k <= todayKey; }).sort();
      if (!keys.length || daysBetween(keys[keys.length - 1], todayKey) > 21)
        signals.forEach(function (s) { s.present = false; });
    }
    var present = signals.filter(function (s) { return s.present; });
    var suggested = present.length >= 2;
    return {
      suggested: suggested,
      status: suggested ? 'deload-suggested' : present.length === 1 ? 'watch' : 'none',
      signals: signals, signalCount: present.length,
      weeksSinceDeload: weeks, autoApply: false,
      preview: suggested ? deloadParams() : null,
      reason: suggested
        ? present.map(function (s) { return s.label.toLowerCase(); }).join(' and ') +
          ' — that is fatigue talking. An easier 4 to 7 days (about 60% of the sets, 95% of the load, well short of failure) usually gives it back. Your call, nothing changes unless you tap it.'
        : present.length === 1
          ? 'One fatigue signal (' + present[0].label.toLowerCase() +
            ') is not a pattern yet — train as planned and we will keep an eye on it.'
          : 'No converging fatigue signals — no deload needed on this evidence.'
    };
  }

  /* ---------- adaptive rest (spec 4.5, heuristic) ----------
     A suggestion beside the timer, never a new prescription: a rest
     the lifter picked themselves always wins, and a program's rest is
     the base whenever there is one. The one performance pattern worth
     acting on is reps falling more than 20% set to set at the SAME
     load, twice in the last two exposures — that is rest, not effort.
     Ramps cannot trigger it (the load changes), drops are excluded. */
  function suggestRest(input) {
    input = isObj(input) ? input : {};
    var item = isObj(input.item) ? input.item : {};
    var meta = isObj(input.meta) ? input.meta : {};
    var id = input.exerciseId || item.id || null;
    var compound = meta.type === 'compound';
    var strength = compound && (input.goal === 'strength' ||
      (num(item.low) != null && num(item.low) > 0 && num(item.low) <= 5));
    var prescribed = input.prescribedRestSec != null && num(input.prescribedRestSec) != null
      ? clamp(num(input.prescribedRestSec), 0, 1800)
      : item.restSec != null && num(item.restSec) != null
        ? clamp(num(item.restSec), 0, 1800) : null;
    var fallback = strength ? 180 : compound ? 120 : 75;
    var base = prescribed != null && prescribed > 0 ? prescribed : fallback;
    function answer(restSec, kind, reason, adjustments, dropEvents) {
      return {
        restSec: Math.round(restSec), baseRestSec: Math.round(base),
        prescribedRestSec: prescribed, changed: Math.round(restSec) !== Math.round(base),
        kind: kind, reason: reason, adjustments: adjustments || [],
        dropEvents: dropEvents || 0, autoApply: false
      };
    }
    if (input.overrideRestSec != null && num(input.overrideRestSec) != null)
      return answer(clamp(num(input.overrideRestSec), 0, 1800), 'override',
        'Your rest, your call — the coach leaves this one alone.');
    if (input.userOverride)
      return answer(base, 'override', 'Your rest, your call — the coach leaves this one alone.');
    if (prescribed === 0 && supersetIdOf(item) != null)
      return answer(0, 'superset',
        'No rest inside the superset — the shared rest comes after the round.');

    var history = Array.isArray(input.history) ? input.history.filter(isObj)
      : id ? exposuresFor(input.sessions, id, { skipExempt: true }) : [];
    var todayKey = dateKey(input.today) || dateKey(Date.now());
    history = history.filter(function (h) {
      var k = dateKey(h.date);
      return !k || (k <= todayKey && daysBetween(k, todayKey) <= 42);
    }); // v63: never future, never ancient
    var recent = history.slice(-2);
    var dropEvents = 0, dropSessions = 0;
    recent.forEach(function (h) {
      var gating = (Array.isArray(h.gatingSets) && h.gatingSets.length ? h.gatingSets : arr(h.sets))
        .filter(function (st) {
          var t = setType(st);
          return (t === 'working' || t === 'failure') && repsOf(st) != null && st.done !== false;
        });
      var fell = false;
      for (var i = 1; i < gating.length; i++) {
        var a = gating[i - 1], b = gating[i];
        var wa = weightOf(a) || 0, wb = weightOf(b) || 0;
        var sameLoad = wa === 0 && wb === 0 ||
          (wa > 0 && Math.abs(wb - wa) <= wa * 0.01);
        if (sameLoad && repsOf(b) < repsOf(a) * 0.8) { dropEvents++; fell = true; }
      }
      if (fell) dropSessions++;
    });
    var rir = input.rir != null ? cleanRir(input.rir)
      : recent.length ? rirOf(recent[recent.length - 1]) : null;

    var adjustments = [], delta = 0;
    if (dropSessions >= 2) { // v63: twice in two sessions, not two sets in one
      delta += 30;
      adjustments.push({ type: 'rep-fall-off', seconds: 30,
        reason: 'Reps fell more than 20% at the same load ' + dropEvents + ' times recently.' });
    }
    if (rir === 0) {
      delta += 30;
      adjustments.push({ type: 'nothing-left', seconds: 30,
        reason: 'Last time had nothing left in it.' });
    } else if (rir === 3.5 && dropEvents === 0 && delta === 0) {
      delta -= 15;
      adjustments.push({ type: 'plenty-left', seconds: -15,
        reason: '3+ left and no fall-off — you can keep it moving.' });
    }
    delta = clamp(delta, -15, 60);
    /* Floors and ceilings bound the SUGGESTION, never rewrite a
       program: a prescribed rest outside them can be nudged toward
       them, not clamped into them. */
    var floorSec = strength ? 120 : compound ? 90 : 45;
    var ceilingSec = strength ? 300 : compound ? 240 : 150;
    var rest = base + delta;
    if (delta > 0) rest = Math.min(rest, Math.max(base, ceilingSec));
    if (delta < 0) rest = Math.max(rest, Math.min(base, floorSec));
    rest = Math.round(rest / 15) * 15;
    if (!adjustments.length || rest === base)
      return answer(base, prescribed != null && prescribed > 0 ? 'prescribed' : 'default',
        prescribed != null && prescribed > 0
          ? 'The planned ' + Math.round(base) + ' seconds fits how this has been going.'
          : 'A sensible starting rest for ' + (strength ? 'heavy compound work'
              : compound ? 'a compound move' : 'isolation work') + ': ' + fallback + ' seconds.',
        adjustments, dropEvents);
    return answer(rest, delta > 0 ? 'more-rest' : 'less-rest',
      adjustments.map(function (a) { return a.reason; }).join(' ') +
      ' Try ' + rest + ' seconds instead of ' + Math.round(base) + ' — a suggestion, not a rule.',
      adjustments, dropEvents);
  }

  /* ---------- training-max lifecycle (spec 4.6) ----------
     After a cycle, from the top sets themselves: beat the decisive
     (heaviest) minimum by two or more and the max creeps up the
     classic 5 lb upper / 10 lb lower; miss any minimum and it comes
     down 5% for a rep, 10% for more; scrape through and it holds —
     a training max you barely survived is not one to raise. The
     e1RM behind the top set is reported so the number can be sanity
     checked, but it never vetoes the reps: a set stopped at the
     minimum understates strength by design. Preview only, always. */
  function proposeTrainingMax(input) {
    input = isObj(input) ? input : {};
    var unit = unitOf(input.unit);
    var meta = isObj(input.meta) ? input.meta : {};
    var id = input.exerciseId || null;
    var current = input.currentTmLb != null ? num(input.currentTmLb) : num(input.trainingMaxLb);
    var out = {
      kind: 'insufficient', exerciseId: id, currentTmLb: current,
      proposedTmLb: current, changeLb: 0, e1rmLb: null, decisive: null,
      lowerBody: null, autoApply: false,
      reason: 'Not enough to move a training max — it needs a current max and a top set with its minimum reps.'
    };
    var raw = Array.isArray(input.cycle) ? input.cycle
      : Array.isArray(input.topSets) ? input.topSets
      : isObj(input.topSet) ? [input.topSet] : [];
    var tops = raw.filter(isObj).map(function (t) {
      var minimum = t.minimumReps != null ? num(t.minimumReps)
        : t.minReps != null ? num(t.minReps)
        : t.minimum != null ? num(t.minimum) : num(input.minimumReps);
      return { weightLb: weightOf(t), reps: repsOf(t),
               minimumReps: minimum != null && minimum > 0 ? Math.round(minimum) : null,
               date: dateKey(t.date) };
    }).filter(function (t) { return t.weightLb > 0 && t.reps != null && t.minimumReps != null; });
    if (!(current > 0) || current > 2000 || !tops.length) return out;
    var lower = input.lowerBody != null ? !!input.lowerBody
      : ['quads', 'hamstrings', 'glutes', 'calves'].indexOf(meta.part) >= 0 ||
        (id != null && BIG_LIFT_IDS.indexOf(id) >= 0) ||
        /squat|deadlift|leg-press/.test(String(id || ''));
    out.lowerBody = lower;
    var decisive = tops.slice().sort(function (a, b) {
      return (b.weightLb - a.weightLb) || (b.reps - a.reps);
    })[0];
    out.decisive = decisive;
    out.e1rmLb = e1rm(decisive.weightLb, decisive.reps);
    var loadableD = unit === 'kg' ? 2.5 : 5;
    var shortfall = tops.reduce(function (a, t) {
      return a + Math.max(0, t.minimumReps - t.reps);
    }, 0);
    var missed = tops.filter(function (t) { return t.reps < t.minimumReps; });
    if (missed.length) {
      var pct = shortfall <= 1 && missed.length === 1 ? 0.05 : 0.10;
      var reduced = Math.max(0, roundToIncrement(current * (1 - pct), loadableD, unit, 'down'));
      out.kind = 'reduce'; out.proposedTmLb = reduced; out.changeLb = reduced - current;
      out.reason = 'Missed the minimum (' + missed.map(function (t) {
          return formatWeight(t.weightLb, unit) + ' × ' + t.reps + ' of ' + t.minimumReps;
        }).join(', ') + ') — training max down ' + Math.round(pct * 100) + '% to ' +
        formatWeight(reduced, unit) + ' and build back through it. Preview only.';
      return out;
    }
    if (decisive.reps >= decisive.minimumReps + 2) {
      var stepD = unit === 'kg' ? (lower ? 5 : 2.5) : (lower ? 10 : 5);
      var stepLb = unit === 'kg' ? stepD * LB_PER_KG : stepD;
      out.kind = 'increase';
      out.proposedTmLb = current + stepLb; out.changeLb = stepLb;
      out.reason = 'Top set ' + formatWeight(decisive.weightLb, unit) + ' × ' + decisive.reps +
        ' against a minimum of ' + decisive.minimumReps +
        (out.e1rmLb ? ' (estimated 1RM about ' + formatWeight(out.e1rmLb, unit) + ')' : '') +
        ' — training max up ' + formatWeight(stepLb, unit) + ' to ' +
        formatWeight(out.proposedTmLb, unit) + '. Preview only.';
      return out;
    }
    out.kind = 'hold';
    out.reason = 'Top set ' + formatWeight(decisive.weightLb, unit) + ' × ' + decisive.reps +
      ' against a minimum of ' + decisive.minimumReps +
      ' — through, but not by enough to raise the max. Same training max, earn a clearer cycle.';
    return out;
  }

  /* ---------- settings ---------- */
  function defaultCoachSettings() {
    return {
      enabled: true, progression: true, prs: true, warmups: true,
      recovery: true, volume: true, rankedSwaps: true, duration: true,
      effort: true, insights: true, adaptiveRest: true,
      increments: {},        // {exerciseId: lb}
      noProgress: {},        // {exerciseId: true}
      hiddenSwaps: {},       // {exerciseId: true}
      barLb: 45, collarsLb: 0,
      plates: [45, 35, 25, 10, 5, 2.5],
      platesKg: [25, 20, 15, 10, 5, 2.5, 1.25],
      budgetMin: 55,
      recoveryOverrides: {}, // {part: {value, at}}
      /* v53 integration fields. Codes, dates and the user's own setup
         words only — never a health-derived reason, so no backup
         variant needs a special case for them. The insight maps are
         cleaned now (v54 surfaces them); absent decisions stay absent. */
      setupNotes: {},        // {exerciseId: '<=160 chars'}
      restSnooze: {},        // {exerciseId: 'YYYY-MM-DD' until}
      plateauSnooze: {},     // {exerciseId: {until, sig}}
      pendingResets: {}      // {exerciseId: {pct, created, baseDate}}
      /* optional, absent unless valid: deloadSnooze {until, sig},
         reactiveDeload {from, until} */
    };
  }
  function cleanCoachSettings(raw) {
    var d = defaultCoachSettings();
    if (!isObj(raw)) return d;
    ['enabled', 'progression', 'prs', 'warmups', 'recovery', 'volume',
     'rankedSwaps', 'duration', 'effort', 'insights', 'adaptiveRest'].forEach(function (k) {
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
    /* v53: ids are short slugs (the same rule index.html applies to a
       crafted backup), maps are capped, dates must be real calendar
       dates, and a note is plain capped text the UI still escapes. */
    function cleanId(k) {
      return typeof k === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(k) &&
        ['__proto__', 'constructor', 'prototype'].indexOf(k) < 0 ? k : null;
    }
    function realKey(v) {
      var k = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
      if (!k) return null;
      var p2 = k.split('-').map(Number);
      var dt = new Date(Date.UTC(p2[0], p2[1] - 1, p2[2]));
      return dt.getUTCFullYear() === p2[0] && dt.getUTCMonth() === p2[1] - 1 &&
        dt.getUTCDate() === p2[2] ? k : null;
    }
    function cappedKeys(obj) { return isObj(obj) ? Object.keys(obj).slice(0, 300) : []; }
    cappedKeys(raw.setupNotes).forEach(function (k) {
      var id = cleanId(k), v = raw.setupNotes[k];
      if (id && typeof v === 'string' && v.trim()) d.setupNotes[id] = v.slice(0, 160);
    });
    cappedKeys(raw.restSnooze).forEach(function (k) {
      var id = cleanId(k), v = realKey(raw.restSnooze[k]);
      if (id && v) d.restSnooze[id] = v;
    });
    function snooze(o) {
      if (!isObj(o)) return null;
      var until = realKey(o.until);
      if (!until) return null;
      var out = { until: until };
      var sig = realKey(o.sig); if (sig) out.sig = sig;
      return out;
    }
    cappedKeys(raw.plateauSnooze).forEach(function (k) {
      var id = cleanId(k), v = snooze(raw.plateauSnooze[k]);
      if (id && v) d.plateauSnooze[id] = v;
    });
    var ds = snooze(raw.deloadSnooze); if (ds) d.deloadSnooze = ds;
    if (isObj(raw.reactiveDeload)) {
      var from = realKey(raw.reactiveDeload.from), until2 = realKey(raw.reactiveDeload.until);
      if (from && until2 && until2 >= from) d.reactiveDeload = { from: from, until: until2 };
    }
    cappedKeys(raw.pendingResets).forEach(function (k) {
      var id = cleanId(k), o = raw.pendingResets[k];
      if (!id || !isObj(o)) return;
      var pct = num(o.pct), created = realKey(o.created), baseDate = realKey(o.baseDate);
      if (pct != null && pct > 0 && pct <= 25 && created)
        d.pendingResets[id] = baseDate
          ? { pct: pct, created: created, baseDate: baseDate }
          : { pct: pct, created: created };
    });
    return d;
  }

  var Coach = {
    VERSION: 4,
    LB_PER_KG: LB_PER_KG,
    BIG_LIFT_IDS: BIG_LIFT_IDS.slice(), ASSISTED_IDS: ASSISTED_IDS.slice(),
    toDisplay: toDisplay, fromDisplay: fromDisplay, formatWeight: formatWeight,
    e1rm: e1rm, e1rmValid: e1rmValid,
    workingSets: workingSets, doneWorkingSets: doneWorkingSets,
    SET_COUNTING: SET_COUNTING, setType: setType,
    volumeSets: volumeSets, doneVolumeSets: doneVolumeSets,
    gatingSets: gatingSets, doneGatingSets: doneGatingSets,
    cleanRir: cleanRir, rirOf: rirOf, effortLabel: effortLabel,
    effortMultiplier: effortMultiplier, effortAdjustedE1rm: effortAdjustedE1rm,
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
    plateauFor: plateauFor, plateauScan: plateauScan,
    assessDeload: assessDeload, deloadPreview: deloadPreview,
    suggestRest: suggestRest, proposeTrainingMax: proposeTrainingMax,
    defaultCoachSettings: defaultCoachSettings,
    cleanCoachSettings: cleanCoachSettings
  };

  root.Coach = Coach;
  if (typeof module !== 'undefined' && module.exports) module.exports = Coach;
})(typeof window !== 'undefined' ? window : globalThis);
