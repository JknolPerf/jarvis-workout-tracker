# Forge Workout Tracker — code guide

*Written against app version v138. This guide explains the systems, the
reasons behind them, and the traps. The code itself carries the detail:
most blocks open with a comment saying what broke once and why the code
looks the way it does. Read this first, then read the block you care about.*

## 1. What this app is

Forge is an offline-first workout tracker that runs entirely in the
browser. No framework, no build step, no bundler, no server code, no
account. A static host serves a handful of files; after the first load
the service worker has them cached and the app works with no connection
at all — which matters, because gyms have bad signal.

Everything the user logs lives on their own device: `localStorage` for
workouts, diet and health, IndexedDB for progress photos. The only
network request the app itself ever makes, beyond loading its own files,
is the opt-in barcode lookup to Open Food Facts, and that sends digits
only. Exercise video links are ordinary links the user taps.

That shape drives almost every design decision in here:

- **There is no server to validate anything**, so the app treats its own
  stored data and every imported file as untrusted input and cleans it
  on the way in (§6).
- **There is no database backup but the user's export**, so losing or
  corrupting local data is the worst possible bug. Data rules outrank
  features (§13).
- **The phone is the real test environment.** Desktop Chromium honours
  things iOS Safari ignores. A whole catalogue of those differences is
  in §12, and most of them were found by a screenshot, not a test.
- **No build step means the source is the shipped code.** Comments ship
  too, so they are kept useful and finite, and this guide exists so the
  long explanations have one home.

Security posture in one paragraph: `index.html` carries a strict
Content-Security-Policy in a `<meta>` tag (static hosting cannot set
response headers). Default deny; only the app's own scripts, its inline
style, `data:`/`blob:` images, and the one barcode endpoint may load.
`'unsafe-inline'` for script is the honest limit of an inline-script app,
so CSP is the second wall — the first is that imported data is normalised
into inert values and everything user-typed is escaped with `esc()` at
render.

## 2. File map

| File | What it is |
|---|---|
| `index.html` | The app. Head (CSP, theme-before-paint script), the whole stylesheet, then one large inline script: validation, built-in data, state and cleaners, layout, navigation, workout flow, coach UI, health, session rescue, every page renderer, diet, programs, info sheets, render, file delivery, event dispatch, sheets and gestures, updates, disclosures. |
| `coach.js` | Pure training algorithms, one global: `Coach`. No DOM, no storage, no network, no reading app globals — everything is passed in, so it runs and is tested in Node as-is. |
| `switcher.js` | Strong / Hevy CSV import plus first-run onboarding (`Switcher`). Pure parsers first, app wiring after. |
| `proof-story.js` | The Proof view: story, calendar, share cards drawn on canvas, strength standards (`ProofStory`). |
| `proof-photos.js` | Progress photos in IndexedDB and body measurements (`ProofPhotos`). |
| `photos.js` + `photos-b.js` + `photos-c.js` | Generated data, not code: the exercise photo store, split across three files at exercise boundaries (v100 amendment — the single 9.42 MB file exceeded the push transport's request-body limit, so the store ships in transport-sized parts; v102's grown library no longer fits two, so a third part joined, each in the ~3.3–3.4 MB class). `photos.js` defines `PHOTOS`, `photos-b.js` defines `PHOTOS_B`, `photos-c.js` defines `PHOTOS_C`, all maps of `"<exercise-id>-<index>"` to base64 JPEG data URLs with disjoint keys; `_v71LoadPhotos()` loads every part and merges the later parts into `PHOTOS`, refusing to overwrite a part 1 key. Photos are mixed by the owner's decisions (v114–v116 — see the notes below): 105 exercises carry original photographs (the great majority from the Free Exercise DB open dataset (Unlicense), restored byte-for-byte from the v99 store in v114) and 99 exercises carry pairs created for Forge in one locked template — 87 from the v100–v113 rounds, the surgical corrections13 pairs for dead bug and incline dumbbell fly, and 10 pairs newly created in the v116 full-library pass (corrections14). The v116 pass judged every pair in the library against the owner's professional, clean, realistic standard: originals that were watermarked, framed with the lifter cut off, or showing the wrong movement now carry created pairs; five exercises whose replacement pairs did not pass within budget keep their previous pairs and stay named on the open list (see the v116 note below). No exercise is without a photo: the library stands complete — all 204 exercises carry pairs, and every exercise also carries a form-video link, censused and verified in v109 (see the v109 note below): all 204 resolve to a video of the exact exercise. One exercise is renamed in v114: "Dumbbell flye" is now "Dumbbell fly" (the name only; its id, db-flye, never changes, so saved history is untouched). The last photo to arrive is seated cable lateral raise, completed in v113 with its corrections11 pair (see the v113 note below): frame 0's cables — which the v110 final pass found terminating at the shoes, and which six generator attempts in the fix round could not route — drawn by deterministic compositing, the wrong segments erased and the correct lines drawn with a profile sampled from frame 1's own rendered cables, endpoints measured to the pulley rims, an occlusion notch at the crossing, soles darkened on both frames. Before it, the pull-up / assisted / pulldown machine was completed in v112 with its measured-peak pair (production/corrections12 — see the v112 note below): frame 0 carried byte-identical from the corrections11 fix, frame 1 remade after that fix failed the v111 round's final pass on adjudicated measurement (the chin below the bar line; v111 never shipped) and verified by measurement in its turn — the chin tip clearly above the bar's top edge, with a daylight band. Twelve of the fourteen arrived in the completion round (v110): leg press calf raise and single-leg calf raise from the escalation rounds (the heel-off-an-edge geometry that failed the v109 sweep, cracked by video-first stance work — a form video's frames as the generation's only inputs), and ten of the twelve pairs v109's final pass pulled on the identity gate, regenerated in the identity round with identity — head and feet crops — as the first check (bayesian curl, dumbbell walking lunge, incline dumbbell fly, kettlebell press, one-arm DB row, renegade row, reverse dumbbell fly, single-leg glute bridge, standing calf raise, tibialis raise). Before them: 143 pairs regenerated in the video-referenced sweep (v109 — every pair re-judged against a reputable form video's start and peak positions, the demonstrator's identity checked as its own gate on enlarged crops, the seam and anomaly checklist on every pair; 44 of the sweep's pairs stood as they were), three completed by the escalation rounds that followed the full reset (z-press, donkey calf raise and barbell standing calf raise, shipped in v109), and the library re-verified in the full-library photo reset before that (v108 — every pair re-judged against a real photo of the exercise: 132 matched as-is, 69 regenerated to an exact match). Every pair that ships passed a final pass on natural movement and proper equipment use (v105's, and each round's since for its own pairs). Split out so the page stays small and the service worker caches them on their own; since v71 they are also loaded only after the first render has painted, because they are most of the download and nothing on the first screen needs them. Never hand-edit them. |
| `service-worker.js` | Offline cache and update strategy (§11). Small on purpose. |
| `manifest.webmanifest`, icons | Install metadata. `display: standalone` is what makes the home-screen app a real app — and what makes several iOS quirks in §12 apply. |

The module files share one contract, stated at the top of each: **they
load before the inline script and touch no app global at load time.**
`state`, `esc`, `save`, `render` and friends are read inside functions,
at call time, usually behind a `typeof` guard with a safe fallback. That
is what lets the pure logic run standalone in Node, and it means a missing
or failed module degrades a feature instead of white-screening the app
(the render table falls back to the dashboard if `ProofStory` is absent,
for example).

Top-level `let`/`const` in the inline script live in the shared global
lexical environment, which is why a module can refer to bare `state` or
assign bare `modal` without anything being exported. It works, but it is
invisible coupling: renaming an inline global can break a module that
never mentions it in an import. Search all files before renaming.

### Finding your way around `index.html`

The inline script is organised in systems, roughly in dependency order,
and each opens with a banner comment (`/* ===== ... ===== */`). Grep for
`=====` and you have the table of contents. The order is not cosmetic:
cleaners and defaults must exist before stored state is read and healed,
and several helpers are function declarations rather than `const` arrows
precisely so hoisting makes them available to the boot self-heal that runs
before their block. If you move code, check what runs at load time versus
what only runs when called.

The built-in content is one big JSON literal, `APP` (default days, the
exercise library, built-in programs), with `EX` and `DAYS` as id lookups
derived from it, and `SWAP_INFO` later in the file mapping every exercise
id to `{part, body, equip, equipKey, type}`. `SWAP_INFO` is the metadata
the coach, filters, swaps and muscle map all read; an exercise missing
from it is invisible to those systems even if it renders fine.

## 3. Boot sequence

1. **Theme before paint.** A tiny script in `<head>`, before the
   stylesheet, reads just the theme preference out of stored state and
   sets `data-theme` on `<html>`. Without it, a dark-mode user gets a
   white flash on every cold start. It deliberately does not trust or
   keep anything else it parsed.
2. **Stylesheet**, then the body skeleton: `#app`, the toast, the update
   bar, and two hidden file inputs (backup import, health import).
3. **Module scripts** in order: `coach.js`, `proof-photos.js`,
   `proof-story.js`, `switcher.js`. Each only defines its global.
   `photos.js` is deliberately not here (v71): 4.65 MB of base64 used to
   block the parser and the first render on every cold load. The first
   render uses the placeholders the app already had — same fixed-size
   boxes, so nothing moves — and `_v71LoadPhotos()` fetches the file
   once that render has painted, from the same URL, so the service
   worker precache still serves it offline. Arrival patches waiting
   `data-ph` nodes in place and never re-renders: a render would drop
   the caret, close the keyboard and eat typed-but-uncommitted values
   to fill in some thumbnails. Failure leaves the placeholders (never a
   broken image, never `src=""`) and retries when the phone is back
   online.
4. **Inline script.** Validation system first (it installs a
   `MutationObserver` that enhances fields as they appear), then `APP`,
   then diet and profile are read from storage with defaults merged in,
   then every default and cleaner is defined.
5. **State is read, then healed.** The raw stored string is kept in
   `_rawBackup` before parsing. `normalizeState()` converts whatever
   shape was found — original app, intermediate version, half-migrated
   import, hand-edited JSON — into the current valid shape, and the
   healed copy is saved only if it differs. If the history itself is
   unreadable, the raw copy is set aside under a `-corrupt` key and the
   app starts clean rather than crash-looping; the user is told once per
   distinct damaged copy. We never silently delete the only copy of
   anything. Nutrition and profile go through their own normalisers.
6. The rest of the systems define themselves, event listeners attach,
   then `applyTheme(); render(); _v71SchedulePhotos();` draws the first
   screen and queues the exercise photos behind its paint.
7. **Service worker registration** (HTTPS only), then the disclosure
   layer starts observing the DOM (§10).

Two consequences worth remembering. First, **boot is a migration**: any
change to the stored shape must be handled in the normalisers, because
that is the one door old data walks through. Second, code that runs at
load time is dangerous in a way called code is not — a throw during
definition stops the whole script and the user gets a blank page. New
load-time code needs a reason and a `try`.

## 4. State and storage

### The keys

| Key | Holds |
|---|---|
| `forge-workout-tracker-v1` (`KEY`) | `state` — workouts and almost everything else |
| `forge-workout-tracker-nutrition-v1` (`NUTRITION_KEY`) | `nutrition` — targets, days of food and water, favourites, fasting, diet plan |
| `forge-workout-tracker-diet-profile-v1` (`PROFILE_KEY`) | `dietProfile` — weight, height, age, goal, activity, for target maths |
| `forge-builder-draft-v1` | An unsaved custom program, so leaving the builder loses nothing |
| `forge-health-guide-v1` (`HEALTH_GUIDE_KEY`) | Which setup-guide steps are ticked. Setup progress, not health data |
| `forge-proof-standards-v1` | Which published standards set to compare against, one word |
| `KEY + '-corrupt'`, `KEY + '-corrupt-notified'` | A damaged state copy set aside at boot, and the signature of the one the user was already told about |

Progress photos are **not** in `localStorage`: they live in IndexedDB
(`forge-proof-photos`, store `photos`). The header of `proof-photos.js`
has the full reasoning; the short version is that iOS gives
`localStorage` about 5 MB per origin as UTF-16 strings, and workout data
must never compete with photos for that quota. Image bytes are stored as
`ArrayBuffer` plus MIME type, not `Blob`, because Blob-in-IndexedDB was
broken in older WebKit.

Old keys are removed, not read, when a rule changes — the library filter
keys are the example (§10). Delete-all sweeps the app's keys and wipes the
photo database; a new key must start with `forge-` so that sweep catches it, and belongs in this table.

### The shape of `state`

`defaultState()` is the authoritative list. The important fields:
`sessions` (finished workouts), `draft` (the one in-progress workout, or
`null`), `programRun` and `programRuns` (current and past program runs),
`planSwaps`, `customPrograms`, `absPresets`, `coach` (settings),
`health`, `measurements`, plus preferences — `units`, `theme`, `sound`,
`tabBar` (the menu bar's three spots — internal name kept, it is a
backup field), `menuOrder` (the More menu ranking, v72; `[]` means the
recommended order), `pageLayout`, `hintsSeen`, `disclosures`,
`shareCardDetail`,
`lastBackupAt`. Health and measurements live inside `state` on purpose,
so backup, import, self-heal and delete-all cover them with no extra key
to forget — and so the without-health export can strip exactly known
keys (§6).

A **session** carries its date, day identity, timestamps, the template it
was performed from (`dayExercises`, `absExercises` — the prescription:
sets, rep range, rest), and one **record** per exercise (`exercises`:
`{id, sets, rir?}`). Keeping the template inside the session is what makes
history honest after programs change: the workout screen renders the
template and looks each record up by id, so the two must agree, and the
cleaner rebuilds the template from the records actually present. History
is the truth; the template just describes it.

A **set** is `{weightLb, reps, done, type?}` where `type` is absent for an
ordinary working set, or `'warmup'`, `'drop'`, `'failure'`.

### Canonical units and dates — the invariants

These are load-bearing. Break one and screens start disagreeing quietly.

- **Weights are always stored in pounds** (`weightLb`). `state.units` is
  display only. `fromLb`/`toLb` convert at the edges with one constant,
  `2.20462262`, shared by every file. Dumbbells are per dumbbell, as
  logged. Bodyweight is `0`/`null` added load. Coach increment overrides
  and plate sets follow the same rule (see the `coach.js` header).
- **Measurements are canonical centimetres**; inches are display.
- **Dates are local calendar strings**, `'YYYY-MM-DD'`, made by
  `todayLocal()`. They compare correctly as strings, so windows never
  depend on the time of day. `dateObj()` parses at **noon**
  (`T12:00:00`) so daylight-saving shifts can never move a date across
  midnight. `_isRealDate()` rejects `2026-02-31` instead of letting the
  engine roll it into March. Future-dated sessions are excluded
  everywhere numbers are shown.
- **One record per exercise per session.** Importers merge duplicates to
  keep this true.
- **IDs are short slugs.** They land in HTML attributes all over the app,
  so `_cleanId()` accepts only `[A-Za-z0-9._-]{1,80}` and refuses
  `__proto__` and friends; anything else is regenerated or dropped.

### One counting rule for sets

The single most important shared definition in the app, mirrored in
`coach.js` as `SET_COUNTING`:

- **Warm-up** sets count for nothing but warm-up time.
- **Drop** sets are real work — weekly volume, tonnage, recovery, session
  time — but they were done tired at a reduced load on purpose, so they
  never gate progression, PRs, e1RM, records, plateau or training maxes,
  and an undone drop never blocks finishing.
- **Failure** sets are ordinary main sets plus 0-RIR evidence.
- **Working** (absent type) sets count normally.

Mind the naming trap, documented where it lives: `_workingSets()` in
`index.html` is the **main/gating** view (drops out), because that is what
its many callers have always wanted, while `Coach.workingSets()` keeps its
original meaning (everything that is not a warm-up, drops in).
`_volumeSets()` / `Coach.volumeSets()` name the volume view, and
`Coach.gatingSets()` is the gating view. When you add a number to a
screen, say which view it uses, and reuse the existing helper — a second
opinion about what a set is will eventually contradict another screen.
Tonnage has one rule too (`_setVolumeLb`): external load × reps as logged;
unloaded reps are reps, not pounds; plank seconds are seconds; assisted
help is help, not load.

### View state is not data

`view`, `modal`, `expanded`, `historyDetail`, `navStack`, filter state,
timers and caches are plain variables, never persisted. A reload starts
clean at the dashboard with the draft intact. If something must survive a
reload, it belongs in `state` (cleaned, backed up) or its own key with a
reason — not in a variable someone hopes persists.

## 5. The render model

There is no virtual DOM. A page renderer is a function that returns an
HTML string; `render()` puts it in the page. Simple, fast enough at this
scale, and easy to reason about — with a few carefully defended edges.

**`shell(content)`** wraps page content in the chrome: sidebar (desktop),
top bar with the date, the menu bar (internal `tabBar`; bottom on a
phone, the sidebar itself on a bigger screen), the floating rest timer, and
`#modal-host`. Page renderers return content only and never draw chrome.

**`render()`** does more than draw, and the order matters:

1. Persist a dirty builder draft; remember scroll position; capture any
   open sheet's scroll **before** touching the DOM (detaching a node
   resets its `scrollTop`, so the pre-render capture is the truth).
2. `ensureProgramRun()` — the one place a program run may be seeded from
   pre-program history, guarded so trying a single workout never silently
   starts a 12-week program.
3. Pick the renderer from a table keyed by `view` (`dashboard`, `plan`,
   `workout`, `history`, `progress`, `guide`, `settings`, `diet`,
   `programs`, `builder`, `health`, `proof`), defaulting to the
   dashboard. Set `#app.innerHTML = shell(content)`.
4. Apply the post-render layers, each in its own `try`: `_v67Apply()`
   (page arrangement), `_v70Apply()` (info sheets), then `_v72MenuWire()`
   (More menu drag handles). A layout fault
   must never take a page down.
5. **Put the old `#modal-host` node back.** A page render never rebuilds
   an open sheet — that was a real bug class: entrance animations
   replaying and scroll resetting under the user's finger on every tap.
6. `renderModal()`, library filters if needed, scroll lock sync, restore
   scroll position.

**`renderModal()`** draws whatever `modal` describes, via
`_renderModalBody()` dispatching on `modal.type` (prefixes route to
modules: `pphoto-`/`pmeas-`, `pstory-`, and so on). Its real job is
continuity: an in-sheet tap keeps the very same sheet node with new
content moved into it, keeps scroll when it is the same sheet
(`_sheetKey()`), plays the entrance animation only on an actual open, and
moves focus into a newly opened sheet without stealing it from a field
being typed in. `_wrapSheetScroll()` gives every sheet one inner scroller
so no template has to remember.

The practical rules that fall out of this:

- **Renderers are pure-ish string builders.** They read state; they do not
  save, navigate, or fix data. (`todayNutrition()` creating today's empty
  day is the tolerated exception, and it is idempotent.)
- **Escape everything that came from a person or a file** with `esc()`.
  Template literals do not escape for you. `plainMeta()`/`escLines()`
  exist for display-cleaning structured strings from older versions —
  display only, the stored string is never rewritten, and prose the user
  typed is left exactly as written.
- **State first, instantly; animation never owns truth.** Whether a panel
  is open is a variable, flipped synchronously. An earlier version closed
  a panel in an animation callback, and a second tap left a button that
  did nothing.
- **Full re-render is the default move** after a change: mutate, `save()`,
  `render()`. Reach for surgical DOM updates only where re-render would
  hurt (typing in a field, a ticking timer, filter keystrokes), and say
  why in a comment.

### Events: one delegated click handler

Almost every tap in the app is a `data-action` attribute, handled by one
document-level listener, `handleClick(event)`. It finds the closest
`[data-action]`, then routes in a deliberate order:

1. Info sheets and help, then the first-use hint gate (a hint can
   intercept an action once, remember the pending target, and replay it).
2. Prefix routes to systems and modules: `v67-`, `pphoto-`/`pmeas-`,
   `pstory-`, `switch-`/`onboard-`, `theme-`, `diet2-`, `coach-`,
   `health-`, `heat-`, `rescue-`, then the builder.
3. The long tail of specific and prefixed actions (`nav-`, `start-`,
   `set-`, `swap-`, `food-`, …), most specific prefix first — `swap-to-`
   and `swap-back-` must be tested before `swap-`, or the general case
   swallows them.

Some actions encode an id in the string (`swap-<exercise-id>`), which is
why a few parsers match the longest known id first: exercise ids contain
hyphens, so naive splitting breaks. Newer code prefers `data-id` beside a
plain action name; do that.

Inputs are the other half: delegated `input`/`change` listeners route by
`data-` attributes, and validation (`V63_FIELDS`, `v63Validate()` and
friends) is one system with one bounds table, so messages are generated
from the same numbers that do the checking and copy cannot drift from the
check. Its rules are app-wide and worth repeating: validate on blur or
submit, never while first typing; once in error, re-check every keystroke
so it clears the instant it is fixed; **the typed value is never
destroyed, reverted or silently clamped**; the error sits inline under
the field naming the accepted range; toasts are for success and undo,
never the sole carrier of a blocking error. Hard bounds reject only the
impossible; soft bounds ask "save anyway?" once for that exact value.

Navigation follows the standard mobile pattern and is documented at
`navStack`: root destinations switch only by menu bar (internal
`tabBar`), sidebar or menu
(`rootNavigate()`, which clears the back stack); Back exists only on
pushed detail screens and goes exactly one level back. `canGoBack()` is
the single gate for both the Back button and the edge-swipe gesture, so
the swipe can never do anything the button would not. Do not invent
gestures here; this was corrected twice before it settled.

## 6. Data in, data out

### Import: never trust a file

`normalizeImport(parsed)` is the front door for backups. It detects the
format — **original** (the first version of the app: only
`{version, units, sound, sessions, draft}`, no session templates),
**intermediate**, or **current** — converts the whole file, and returns
cleaned data plus a plain-language summary for the confirm step.
**Validation finishes before anything is applied**, so a bad file can
never wipe existing data; `confirmModal()` only swaps state in after the
user confirms what was found.

`normalizeState()` does the real work, and the same function heals stored
state at boot, which is the point: one definition of "valid". Its habits,
which new fields must follow:

- Start from defaults, spread the incoming data, then **overwrite every
  known field with its cleaned version**, so cleaned always wins.
  Unknown future fields ride through within a size budget
  (`_v71UnknownBudget`, 256 KB per section, v71) — graceful, not lost,
  but never at the price of the storage quota history lives in.
- Whitelists for enums, slug checks for ids, real-date checks for date
  keys, numbers coerced and range-checked, lists capped. A crafted backup
  once could store script in food fields that render raw; now everything
  numeric is a number and every string is length-capped text.
- A damaged **finished** session rejects the file with a clear error; a
  damaged **draft** is dropped and reported, because history matters more
  than an in-progress workout. Unknown exercise ids keep their sets and
  render by name where possible (`exFor()` falls back gracefully).
- Every list is capped and every section cleaned, including the ones
  the v71 data audit caught travelling verbatim (`planSwaps`,
  `programRuns`, `absPresets`); two finished sessions may never share an
  id (later copies are regenerated, nothing dropped — the draft is
  exempt, because editing history copies its id on purpose); and a run
  status whitelist must contain the statuses the app itself writes
  (`completed`/`ended` were missing until v71, so boot self-heal quietly
  resurrected finished runs as active).
- `schemaVersion` is still 1 — no field has ever changed meaning, and
  additive-optional-cleaned is the rule that keeps it that way — but
  since v71 it is *read*: a backup from a newer schema is refused whole
  with a plain "update the app first, nothing was changed", instead of
  being imported and mangled. Bump it only the day a change is genuinely
  breaking.
- Module-owned sections are cleaned by their modules
  (`ProofPhotos.cleanMeasurements`, `Switcher.cleanLastImport`), guarded
  so a missing module degrades to empty, never to trusting the file.
- Normal values pass through unchanged. A current backup must round-trip
  exactly, and the test gate proves it (§14).

The original-app migration is the cautionary tale in the banner comment:
old drafts had no template, so rendering them against today's default
days crashed one screen and silently hid logged ab work on another. The
fix generalises: rebuild each session's template from the exercises
actually recorded in it.

Strong/Hevy import (`switcher.js`) follows the same discipline with its
own twists, all in its header: columns found by name, three Strong
layouts told apart by header, an ambiguous weight unit **asked about,
never guessed** (a 2.2× history is worse than one question), imported
sessions given `imported-strong`/`imported-hevy` day ids so they can
never seed a program run, every built session passed through the app's
own `_cleanSession()`, merge-only with dedupe, one-tap undo, and nothing
silently dropped — what cannot be stored is counted and named in the
review.

### Export: two backups, honestly labelled

`exportBackup()` writes `{app, appVersion, schemaVersion, exportedAt,
data, nutrition, dietProfile}`. The **full** backup contains health data,
because it must be able to restore everything, and the UI says so
plainly. The **without-health** version is a deep copy with
`state.health` and `state.measurements` deleted, every session and the
draft passed through `_stripHealthSession()` (check-ins, pain detail and
undo snapshots ride inside workouts), the diet profile's body fields
blanked, and `nutrition.calcKey` cleared — it was a JSON string of exactly
those fields, which is the kind of hiding place to hunt for whenever a
new field is derived from body data. The without-health file does not
count as the last backup, because it cannot restore everything and the
reminder should stay honest. `lastBackupAt` is rolled back if the file
never actually left the phone (a cancelled share sheet is not a backup).

CSV export is workout data only; effort/RIR is deliberately excluded.
Progress photos export separately, from `proof-photos.js`, with their own
hostile-file validation on the way back in — so the workout backup stays
small enough to export often.

Getting a file **out** of an installed iPhone app is its own system
(`deliverFileBlob()` and friends, §12): share sheet with a real `File`
where supported, a genuine download where downloads work, an in-app sheet
holding the finished file as the last resort. Every export goes through
it. Never add a bare `<a download>` again.

## 7. The coach

`coach.js` is pure algorithms; `index.html` owns the UI, the settings, and
the decision of when to ask. The header of `coach.js` is a full API
reference with data shapes — read it before changing a signature. Two
principles run through everything: **heuristics are labelled heuristics**
(the UI must never present an engineering choice as physiology), and
**the coach suggests, the user decides** (`autoApply: false` appears in
result shapes on purpose).

- **Estimated 1RM** (`e1rm`, `e1rmValid`): mean of Epley and Brzycki,
  exactly the load at 1 rep, `null` past 12 reps where the equations
  diverge. Headline numbers — PRs, strength series, training maxes — use
  1–10 reps only. Never change the equation later: consistency over time
  matters more than the choice. Effort-adjusted e1RM exists for detail
  views only, because RIR is optional and a headline that jumps when a
  chip is tapped would make screens disagree.
- **Progression** (`suggestProgression`): double progression — reps
  first, then the smallest weight jump — with a documented decision order
  where first match wins: first time, exempt, comeback after a long gap,
  bodyweight rules, below range (with a bad-day guard so one wrecked
  session cannot cut a weight), fewer sets than prescribed, all at the
  top (increase, or earn reps first when the jump is big relative to the
  load), in range. The subtle part is **ramps**: real logs are full of
  feeder sets logged as working sets, so sets within 10% of the top load
  are the *deciding* sets and every rule reads only those; feeders keep
  their own rep target and scale with the ramp when it moves. Assisted
  work never has its number moved. Deload, training-max and exempt
  sessions are skipped as history. Every result carries a one-line
  `reason` in the display unit — a suggestion without its reason does not
  ship. `coachPrefill()` in `index.html` is the bridge: it gathers
  history and context, asks, and turns the answer into set rows plus the
  hint stored on the record.
- **Increments** (`incrementFor`): equipment-aware smallest jumps,
  computed in the display unit, big barbell patterns taking the larger
  step, a per-exercise user override winning over everything.
- **Records and PRs** (`exerciseRecords`, `detectPRs`): warm-ups never
  count, ties keep the earliest date and are not PRs, the first exposure
  sets baselines silently, and a record type with no prior value is a new
  baseline, not a beaten PR.
- **Recovery** (`recoveryByMuscle`): a recent-load model, direct sets
  only, last 7 days, impact decaying exponentially, keyed by muscle
  rather than sub-part (one chest, not three). Effort weights impact
  only; the set count stays honest. `finishedAt` is trusted only when it
  agrees with the session date, because backfilled workouts carry late
  timestamps. Manual overrides blend back to the model over 48 hours.
  Bands are words — fresh, ready, fatigued, cooked — because nobody can
  measure muscle recovery from a log. It is a heads-up, never a gate.
- **Volume** (`volumeBands`): rolling 7 days, direct sets against
  published-landmark-style bands, sub-parts aggregated to muscles (2+2+2
  delts is 6 shoulder sets, not three failing muscles), low-end labels
  softened for beginners.
- **Plateau and deload** (`plateauFor`, `plateauScan`, `assessDeload`):
  strict evidence gates — enough headline exposures over enough weeks,
  median-smoothed ends, silence when adherence is low, because missed
  sessions explain a flat line better than physiology does. A deload is
  suggested only on converging signals and never forced; previews are
  copies, applied only on a tap.
- **The supporting cast**: warm-up ramps, a bounded-search plate
  calculator (exact, then closest, then fewest plates — not greedy),
  ranked swaps with reasons, duration estimates with a pace factor
  learned from the user's own sessions (median, with real-history armour
  against absurd logged durations), trim plans that never touch compounds
  or training-max work, adaptive rest, and a training-max lifecycle that
  proposes and waits for confirmation.

Session rescue ("Change workout", in `index.html`) builds on the same
ideas: `rescuePlan()` produces a plan object describing changes for a
scenario — short on time, equipment taken, travelling, a cranky joint,
feeling flat, missed days, deload — the user previews it, `rescueApplyPlan()` applies it, and
an undo snapshot makes it reversible. Logged work is never silently
thrown away; that rule also governs swaps (`requestWorkoutSwap()` asks
first when sets are done, and a swap loads the **new** exercise's own
numbers, never the old one's).

## 8. Health, and the hard rules

Health data — check-ins, sleep, resting heart rate, HRV, steps,
bodyweight, measurements, joint flags — is the most sensitive thing in
the app, and the privacy is structural, not a promise in copy:

- It lives **on the device only**. The health block makes no network
  request of any kind, and the CSP would forbid one anyway. No accounts,
  no analytics, no third parties, no server option.
- **No share surface reads it.** Share cards are built from a plain model
  object whose fields are training numbers only; the builder never reads
  health, bodyweight, measurements, check-ins, effort, pain detail, notes
  or any name. `proof-story.js` exposes the exact strings a card draws so
  a test can prove no health number is among them. Keep it that way:
  enforced by construction, verified by test.
- The full backup warns that it contains health data; the without-health
  backup strips it from every hiding place (§6); delete-health wipes the health record,
  measurements and session check-ins; progress photos have their own
  controls and are wiped by delete-all, which sweeps every `forge-` key
  plus the photo database and leaves keys absent, the true fresh-install
  state.
- The user is never asked to send health data anywhere. Import is a file
  or paste they create on their own phone.

The model is one record per calendar date in `state.health.days`.
Bodyweight **is** `days[date].weightLb` — no second list to disagree
with the chart or the diet profile. Every metric remembers whether it was
typed or imported, and **a manual value is never overwritten by an
import**. The check-in lives on the date; the copy stamped on a session is
context, re-synced when the date's check-in changes.

Apple Health cannot be read by a web app directly, so import is the
bridge: a user-built iOS Shortcut dumps raw samples, and this app is the
smart half. The file is untrusted even though the user made it —
size-capped, range-checked, nothing from it ever rendered, and an
unrecognised file changes nothing. Aggregation follows what Apple Health
itself shows: sleep is the **union** of asleep intervals filed on the
wake date (a watch and phone describing the same night cannot double it),
steps dedupe by source priority, resting heart rate and HRV are daily
medians, weight is the last reading of the day. A Health Auto Export
adapter and a paste path feed the same `healthApplyImport()`.

What the coach may do with health is deliberately modest: a one-line,
ignorable heads-up after a rough check-in or a short night, bad-day
protection in progression, trends against the user's **own** rolling
median. No readiness score, no medical claims, weights never slashed for
one bad night, nothing blocked.

## 9. Diet

Diet is three stored pieces (§4) and a bias toward fast logging, because
a logger nobody uses coaches nobody: recents, favourites, repeat-a-meal,
copy-a-day, quick protein, typed barcodes. Targets come from the profile
calculator (`calcDietTargets()`), a diet plan, or the user's own numbers —
manual targets are respected and labelled, and `calcKey` records which
profile a calculation came from so staleness can be shown instead of
silently recomputed. Targets commit on change, validated, never per
keystroke.

The barcode lookup is the app's one network feature and is built like it:
off until the user turns it on after a plain disclosure, digits only,
check digit validated locally first, results cached on device, a miss
becoming a manual entry saved under that barcode. No camera, on purpose —
the comment at the block explains the iOS reality.

The adaptive calorie coach (`d2Coach()`) estimates maintenance from mean
intake on **explicitly complete, fully priced days** minus the weight
trend's own change over the exact same window. Its gates are strict —
enough complete days, enough weigh-ins at both ends, recent data — because
a coach that guesses from four partial days is worse than no coach. It
never applies anything itself, moves at most 200 calories at a time, goes
quiet if logging stops, and refuses to coach from implausibly low intake
or dangerously fast loss. Its state lives with health, because it is
weight-derived, so the without-health export strips it for free.

Fasting, water, meal templates and ideas follow the house rules: safety
copy is never folded away (§10), a stray delete is undoable, and copying a
day only works into an empty day so nothing is ever duplicated silently.

## 10. Layout, disclosures, info sheets, filters, the menu

Five post-render or per-visit systems that are easy to break by "tidying".

**Page arrangement (v67/v68).** Home, Progress, Diet and Health can be
reordered and sections hidden, Apple Health style: Edit page in the date
row, the page folds to title rows, drag handles plus arrows, Done in the
same spot, reset to a default that was re-derived per page (answer first,
daily actions before weekly reading, setup last) rather than inherited
from build order. Architecturally it is a **post-render layer**: renderers
are untouched, `_v67Collect()` finds the top-level sections of `.main`,
`_v67SectionId()` gives each a stable id (heading slug, with explicit
markers for heading-less or renamed cards), `_v67Arrange()` merges saved
order with defaults, and `_v67Apply()` reorders the DOM. Layout lives in
`state.pageLayout`, whitelist-cleaned, so it rides the backup; hiding a
section hides a card, never data; a section a future version adds appears
at the end, badged New. The bug to remember: top-level **disclosures are
sections too**. Leaving them out meant cards moved around them and a
filled-in "Your details" surfaced at the top of Diet — missed by tests
whose fixture had no protein target, so that card rendered plain. Test
the state real people are in. Drag is pointer events (HTML5 drag does not
exist on touch) with the arrows as the foolproof base. If you add a card
to these pages, give it a stable heading or a marker in
`_v67SectionId()`, and a place in `V67_PAGES` if it deserves a default
position.

**Disclosures (v64/v69).** Every `<details>` in the app, from any file,
gets one pattern applied to the finished DOM by a `MutationObserver`:
card surface, rotating chevron, a one-line summary of what is inside,
`aria-expanded` kept in step. Native `<details>` stays native — tap,
keyboard and screen-reader semantics are the browser's. A page visit owns
open state: re-renders inside the visit keep sections as they are (a rest
timer must never slam a section shut), leaving the page resets to
defaults, and a section holding typed-but-uncommitted values keeps its
place and its values, so auto-close can never eat what someone typed.

**Info sheets (v70).** Reference depth that used to sit in foldable boxes
under every card lives behind a quiet circled "i" by the card title, in
the same bottom sheet as everything else. `_v70Apply()` runs after layout:
it moves each eligible `details.info-more` explainer's already-escaped
HTML into a per-render store (`_v70Store`, cleared every render — the ids
are only valid for the page on screen), leaves a labelled button, and adds
registry explanations for cards that never had a foldable. The never-fold
list is the design: warnings, errors, safety notes, essential
instructions, anything containing controls, first-run invites, and
arrangeable page sections stay visible. `V70_KEEP` and the control check
enforce it; extend those, do not bypass them. Placement is
`_v70Attach()`, and v72 is the lesson: the button used to be appended
*inside* the heading, an icon heading is a two-column grid (icon, text),
so the button became a third grid item and dropped alone onto the next
line — eight of twenty-seven i buttons orphaned, header badges dragged
down with them (the Recovery estimate and Private by design
screenshots). The i is never inline heading content now: far right of
the heading row, vertically centred, after any tag or action in a
cardhead; a bare heading becomes the row with its content wrapped in one
text column. The gate measures y-overlap with the heading text on every
screen, so an orphan is a build failure, not a screenshot.

**Library filters (v72, faceted search).** Per-visit only, by decision:
filters and search reset when you leave the library, the panel is closed
on every entry, the old remembered keys are removed, not read, and
nothing is stored — no backup field, no migration. The contract is the
standard one: OR within a row, AND across rows, AND with search; an
empty row restricts nothing and All empties its row (All is a rendering
concern, never a stored value). Body part drives Main muscle, because
one is the parent of the other (`GUIDE_BODY_PARTS` is the one taxonomy
table, gate-tested against `SWAP_INFO` for all 119 exercises; do not
reclassify `SWAP_INFO` to fix a filter — its part field drives volume,
recovery and history attribution). Everything on screen comes from one
pure function, `guideEvaluate()`, over a precomputed index
(`guideIndex()`), with `guideCanonical()` normalising any state first:
disjunctive counts on every chip (a chip's number ignores its own row),
greyed zeroes that cannot trap you in an empty library, the badge,
footer, active chips and visible cards all reading the same evaluation,
so they cannot disagree. That replaced two duplicated matchers, one
over the data and one re-implemented against DOM attributes — do not
grow a second matcher back. `guideToggle()` owns pick semantics,
`guideLoosenings()` builds the one-tap ways out of a zero result, and
`applyGuideFilters()` still filters the rendered cards in place, no
re-render per keystroke, so the search field keeps focus. The old panel
was measured before it was replaced: 85.7% of its reachable states were
empty. Count the trap doors before redesigning a picker.

**The menu bar and More menu (v58 spots, v72 order).** One menu, two
shapes: Home, your three spots, the More menu in your order, Settings
last — along the bottom with a pop-up on a phone, down the side on a
bigger screen. `TAB_DESTS` is the single destination registry (Home is
deliberately not in it); the customer reads Menu bar, More menu and Spot
2/3/4, while `state.tabBar` and friends keep their v58 names because
`state.tabBar` is a field in backups people already own. The sidebar is
derived by `sidebarNavHtml()`, never hard-coded again — until v72 it
ignored customization entirely, so phone and desktop silently disagreed.
`state.menuOrder` is the full ranking of all nine movable screens, not
the six on show: spots and sheet are two windows onto one preference,
and storing only the visible rows would dump a screen at the bottom when
it lost its spot. `[]` means never arranged (`MENU_DEFAULT`, re-derived
by frequency — Health above Milestones was a decision); the cleaner
keeps partial orders, so a future destination appears at the end badged
New and a hand-edited file degrades instead of being rejected. Home and
Settings are not data, so no file can move or lose them. Order only,
never hide: More is the safety net, and Settings has no other door on a
phone. `_v72MenuMerge()` (visible subsequence back into the ranking,
spot slots untouched) is the only new logic and the most fuzz-tested;
arranging lives in a Settings card, never an edit mode inside the
pop-up, where a row drag is indistinguishable from drag-to-dismiss. One
drag helper, `_wireReorderDrag()`, serves v67 pages and the menu; a
locked row is simply left out of its row selector.

**v75 — the Apple Fitness finish, and wide screens.** One CSS layer at
the end of the sheet (marked `v75:`) carries the whole round; the
research behind it is in the goal's hidden files
(`v75-design-research.md`). The hues did not change — dark-teal and
mint were already the identity — the application did: radii come from
one closed scale (`--r-sm` 10 to `--r-sheet` 24, pill 999), dark cards
separate by one step of surface lightness with no border and no
shadow (light keeps its hairline), card padding is the single
`--pad-card` token at 16, progress tracks are the series colour at
22% (`--track-accent`), and headings/stat numerals carry weight 800.
Two deferred judgements landed in the same language: the diet card
keeps one primary (Log food) with its four shortcuts demoted to quiet
pills (`.d2-quick`), and the health vitals grid collapses to a single
teaching tile when all four vitals are empty
(`.health-vital--empty`). Wide screens (1100px up) compose instead of
stretch: content caps at 1200px, guide and day grids go three across,
health vitals four across, dashboard stat numerals step to
`--type-hero-num`. The filter panels also gained their museum rules
here (M20/M21 in the visual gate): filter bars wrap instead of
overlapping their Clear all button, and facet rows carry their own
scroll-margin above the tab bar. The round closed with the v71
cleanup tools re-run: the CSS collapse removed only what it could
prove dead (cascade winners unchanged), and the size budget records
the stylesheet's deliberate raise with its reason.

**v76 — the Apple Fitness identity.** The user released the hues
("Don't have to keep to the teal and mint. Can copy apple design
exactly"), so the v75 finish is re-expressed in Apple's own palette,
in the same token blocks (token names never change): dark is the
true-black grouped ladder (`#000000` canvas, `#1C1C1E` / `#2C2C2E` /
`#3A3A3C` panels), light is grouped grey (`#F2F2F7` canvas, white
panels), the one chrome accent is Move pink (`#FF375F` dark /
`#D80E45` light), and the primary data colour is Exercise green
(`--chart-1` `#92E82A` dark / `#558D00` light). Two contrast rules
live in the small `v76:` layer at the end of the sheet: white text
on a pink fill sits on the pressed pink (`--mintdark`), because
white on `#FF375F` measures 3.52:1, and accent text on the selected
surface takes its family's AA step (`#FF7A95` on dark, `#B20D3C`
on light). A few greys were adjusted inside the Apple family by
measurement (dark `--muted2` `#8E8E93`, light `--muted2` `#626267`,
light `--yellow` `#7A5F00`); `v76-contrast.mjs` recomputes every
pair from the built file. The same round fixed the filter Clear all
button (user's iPhone, v75): it is now a quiet neutral pill
(`.v63-clear-all`, panel fill, muted text — clearing filters is not
destructive and never looks it), and the filter bars no longer wrap
it onto its own row; the header stays one row at 390px and 320px
(at 340px and under, the decorative chevron and the pill's X give
up their space to the words). Museum exhibit M22 in the visual
gate guards both the colours and the header height.

**v77 — the button-system pass.** Two iPhone screenshots (Diet's
"Undo last protein", Health's "Enter steps, heart rate or HRV by
hand") showed the same defect: a filled pill whose label sat 2px
from its edges wearing a link underline. Both are `.btn.quiet` —
the class kept its text-action geometry (2px padding, underline)
while the v76 dark blanket fill painted it into a pill. The user
then widened the round: every button matches the main button
design. `.btn.quiet` now takes the smallbtn padding (8px 14px)
and no underline; `.btn.plan-swap` is excluded from the blanket
fill (its pink text on the pink fill measured ~1.6:1); and the
sweep fixed the same family everywhere it lived: heatmap rows
(12px inset), the heat Add buttons (a 148px column, 12px
padding), the small-width Clear all pills (a 10px floor), the
active filter chips (12px on the remove side), the builder's
Length chips (a 2-across grid), the Milestones tabs (12px
padding, a 2x2 grid under 360px), and the desktop sidebar (4px
wider, so "Milestones and photos" no longer overflows its
button). Museum exhibit M23 (`button-label-air`) measures every
filled or outlined button on every screen: no underlined label,
and at least 10px of air between the label and both edges.
Navigation cells are out of its scope — their widths come from
the navigation layout, not the button system.

**v78 — the deep Apple Fitness alignment.** Built from the measured
reference study in the goal's hidden files (Apple Fitness
screenshots supplied for the round, pixel-measured): large titles (34px,
`.page-title`) on the tab roots with the Home hero title taking
the same treatment; a three-ring hero on Home (`ringsHomeHtml()`,
right after the hero) carrying only honest value-and-goal pairs —
protein over its target (no target: no arc, no fraction, "No target
yet"), training sessions this week over the program's core days
(labelled "This week"; no program or a rest week: no denominator),
and water over its goal ("Suggested goal" while the goal is the
weight-derived suggestion); Steps and Sleep metric cards
(`metricCardsHtml()`) with chevron discs, huge numerals and 7-day
mini bars (today faded, never averaged; under 2 days of data, no
chart) — they replace the Sleep and Steps tiles in the health
card's strip, the Weight tile stays; section headers
(`.sec-head`) on Programs and Library; the tab bar as a floating
frosted pill with a darker selected capsule in the Forge chrome
accent and `--nav-height` grown to 88px so every derived offset
clears it; and the Explore selected treatment (inverse fill) for
filter chips and segmented controls. Museum exhibits M24 (floating
bar clearance) and M25 (rings honesty and density) guard the new
geometry. No data shapes changed; the v77 backup is a named donor
in the data audit.

**v88 — every numeric field is a text field.** The v87 caret round converted the set
fields in the markup and disclosed the rest (diet, health, settings, cardio) as a
deliberate follow-up; the owner approved converting them too. The census: every
remaining `type=number` input in index.html (diet profile and targets, quick add and
the food form, coach budget and bar, training max, rescue minutes, health sleep,
weight and manual entry, cardio and session duration, the finish-duration sheet) plus
the measurement value in proof-photos.js is now `type=text` with its `inputmode`
kept, on the v87 pattern — the inert min/max/step attributes are dropped, because no
code reads them and every range lives in a v63 spec enforced at commit with an inline
error. The honest footnote the round surfaced: since v63 a runtime enhancer
(`_v63Textify`) was already converting these fields in the live DOM, so the caret
mostly worked; what the markup conversion removes is the race — a field focused
before the enhancer ran was a true number input for that focus. The textifier stays
as the safety net. Date inputs stay native: the picker is the feature. Exhibit M41
now covers a field from each converted area in Chromium and WebKit.

**v90 — Apple Watch session stats, anchored to the session.** The Shortcut cannot
read workout records (proven on the owner's phone: the Find Health Samples type
list has no Workouts entry), so there is nothing to match. The Shortcut exports
two more sample blocks in the same pipe-line format — Heart Rate and Active
Energy, Dictionary keys `heart_rate` and `active_calories` — and each logged
session's own window is the anchor: calories are the Active Energy samples
inside the corrected window (the steps source-priority coverage rule, pro-rated
at the edges), heart rate is the per-minute buckets clipped to the same window.
The window is corrected before use: far longer than the recorded duration means
the timer was left running (the session is its last durationMin), far shorter
means the session was edited later and its stamps are the edit's (no card,
rather than wrong numbers). Stats are derived on read from the samples in
`state.health` (`hrMin` buckets, `energy` samples) and never written onto the
session, so they cannot reach a share card or a CSV. Imports merge samples by
range replacement — re-importing the same file changes nothing — and both
stores are bounded to the newest 92 days of samples. The card sits in History
detail under the top stat row, in Apple Fitness's order, and every health
surface now answers to one Settings → Health switch, "Show health stats"
(`state.healthStatsOff`, deliberately outside `state.health`: display only,
imports and data untouched, kept by a without-health backup). Exhibit M43
guards the card's presence, order and honesty lines, and its absence with no
samples and with the switch off. (The same round's fix pass: Delete health
data is reachable when watch samples are the only health data on the device —
its render condition counted days only.)

**v89 — one card border system.** The owner liked the bordered finisher section
(v86: the parent card outlined, its abs rows raised sub-cards with the `--line`
border) and asked for that parent-div border on all drop-downs and anywhere else
it makes sense. The census (measured, both themes, every screen) found the card
system split three ways: surfaces already on `--line` (metric cards, igroups,
swap rows, rescue bar, fact lists), surfaces on the weaker `--divider` hairline
(the finisher parent itself, finish bar, stat tiles, filter groups, the next-up
bar, the program banner, the settings menu list, the modal), and — the reported
defect — the v75 dark rule making the main cards' borders transparent outright
(`.card`, `.daycard`, `.exercise-card`, `.guide-card`, `.history-row`,
`.health-vital`), so in dark they separated by background step alone. The fix
is at the tokens and that one rule: the v48 card group, the scattered containers
and the modal now paint `--line`, and the v75 rule keeps only its no-shadow
half. State accents are untouched and still win on specificity (a completed
exercise card keeps its `--accent-line` border, an expanded card its `--line`,
today's daycard its accent). Glass chrome (tab bar, More sheet, rest float),
buttons, pills, segmented controls and inputs keep their own treatments.
Exhibit M42 measures the in-scope classes in both themes: a real border, the
`--line` colour, and numeric steps from the surface and from what is behind it.

**v87 — fields behave like fields.** Four fixes from the owner, 2026-12-14 evening. The
swapped-from note and its Swap back button are siblings in a `.swapback-row` flex row
(the note flexes, the button keeps its own box; text never wraps around a button again).
A placeholder now steps aside while its field is focused (`:focus::placeholder` opacity 0)
and returns on blur while the field is empty. The caret lands at the end of a field's
value on focus: set weight/reps inputs are `type=text` with their `inputmode` kept — a
number input's caret cannot be scripted in any engine (selectionStart is null,
setSelectionRange throws; proven in Chromium and WebKit) — and one delegated `focusin`
listener sets the caret at focus, next frame and next tick (a tap on iOS places its own
caret after focus), then never again, so a later reposition is not fought. Parsing was
already string-based, so values, validation and prefill are unchanged. The abs finisher
rows keep the v86 sub-card treatment; M38 now measures it in the exact overview state
with separation floors. New exhibits: M39 swap-back row, M40 placeholder focus,
M41 caret at end (proven in WebKit as well as Chromium).

**v86 — swipe down to close a toast.** A downward drag on
the visible toast follows the finger (transform only,
centring kept); releasing at 40px or more closes the
toast through the same finish() the timer uses, so the
queue advances exactly as if it had timed out, and a
shorter drag springs back. Only the primary pointer
counts and only downward movement engages, so a tap is
never a drag — the toast action button (Undo) still
taps, and the click that ends a full drag is swallowed
so it cannot also fire the button. A visible toast now
takes pointer events (plain toasts were pointer-events:
none) with touch-action off so the drag is not taken
for a scroll. Reduced motion keeps the gesture; the
transitions are already stilled there. Timing, queue
order and styling are otherwise unchanged. The same
round fixes a stuck overlay: a faded action toast kept
its has-action pointer-events and ate taps under its
box (the More sheet's bottom rows) until the next
toast; finish() now strips has-action and the CSS
makes pointer-events follow visibility, so a hidden
toast never intercepts. Guarded by museum exhibits
M36 (toast-swipe-dismiss) and M37
(hidden-overlay-tap-trap). The same round also gives
the abs finisher rows their borders back: nested
inside the finisher section they shared its exact
background while the dark theme's card borders are
transparent, so the rows vanished into the section;
they now render as raised sub-cards with the standard
--line border (M38, abs-finisher-subcards).

**v85 — "Don't suggest" stops being a one-way door.** Two
ways back, where the hiding happens. (1) The hide toast now
carries an Undo button (the toast system's own action slot)
that unhides only that one exercise and restores it to the
recommendations in the still-open swap sheet; every other
hidden swap and pause is untouched. (2) In the swap sheet's
Show all view, a hidden exercise is marked "Hidden from
recommendations" in its row and carries a "Suggest again"
control that unhides only that exercise; swapping to it from
Show all works exactly as before. Suggest again is a text
action: no background fill on hover or press, opacity-only
press feedback, outline on keyboard focus. The Settings bulk
reset ("Undo coach pauses and hides") is unchanged and stays
the third layer. Guarded by museum exhibit M35
(swap-unhide).

**v84 — text actions lose their fill; Progress gains sleep
and steps charts.** Two changes. (1) The v83 press pill is
reversed by its owner: .btn.ghost text actions now show no
background fill on hover or press in either theme — press
feedback is opacity only, matching .dismiss-text and
.plan-swap, the pill padding that only shaped the fill is
removed with its resting spots repaid by negative margins,
and keyboard focus is an outline, never a fill. Guarded by
museum exhibit M33, revised to fail on any state fill.
(2) The Progress Body & recovery card draws Sleep and Steps
charts under its stat tiles, reusing the Home metric cards'
metricBarsHtml helper and colours; a chart appears only with
at least 2 days of that metric in the last 7 days, and the
weight chart keeps its place. Guarded by exhibit M34
(progress-recovery-charts).

**v83 — text-action highlights hug the label.** The report:
pressing "Open Health" on Progress painted a full-width dark
maroon block. Measured cause: when a card header carries both
an action and the info "i", the v72 wrap rule gives the action
flex:1 1 100% (a 324px box for a 103px label), and the ghost
hover fill (the accent wash) paints that whole box on tap; the
generic press scale also shifted the label 3.2px. The fix is
at the class (.cardhead .btn.ghost and the .main back links):
static pill padding (8px 15px) repaid by negative margins so
the label never moves, the wrapped action shrinks to its
label, and hover/active/focus-visible share one dark press
tint the pink label passes AA on in both themes. Guarded by
museum exhibit M33 (text-action-press).

**v82 — the menu is the same in both themes.** The steer: make
the menu look the same in light mode as in dark mode. Measured
on v81, the menu still carried per-theme values: the tab bar
tint stepped (rgba(28,28,30,.86) dark, rgba(38,38,43,.88)
light), the capsule was half-black in dark but the solid light
selected fill, unselected tabs and the sidebar and More sheet
all read theme tokens that step per theme. The fix defines
every menu colour once in theme-independent --menu-* tokens
(the dark values) and points the whole menu class at them —
floating tab bar, capsule, More sheet, desktop sidebar — so
the themes cannot drift apart again. The light theme itself
is untouched. Guarded by museum exhibit M31 (menu-theme-
parity): the menu fingerprint must be identical across themes.
The same release fixes the Steps and Sleep cards on Home:
the Sleep context line carried the source word and wrapped
to two lines, pushing its value and chart below Steps. The
context is now one line that cannot wrap, and the source
word ("Imported" / "Entered by hand") sits on its own
fixed-height line that both cards carry. Guarded by museum
exhibit M32 (paired-card-alignment).

**v81 — the tab bar reads again.** Reported from the phone on
v80: in the light theme the selected tab's words did not show
at all, and in the dark theme they read dark red. Measured
cause: the v80 capsule is absolutely positioned and the tab
buttons are static, so the capsule painted OVER the selected
label — in light it is the solid --selected fill (the label's
effective contrast measured 1.00, fully buried), in dark its
half-black fill halved the pink label to a dark red (2.56).
The bar's own tint was also only 55% opaque under a saturating
blur, so the cards behind it washed their colours through as
a gradient. The fix is one late layer: buttons sit above the
capsule (z-index, the same pattern the segmented thumbs use),
the selected tab and the More sheet / sidebar active entries
read in plain white, unselected tabs take the muted grey, and
the tint rises to 86–88% with the saturation cut to 1.25. The
capsule and its travel are untouched. Guarded by museum
exhibit M30 (tab-bar-legibility): measured contrast of every
tab's icon and label against the bar's rendered background,
selected and unselected, both themes, AA for small text.

**v80 — the animation round, and rings rebuilt to the Apple
Fitness reference.** Tab switching now moves the way the
reference app does: the glass tab bar's selected fill lives on a
capsule the new transition director slides to the tapped tab
(spring ease, the leading edge leaving first, about 385ms to
settle), while the outgoing screen ghosts out and the incoming
one drifts in with the direction of travel. The director is one
function pair hooked into render() — it reads the screen before
and after, so a detail push slides in, a back slides back, and an
ordinary state render does not move at all. Segmented controls
carry their selected fill on a sliding thumb the same way;
filter panels arrive with the small fade the disclosures use.
Everything is transform and opacity only, and under
prefers-reduced-motion the capsule and thumbs are placed
instantly with no ghost — exhibit M28 (tab-transition) guards
the geometry, the travel and the reduced-motion path. The Home
rings are rebuilt to the reference's proportions: viewBox 200,
stroke 24 on centrelines 88/62/36 around a true hole, a gradient
along each arc in its colour family, the family's arrow marker
at the top of the ring once there is progress, a soft shadow
where an over-100% lap overlaps its start, an inside title
("Your rings"), and the legend set the reference way — white
label, large bold value in the ring colour, small-caps unit.
Data and denominators are unchanged (M25 still guards them).

**v79 — true action grids, a charcoal light theme, liquid glass
chrome, and plain words on the metric cards.** Four fixes
reported from the phone in one day. The Active Program card's
actions were two systems pretending to be one grid (a stretching
pair over a content-width pair), and its Pause/Restart wore the
primary pink: the card's four actions now live in one `.actions`
grid, Pause/Restart (and the diet plan card's Restart/End) take
the quiet utility pill inside it, and the dark blanket fill
excludes `.quiet` outright — all 23 quiet buttons it had painted
pink return to their text treatment, guarded by museum exhibit
M26 (action-group-grid). The Started tile composes its date the
way people say it ("Mon, Nov 23", run length under it) instead of
stranding the weekday on its own line. Light mode is no longer
the bright Apple treatment: the brief asked for it dark-leaning,
so light is a charcoal theme — canvas #26262B lifted from true
black, cards one step up, the ring accent family at its
dark-mode steps with red and blue stepped lighter within family
where text pairs needed it — re-verified pair by pair in the
contrast suite, with theme-color and color-scheme following the
canvas. Liquid Glass applies to chrome only (floating tab bar,
rest float, update bar, sticky Edit top bar: translucent tint,
blur with saturation, specular top edge, drop shadow); cards
stay solid, as in Apple's own apps. The Steps/Sleep chevron
discs — decoration pretending to be controls — are plain words
now ("Open Health", "Edit sleep"), the bar axis labels share one
treatment, and exhibit M27 (unlabelled-control) fails any
tappable control with neither visible words nor an accessible
name, plus any return of the retired disc class. Copy follows
the platform's own words for platform concepts: the Appearance
segment's follow-the-device option is "System", not the invented
synonym "Match phone" it shipped with.

## 11. Service worker and updates

`service-worker.js` is small and every line is a decision:

- `CACHE` is versioned (`forge-tracker-v138-jarvis`) and must be bumped in
  step with `APP_VERSION`. `ASSETS` lists the app's own files; a new file
  that is not listed is not available offline.
- **Install** caches each asset with individual failure tolerated — one
  missing icon must not fail the whole update — and deliberately does
  **not** `skipWaiting`. The new worker waits until the user taps
  "Update now" (or every tab closes), so a workout in progress is never
  swapped out mid-session.
- **Activate** deletes only this app's older caches, then claims clients.
- **Fetch**: same-origin GET only. Navigations are network-first, caching
  only a good response — a 404 or 500 must never replace the app offline —
  and falling back to the cached page. Other assets are cache-first with
  a background refresh, and only known assets with good same-origin
  responses are ever written back.

On the page side: registration on HTTPS, an update check on load and on
returning to the foreground, the update bar when a worker is waiting,
`applyUpdate()` posting `skipWaiting`, and a reload on
`controllerchange`. Remember the human consequence when debugging: **the
phone may be running an older cached build.** Confirm the app version in
Settings before re-fixing something that is already fixed.

## 12. iOS Safari quirks catalogue

Each of these cost a real bug. Chromium emulation passed every one.

- **Date inputs have an intrinsic minimum width** in WebKit (~175px at
  16px) that `width:100%` in a grid cell does not shrink — the field
  paints over its neighbour. Fix by construction: a date field gets a
  full-width row on a phone, and no layout may put one in a column
  narrower than about 205px.
- **Fields under 16px make iOS zoom the page** on focus. Every input,
  select and textarea renders at 16px, and `min-width:0` lets controls
  shrink inside their cells.
- **`<a download>` is ignored in a standalone home-screen app**, and iOS
  will not navigate to a large `data:` URL — the tap is a silent no-op
  while a toast claims success. Hence the one delivery path (§6): Web
  Share with a real `File` first, blob download where it works (URL kept
  alive a minute, not a second), in-app sheet last. WebKit's `canShare`
  has rejected `application/json` on some versions, so JSON and CSV are
  offered under their true type first and `text/plain` second, filename
  untouched; import pickers accept `.txt` in case a save renames it.
- **Safe areas are yours to keep clean.** `viewport-fit=cover` plus a
  translucent status bar lets scrolled content slide under the clock. A
  fixed opaque strip exactly the safe-area height (`body::before`) stops
  it, zero pixels where there is no inset. Padding everywhere is computed
  from `--safe-top`/`--safe-bottom`, never hard-coded.
- **Collapsed text columns.** `overflow-wrap:anywhere` makes a text
  span's min-content a single character, so a flex row full of buttons can
  squeeze a name to one character wide; a grid with an icon column puts a
  plain-text sentence into the 16px icon column, two characters a line.
  The fixes are structural: stack the row, or apply the grid only when an
  icon exists (`:has(>.ico)`). Numbers go under names, never in a column
  squeezing them. Geometry must never depend on text length.
- **Sheets and touch.** A drag that starts only on a 5px grabber, without
  pointer capture or `preventDefault`, is taken over by Safari as a page
  scroll and cancelled. Sheet drags capture the pointer, lock the page
  behind, and `touch-action:none` applies to the handle only, so the rest
  of the page still scrolls like a page.
- **Safari's `Date.parse` cannot be trusted** with exporter formats like
  `"2026-12-09 00:00:00 -0500"`; health import normalises to strict ISO
  first. Date-only strings are parsed at noon (§4) for the same family of
  reasons.
- **Storage is evictable.** IndexedDB and `localStorage` can be dropped
  under pressure, and a plain Safari tab faces tighter caps than an
  installed app. The app asks for persistence best-effort and tells the
  user plainly that the export is the real backup.
- **No usable barcode camera.** iOS has no barcode detector worth the
  name and live camera in an installed web app re-asks permission and
  blacks out; typed digits validate the whole pipeline instead.
- **Placeholders and clear buttons.** An empty box must not reserve space
  for a clear ✕ that only exists after typing — that reservation clipped
  examples in narrow fields. Labels stay visible above every field;
  placeholders are short examples, never the label and never a fake value.
- **Backdrop blur is expensive** and invisible over opaque surfaces;
  guide cards and most surfaces turn it off. Long lists render recent
  first with more on tap, because 540 history rows took a second.

The meta-lesson: a screenshot from the real phone outranks a green
emulated suite, and "works in Chromium" is a statement about Chromium.

## 13. Hard rules

1. **User data is sacred.** Never lose, silently rewrite, or strand it.
   Migrations go through the normalisers; damaged copies are set aside,
   not deleted; destructive moves confirm first and say what is
   unaffected; logged work is never re-attributed or discarded without
   asking. Back up before risky work, and keep the original source of any
   data you transform untouched until the copy is proven.
2. **Health data stays on the device** (§8). No network, no accounts, no
   analytics, never on a share card or in a CSV, strippable from backups,
   wiped by delete-all. New body-derived fields must be hunted into the
   without-health strip list.
3. **One definition of everything shared**: set counting, tonnage, dates,
   units, validation bounds, file delivery, dismissal pattern. A second
   implementation is a future contradiction.
4. **Suggestions, not orders.** The coach, rescue and diet systems
   preview and explain; the user applies. Heuristics are labelled, health
   nudges are ignorable, nothing blocks a workout.
5. **Honest UI.** No fake data on first run, no toast claiming a file was
   saved when it was not, no score that cannot go down, no precision the
   source does not have. If a number is an estimate, the screen says so.
6. **Standard patterns over invented ones** — navigation, sheets,
   disclosures, Edit page. If a platform has a trained expectation, meet
   it.
7. **The app is generic.** No personal names or personal data in code,
   comments, fixtures that ship, or defaults. "The user" is the person.

## 14. Making a change safely

A working order that has kept this app intact through many versions:

1. **Read the banner comment** of the system you are touching, and the
   comments inside it. They record what broke before; most "odd" code is
   a scar.
2. **Decide which layer owns the change.** Pure maths belongs in
   `coach.js` (testable in Node); data-shape changes belong in the
   normalisers first; UI in the renderer and its action handler;
   cross-cutting presentation may belong in a post-render layer, but only
   with a reason the renderer cannot do it.
3. **Touch state shape?** Update `defaultState()` (or the diet defaults),
   the cleaner, the without-health strip if it is body-derived,
   a `forge-` prefix if it is a new key, so delete-all sweeps it, and this guide. Prove an old backup
   still imports and a current one round-trips byte-for-byte.
4. **Add a screen or card?** Renderer in the table, actions with a clear
   prefix and `data-id`, a stable section id if the page is arrangeable,
   empty and first-run states, both themes, small and normal widths.
5. **Write the comment while you know why.** Explain the system, the
   invariant, or the trap — not what the next line obviously does. If you
   fixed a bug, say what it looked like; that sentence is what stops the
   next person reintroducing it.
6. **Bump the version in step**: `APP_VERSION` in `index.html` and `CACHE`
   in `service-worker.js`, and list any new asset in `ASSETS`.

### The test gate

Before any deploy, the whole gate runs — not just the new tests:

- **Every past suite re-run.** Pure modules tested in Node; the app driven
  in a browser harness with realistic fixtures, including the states real
  people are in (filled-in profiles, long histories, ramps, drop sets,
  backfilled dates), not only the fresh install.
- **Data proofs**: backup/restore round-trip identical, original-format
  import, hostile-file import inert, without-health export searched for
  every health field, delete-all actually empty, share-card strings free
  of health numbers.
- **Core journeys end to end**: start, log, swap, rescue, finish, edit
  history; log food; import health; arrange a page; export and re-import.
- **Identical-behaviour proof for refactors** (v71): a computed-style
  snapshot — every element, every computed property, plus geometry,
  over the full screen matrix in both themes — diffed before and after,
  empty or explained element by element; and a file-size budget, so
  growth is a decision rather than a surprise.
- **Screens measured** at small and normal widths in both themes —
  overflow, clipping, tap targets, contrast — and **zero console errors**.
- **The visual/CX gate** (v72, `visual-audit-gate.mjs` beside the other
  suites): the whole screen/state matrix at phone, squeezed-desktop and
  desktop widths in both themes, measured for the things functional
  tests cannot see — orphaned info icons and badges, crushed headings,
  collapsed text columns, misaligned form rows and tiles, card voids,
  off-token padding, clipped placeholders and labels, dark surfaces in
  the light theme, and copy that points at controls not on screen. Its
  header is the regression museum: every bug found on a real phone,
  named, with the test that keeps it dead. Measurement is half of it;
  the gate also captures full-page screenshots, and a round is not done
  until somebody has looked at them and said what they saw. v72's worst
  defects were seen first and measured second.
- **Tile density** (v73, museum M19): a tile under 190px wide may not
  stack more than four lines of text — fit is not the same as readable.
  Health tiles take a full row on a phone (and in the squeezed-sidebar
  widths), number on the left and details on the right; rows whose
  tiles carry sentence-length subs stack under `.statrow--stack-sm`.
  The fix for density is always shape, never smaller type.
- **Browser baseline** (v72): current evergreen only — Safari 27 with
  iOS 26 kept working, Chrome/Edge 159, Firefox 162, Samsung Internet
  31; Baseline Widely Available is the floor, feature-detect with a
  working fallback, and user-agent reads only for platform behaviour
  no feature test can see (install wording, the iOS file fallback),
  never layout. "The same in every browser" means identical layout,
  function and data; native date wheels, select menus and scrollbars
  belong to the operating system. The cross-browser runner reuses the
  visual probe unchanged, so every engine is judged by one ruler.
- Then the honest caveat: emulation is not the phone. Anything touching
  files, dates, sheets, gestures or storage gets verified on a real
  iPhone, and the report says what could not be verified.

A change is done when the gate is green and the version on the phone is
confirmed — not when the code looks right.

## 15. Glossary

- **Gating sets** — main and failure sets; the ones allowed to decide
  progression, PRs and records. Drops and warm-ups are out.
- **Volume sets** — gating sets plus drops; the work that counts toward
  weekly volume and recovery.
- **Deciding sets** — in a ramp, the sets within 10% of the top load; the
  only ones progression rules read. The rest are **feeders**.
- **Exposure** — one session's worth of an exercise, as the coach sees it.
- **e1RM** — estimated one-rep max from a submaximal set. Headline-valid
  at 1–10 reps.
- **RIR** — reps in reserve, the optional one-tap effort on the hardest
  set: nothing left, 1–2 left, 3+ left.
- **Double progression** — earn reps across a range first, then add the
  smallest weight jump and start again.
- **Training max (TM)** — a working max below the true max that percentage
  programs are built from; changed only by proposal and confirmation.
- **Draft** — the one in-progress workout in `state.draft`. History is
  `state.sessions`; the draft is never counted as history.
- **Template / prescription** — what a session was supposed to be (sets,
  rep range, rest), stored inside the session. **Record** — what was
  actually logged for one exercise.
- **Normaliser / cleaner** — the function that turns untrusted data into
  the one valid shape, or rejects it. The app's immune system.
- **Post-render layer** — code that adjusts the finished DOM (arrangement,
  info sheets, disclosures) so renderers and data flow stay untouched.
- **Sheet** — a bottom modal. One node, one scroller, drag/X/backdrop/
  Escape to close, focus inside.
- **Heuristic** — an engineering choice with evidence behind its shape but
  no claim to be physiology. Labelled as an estimate wherever it shows.
- **The gate** — the full pre-deploy test run (§14). Green or it does not
  ship.

## 16. A study path

If you are learning from this codebase, read in this order: this guide;
the `coach.js` header, then `suggestProgression()` (pure functions,
decision order, defensive inputs); the normalisers in `index.html`
(untrusted input, whitelists, migration); `render()` and `handleClick()`
(the whole UI architecture in two functions); one page renderer end to
end; `_v67Apply()` (a post-render layer and its bug history); the file
delivery block and §12 together (why real devices matter); and
`service-worker.js` last, because it is short enough to hold in your head
and every line earns its place.

**v91 — Apple Health export (export.xml) import.** The Health app's own
export is the free backfill route: one `export.xml` (about a gigabyte for a
long history) carries every Workout element and every Record. The parser
streams the file in 256 KB chunks with a small sliding tail — never a
whole-file string, never a DOM — in two passes: workouts first, then only
the heart-rate and active-energy records whose start falls inside a
workout window or a logged-session window; everything else is counted and
discarded during the scan. A progress sheet reports bytes read and can
cancel, and nothing is applied until the whole file parses, so a cancel
or a truncated file changes nothing. Kept samples fold into the v90
`hrMin`/`energy` stores with per-window replacement (a re-import is a
no-op); workout summaries live in `state.health` only, deduped and
duplicate-collapsed, and matching to sessions is derived on read
(overlap over the shorter window, 0.6 and ten minutes to qualify,
global best-first, a near-tie under 0.15 attaches nothing) with manual
attach/detach overrides stored beside them, marked manual. Unmatched
workouts are listed on Health only and never create a session. Sample
stores stay bounded to the newest 92 days as in v90; the workout
summaries (newest 1,000) carry the older history.


**v92 — desktop composition, hover, and device wording.** From 1200px
up, Home, Diet, Health and Progress flow their sections in a
two-column grid with dense packing, so the Edit page order and hiding
still decide what sits where, and Edit mode itself drops back to one
column; Home's hero and rings pair in a `.home-top` wrapper that is
`display:contents` below the breakpoint, so phone flow is unchanged.
Wide pieces with their own internal columns (stat grids, the muscle
map, chart cards, already-paired rows) span both columns on purpose,
Settings pairs its groups from 1280px, and Milestones pairs its cards
under a spanning story card. Every `:hover` rule in the stylesheet —
the new hover layer and all 31 pre-existing rules — lives behind
`@media(hover:hover) and (pointer:fine)`, so a tap can never leave a
hover state stuck on a touch screen; button, card and row controls
brighten, and plain text actions keep the v84 fade-only rule with no
fill in any state. Copy that means the device running the app says
"device", never "phone"; only the genuinely iPhone-specific
procedures (the Health Shortcut and export steps, "On My iPhone")
stay specific, and a gate census keeps it that way. Museum exhibits
M46 (desktop composition) and M47 (hover system) guard the round.
Three owner reports landed in the same round: sheet action rows
carry bordered quiet buttons and the close button's border is
--line, not the divider hairline (M48, scoped to sheets so page
text actions stay bare); expansion anchoring — the global smooth
scroll is gone, corrective scrolls are instant, and the exercise
expand handler corrects by the exact layout delta so the tapped
card stays where the tap landed (M49); and toast settle — expiry
is a wall-clock timestamp, so a toast shown before the phone
locks finishes on return instead of resurrecting, and anything
queued before the hide is dropped (M50).
**v129 — disclosure rows aligned, and the full-audit fixes (owner, 2026-12-24).** Every label + Show/Hide row now shares one anatomy: label left, action at the right edge. `.v118-foldrow` declares `display:flex` itself instead of borrowing it from its host — the Form row's host (`.v128-formrow`) is a plain block, so its Show sat inline after the label, 225px short of the right edge (the owner's screenshot); the Form folded row's horizontal padding also matches the family at 14px now. The sleep / check-in summary rows (`.sleep-now-row`) no longer cap their label at 62ch: on wide screens the cap stopped the flex:1 label at ~461px and Edit / Edit sleep parked mid-row. The round also ran a full audit of every screen (both themes, 320-1440px, worst-case populated states); its record lives in the goal workspace (`full-audit-2026-12-24`). The gate gains `v129-audit-tests`, which measures these rows' action positions at phone and desktop widths so the class cannot drift back.
**v128 — the tightening: one line for the target, one
banner for pain, and the design-spec migration (owner,
2026-12-24).** The full audit of 2026-12-23 graded the
app 8.5/10 and named phone density as the gap; v128 is
the audit's tightening list plus the first funded steps
of the design-spec migration. On the workout card, the
old coach billboard is gone: one target line sits above
the set table ('Target 60 lb × 6–8') with the reasoning
behind the existing ⓘ tap, the Last line moves up under
the card head, and form help (photos, cue, form video)
becomes one foldable Form row — expanded by default only
for an exercise with no logged history. The rest picker
moves into More options, the set-type legend shows each
type only until it has been used once, and the logging
tips card is cut (its text lives in the Settings
glossary). Two audit defects land here: un-completing a
set now stops the rest timer (D6), and pain flags render
as ONE banner with a row per flagged area instead of
stacking (D7). The same scroll economy runs app-wide:
the Home stat grid drops its fourth tile, today's food
keeps its actions and drops two tiles, the recovery card
shows three areas, the workout check-in folds to a
summary line once answered, the exercise Guide becomes
tappable rows (204 cards at 90,975 px became rows at
19,984 px), Programs list cards lose their prose and the
active program leaves the list for a marker, Diet's meal
ideas fold into the log rows' swaps, meal templates and
the plan library collapse behind details (the fasting
card keeps its full clinician caution on the card — the
audit's trim of it was reverted in-gate: safety text is
never folded, per the standing rule the v70 suite pins),
Health tucks its guides behind the
import info once data exists and caps the bodyweight
list at three rows behind Show more, and the Plan page's
'How to progress' card is a heading whose rules live
behind the ⓘ. The migration, in the spec's order and
only where the round could fund it from deletions:
duplicate rules consolidated with identical-render proof
(the stylesheet ends smaller than v127's despite the new
code), the --sp token set closed (0/40/48 added), card
radius onto --radius, modal padding 24/16, the 46 px
button height deleted (44/48 by context, the
--btn-h-compact token removed), chip padding 0 12, stat
padding onto --pad-tile, font weights onto the
sanctioned five, fractional font sizes onto the type
roles, and exact line-heights onto the three --lh-*
tokens. Named deferrals, each with its census in the
build notes: the --fs-* alias rename, spacing var()
swaps, the line-height collapse beyond exact matches,
inline-style conversion, breakpoint-tail folds, and
input/select heights at 46 px. The card's old Logging
tips fold is gone; its operational sentences (filling
in weights, the swipe-to-remove gesture) live in the
Settings glossary as the 'Filling in weights' and
'Removing a set' entries. Two gate catches landed
in the same build: the target line now speaks seconds
for a first-time timed hold and reps for a first-time
bodyweight exercise (it said "start light" for both),
and the Diet folds name their sections
(data-section-fold) because the layout classifier had
mapped every d2-details fold to Your details. The photo
store is untouched: zero of 408 values differ from v127.
**v127 — the equipment picker: one exercise, two
implements, two sets of books (owner, 2026-12-24).**
Seven exercises can honestly be trained with more
than one implement — Bulgarian split squat, skullcrusher,
chest-supported row, farmer's walk, barbell hip thrust,
preacher curl and upright row — and until now the app
kept one set of numbers for each, so a dumbbell best
and a barbell best silently mixed. The research verdict
behind the design: Strong, Hevy, Fitbod and JEFIT all
keep separate entries per implement, and per-person
ratios between implements vary too much to convert, so
v127 never converts a load. A session record may carry
an optional `equipUsed` stamp; the effective implement
is the stamp when valid, else the exercise's library
tag, and unstamped legacy history resolves to the tag
at read time — no stored data is rewritten, and the
import cleaner keeps the stamp only when it names one
of the exercise's own options. Coach targets, plateau
detection, increments, warm-ups, records, PRs and the
strength chart all filter by implement (the chart draws
one labelled line per implement and never joins across
a switch); volume stays pooled. The first session with
an implement has no target number — a plain-language
start-light card instead. The Last line names its
implement and says where the other implement's numbers
live. The picker itself is one chip row ("Using today")
inside the existing More options sheet — no new card
section, nothing always-on — and the plate calculator
follows the pick (a dumbbell or trap-bar pick has no
plate row). Changing the pick before any set is done
re-reads the exercise from the new implement; after
sets are logged it re-labels the session and the logged
sets are never split. Three audit ride-alongs land in
the same round: the swap row's "The sets stay" copy
(D2 — only the slot's prescription stays; the rows are
the new exercise's own), the finish summary's PR count
(D4 — PRs are now merged across all of a session's sets
instead of keeping only the best set's), and the pace
line naming the aim when the estimate already equals
it (D5). The photo store is untouched: zero of 408
values differ from v126.
**v126 — the defect round: three pairs that swapped
their own equipment (owner, 2026-12-24).** The owner
photographed the shipped overhead cable triceps
extension pair on his phone: Position 1 holds a rope
behind the head, Position 2 holds a wide bar overhead,
and the cable connects to nothing. A class census of
all 204 shipped pairs (implement identity between
positions; cable path hand to pulley to machine)
confirmed exactly three defective pairs:
overhead-cable-triceps-ext (rope in one position, rigid
bar in the other; the pair was also drawn on the high
pulley where its own form video specifies the rope on
the LOW pulley, lifter facing away),
cable-front-raise (straight bar in one position, twin
loop grips in the other) and standing-calf-raise (the
machine itself changes between frames). Four further
pairs are ambiguous at shipped resolution (the
attachment cannot be positively traced, nothing
contradicts it) and are left untouched, recorded in the
round report. All three fixes came from existing
December candidates, not fresh generation — fresh
generation produced this swap class twice — and each
passed the full per-pair gates (geometry against the
form video, identity on enlarged crops, anomaly, seam).
Exactly six photo values change for the three pairs;
the other 402 are byte-identical to v125 at that point.
Two standing gates are new this round: a numeric
edge-strip scan (bright full-height edge columns, the
artifact found on five December pairs) now runs over
all 408 store values, and any fix round re-scans the
pairs it itself ships. The new scan earned its place
on its first run: it confirmed 9 further strips on
shipped frames (barbell standing calf raise both
frames, close-grip bench press both frames, landmine
row 0, seated calf raise 0, clean and press 0,
incline dumbbell curl 0, plank 1) — flat 251-254
master bands the older seam scan had adjudicated as
studio wall at shipped scale. A repair round fixed
all 9 before v126 shipped, by per-row replication of
the strip columns from the adjacent clean column on
each master (the defect round's own precedented
method), so in total 15 photo values differ from
v125 and 393 are byte-identical. No code, data-shape
or coach changes: user data is untouched.
**v125 — the photo round lands: every pair re-judged,
87 replaced (owner, 2026-12-23).** The owner reported
unrealistic anomalies in shipped pairs, so all 204 pairs
were re-judged from scratch against their form videos
under the standing gates (form, identity on enlarged
crops, equipment physics, semantic claims). 117 passed
as shipped; 87 pairs were replaced in the isolated photo
round and are integrated here: 71 regenerated or
re-picked pairs derived byte-exactly from the round's
masters, 4 seam-repaired pairs, and 12 original pairs
that had shipped in reverse order, restored to
start-then-peak. 42 of the replaced pairs were
originals, so the store's honest split is now 63
exercises with original photographs and 141 with
created pairs — the store header, the Library footer
and Settings > About say so plainly. Bulgarian split
squat's new pair is the dumbbell variation its card
names, so its "Guide shows barbell variation" tip
sentence and its variation warning are removed. No
code, data-shape or coach changes: user data is
untouched, and the other 235 photo values are
byte-identical to v124.
**v124 — the plate calculator learns how each machine
loads (owner, 2026-12-23).** v123 gave all six
plate-loaded machines the leg-press treatment, and the
owner's seated calf raise screenshot showed why that is
wrong: he loaded 2×45 + 35 = 125 lb on the machine's ONE
front post, and the calculator answered 35/25/2.5 "per
side" and called the machine a sled. The six now split
by loading geometry. Leg press, leg press calf raise
and hack squat are sleds — two posts, plates per side,
the v123 behaviour and wording unchanged. Pendulum
squat loads per side on a swinging arm, so its wording
says "machine", never "sled". Belt squat and seated
calf raise take every plate on one central post: the
row reads "Plates to load", the calculator never halves
and never says "per side", and its list is the whole
load on the post (125 lb → 45, 45, 35). Single-post
math stays inside Coach.platesPerSide: the call passes
the target doubled with a zero bar, which makes its
per-side answer the one-post list, and the achieved and
exact figures are re-derived from the returned plates
so the doubled numbers never reach the screen.
Barbell mode renders byte-for-byte as v123. No data
shape changes; coach.js and the photo store are
byte-identical to v123, and the stylesheet is untouched.
**v123 — the plate calculator reaches plate-loaded
machines (owner, 2026-12-23).** The Plates per side row
in an exercise's More options sheet used to render only
for Barbell exercises, so on Leg press — mid-workout,
owner screenshot — there was no way to open the
calculator at all, even though the coach already speaks
of leg press load as plates "on top" of the sled and the
weight is logged that way. The row now also appears for
exactly the six plate-loaded machines (leg press, leg
press calf raise, hack squat, pendulum squat, belt
squat, seated calf raise), gated on an explicit id list
— every other Machine exercise in the library is
pin-loaded and stays out. For those six the calculator
runs in a plates mode: Coach.platesPerSide with a 0 lb
bar and no collars (verified in coach.js first: num(0)
is 0, not null, so the Settings bar weight never leaks
in), the Settings still supplying the plate
denominations. The line under the title says the load
is plates only and that the sled itself is not counted,
matching how the weight is logged; the empty state
reads "No plates needed." Set chips, the steppers and
the closest-option hint run on the same code paths, and
Barbell mode renders byte-for-byte as v122. No data
shape changes; coach.js and the photo store are
byte-identical to v122, and the stylesheet is untouched.
**v122 — the grey numbers are last time's, and Fill can
be undone (owner, 2026-12-22).** Two changes in the set
rows. First, the reps placeholder: it used to be the
coach's per-set target, which could sit flat (6/6/6) over
a session that actually went 6/7/5 — a target wearing
last time's clothes. It now mirrors the previous
session's reps for that set, from the same done working
sets Fill from last time copies; the coach target remains
only where a set has no last time to mirror (the first
time, or a set beyond last time's count), and edit mode
is unchanged. The placeholder is still never a value —
Done still refuses a blank reps field, so nothing is
logged that did not happen — and the Today's target card
and every other reader of the hint's targets are
untouched. Timed exercises mirror seconds the same way,
through the same field. Second, Fill from last time
carries an Undo on its toast (the existing action-toast
pattern): the fill first deep-snapshots the exercise's
sets and its coach hint — the fill deletes the hint, so
Undo restores both — and Undo lives only while the toast
lives. If the sets or the hint changed after the fill,
Undo declines with a sentence rather than stomping newer
work, the trim-undo rule. The round also audited the
whole coach family against current practice (double
progression, the Epley/Brzycki mean with its 1–10 rep
headline window, RIR-gated effort branches, the rest
floors, the warm-up ramp, plateau and deload thresholds)
and found it already in line; the candidate changes that
would move a prescription (intra-session adjustment, a
rep-range-scaled warm-up ramp, per-set RIR) are recorded
as proposals in the round notes, not shipped silently.
Third, the Core Strength Score is gone. Its composite
averaged per-exercise percent changes against the first
session inside a sliding 28-day window, with the single
best set as the metric — so bodyweight work done at the
top of its rep range read +0% forever (the owner's
oblique crunches, trained the day before, showed zero),
total work was invisible, and a lone recent session
vanished for want of a second one in the window. Core
progress replaces it: each core exercise's last two
sessions side by side — best set, total reps or total
work, sets and dates — with the state word comparing
total work, and holding at the top of the prescribed
range named as holding, in words. No data shape changes;
coach.js and the photo store are
byte-identical to v121.
**v121 — the picker's filters fold away, and Done is
reachable where the picker actually opens (owner
screenshots, 2026-12-22).** The builder's Add an exercise
picker rendered its twenty muscle chips fully expanded
inside the card, with the sliders/count bar below them, so
the first screen of the picker was all chips. The chips
now sit in a filter region that starts closed on load,
behind one Filters bar directly under Search — the
Programs page pattern (sliders icon, "Filters", count,
chevron) — and the old static count bar is folded into it,
so there is one bar, not two. The picker card sits inside
the day card, so its bar is narrower than the page bars:
at phone widths the count takes its own full-width row
inside the bar rather than running under Clear all (the
gate's bar measure caught the one-line form overflowing,
and its wrap censuses keep the toggle itself to one line
at every width; from 560px up the bar is the sibling
form exactly, count inside the toggle). The closed bar
surfaces the
active muscle in its count ("Quads, 25 of 204 exercises")
with the active-filter badge and Clear all, so an active
filter is never invisible. The panel state is in-memory
per session, like the Library and Programs panels. M96
drives the whole path by taps. The same screenshots
showed the deeper miss: the picker opens inline in the
builder page, below the details card and the day being
built, and Done sat past the visible area with the list
running under the tab bar — v120's M95 had measured the
picker scrolled to the top of the screen, a state the
owner never sees. Opening the picker now scrolls the
picker card into view, and adding an exercise re-aligns
it (the day grows above the picker and would push Done
back out of frame); Done is in the viewport and clear of
the tab bar from the moment the picker opens, with no
page scroll needed. M97 renders the full builder page
exactly as it opens and never scrolls for the app. An
app-wide census of filter and chip groups found no other
filter that loads expanded: the Library and Programs
panels already follow the rule, and the remaining chip
groups are form choices and set tools, not filters. No
data code, no state shape, no photo bytes change.

**v120 — text actions and the reachable Done (owner
screenshots, 2026-12-22).** Two underlined white links on
the owner's phone (the library's Back, the plan page's Exercise
library link) turned out to be a class: a census of the
rendered app (computed style, every screen in the matrix,
both themes, populated states) found 29 underlined text
actions in five rules. Text actions now carry the standard
treatment — the Swap / dismiss-text family: accent colour,
no underline, feedback is a fade. The quiet family takes the
accent (its v77 full-strength colour goes; the destructive
quiet-danger variants keep their red); the diet text links
keep their accent and lose only the underline; Remove all
abs and the swap sheet's Don't suggest lose the v64-era
underline that was their tappability device (Don't suggest
keeps its muted colour, matched to its Unhide pair — accent
for that pair is the owner's open call). The one underline
that stays is the Free Exercise DB attribution link in
Settings: a true external hyperlink in prose, flagged for
the owner's call, not silently restyled. M94 censuses
underlined text actions across the matrix and asserts zero.
The builder's Add an exercise picker also changes shape:
its 204-row list used to run in page flow with Done only at
the very bottom; the list now scrolls inside its own card
and Done sits in the card footer, reachable at any scroll
position — header, scrolling list, footer, nothing floating
over content. M95 measures it with the full list populated.
No data code, no state shape, no photo bytes change.

**v119 — the styling audit round (icons, pairs, folds,
worst-case rows).** Five owner screenshots from one evening,
each a class, each now a census. Icons: the set gains five
glyphs in its own Lucide geometry (history, link, unlink,
trenddown, building). Fill from last time's empty tile was
a row asking for a glyph the set did not have — history is
that glyph, a clock running backwards, distinct from Swap's
arrows and the history chart. The superset family leaves
layers to Plates per side alone (Pair with next and Add to
this superset take link, Unpair takes unlink); Easier
session leaves the moon to Low energy and takes trenddown;
the travel sheet's Hotel gym leaves the dumbbell to
Dumbbells only and takes building. M90 censuses every
described row in every sheet, statically and driven: one
tile, a real glyph in it, no glyph shared by two actions
in one sheet. The rescue pair: Shorten workout was a ghost
beside Change workout's secondary, and it wrapped on the
owner's phone while the v118 census read zero — the census
never rendered the over-budget state that carries the bar,
and desktop Chromium sets the label narrower than the
phone's engine. Shorten now takes the pair's secondary
treatment in the markup; both buttons sit on the floor
height token with nowrap, and at phone widths the action
row takes the bar's full width as an equal-column grid,
stacking to one column at 360px. M85 is strengthened to
match: the over-budget and populated-builder states join
the census, the allocated-layout states re-run at 94% of
the phone widths as a metric margin, and the census also
runs in WebKit; M86 gains the pair itself. Exercise
library sat at half width under the full-width date bar:
a lone action in its row now takes the row, and M91
censuses lone actions app-wide with named exceptions (the
set-done cell control, the quiet row, modal buttons).
Dropdown defaults follow the classification the research
supports: reference-class cards (the rest suggestion, the
plateau line) start folded on load behind their named
Show row; task content (Today's target) keeps its
default, and an explicit Show marks the card open for the
session in the same in-memory fold map — nothing is
persisted, and a suggestion the user folded by hand still
reappears when its content changes. M92 asserts the
defaults, every reference <details> closed on load, and
the card family's one padding rhythm (12 vertical, 14
horizontal — the fold family and the rescue bars now
share it, so a card no longer jumps sideways as it
folds); short coach bodies balance their lines instead
of stranding a word, and the target icon is measured
against its first text line. The builder's added-exercise
row crushed names mid-word into a narrow column beside
the steppers: the name and its sub-line now take the
row's full width with the control cluster underneath on
the same left edge, its rows wrapping instead of
squeezing and its buttons never shrinking; M93 renders
the builder with the library's five longest names and a
superset pair and fails any text over 25 characters
sitting in a box under 90px wide, anywhere on the page.
No data or state-shape change anywhere; the only new
state is a source constant naming the default-fold kinds
beside the in-memory fold map. Exhibits M90 (icon
census), M91 (lone-action width), M92 (disclosure
defaults + card rhythm) and M93 (worst-case rows) guard
the round, with M85/M86/M87 amended as above. No photo
bytes changed.
**v118 — Proposal B and the one-line round (the AAA
tightening).** The expanded exercise card keeps its photos,
form cue, video, coach target, Last line, rest picker, set
table and set tools — and loses its button grid: Swap
exercise, Fill from last time, Full history and records,
Add warm-up sets, Plates per side and (for abs/added
exercises) Remove now live in the More options sheet as
described action rows behind the one full-width door, under
an honest intro ("Exercise tools, in plain words. The set
table stays on the card."). No label was shortened, nothing
was deleted, and M88's reachability census proves every
moved action still lands in two taps. The eight Class A
two-line CTA defects are fixed app-wide by layout, per
pattern P1 (width -> sheet row -> stack -> shorten last;
the last never fired): the Home hero pair stacks full-width
on phone widths, the Health import pair stacks, the
manual-entry button takes its row at 360px and down, the
Library/Programs filter toggles put the count at the right
edge on the label's own line box, the exercise-page chart
switch takes a full-width row of two equal cells, and the
Diet quick-add chips take an equal-cell row of their own.
The rest-suggestion card family (rest suggestion, its
override line, the coach target banner, the plateau line)
gains a per-session Hide/Show fold: a name row with a
fade-only Hide text action, a 44px folded row, state in
memory only (a content signature in _v118Fold — a changed
suggestion reappears expanded; nothing is persisted, and
Hide is never the 28-day snooze). The swap sheet's ranked
list opens at the first 6 candidates behind a "Show all N
options" row. Progress muscle rows carry status only; the
set range moved into the muscle detail sheet (the row's
aria-label keeps it). Button heights converge on four role
tokens (--btn-h-primary 52, --btn-h-standard 48,
--btn-h-compact 46, --btn-h-floor 44); the one true
convergence is the sheet action buttons, 50 -> 48.
Described action rows lose their chevron (the M89
anatomy: one 38px icon tile, a one-line title, a detail,
no chevron). No data or state-shape change anywhere; the
only new state is the in-memory fold map. Exhibits M85
(one-line census), M86 (pair symmetry), M87 (hide/show),
M88 (reachability) and M89 (row anatomy) guard the round.
No photo bytes changed.
**v117 — the rest timer's actions form one rail.** The
owner's screenshot (2026-12-21) showed the rest float's two
actions reading as strays: + 15 sec high, Skip low, dead
air between them. Measured on the v116 bytes they were not
a pair at all -- 78px against 55px wide, each pushed right
by its own auto margin (207px apart at tablet width), and
one longer Next line away from wrapping into the stagger
in the screenshot. The float is now two columns that share
their edges: the text block (.rest-main) stretches over
the rail's height and spreads label, countdown and next-up
across it, and the rail (.rest-actions) stacks both actions
at one width and one height with a single 8px gap; the
stray auto margins and the phone-width wrap are gone.
Behaviour is untouched -- same actions, same next-up logic,
same wake lock. Exhibit M84 measures the geometry (equal
widths and heights, shared top and bottom edges, the 8px
gap, no dead band) in both themes at phone, tablet and
desktop widths. No photo bytes changed; the stylesheet
stayed inside its budget on a cascade-verified collapse
pass plus trims to two stale banner comments (v58, v59 --
prose only, no declaration touched).
**v116 — every photo fits its frame, and the full-library
photo pass (the owner's standard).** Two owner directives
land together. First, the fit fix: no photo may be cropped
by its frame on any surface. The audit found five surfaces
rendering exercise photos; the pair grids (workout card,
exercise page) already fit whole, but the Library guide
cards cropped a sliver, the workout-card thumbnail showed
only about two-thirds of the photo's width, the picker-row
thumbnails about two-thirds, and the History detail image
about three-quarters. All now fit the whole photo inside
the frame (contain), with the band taking the card's own
photo background — no black bars. The gate proves it
geometrically with exhibit M83. Second, the pass: all 204
pairs were judged as shipped against the owner's bar —
professional, clean, realistic; the photo shows the
exercise its card names; the lifter fully in frame; no
watermarks or branding; no baked-in distortion; movement
semantics matching the exercise's own form claims. 26
pairs failed. Nine originals take their v113 created pairs
(lat pulldown, pallof press — the v115 reframe itself
cropped the lifter — crunch flies and t-bar row,
watermarked or miscropped among them, hanging leg raise,
ab wheel rollout, mountain climbers, push press, cable
rear delt fly); dead bug and incline dumbbell fly take
their surgical corrections13 pairs; ten exercises carry
newly created corrections14 pairs verified against their
claims on enlarged crops (chin-up, bicycle crunch, belt
squat, machine lateral raise, zottman curl, reverse
dumbbell curl, smith machine bench press, meadows row,
pistol squat, kettlebell clean). Five regenerations did
not pass within their budget and keep their previous pairs,
named on the open list: donkey calf raise, overhead
dumbbell triceps extension, dumbbell kickback, power
clean, single-leg calf raise. Exactly 42 photo values
differ from v115; data, videos and behaviour otherwise
unchanged.
**v115 — aspect-ratio swaps and one reframe (the owner's
rule).** Reviewing the restored library, the owner set the
rule for originals that do not fit the app's 3:2 frame: ones
that are stretched can use the created photos — unless the
original can be enhanced to fit properly. Because every
stored frame is already 480x320, the stretch is baked in
from the original store's build, so each original's aspect
was measured at its source: all 1,746 images of the Free
Exercise DB dataset at the pinned commit (1970b4a8…) were
downloaded and every stored frame was matched to its source
image by whole-corpus comparison. Of the 119 restored
exercises, 112 matched sources sit at 3:2 within half a
percent and stand untouched; three (bicycle crunch, crunch
flies, t-bar row) trace to a different source than the
dataset — no source aspect can be measured for them and
their frames show no visible distortion — and four were
genuinely off-ratio. Pallof press (16:9 source) is
reframed from its original by a subject-aware crop to 3:2,
verified frame by frame at full size (the machine, the
cable and the lifter whole in both frames); bulgarian split
squat (2:3 portrait — the pair from the owner's screenshot),
hack squat (square) and dead bug (16:9, its peak frame's
subject wider than any 3:2 window) could not be cropped
without cutting the lifter, so they take their v113 created
pairs, byte-for-byte, under the rule. Exactly eight photo
values differ from v114; everything else — data, videos,
behaviour — is byte-identical to it. The gate's worked
example is the bulgarian card (M82).
**v114 — the original photos restored (the owner's
decision).** After v113 completed the created-photo library,
the owner reviewed it and rejected the direction: the
created pairs kept arriving with movement errors his own
checks caught (a leg curl's feet on the wrong side of the
roller, a dumbbell fly's handles rotated out of the neutral
grip, a dead bug photographed same-side instead of opposite
arm to opposite leg), and a semantic audit of the shipped
pairs then failed 22 more against their own exercises'
claims. His instruction: go back to the original photos, and
keep created photos only for the exercises that never had
originals. So v114 restores, byte-for-byte, the original
photographs for the 119 exercises that had them — the store
as it stood at the v99 commit (ce09e7c3; the file was
fetched back through the GitHub connector and verified by
its git blob hash, 7c70b058…, and against the local pristine
v99 copy) — and keeps the v113 created pairs, byte-for-byte,
for the other 85 exercises: 408 keys in total, no exercise
photo-less, every video value unchanged from v109. The
provenance caveat stands as it was recorded in the v100
licence review and was put to the owner before he decided:
the dataset's upstream author disclaims owning the scraped
images and advises against commercial use; the owner
accepted that for his personal app. Also in v114: the
exercise named "Dumbbell flye" is renamed "Dumbbell fly"
(name field only — the id db-flye is unchanged and history
keyed to it is untouched; a library-wide census found it
the only "flye" spelling in any exercise name), and the
photo credits are corrected wherever they appear (the store
header, the Library footer and Settings > About now state
plainly that most photos come from the Free Exercise DB
open dataset and the rest were created for Forge — the
v100–v113 all-created wording does not survive). Of the 26
semantically flagged exercises, 15 are in the restored
bucket (their original photos replace the flagged created
pairs) and 11 are in the created bucket (belt squat,
dumbbell kickback, kettlebell clean, machine lateral raise,
meadows row, overhead dumbbell triceps extension, pistol
squat, power clean, reverse dumbbell curl, smith machine
bench press, incline dumbbell fly) — those 11 keep their
current created pairs as they are, under the owner's stop
instruction; their flags stay on the open list. The store
stays in its three transport-sized parts (the restored
originals are smaller per photo, so the parts shrink to
roughly 2.9 MB each).
**v113 — the last photo: seated cable lateral raise,
and the library complete.** v110's final pass pulled this
pair on the anomaly checklist: frame 0's cables terminated
at the shoes instead of reaching the low pulleys. The
corrections11 fix round re-inspected the sweep pair and
found its frame 0's own cables also terminated at the shoes
on enlarged crops, then spent six generator attempts (four
generations, two edits) that all failed the cable-continuity
crop — at the low start position the generator substitutes
shoe- or floor-terminating segments for the short crossed
runs. Fix round 2 worked the recorded deterministic route:
the wrong segments erased by traced-polyline diffusion
inpaint, the two correct lines drawn with an eight-step
profile sampled from frame 1's own rendered cables,
endpoints measured numerically to the pulley discs' rims
with the tips tucked into the groove, a darkening notch
where the rear line passes behind the front line at the
crossing, one small shoe-edge graft from a single
tightly-scoped edit, and the white sole accents darkened
deterministically on both frames. Before shipping, this round's independent final pass judged the pair exactly as it ships — three judges on the shipped derivatives with enlarged crops — and the named check was cable continuity: frame 0's composited cables had to run continuously from the carabiner cluster to the measured pulley rims, cross with the occlusion notch, and show no drawn or composite artifacts at enlargement, in both frames. It passed with all three judges (continuity, geometry, identity on head and feet crops, and the anomaly checklist all clean). 408 photos
resolve — all 204 exercises carry pairs, none on the
placeholder — and every exercise keeps its verified form
video from v109 (the census asserts 204 of 204 non-empty
and byte-identical to v112; this round changed no video
value). The 406 standing photo keys are byte-identical to
v112 (the census proves it against the v112 manifest), and
the store stays in its three transport-sized parts.
**v112 — one photo: the assisted pull-up's measured
peak.** v110's final pass pulled the pull-up / assisted /
pulldown machine on geometry: its frame 1 was a mid-rep
position, the chin not over the bar. The first fix
(production/corrections11) passed the production line's
verification and was built as v111 — and that round's
independent final pass FAILED it on adjudicated measurement
(in the enlarged chin/bar crop the chin tip sat below the
bar line, the bar crossing between mouth and chin), so the
pair was pulled back and v111 never shipped. The second fix
round (production/corrections12) remade frame 1 only, with
frame 0 — which had passed every gate — standing as the
scene anchor, carried byte-identical; every candidate was
judged BY MEASUREMENT under the same protocol, the chin tip
clearly above the bar's top edge with visible daylight,
borderline failing: a regression to eye level, an edit that
never moved the lifter, and a borderline clearance of about
5 master pixels were all measured and rejected before the
chest-to-bar generation landed. Before shipping, an independent final pass re-judged the one new pair exactly as it ships (geometry against the form video's start and peak, identity on enlarged head AND feet crops, the anomaly checklist), with the named geometry check judged BY MEASUREMENT under the adjudication protocol that failed the corrections11 pair in v111: on an enlarged chin/bar crop from the master, the chin tip must sit clearly above the bar's top edge with a daylight band. Three independent judges and the round lead measured it independently — five measurements in all, putting the chin tip 13 to 17 master pixels above the bar's top edge, the bar at neck-base/upper-chest level, head upright, elbows driven down — and the pair passed all three gates unanimously. 406 photos
resolve — 203 of the 204 exercises carry pairs, seated cable
lateral raise alone on the placeholder while its replacement
is worked in a parallel fix round — and every exercise keeps
its verified form video from v109 (the census asserts 204 of
204 non-empty and byte-identical to v110; this round changed
no video value). The 404 standing photo keys are
byte-identical to v110 (the census proves it against the
v110 manifest), and the store stays in its three
transport-sized parts. v112 succeeds v110 directly; v111
stands in its round notes as a built, gated and pulled round
that never shipped.
**v110 — the completion round: twelve of the last
fourteen photos.** The owner's word after the sweep was "No
exceptions" — every exercise ends with a passing photo pair
and a verified form video, a placeholder is only ever a
temporary state while an exercise is being worked, and no
exercise is dropped from the library to close the list.
v109 left fourteen exercises on the placeholder: leg press
calf raise and single-leg calf raise, pulled by the sweep's
geometry gate (the working foot whole and flat where the
exercise needs the heel dropped off an edge), and twelve
whose sweep pairs the final pass pulled on the identity
gate (demonstrator drift on enlarged crops — seven of the
twelve hid in the footwear: white soles, white socks).
Twelve of the fourteen ship here; this round's own final
pass pulled two of the fourteen back to the placeholder —
the pull-up / assisted / pulldown machine on geometry
(its frame 1 is a mid-rep position, chin not over the bar)
and seated cable lateral raise on the anomaly checklist
(its frame-0 cables terminate at the shoes instead of
reaching the low pulleys) — both confirmed on enlarged
master crops, both staying on the open list with named
next strategies; a placeholder is a temporary state for an
exercise being actively worked, never an accepted final
state. The two calf raises come from the
escalation rounds (production/corrections9): leg press calf
raise's horizontal-sled side view landed once a generation
with the right geometry but the wrong man was repaired by a
head-only identity edit that left the verified feet
untouched, and a heel-raise edit of that verified start
produced the peak; single-leg calf raise fell to the route
that cracked donkey calf raise — generation guided only by
frames extracted from a real form video, which fixed the
stance (the step treated as an edge, not a floor) so the
heel-below-step start finally rendered, composited with its
verified peak. The twelve come from the identity round
(production/corrections10): each regenerated from its sweep
pair with identity as the first check on enlarged head AND
feet crops — the locked-template man, black shoes, dark
soles, no white socks — the drift this family hid in the
footwear now a named crop in the gate. Before shipping, an independent final pass re-judged all fourteen new pairs exactly as they ship (geometry against the form video's start and peak, identity on enlarged head AND feet crops, the anomaly checklist): twelve passed and two were pulled back to the placeholder — the pull-up / assisted / pulldown machine on geometry (frame 1 is a mid-rep position, the chin not over the bar) and seated cable lateral raise on the anomaly checklist (frame 0's cables terminate at the shoes instead of reaching the low pulleys) — both confirmed by the round lead on enlarged master crops, and both stay on the open list with named next strategies. 404 photos
resolve — 202 of the 204 exercises carry pairs, the two
named above on the placeholder — and every exercise keeps
its verified form video from v109 (the census asserts 204
of 204 non-empty and byte-identical to v109; this round
changed no video value). The 380 standing keys are
byte-identical to v109 (the census proves it against the
v109 manifest), and the store stays in its three
transport-sized parts.
**v109 — the video-referenced sweep, and a video for every
exercise.** The owner's own sweep through the live library
found anomalies the stills-based rounds had passed — above
all demonstrator drift, a different man in a different room
on pairs earlier rounds had verified — plus exercises with
no form video, and he ordered every photo made perfect
against the videos and other apps that show these workouts,
with a video for every workout. The sweep that followed
re-judged all 201 photographed pairs against a reputable
form VIDEO's documented start and peak positions (motion
shows the true positions; stills alone had let wrong
geometry pass), with the demonstrator's identity as a
separate gate on enlarged head crops against the locked
template (same man, same plain studio) and the seam and
anomaly checklist on every pair: 44 pairs stood, 155 were
regenerated under the new standard and ship from
production/corrections8/, and two failed the geometry gate
outright — leg press calf raise and single-leg calf raise,
both on the heel-off-an-edge geometry (the working foot
whole and flat where the exercise needs the heel dropped
off the plate's or the step's edge, in both frames) — so
their pairs are pulled and they show the placeholder while
replacements are worked on the open list; a placeholder is
a temporary state for an exercise being actively worked,
never an accepted final state. The three exercises the
full reset had left photo-less were completed by the
escalation rounds after it and ship here:
z-press (its start frame's palms-up cradle turned into a
true overhand rack grip, bar in front of the shoulders at
collarbone level, using the verified peak frame's hands as
the grip reference), donkey calf raise (a form video showed
the real stance is compact — feet on a low flat platform
almost directly below the hips — which finally made the
heel-drop position reachable, and one heel-down edit of the
verified peak scene landed the true bottom), and barbell
standing calf raise (a two-reference pair from one scene:
both balls on the block's back edge with both heels
hanging below it to start, heels raised clear of the
block's top surface at the peak). Videos: every exercise's
form-video link was censused and verified end to end — the
37 empty fields filled and 6 wrong links replaced (an
ab-wheel rollout link that pointed at a list article, a
barbell glute bridge that pointed at the bodyweight page,
a preacher-curl link that redirected to a comparison
article, two seated lateral raises that pointed at their
standing variants, a skullcrusher link that pointed at a
workout article) — so all 204 exercises now carry a
working form video of the exact exercise, and the gate's
video census asserts exactly that (204 of 204 non-empty,
exactly the manifest's 43 values changed, the other 161
byte-identical). Before shipping, a final pass re-judged the 158 new pairs exactly as they ship — geometry against the form video, identity on enlarged crops (head AND feet), the anomaly checklist: 146 passed, and 12 were pulled for demonstrator drift the earlier gates had missed (white-soled shoes, white socks, a different man — seven of the twelve hid in the footwear, so the foot zone is now a named crop in the identity gate). 380 photos
resolve; the 44 pairs the sweep kept and every other
untouched key are byte-identical to v108 (the census
proves both against the v108 manifest), and the store
stays in its three transport-sized parts.
**v108 — the full-library photo reset.** On the owner's
order, every one of the 204 exercises was re-judged against
a REAL photo of the exercise (the preserved old-photo set,
staged real photos, or the reference sheet's cited ExRx /
ACE / NSCA-SBS / manufacturer sources) plus the reference
sheet's contact geometry; previous rounds' passes did not
carry over. 132 pairs matched their real reference exactly
as-is and are byte-identical here. 69 pairs were regenerated
to an exact match and ship from production/corrections6/:
the grip flips the reset caught by crop-checking hands
against the real photos (chin-up had shipped with a pronated
pull-up grip — now supinated; hammer-curl with a supinated
standard-curl grip — now neutral, dumbbells vertical like
hammers); leg press calf raise's pair, which showed full
soles flat mid-plate and read as a leg press, is now a 45°
sled pair with the heels off the plate's lower edge;
barbell bench press's peak, which held the bar over the
neck/face, now rests it at the sternum; demonstrator and
template drift (a buzz-cut or bearded demonstrator copied
from a reference photo, a wristwatch, a home doorway instead
of the studio) was regenerated back to the locked template;
and the white diptych seam columns the reset found endemic
in the earlier masters were repaired or regenerated away —
the seam scan stands clean on all 402 shipped frames. One
pair was pulled: z-press's start frame carried the bar
behind the neck with a palms-up grip, every regeneration
attempt rendered the same palms-up front-rack cradle instead
of the overhand grip, and no passing pair exists yet, so the
exercise shows the placeholder until one passes (its next
strategies are on the open list, with donkey calf raise's
and barbell standing calf raise's). Before shipping, a final
pass re-judged the 69 new pairs exactly as they ship, on
natural movement and proper equipment use, with enlarged
crops for the named fixes: all 69 passed, none pulled. 402
photos resolve; every key outside the reset set is
byte-identical to v107 and only z-press's two keys left (the
census proves both against the v107 manifest), and the store
stays in its three transport-sized parts.
**v107 — the escalation round-2 completions.** The five
exercises still photo-less after v106 were attacked again,
each from the next strategy its open-list entry recorded.
Three passed at the raised photo bar (10/10 quality, 100%
realistic) and ship here. Seated leg curl: its peak frame
was solved in the first escalation round, and round 2
generated the matching start frame in the same scene — the
roller LOW behind the ankles at the Achilles, after "behind
the ankles" phrasing twice rendered a roller on top of the
ankles. Seated calf raise: a rear three-quarter pair matched
to a real bottom-position photo of the machine — balls of
the feet on the angled plate with the heels at the plate's
low end to start, heels raised on the balls at the peak.
Leg curl returns with a brand-new pair in a true side view,
replacing the pair the owner rejected on 2026-12-18: the
start frame's roller sits unmistakably behind the Achilles
with the legs NOT resting on it (the enlarged-crop check in
the round's final pass applies his mirror rule — extension
is pad in front of the ankles, curl is pad behind them,
heels pulling down and back under the seat), and the peak
has the heels tucked under the seat. Before shipping, a
final pass re-judged the three new pairs exactly as they
ship, on natural movement and proper equipment use: all
three passed, none pulled. Two exercises are photo-less
after this round — donkey calf raise and barbell standing
calf raise, the last two on the open list, each with its
next strategy recorded there; the generator's one isolated
blind spot remains the calf-raise start frame's
heel-below-edge geometry. 404 photos resolve; every key
that stands from v106 is byte-identical and no key left
(the census proves both against the v106 manifest), and
the store stays in its three transport-sized parts.
**v106 — the escalation-round completions.** The twenty
exercises still photo-less after v105 were attacked again,
each from the next strategy its open-list entry recorded.
Sixteen passed at the raised photo bar (10/10 quality, 100%
realistic) and ship here: the fifteen whose pairs v105's
final pass pulled or which had never passed — barbell
overhead triceps extension, barbell wrist curl, cable triceps
kickback, captain's chair knee raise, decline cable fly,
dragon flag, dumbbell wrist curl, hip adduction machine, leg
press calf raise, lying leg curl, machine triceps extension,
overhead cable triceps extension, pallof press, reverse
barbell curl and reverse dumbbell wrist curl — and single-leg
calf raise, which was held out of the library in v102 for
lack of a passing pair and now joins it as the 204th exercise
with its expansion-spec record (calves, dumbbells, library
only; no program references it). Leg press calf raise's pair
ends an 18-plus-attempt run across every round: heels dropped
below the footplate's edge at the start, ankles only moving.
Before shipping, a final pass re-judged the sixteen new pairs
exactly as they ship, on natural movement and proper
equipment use: all sixteen passed, none pulled. One
definition is worth stating plainly: decline cable fly is
this library's standing high-to-low cable fly (both pulleys
high, handles swept down to meet in front of the hips — the
record's own form tip, and the reference sheet's corrected
entry); v105's final pass pulled it against the lying
decline-bench reading, and the escalation pair matches the
standing definition frame for frame. Five exercises are
photo-less after this round. Four are still open — seated leg
curl, donkey calf raise, barbell standing calf raise and
seated calf raise — each with its next strategy on the open
list; the generator's one isolated blind spot is the
calf-raise start frame's heel-below-edge geometry. The fifth
is leg curl, whose shipped pair comes OUT in this round on
the owner's own screenshot verdict (2026-12-18): in Position 1
the legs still read as resting over the roller instead of
the roller sitting behind the ankles at the Achilles, and a
pair he rejects does not stay up — his read overrules the
v105 verification of that pair, recorded here plainly. 398
photos resolve; every key that stands from v105 is
byte-identical and leg curl's two keys are the only ones
that left (the census proves both against the v105
manifest), and the store stays in its three transport-sized
parts.
**v105 — the reference-guided photos.** Three setup and
orientation defects in a row (the leg curl's roller placement,
the chest-supported row's bench, the lat pulldown's facing)
passed the text-based checks and were caught from screenshots,
so this round changed the method: every pair in the library
was regenerated or re-proven with a REAL photo of the exercise
as the visual guide, under the raised photo bar (10/10 quality,
100% realistic — anything short goes to the placeholder, never
shipped close-enough). 195 pairs were regenerated in the
locked studio template and passed against their real
references. Lat pulldown and chest-supported row, pulled in
v104, return with reference-guided pairs: the pulldown
subject now faces the machine with the thigh pads resting on
top of the thighs, and the row's incline bench is supported at
both ends. Dead bug, reverse pec deck and standing calf raise
also return with passing pairs. Before shipping, a FINAL PASS
re-judged every pair exactly as it would ship — all 198 — on
two questions: is the movement perfectly natural, and is the
equipment (machine, bench, cables, pads) used properly. 184
passed; 14 were pulled to the placeholder with the specific
failure recorded in the round's notes: donkey calf raise and
barbell standing calf raise (heels fully supported at the
start, no heel drop), decline cable fly (a standing fly, not
the lying decline movement), overhead cable triceps extension
(the rope rendered as one straight extension of the cable in
the start frame), machine triceps extension (the movement
shown is an overhead press), reverse barbell curl and barbell
wrist curl (the grip flips mid-pair), dumbbell wrist curl
(the two sides at incoherent positions at peak), captain's
chair knee raise (forearms off the arm pads), pallof press
(the peak reaches along the cable line instead of pressing
against it), lying leg curl (the roller leaves the ankles at
peak), dragon flag (reads as a bench leg raise, not a
cantilever from the shoulders), cable triceps kickback (the
cable never reaches the handle at peak) and barbell overhead
triceps extension (the peak reads as a behind-neck press).
Two of the pulled pairs (donkey calf raise, dragon flag) had
been re-verified against their references earlier in the
round; the final pass superseded that verdict, and only sissy
squat's pair stands byte-identical to v104. Nineteen
exercises are photo-less in total — the fourteen above plus
hip adduction machine (the round could not pass a new pair
and rejected the shipped one), leg press calf raise, reverse
dumbbell wrist curl, seated calf raise and seated leg curl —
each with a named next strategy in the round's report; the
placeholder is a holding state, not a final answer. 368
photos resolve; the census proves the scope against the v104
manifest. The store stays in its three transport-sized parts.
**v104 — the reference-audit fixes.** The v103 physics audit
still missed wrong-setup geometry (the trigger: the library's leg
curl pair, where the ankle roller sat on top of the shins like a
leg extension). The re-audit therefore built a reference sheet
FIRST — authoritative mechanics for every library exercise,
contact geometry stated explicitly, a source cited per exercise
— then re-inspected every pair against it: 162 matched, 34 were
fixed and re-verified, 6 could not be fixed. This round ships
the fixes and removes the failures. Dead bug, standing
calf raise, seated calf raise and reverse pec deck lose theirs
(`images: []`, "No photo yet" placeholder, nothing substituted,
history untouched). Seated leg curl stays photo-less: its
corrected pair failed the reference-guided run at the raised
bar (the peak frame flips the roller in front of the shins —
the same defect class as the leg curl complaint), so it is
held for the next round rather than shipped close-enough.
Three pairs flagged with annotated
screenshots were re-verified frame by frame under the raised
photo bar set the same day — 10/10 quality, 100% realistic,
any doubt goes to the placeholder: leg curl PASSES (thigh pad on
top of the thighs; ankle roller behind the ankles at the
Achilles in both frames, never on top of the shins; at the peak
the heels tuck down and back under the seat with the feet off
the floor) and ships; lat pulldown FAILS (the corrected pair has
the subject facing away from the machine tower, with the thigh
pads beside the hips instead of on top of the thighs — the same
defects circled in the live photo) and is pulled; the
chest-supported row pair FAILS (the incline bench's raised end
has no frame support beneath it in either frame — the bench
reads floating) and is pulled. Both pulled pairs are held for
reference-guided regeneration. Ten exercises are now
photo-less of 203 and 386 photos resolve; every key this round
did not touch is byte-identical to its v103 derivative (the
census proves it against the v103 manifest). The store stays in
its three transport-sized parts.
**v103 — the photo-audit corrections.** The created set's
per-frame verification checked body form but let mechanical
nonsense through (the trigger: the overhead cable triceps
extension's Position 2, where the cable and hands did not
physically connect). A full audit re-checked all 202 pairs on
physics and sense — cables running straight from a pulley to an
attachment the hands actually grip, grips correct in both
frames, equipment coherent across the pair, pads and rollers on
the body part they load, support points in contact. 166 pairs
passed clean; 33 failed pairs were corrected and re-verified
(the corrections live in the audit's corrections set and are
derived through the same seam-cut pipeline, so the census
manifest now records a corrections source for those keys);
3 pairs could not be corrected inside the audit's budget —
barbell wrist curl and reverse dumbbell wrist curl (the grip
kept flipping; wrist-only motion kept collapsing into elbow
flexion) and seated leg curl (the roller pad never landed on
the back of the ankles). Those three pairs are REMOVED: the
records carry `images: []` and show the "No photo yet"
placeholder, exactly like leg press calf raise — nothing is
substituted, and logged history is untouched (sessions name
exercise ids, never photos). Four exercises are now photo-less
of 203; the other 199 pairs resolve as before, and every
unrelated derivative is byte-identical to v102 (the census
proves it against the v102 manifest). The store stays in its
three transport-sized parts.
**v102 — library completion + expansion, and the seam fix.**
Three workstreams, all library content. Photo completion:
barbell bench press and front squat gain their verified
created pairs from the retry round, and the leg press calf
raise's sourced pair is REMOVED — its created pair failed
production honestly, so the exercise carries `images: []` and
shows the photo placeholder. Zero sourced photos remain; the
photos.js header and the Library footer say so plainly.
Nineteen expansion exercises join the library (184 → 203),
each with its created pair, spec taxonomy in `SWAP_INFO`, and
a form tip; single-leg calf raise is held out (no verified
pair — the standing rule). The new core entries ride the
part-driven finisher machinery, with two recorded
adjustments: `hollow-body-hold` is a timed hold (`_v53Timed`
plus a seconds entry in `ABS_OVERRIDES`, the plank
precedent), and `suitcase-carry` is excluded from the
finisher pool by `ABS_POOL_EXCLUDE` (a loaded carry is
prescribed by distance and time, not finisher sets — the
spec's library-only default) while keeping its
core-stability taxonomy. Four programs (12 → 16): Madcow
5×5, AllPro, Strong Curves Bootyful Beginnings, Frankoman's
Dumbbell Only Split. Madcow ships WITHOUT `tm:true` — the tm
engine is the 5/3/1 wave engine end to end (hardcoded waves,
sets forced to 3, the TM sheet bound to the four 5/3/1
lifts), so it cannot express a per-session ramp; the ladder
lives in the progression text and no set weights are
invented (the expansion spec's own §3.3 fallback). Strong
Curves' timed holds ride the id-based `_v53Timed` unchanged.
The seam fix: the generated diptychs carry a pure-white
divider at their centre (measured up to 15 near-white
columns on a frame's seam edge — and for 27 frames the
split point wandered, leaving the band floating up to 43
columns inside the frame), which survived into the v100
derivatives as a thin white line at the right edge of
position 1 and the left edge of position 2 (the Leg
extension card report). Every derivative is now built
with a content-aware seam cut: within a 96-column window
from the seam-side edge, everything up to the deepest
near-white column plus a margin is shaved before the 3:2
cover-crop (per-frame widths in the round's derivative
manifest), and the photos census carries a permanent edge
scan that fails if a seam-side column of any shipped frame
is near-white again. The store's growth
forced a third part (`photos-c.js` / `PHOTOS_C`); the
loader loads and merges all three, and the service worker
precaches all three.
**v101 — the exercise page (level-up wave F6).** Every exercise
now has a dedicated page (`view='exercise'`, detail state
`exerciseDetail`, one level deep like the History and Programs
details — Back button, edge-swipe back, `_v80Depth` 1, locs carry
the detail id): its setup note pinned at the top, a "Next record"
line, the photo pair and form cue, the records block, an all-time
strength chart, and every session it was ever logged in, newest
first, each row opening that session's History detail. The page
is read-only and computes nothing of its own: the records block
is `coachRecordsHtml(id)` verbatim (the same block Progress
shows), the next-record line derives from `Coach.exerciseRecords`
with the coach's own increment (`Coach.incrementFor`) — weighted
exercises aim one increment above the heaviest set, bodyweight
exercises one rep above the best set, and the assisted exercise
aims one increment LESS help (or no help at all when one
increment covers the help left; with no bodyweight on file it
names the least-help target instead, never an invented load) —
and the standards line reuses Proof's own `standards()` rows,
labelled a rounded published estimate. The chart series is
`_v101ChartVals(id, mode, all)`: Progress delegates with `all`
falsy and keeps its recent-12 window byte-identically; the page
passes `all` true for the full history, same toggle, same
`lineChart`, same legend discipline, with contextual empty states
(the other mode has data / reps-only exercise) instead of a
silent blank. Entry points, all labelled "Full history and
records" (the History one is a chevron with that aria-label):
the Library card, the workout card's expanded actions, the
History session detail's exercise rows, and the Progress
strength card for its selected exercise. A never-logged exercise
gets an honest "No sessions yet" state and no chart, records or
history sections. No state shape changes; donor 28 in the data
audit proves a genuine v100 backup lands whole and the page
reads the landed history. Museum exhibit M69 guards the page.

**v100 — the exercise-photos swap.** Every library photo is now a
pair created for Forge (AI-generated in one locked studio style —
same demonstrator, setting and framing — with every frame checked
against the exercise's form notes during production), replacing the
sourced set wholesale: 181 of 184 exercises carry created pairs.
The three whose created pairs failed that check — barbell bench
press, front squat and leg press calf raise — keep their previous
sourced pairs byte-identical until created pairs pass, the owner's
explicit call; photos.js's header and the Library footer both say
exactly that, and no surface claims the whole set is created while
the exceptions remain. The 65 exercises added in v74, which shipped
with empty image lists, gain their `ph:` references; every other
record is untouched and every key is unchanged, so saved data and
the photo patch-in flow never notice. photos.js is regenerated,
never hand-edited (build record in the v100 round notes): 9,424,366 B
against v99's 4,649,023 — 368 images where 238 were, at the same
JPEG quality standard; the created frames carry more fine detail,
so each costs more bytes. It stays lazy-loaded after first paint
and precached under the bumped cache name. Museum exhibit M68
guards the census in the real card UI. **Amendment, before v100
shipped:** the 9,424,366 B single file proved too large for the
push transport (HTTP 413, alone and in the release snapshot), so
the store ships split — `photos.js` (part 1, honest header credit)
and `photos-b.js` (part 2, one-line continuation header) — split
at an exercise boundary with library order preserved across the
two, both precached, both loaded by `_v71LoadPhotos()` and merged
into the one `PHOTOS` object. Plumbing only: no image bytes, no
exercise data and no behaviour changed, and the full gate was
re-run green on the split bytes.

**v99 — session effort and training load (level-up wave F3).**
One optional question at the end of a session, "How hard was
that session?", answered 1-10, stored on the session as
`effort` and cleaned like every other field (whole number
1-10 or absent; absent stays absent, so old backups round-trip
unchanged). The row rides the finish card — the moment the
design names — and the same row on the session's own History
page keeps the rating changeable afterwards; exactly one of
the two renders at a time (the History row steps aside while
the finish card is up). Tapping the lit number again clears
it. Training load is Foster's session RPE — rating x minutes
(Foster et al. 2001; Haddad et al. 2017) — compared as rolling
windows that end today: the last 7 days against a typical
week from the 28 days before, answered in one of four word
bands (`_v99LoadData`), never a score, a percentage or a
ratio. A session counts only with a rating AND a trusted
duration; a missing half is left out, never guessed. The
Progress card appears only with at least four rated sessions
across the 35 days and one in each window — below that, no
surface, the health cards' rule. It sits outside the health
card on purpose: effort is typed in, load is arithmetic, so
the line works in full with no watch or health data at all.
The one coach sentence it can add (harder weeks in a row, or
one much-harder week) is a heads-up that changes nothing.
The rating is private in the RIR class: the share-card model
never reads it and the CSV never carries it, both proven in
the gate. Museum exhibit M67 guards the row and the card.

**v98 — a rest timer you can feel (level-up wave F2).** Three
additions to the existing rest float; the timer's numbers and
behaviour are unchanged. (1) Wake lock: a live session (a draft
that is not an edit of a saved workout) holds the platform's
screen wake lock while the page is visible — `_v98SyncWakeLock`
runs at the end of every render, releases when the page hides
(the platform releases then anyway) and re-asks on return, and
releases for good when the session ends, because finishing,
discarding, importing or deleting all end in a render with no
live draft. Browsing screens never hold it. (2) Vibration: at
zero the timer buzzes (`_v98RestBuzz`, a 160/90/160 ms pattern)
beside the existing beep, under its own Settings switch,
"Vibrate when rest ends" (state.restVibrate, default on, cleaned
on import; old backups land on the on default). (3) Next up: the
float gains one line naming the set after the rest, from
`_v98NextUp`, which reads `_v54NextRecord` — the same source as
the workout screen's next-up line — so inside a superset group
it follows the v97 rotation. Platform honesty, by design: the
Vibration API is Android-browser territory — Safari on iPhone
does not expose it to web apps, so an iPhone gets the beep and
the toast, never a pretend buzz; the wake lock is real on
current platforms (iPhone Home Screen web apps from iOS 18.4;
on iOS 16.4–18.3 the request resolves but the screen is not
held), and where the API is absent the app behaves exactly as
v97 did. A web app still cannot alert through a locked phone
the way a native app can; the wake lock is what makes that the
rare case during a session. Museum exhibit M66 guards the
float (solo and inside a group, both themes).

**v97 — superset groups, and the pair photo fix.** The v54 pair
engine now reads groups: one supersetId shared by a contiguous
run of two to four adjacent slots in the same list names a group
(`_v54Group` is the one reader; `_v54Pair` remains as its name
for the v54 callers). The flow is the pair flow generalized —
round-major turns derived from done counts, one shared rest per
round started when the round's last set lands, finished members
dropping out of unequal rotations, extras running solo on the
shared rest. A group renders inside one parent-border card
headed "Superset of N" with bare letter tags (A B C D); an
exercise beside a group with room gets "Add to this superset" in
its options sheet and in the program builder. Removing a member
of a pair dissolves it (v54 behaviour); removing one from a
group of three or four compacts the list so the rest stay one
group, with the departed exercise landing right after it; a
group shrunk to one is a plain exercise again. Two heads-ups,
never gates: the pairing control warns when it would group two
heavy barbell compounds, and forming a group with three
same-muscle moves in a row says so once. Coach, records and PRs
never read group membership — it is flow only, and a v96 pair is
a group of two with no migration. The abs picker offers the
three recommended moves as one triset. The Hevy import now
brings superset runs of two to four in as groups. The full
share card's superset lines were re-checked against groups: a
shown run of two keeps the pair wording, three or four name the
group and each member's place, and a column break never lands
inside a group. And the defect the owner reported on v96's live
build: a pair member rendered open beside its focused partner
but hid its photo grid, so its head tap disagreed with its
toggle — the suppression is deleted; an open card renders all
of its content, and the tap keys on the focus alone.

**v96 — the session share cards, rebuilt on the top apps'
pattern.** The summary card is its own composition now: the
program and week the session stored, the hero volume with its
real-world comparison line, a record ribbon, the fixed stat
band, the top sets with New record tags and an honest remainder
line when the session ran longer than the card, and a context
strip (streak, workout number) — painted at the poster size and,
from the same model, the taller story size, chosen in the share
sheet (state.shareCardFormat, whitelisted on import; old backups
get the poster). The full card trades its prose stats line for a
totals panel and gives every exercise its own subtotal — working
sets and volume on the app's own counting — with the top set set
in the bright weight. Session records on both cards come from
Coach's detection, the same source as the in-app badges, so an
assisted record reads as a record here too, in v94's wording:
the set as logged, never a computed load. The module's older
e1RM walk still serves the all-time story and PR cards. A
cardio-only session headlines its cardio minutes instead of a
zero. The privacy construction is unchanged: the card model is
built from training data only, and cardLines enumerates every
drawn string — the summary card's layout is computed once, in
layoutSummary, and shared by the painter and the enumeration,
so the two can never disagree.

**v95 — all obliques at three sets, and a set can be left
behind for today.** The abs finisher's one light default is
gone: the abs-obliques base is 3 sets like the other areas
(the professional-standards check found 2 was the finisher's
time budget, not any published standard — no authority doses
obliques below the rest of the wall), side plank's timed
override rises to 3 sets of the same holds with it, and the
oblique crunch label finally states its per-side convention
("3 × 10–15 / side", the way dead bug and side plank already
read; the exercise is performed one side at a time). Templates
only — stored sessions and presets are never rewritten, and
the finisher estimate simply reads longer. The same round
adds the top apps' bad-day escape hatch, on the owner's
interaction pick: swipe left on a working set you have not
done and the row slides to reveal a Remove button (Strong's
and iOS Mail's pattern); the swipe only reveals, the tap
removes, a done set is never offered it, the last working set
always stays, and the removal is session-only, so the plan
shows the full sets next time. A mouse gets the same reveal
on hover. Exhibits M54 (obliques) and M55 (swipe Remove)
guard both changes.
**v94 — assisted-exercise records tell the truth.** On "Pull-up /
assisted / pulldown" the logged number is help, not load, and the
record engine was the one surface still reading it as load — so
taking less help (a heavier real lift) could never set a record,
and the records page crowned the most help ever taken. The Coach
engine now scores that one exercise on effective load — the
profile bodyweight minus the help — whenever a bodyweight is on
file: heaviest set, estimated 1-rep max, best set and the rep
table all read in bodyweight pulled, each entry carrying its
assistanceLb so surfaces can name the help beside the load. The
profile weight is the app's own canonical value (profileWeightLb;
the latest weigh-in syncs into it), passed in as opts.bodyweightLb
by every record consumer — live PRs, the records page, personal
bests, the strength series, the plateau line and the muscle
sheet. With no bodyweight on file the records invert instead:
least help at each rep count, least help ever — and no load number
is shown anywhere. Assisted work still builds no session tonnage,
progression still never moves its number, and every other
exercise's records and PRs are byte-for-byte what they were.
Museum exhibit M53 guards the defect class.
**v93 — health information in useful spots.** The watch card now
follows the attached workout: when a session has a watch workout
attached (auto-matched or by hand), its calories, heart rate,
chart and time tile are derived over the workout's own window —
the workout's own active calories win when the export carried
them — and the fourth tile reads "Watch time". With no workout
attached, the v90 session-window derivation is untouched, and
detaching reverts to it, because the frame is derived on read
(`healthCardStats`), never stored. The same derivation feeds
three new surfaces: a Training effort block at the foot of
Progress's Body & recovery card (sessions with watch data,
active calories, watch time and a sample-weighted average heart
rate for the last 7 days, a 4-week calorie strip, and the
biggest and hardest covered sessions of the last 28 days as
tap-through records; the block exists only with at least two
covered sessions in 28 days), one quiet watch line on History
rows that carry watch numbers, and a one-line glance in Home's
Health today card for the most recent covered session within
two days. Progress's recovery charts are complete: resting
heart rate and HRV beside sleep and steps, each chart gated on
its own data. The Show health stats switch is three-state —
Auto (the default; reads on when health data exists, off when
it does not), On, Off — stored as `healthStatsMode` outside
`state.health`, with the v92 boolean migrated (an explicit off
stays off; everyone else lands in Auto) and a plain-words line
under the control naming the current state. The setup guides
follow the stored state, so they stay visible in Auto and hide
only on a manual Off. Health numbers still never reach a share
card or the CSV: every new surface derives from `state.health`
on read, exactly like the card they extend. The same round also
matched the desktop heights (owner's photo of v92 Home): the
four page grids and the Settings page stretch, so paired cards
end together, the dashboard's nested pair grids use the page's
own column tracks so edges line up down the page, and Settings
groups fill their row through the card inside them — all inside
the desktop media queries, phone geometry untouched, guarded
by exhibit M52. A stretched card's content flows naturally from
the top; a closing action row is deliberately not pinned to the
foot, because the gate's card-void rule forbids the gap a pin
would open (a pin layer was built and cut by that exhibit
inside this round).

**v130 — skip the deload week (owner, 2026-12-28).** The owner
opened Week 6 of his program — a scheduled deload — and asked
why the sets were gone (squat 3→2, leg curl 2→1) and then for
a way to skip a deload he does not want. The base program was
never touched: a scheduled deload halves template sets and
eases fallback prefill loads to about 60% at draft creation.
v130 adds the skip. It lives on the program run
(`run.deloadSkips`, week numbers, cleaned in `_cleanRun`
with absent-stays-absent, so it survives reload and backup and
belongs to the run it was made on), and `effDeloadWeek()` is
the one effective-deload decision every active-run consumer
routes through — draft generation, the Plan banner, the
workout pill, the Home day estimate, the coach context
(deloadThis/deloadNext) and the date-edit re-weeking — while
`isDeloadWeek()` stays the schedule truth (a skipped week is
still a scheduled deload; that is what Restore restores). The
action is the canonical in-flow text action (`.dismiss-text`:
accent, no fill, no underline, fade-only press, 44px) in the
two places the deload state is already surfaced: the Plan
banner and the workout pill area; after a skip both offer
Restore in the same place, and the Programs card note agrees.
Skipping converts the draft already open in that week: the
template rebuilds exactly as `makeDraft` builds a normal
week's (shared `tmWaveFor()` for TM work), each record's
undone plain sets rebuild from the coach's suggestion or the
last NON-deload performance at full load
(`lastNonDeloadForExercise()` — a deload week's eased numbers
must not become the baseline), and a set already marked done
is never touched, byte-identical in place; user-shaped rows
(typed warm-up/drop/failure, rows past the template) keep
their shape, and an exercise swapped in mid-session keeps its
template entry. Restore does NOT un-convert: the converted
draft keeps training as a normal workout, and only drafts
started afterwards deload again. One in-round catch, made by
the new gate leg on its first run: the action first shipped
as `.btn.ghost.smallbtn`, whose final cascade in plain page
flow is the v92 sheet-button treatment (muted colour, 1px
border) — measured live and corrected to `.dismiss-text`
before the gate. The gate gains `v130-deload-skip-tests`,
which pins the whole behaviour against a fixture mirroring
the owner's real Week 5 log (the deload draft must ease his
squat to 115/125 and his leg curl to 70 — the numbers on his
phone). index.html grows +8,119 B net for the feature; the
index budget is raised deliberately to 1,390,000 with the
reason recorded in the size-budget note, and the stylesheet
gains one rule (.deload-action-row, +47 B) inside its budget.
Same round, added on the owner's word: standing calf raise is
done on a Smith machine and its logged weight is plates only,
so it gains a plate mode (`PLATE_SMITH_IDS`, mode `smith`) —
plates per side through `platesPerSide` with a zero bar and
no collars, machine-not-counted copy, and no bar weight named
anywhere. This exercise only: the global bar setting and
every other exercise's mode are untouched, and no stored data
changes — the logged number already meant plates total. The
gate gains `v130-calf-tests` for it.

**v131 — Swap back never wraps (owner, 2026-12-28).** The
owner's screenshot from a live workout: after swapping
Standing calf raise for Barbell standing calf raise, the
card's "Swap back" button sat squeezed beside the
"Swapped from …" note with its label on two lines — the
standing rule (CTAs never wrap, 2026-12-21) broken in the
one state the M85 census never renders. Root cause,
measured: in `.swapback-row` the note is `flex:1 1 auto`
and the button computed `flex-shrink:1` with
`white-space:normal`, so the note starved it to its
min-content width (the longest word, 69px) and the label
wrapped inside the 44px height. M39 (v87) passed throughout:
it measures the button box against the note's text lines,
and a label wrapping inside the button's own box intersects
nothing. The fix is one rule — `.swapback-row .btn` is
`flex:0 0 auto; white-space:nowrap`, the treatment the
swap sheet's filter button already uses — so the note wraps
beside a one-line button at every width. The gate gains
exhibit M104, the conditional-states census: M85's own probe
driven over the states M85 never populates (a swapped
exercise — the owner's exact swap — a drop set added, the
last set flagged to failure, a coach-adjusted card, a
scheduled deload week, a superset pair, coach warm-ups), at
390/320 and at the 94% metric margin, both themes. It fails
on v130 (the Swap back violation, named) and passes here.
The census rule is recorded in design-standards.md: the
one-line census must include conditional states, the
swapped-exercise state named first.

**v132 — The two approved photo pairs ship (owner, 2026-12-28).**
Leg curl returns to its original Free Exercise DB pair,
byte-for-byte from the v99 store: its created finish frame
showed the legs underneath the roller — leg-extension
geometry on a leg curl, the defect the owner caught from
his phone after the v125 round had passed the pair. The
enlarged-crop re-judgement (the pad stays behind the
calves in BOTH original frames) and the pad-and-roller
class sweep over 14 contact exercises — leg curl the only
failure — are recorded in the pilot notes
(hidden_files/leg-curl-pilot/PILOT-NOTES.md). Standing calf
raise takes the Smith machine pair built to the owner's
own reference photograph of a real Smith machine and
approved frame by frame across five pilot rounds: the bar
behind the head on the shoulders, exactly one loading
sleeve at each end of the bar, Position 1's heels dropped
below the step into the stretch, Position 2 up on the
toes. Its equipment line now reads "Smith machine"
(display string only — equipKey stays 'Machine'; the
Smith plate mode resolves through PLATE_SMITH_IDS, and
the calf suite and the plate census prove the calculator
still answers plates per side, 160 lb = 45 + 35 a side).
The photo split becomes 64 original-pair / 140
created-pair. The gate gains exhibit M105, the photo
pins: the four shipped values must decode byte-identically
to the approved source files, and none of the rejected
pilot pairs (Smith v1/v3/v4, the superseded v5 Position 1)
may ever ship in their place. It fails on v131 and passes
here.

**v133 — Restore deload week restores the open workout
(owner, 2026-12-28).** The owner's report, with his Week 6
screenshot: "Restore deload week doesnt restore it but skip
deload works." v130's Restore only removed the week from
`run.deloadSkips` — re-arming the deload for future drafts —
and never un-converted the draft the skip had converted, so
the open workout kept its full sets and loads while the
button above it promised a restore. The limitation was
disclosed at ship time, but the label and its placement on
the open workout promised otherwise; the owner's reading is
the spec. Reproduction on the v132 code pinned it exactly:
the tap clears the skip and the banner/pill labels flip
back, from both placements — only the draft is untouched.
The fix is `restoreDeloadDraft(week)`, the mirror of
`convertDeloadDraft`: the open draft of the week becomes a
deload draft again, built the way `makeDraft` builds one
(template counts halved, TM lifts keep their wave, undone
plain sets re-prefilled from the last NON-deload
performance at the deload's 60% loads), so the restored
draft is indistinguishable from a never-skipped one. The
hard rule is the skip's own: a set already marked done is
never altered or removed — byte-identical, in place, all of
them kept even past the deload count; only undone plain
rows are rebuilt or trimmed, and user-shaped rows keep
their shape. Abs records re-prefill as `addAbsExercise`
prefills inside a deload session. One new draft field,
`deloadBornSkipped` (stamped by `makeDraft`, cleaned
boolean-or-absent in `_cleanSession`): a workout STARTED
while the week was skipped was never a deload draft, so
Restore leaves it and only re-arms the week; a draft
converted before v133 carries no stamp and restores on its
state alone — the owner's own Week 6 draft included. The
deload-skip gate leg is extended with the restore cases
(the converted draft returns to the owner's numbers —
squat 115/125, leg curl 70 — done sets byte-identical,
more-done-than-deload kept, no-draft and born-skipped
no-ops, the skip→restore→skip round trip, and the banner
and pill labels after every action); the new cases fail on
v132 and pass here. index.html grows +4,745 B; no budget
moves.

**v134 — data loss made impossible by construction, and
durations editable in history (owner, 2026-12-29).** The
owner's report: the app showed the damaged-data toast and
started clean; his whole history was gone from the app. He
restored his own backup file, but the most recent workout
was not in it, so he re-entered it by hand — and the
re-entry, started and finished within minutes, showed a
3-minute duration. The investigation (reproduced on v133
bytes, exhibit file in the round notes) found the loss was
a design property, not bad luck: the boot path had exactly
two answers to a damaged payload — an empty state — and the
first save() afterwards overwrote the stored copy. One bad
record was enough: `normalizeState` throws on the first
session `_cleanSession` rejects (an impossible date, a
dayId or exercise id failing the slug rule, a session whose
exercises were all removed — a state the app itself can
write, by finishing a workout after removing every
exercise with cardio logged), and the heal answered the
throw with `defaultState()`. A payload that parsed without
a sessions array failed even more quietly: no quarantine,
no toast, gone at the first save. v134 rebuilds the boot
as a ladder. (1) Salvage-first: `_salvageState` cleans the
parsed payload record by record — a failing session is set
aside under `KEY+'-dropped'`, never fatal — and the
survivors go through the full `normalizeState`; if another
section made the normalizer throw, history plus defaults
is kept and each major section is re-admitted through the
normalizer one at a time. A payload that never parsed gets
record-level salvage of the raw text (`_extractSessionObjects`,
a brace-matching, string-aware scan). (2) Verified writes and a rolling backup (the standing
save-integrity rule, set 2026-12-29): a save is not done
when `setItem` returns — `save()` reads the payload back
and only then counts it, recording a checksum and length
beside it (`KEY+'-meta'`, FNV-1a). The previous verified
payload rotates into `KEY+'-lastgood'` (a raw payload
string, with its own side meta in `KEY+'-lastgood-meta'`)
on EVERY verified save, so the backup is never more than
one change behind; when there is no usable previous, the
backup takes the just-verified payload itself. The only
good copy is never overwritten by an unverified write:
if the read-back mismatches, the save retries after
freeing expendable copies in order (`'-dropped'`, then
`'-corrupt'`, then the backup slot), and if it still
cannot verify it restores the previous verified payload
live, sets `storageOK=false` (never latching — the next
save runs the full path again) and says so in plain words
("Saving failed — your latest changes are not stored
yet…"). At boot, the live payload's checksum is verified
before it is trusted; a mismatch quarantines the bytes
and restores the backup automatically, with a toast
naming it and its date. The `'-corrupt'` quarantine stays
as the third line, and a boot that would otherwise yield
an empty state while a fuller kept-aside or backup copy
exists restores the fuller copy instead (a verified,
intentional empty — a confirmed import — is trusted, and
delete-all removes every copy so nothing resurrects).
The payload format under `KEY` itself is unchanged, so
older readers and backups stay compatible. (3)
Empty-overwrite guard: `save()` refuses to overwrite a
stored payload holding sessions with a zero-session state,
unless `_saveIntentional` is set — only a user-confirmed
import sets it (delete-all removes the keys itself and
never saves). (4) Recovery:
Settings > Your data gains **Recover kept-aside data**
(shown only when a kept-aside copy exists), which merges
every session from `'-corrupt'` (whole-parse or
record-level) and `'-dropped'` whose id is not already in
history — ids preserved, nothing overwritten, on-device
only. That is the path that may restore the workout the
owner lost: his damaged copy should still be on his device.
(5) Duration editing: history detail gains a Duration row
(label left, Edit at the right edge, the disclosure-row
anatomy) opening an inline editor — whole minutes, 1 to
1,440, a bad value stays in the field with the reason
under it. The stored value is `session.durationMin`, the
one number every duration surface reads, and the read caps
are unified at 24 hours (`saneDurationMin` was 360;
proof-story's share/stats caps were 240 — `finishNow`
still refuses to RECORD an automatic duration over 240,
so a larger value is always one the user typed or
corrected). Permanent exhibits M106–M118 pin the whole
round: corrupt-payload load, poisoned-record load,
normalize-hostile state (fails on v133, passes here),
last-known-good round trip, the empty-overwrite guard
(delete-all and import proven live beside it), the
recovery merge, the duration edit across surfaces, the
verified-write exhibits (truncation of the live payload
at 25/50/75%, a damaged backup copy, both copies damaged,
torn writes on save), and the M117/M118 round-trip census
— every state-mutating action family and the
newest-feature combination matrix, each performed on
lived-in state, saved, cold-reloaded and compared.

**v135 — the damage notice fires once (owner, 2026-12-29).**
The owner's report on v134: "Data stays but this keeps
popping up." The rescue had worked — 20 workouts salvaged,
1 unreadable record kept aside — but a damaged-data popup
kept appearing on later opens. The audit (repros in the
round notes, including his exact sequence rebuilt through
a v133 boot) cleared the data paths first: the cleaned
payload IS persisted by the salvage, at small and at
near-quota sizes, and the dropped record never re-enters
it. The defect was in the notice itself. The boot notice
had two branches sharing one key (`KEY+'-corrupt-notified'`)
with incompatible "already reported" signatures: the v134
recovery branch wrote `'v134:'+kind+':'+length`, the legacy
branch compared `length:hash`. After a salvage wrote its
format, the next clean boot's legacy branch saw a mismatch
and raised its pre-v134 text — "the app started clean…
import a backup" — while the intact data sat on screen,
then overwrote the key back to its own format, so the two
branches could invalidate each other indefinitely (and the
false text pointed at the very backup holding the poisoned
record). v135 gives the notice one discipline. Two ledgers,
both written only by the notice block: `'-corrupt-notified'`
holds the damaged copy's `_asideId` (byte length plus the
same 31-multiply hash the pre-v134 notice used) and
`'-dropped-notified'` holds the salvage's `_droppedSig`
(one token per unreadable record — its id, else a hash of
its stored text — sorted and hashed). Markers from older
versions are honoured: a pre-v134 marker IS an `_asideId`,
and a `'v134:<kind>:<length>'` marker counts as reported
for the same copy and kind, so upgrading mid-sequence is
silent. A salvage notice is keyed to its dropped set:
re-salvaging the same set — because the cleaned payload
could not be persisted — computes the same signature and
stays silent while the records stay excluded in-session;
a genuinely new damaged record changes the set and is
reported, once. A load with no recovery raises no damage
popup while sessions loaded; the legacy notice survives
only for its one true residue — the app started clean AND
a damaged copy sits aside that no version has reported.
Two consistency fixes ride along: the empty-yield salvage
(the path the owner's phone took) now writes its dropped
records to `'-dropped'` like every other salvage path, and
Settings > Your data now names what was kept aside —
"Kept aside: the workout from Tue, Dec 23 (Upper A) could
not be read, so it is not in your history." — read from
whatever the dropped copy still carries (`_droppedInfo`:
date, then day name, then first exercise name), with an
honest "its details could not be read either" when nothing
is readable. For a copy set aside before v135 — the
owner's own, whose unreadable record exists only inside
the damaged copy because the old empty-yield path wrote
no `-dropped` — `_droppedInfo` reads the record back out
of the damaged copy, description only, nothing written. No v134 guarantee changes: verified writes,
the rolling backup, the empty-overwrite guard and the
recovery merge are untouched, and the notice texts are
byte-identical to v134. Exhibits M119–M122 pin the round:
salvage-notice-once over two cold opens, the same under
near-quota storage, a second damaged record earning
exactly one new notice, and the Settings description —
M119 fails on v134 bytes.

**v136 — the data layer gets one lifecycle (owner, 2026-12-29).**
The owner's report on v135: "It removes my recent workout,
then I do keep-aside data, it brings it back, then when I
close and open the app it removes again. Again and again."
His direction with it: "Rework whatever you need to
perfect it." The audit came first (repros in the round
notes). Every record class from the v134 census was run
through recover → save → cold reload on the v135 bytes,
the cleaner's idempotency was proven directly
(clean(clean(x)) ≡ clean(x) over the profile, the donors
and mutated variants), and the text-extraction path was
proven equivalent to JSON.parse on the kept-aside copies:
in a desktop engine the v135 merge, the salvage and the
load all reach the same verdicts, and what the merge
admits, persists. What the v135 design could not do is
DETECT a commit that is acknowledged in-session but not
durable — a write the platform loses between the save and
the next open (an unflushed write on close, storage
pressure at the moment of saving): the merge reported
success without ever reading the stored payload back, so
a lost commit looked exactly like a recovery that never
happened, forever. v136 rebuilds the data layer around
one lifecycle, in five parts.

(1) **One admission.** `_admitSessions(list)` is the only
judge of whether a stored record may enter history. The
boot salvage, the backup import (through `normalizeState`,
whose policy stays strict — a refused record refuses the
whole file), the kept-aside recovery and the boot
reconciliation all take its verdicts, admitted and refused
alike, so the doors can never drift apart again. (2)
**Recovery is a transaction with a retained result.**
`recoverKeptAside` merges through the one admission,
commits through `save()`, and then verifies the commit by
reading the stored payload back and finding the recovered
ids in it (`_verifyStoredIds`). The outcome is written to
the recovery ledger (`KEY+'-recovered'`: per recovered
session, its id, a fingerprint of the cleaned record as
merged, the identity of the kept-aside copies it came
from, and whether the commit verified) either way. An
uncommitted recovery is reported as "not stored yet" —
never as success — and if the failed save's relief ladder
spent the kept-aside copies, the recovered records
themselves are written back into safekeeping under
`'-dropped'` first, so a failed recovery never costs the
only other copy of what it found. Records the admission
refuses are reported as unreadable ("could not be read
well enough to bring back"), never folded into "already
in your history"; `_droppedInfo` likewise describes only
records that still fail admission and are not already in
history. (3) **Boot reconciliation.** A write can be
acknowledged in-session and still be gone at the next
open; the ledger is the retained result that lets the
next boot replay the recovery. Replay is exact: the
record must still sit in the kept-aside copies, still
pass the one admission, and still match the fingerprint
the merge recorded — the same id under a changed record
is a different operation and is never force-applied (the
Stripe idempotency rule). A completed replay is reported
once ("The app finished restoring…"); an entry whose
record is gone or changed is concluded, reported once,
and pruned. Pruning is the tombstone discipline: deleting
a workout in History removes its ledger entry, a
confirmed import clears the ledger, and delete-all
removes the key with every other `forge-` key, so a
finished recovery can never resurrect a workout the user
has since removed on purpose. (4) **The rolling backup
may not fail silently.** `finishSave`'s rotation write
was swallowed whole when storage pressure made it throw:
the backup copy could sit stale while every save
reported success. It now sets `_backupStale`, and
Settings > Your data says so in plain words ("Your
backup copy on this device could not be updated just
now — storage is nearly full…") until a later save
updates it again. (5) **No stored format changed.** The
main payload is byte-compatible with every version back
to v121 — the round's only storage addition is the one
new key, which older builds ignore and delete-all's
prefix sweep already removes (expand-only, in the F1
sense: no contract phase is owed because nothing stored
changed shape).

The failure classes, named the Berenson way — what this
design eliminates by construction, what it detects and
survives with data preserved, and what it cannot
eliminate — are enumerated in the round notes
(hidden_files/v136-build/notes.md) with the gate exhibit
proving each claim. Exhibits M123–M130 pin the round:
recovery surviving a cold reload for every admittable
record class, the merge under quota pressure with the
relief ladder engaged, three recover/reload cycles
stable and idempotent, the lost-commit reconciliation
(M126 — the loop class; it fails on v135 bytes), the
delete-after-recovery tombstone, the honest refusal, the
fault-injected uncommitted save completing at the next
boot, and the backup-staleness line in Settings. No
v134/v135 guarantee changes: verified writes, the
rolling backup, the empty-overwrite guard, salvage-first
load and the notice-once discipline all stand, and the
salvage/lastgood notice texts are byte-identical to v135.

**v137 — the loop is named, and the samples move out
(owner, 2026-12-29).** The owner's report on v136: "It
keeps removing todays workout." The v136 audit had cleared
every in-code admission class and inferred a platform
durability loss; v137 opened with the owner's own backup
export as the diagnostic fixture (structure and sizes
only — the file never enters the repo or the gate) and
reproduced the loop end-to-end in the harness. The
mechanism is a temporal dead zone. `_cleanSession` calls
`equipOptionsOf(rec.id)` for any exercise record carrying
an `equipUsed` value; `equipOptionsOf` was a `const` arrow
function defined at line ~4177 of the file, while the boot
block that runs the cleaner during script evaluation sits
at lines ~3260–3820. During boot the const is uninitialized,
the call throws a ReferenceError, the per-record try/catch
in the one admission converts the throw into a refusal, the
strict whole-file normalizer throws, and the heal salvages
without the record — on EVERY open. Post-boot (recovery,
import) the const is initialized and the same record admits
cleanly, which is the exact shape of the reported loop:
recover brings it back, reopen removes it. Of the owner's
21 sessions exactly one carried an `equipUsed` record
(chest-supported-row, 'Machine', set by the v125 equipment
picker), which is why exactly one workout vanished. The
"damaged data" notice he saw was this bug's symptom, not
damage: the record was structurally clean in his export.
Three fixes. (1) `EQUIP_OPTIONS` and `equipOptionsOf` now
live above the storage layer (the helper as a hoisted
function declaration), with the standing rule recorded at
the definition: anything the boot path calls must be a
function declaration or a const defined above the boot
block. A static census of the boot closure found no other
live hazard of the class; exhibits M131/M132 pin the
behavior (a branch-census payload — one session per
cleaner branch that consults ambient helpers — must
survive cold boots whole). (2) The samples split: the
health sample stores (energy, hrMin, workouts, links,
detached — about 96% of the payload by bytes, ~1.1 MB
against ~55 KB of history) move to their own storage key,
`KEY+'-samples'`, with its own meta and read-back-verified
writes (`_samplesCommit`). In memory nothing changes —
`state.health` is whole and every health surface reads it
as before; the main payload's health section keeps the
small fields (days, lastImportAt), and the export still
serializes the whole state. A save writes the samples
store first and writes the main payload in split form
only when the samples copy just verified; a save whose
samples write cannot land keeps the legacy combined
layout for that save. Migration is expand-and-contract:
a boot with no samples store reads the samples from the
main payload's inline copy (every pre-v137 layout) and
one save writes the split; a boot interrupted
mid-migration still finds the samples inline. A samples
store whose checksum disagrees is kept aside under
`KEY+'-samples-corrupt'` and named in Settings, with the
inline copy as fallback. The guarantee tiering is
deliberate and recorded: the samples are derived data
with an outside source of truth (they re-import from the
health export; the daily aggregates stay in the protected
main payload), so the samples store carries verified
writes and a kept-aside copy but no rolling backup of
its own. Unchanged samples are not rewritten (the
cleaners always produce new arrays, so reference equality
is the change test). (3) The explicit-tap round, from the
owner's second report the same evening ("This skip
deload button and restore does nothing"): the v133
born-skipped stamp vetoed `restoreDeloadDraft` for every
caller, so the owner's own Restore tap on the open draft
changed nothing and the toast explained why. The stamp
now vetoes only background callers (the default);
`restoreDeloadDraft(week, explicit)` with the tap's
`true` converts the open draft like any other — undone
sets re-prefilled at deload counts and loads, done sets
byte-identical — clears the stamp, and the confirmation
copy says what changed, including the remaining-sets
wording when some sets were already logged. The same
defect class was then swept for: a confirmed history
deletion that removes the last workout was being refused
by the empty-overwrite guard (the save silently never
landed; the workout returned at the next open) — the
delete path now flags its save intentional, like the
import path always has. Exhibits: M131–M137 in the
dataloss suite (the loop at the real payload anatomy on
a synthetic replica, the split, the interrupted
migration, samples damage, delete-last, the downgrade
boot), census health cases, donor 52 (a genuine v136
backup whose session carries an equipUsed record), and
deload (r5) revised / (r7) new. The index budget is
raised on the record to 1,440,000 (see the v137 size
note); the stylesheet and photo store do not change.

**v138 — the migration learns to sequence (owner,
2026-12-29).** The owner's report on v137: no damage
popup and no missing workout — the loop stayed cured —
but Settings carried the new samples banner: "Your watch
samples could not be saved just now — storage is nearly
full." The v137 split could not complete on his phone:
the origin still held the legacy layout at full size
(combined main, rolling backup and kept-aside copy at
~1.19 MB each, ≈3.6 MB), and writing the ~1.15 MB samples
store needed headroom that only the split itself would
free. The move needed the room before it could free it,
so every save retried the samples write, failed on
quota, kept the combined layout, and the banner stayed.
Two fixes. (1) The migration is sequenced inside save()
(_migrateSplit): the samples commit runs quietly; when it
cannot land on a still-combined origin, step 1 writes and
read-back-verifies the small split main (~51 KB), freeing
~1.14 MB by itself; step 2 writes the samples store into
the freed room; step 3 rotates the rolling backup to the
split form of the previous payload, retiring the second
legacy twin. If step 2 cannot land even after step 1,
the rotation runs early as relief and step 2 retries; if
it still cannot land, the workouts are stored in the new
layout, the samples stay in memory with the banner up,
and every later save retries. The announcement is made
once, afterwards (_announceSamples), never before the
sequence has had its chance. '-corrupt' is never touched
by the migration — after the split there is room to keep
it (the projected post-migration footprint is ≈2.5 MB),
and on the owner's phone it still holds the only copy of
the one unreadable v134-era record. Every step boundary
boots whole: after step 1 the samples survive in the
backup's legacy copy, which the boot now reads as their
fallback until a samples store exists (a store that
exists but fails its checksum stays quarantined — the
fallback never papers over damage). The save that
creates the store also rotates the backup in the new
layout, so the migration completes within one save cycle
on roomy origins too; and once a store exists, the main
payload never reverts to the combined layout — a later
samples failure leaves the samples in memory with the
banner up instead of re-entering the un-migratable
state. (2) A second defect of the v137 class, found by
the reproduction probe: the toast queue's state (a let)
sat with the toast machinery ~1,000 lines below the boot
block, so any save()-path toast during the boot heal or
the salvage ladder hit the temporal dead zone — the
ReferenceError escaped as a failed load, the heal's
try/catch misread it as a cleaning failure and re-ran the
salvage ladder, whose own save threw again uncaught and
halted script evaluation: a blank app. On the owner's
phone the first samples-failing save happened to be the
guarded one, so he saw the banner instead. The
declaration now sits above the storage layer (rule 12
covers state as well as helpers). (3) The gate's
step-boundary exhibit then caught the boot's own
ordering: the samples load sat below the heal and the
recovery reconciliation, both of which can save — and a
save that runs while the samples are still unloaded
reads their absence as a deliberate removal, so a heal
save on a split-layout boot deleted the samples store
before the load ever read it (and rotated the backup's
legacy copy away before the fallback above could read
that). The load and the fallback now run before the
heal, and _samplesCommit refuses to retire the store
until the boot load has run. Exhibits: M138–M141 in
the dataloss suite (the full legacy origin at the
owner's real sizes under a tight quota, the step-boundary
boots, the relief step under fault injection, and
recover → reopen of an equipUsed session under the full
origin), donor 53 (a genuine v137 backup). The index
budget is raised on the record to 1,450,000 (see the
v138 size note); the stylesheet and photo store do not
change.
