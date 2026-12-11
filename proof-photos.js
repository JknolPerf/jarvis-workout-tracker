/* ===== v58 Step 6: progress photos + measurements (ProofPhotos) =====
   One self-contained module, loaded BEFORE the main inline script. It
   references no main global at load time; state / modal / esc / save /
   render and friends are touched only inside functions, at call time,
   each with a safe fallback so the pure logic also runs under Node.

   Privacy is the design, not a setting:
   - Photos live in IndexedDB on this device only. This file makes NO
     network request of any kind — no fetch, no XHR, no image URL that
     is not a local blob:. The only way a photo leaves the device is a
     backup file the user explicitly exports.
   - Photos are re-encoded on import (canvas -> JPEG), which strips
     EXIF wholesale: GPS, camera serial, timestamps, all of it. The
     date kept is the one the user confirms in the sheet, nothing read
     out of the file behind their back.
   - Measurements are health-adjacent. They live in state.measurements
     so the coordinator can strip exactly one key from the
     without-health backup, they are never offered to share cards
     (nothing here is exported to a share surface at all), and wipe()
     removes them with the photos.

   Why IndexedDB, not localStorage (quota evidence):
   - localStorage on iOS Safari is ~5 MB per origin, stored as UTF-16
     strings, so base64 photos would cost ~2.7x their byte size and a
     dozen photos could evict / break the workout state itself, which
     shares that quota. Workout data must never compete with photos.
   - IndexedDB quota in modern WebKit is disk-proportional (orders of
     magnitude larger; navigator.storage.estimate() reports the real
     numbers and the UI shows them), and it stores binary as binary.
   - The honest limit: IDB is still evictable. Under storage pressure
     WebKit can drop an origin's data, and a plain Safari tab (not an
     installed home-screen app) is also subject to ITP's 7-day cap on
     script-writable storage. We ask for navigator.storage.persist()
     on first add (best effort, often a no-op on iOS) and the copy
     tells the user plainly that the photo export is the real backup.

   Image bytes are stored as ArrayBuffer + MIME type, not Blob: Blob in
   IndexedDB was broken in older WebKit, ArrayBuffer never was. Object
   URLs are minted lazily and cached per photo.

   CSP, settled: index.html ships "img-src 'self' data: blob:", which
   these object URLs need. blob: URLs here only ever point at bytes
   already on the device; they cannot phone home. (The v58 draft of
   this file warned the policy still lacked blob: -- fixed before it
   shipped; the warning outlived the problem until v71.)

   Data shapes
   - IDB "forge-proof-photos" v1, store "photos", keyPath "id":
     {id, date:'YYYY-MM-DD', pose:'front|side|back|other', note,
      w, h, bytes, type:'image/jpeg', createdAt, data:ArrayBuffer}
     w/h are the stored pixel size; every <img> is object-fit:contain
     in a fixed-ratio box, so true aspect ratio, never stretched.
   - state.measurements = {unit:'in'|'cm'|null,
       entries:[{id, date, site, cm}]}   // cm canonical, 0.1 cm
     unit null = follow state.units (lb -> in, kg -> cm) until the
     user taps the toggle. One entry per site per day, by construction.
   ===================================================================== */
(function (root) {
'use strict';

/* ---------- main-app globals, at call time only, with fallbacks ------ */
const _esc = s => (typeof esc === 'function' ? esc(s)
  : String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
const _ic = n => (typeof ic === 'function' ? ic(n) : '');
const _save = () => { if (typeof save === 'function') save(); };
const _render = () => { if (typeof render === 'function') render(); };
const _renderModal = () => { if (typeof renderModal === 'function') renderModal(); };
const _toast = t => { if (typeof showToast === 'function') showToast(t); };
const _today = () => (typeof todayLocal === 'function' ? todayLocal()
  : (() => { const d = new Date(); return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-'); })());
const _fmtDate = s => (typeof fmtDate === 'function' ? fmtDate(s)
  : new Date(s + 'T12:00:00').toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'}));
const _uid = () => (typeof uniqueId === 'function' ? uniqueId()
  : 'pp-' + Date.now() + '-' + Math.random().toString(36).slice(2));
function _state(){ try { return state; } catch (e) { return root.state || (root.state = {}); } }
function _modal(){ try { return modal; } catch (e) { return root.modal || null; } }
function _setModal(m){ try { modal = m; } catch (e) { root.modal = m; } }
/* v60: the app's one file-delivery path (share sheet on an iPhone, a real
   download where downloads work, an in-app sheet as the last resort). The
   standalone fallback below only exists for unit tests without index.html,
   and even it keeps the blob URL alive for a minute instead of a second. */
function _download(name, content, type){
  if (typeof download === 'function') return download(name, content, type);
  const u = URL.createObjectURL(new Blob([content], {type}));
  const a = document.createElement('a'); a.href = u; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
  return Promise.resolve({path: 'download'});
}
const _el = id => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const _val = id => { const e = _el(id); return e ? String(e.value) : ''; };

/* ---------- pure helpers (unit-tested standalone) -------------------- */
const POSES = ['front','side','back','other'];
const POSE_LABELS = {front:'Front', side:'Side', back:'Back', other:'Other'};
/* Plausible tape ranges in cm. Out of range = a typo (or a hostile
   backup), and it is dropped, never clamped into a fake measurement. */
const SITES = [
  {id:'chest',     label:'Chest',     lo:50, hi:200},
  {id:'waist',     label:'Waist',     lo:40, hi:250},
  {id:'hips',      label:'Hips',      lo:50, hi:250},
  {id:'shoulders', label:'Shoulders', lo:60, hi:220},
  {id:'neck',      label:'Neck',      lo:20, hi:70},
  {id:'arm-left',  label:'Arm, left', lo:15, hi:70},
  {id:'arm-right', label:'Arm, right',lo:15, hi:70},
  {id:'thigh',     label:'Thigh',     lo:25, hi:110},
  {id:'calf',      label:'Calf',      lo:15, hi:70},
];
const siteById = id => SITES.find(s => s.id === id) || null;
const CM_PER_IN = 2.54;
const round1 = n => Math.round(n * 10) / 10;
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/* Same slug rule as the app's _cleanId: ids land in HTML attributes. */
const cleanId = v => { const t = typeof v === 'string' ? v.trim()
    : (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
  return /^[A-Za-z0-9._-]{1,80}$/.test(t) && !['__proto__','constructor','prototype'].includes(t) ? t : null; };
/* Real calendar dates only — 2026-02-31 is not a date, whatever
   Date() rollover thinks. Mirrors the app's _isRealDate. */
function isRealDate(v){
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const p = v.split('-').map(Number);
  if (p[0] < 1900 || p[0] > 2200) return false;
  const dt = new Date(p[0], p[1]-1, p[2], 12);
  return dt.getFullYear() === p[0] && dt.getMonth() === p[1]-1 && dt.getDate() === p[2];
}
const daysBetween = (a, b) =>
  Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);
const cmToDisplay = (cm, unit) => round1(unit === 'in' ? cm / CM_PER_IN : cm);
const displayToCm = (v, unit) => round1(unit === 'in' ? v * CM_PER_IN : v);
function formatBytes(n){
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024*1024) return Math.round(n/1024) + ' KB';
  if (n < 1024*1024*1024) return (n/(1024*1024)).toFixed(n < 10*1024*1024 ? 1 : 0) + ' MB';
  return (n/(1024*1024*1024)).toFixed(1) + ' GB';
}
/* Fit inside max on the long edge, never upscale, aspect exact to the
   pixel rounding. */
function fitDimensions(w, h, max){
  max = max || 1200;
  w = Math.max(1, Math.round(Number(w) || 1)); h = Math.max(1, Math.round(Number(h) || 1));
  const k = Math.min(1, max / Math.max(w, h));
  return {w: Math.max(1, Math.round(w*k)), h: Math.max(1, Math.round(h*k))};
}

/* cleanMeasurements(raw) — for normalizeState and boot self-heal.
   Accepts our shape, a bare entries array, or entries carrying
   {value, unit} instead of cm; everything else becomes the empty
   shape. Hostile input is inert: sites whitelisted, dates real,
   numbers finite and in a plausible tape range, ids slugs or
   regenerated, one entry per site per day (last wins, as the app
   writes), list capped, unknown keys never carried through. */
const MEAS_CAP = 2000;
function cleanMeasurements(raw){
  const out = {unit: null, entries: []};
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (isObj(raw)){
    if (raw.unit === 'in' || raw.unit === 'cm') out.unit = raw.unit;
    list = Array.isArray(raw.entries) ? raw.entries : [];
  }
  const byKey = new Map();
  for (const e of list.slice(0, MEAS_CAP * 2)){
    if (!isObj(e)) continue;
    const site = siteById(e.site);
    if (!site || !isRealDate(e.date)) continue;
    let cm = Number(e.cm);
    if (!Number.isFinite(cm) && Number.isFinite(Number(e.value)))
      cm = e.unit === 'in' ? Number(e.value) * CM_PER_IN : Number(e.value);
    if (!Number.isFinite(cm)) continue;
    cm = round1(cm);
    if (cm < site.lo || cm > site.hi) continue;
    byKey.set(e.date + '|' + site.id,
      {id: cleanId(e.id) || _uid(), date: e.date, site: site.id, cm});
  }
  out.entries = [...byKey.values()]
    .sort((a,b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.site < b.site ? -1 : 1))
    .slice(-MEAS_CAP);
  return out;
}
const entriesFor = (entries, site) =>
  (entries || []).filter(e => e.site === site).sort((a,b) => a.date < b.date ? -1 : 1);
/* Change over about `days`: the entry closest to that far before the
   latest, but only if it is genuinely near the window (within half of
   it) — "30 days" must never quietly mean 90. Returns the real gap so
   the copy can say "in 31 days". */
function changeSince(sorted, days){
  if (!sorted || sorted.length < 2) return null;
  const last = sorted[sorted.length-1];
  let best = null;
  for (const e of sorted.slice(0, -1)){
    const gap = daysBetween(e.date, last.date);
    if (gap <= 0) continue;
    if (!best || Math.abs(gap-days) < Math.abs(best.gap-days)) best = {e, gap};
  }
  if (!best || Math.abs(best.gap - days) > days/2) return null;
  return {deltaCm: round1(last.cm - best.e.cm), days: best.gap, from: best.e, to: last};
}
function changeSinceFirst(sorted){
  if (!sorted || sorted.length < 2) return null;
  const a = sorted[0], b = sorted[sorted.length-1];
  return {deltaCm: round1(b.cm - a.cm), days: daysBetween(a.date, b.date), from: a, to: b};
}
/* Date-proportional chart points with a padded domain. The app's
   lineChart is index-spaced and colours any rise mint — right for
   strength, wrong for a waist measured at irregular intervals, so
   measurements get their own small, neutral chart. */
function chartPoints(values, width, height){
  width = width || 360; height = height || 208;
  if (!values.length) return {pts: [], lo: 0, hi: 1};
  const ys = values.map(v => v.y);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const range = hi - lo, pad = range ? Math.max(range*0.3, 0.5) : Math.max(Math.abs(hi)*0.04, 1);
  lo -= pad; hi += pad;
  const padX = 26, top = 30, bottom = height - 40;
  const t0 = values[0].date, span = daysBetween(t0, values[values.length-1].date);
  const pts = values.map(v => ({
    x: padX + (span > 0 ? daysBetween(t0, v.date)/span : 0.5) * (width - 2*padX),
    y: top + (1 - (v.y - lo)/((hi-lo) || 1)) * (bottom - top),
    val: v.y, date: v.date }));
  return {pts, lo, hi};
}
/* Suggested comparison: same pose, earliest vs latest. With a focus
   photo, pair it with the earliest other photo of its pose (or the
   latest, if it is the earliest). No same-pose partner -> the photo
   furthest away in time. Returns {a, b} ids in date order, or null. */
function suggestCompare(photos, focusId){
  const all = (photos || []).slice().sort((x,y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
  if (all.length < 2) return null;
  const ordered = (p,q) => p.date <= q.date ? {a:p.id, b:q.id} : {a:q.id, b:p.id};
  const focus = focusId ? all.find(p => p.id === focusId) : null;
  if (focus){
    const same = all.filter(p => p.pose === focus.pose && p.id !== focus.id);
    if (same.length) return ordered(focus, same[0].date < focus.date ? same[0] : same[same.length-1]);
    const others = all.filter(p => p.id !== focus.id);
    const far = others.reduce((m,p) =>
      Math.abs(daysBetween(p.date, focus.date)) > Math.abs(daysBetween(m.date, focus.date)) ? p : m, others[0]);
    return ordered(focus, far);
  }
  for (const pose of ['front','side','back','other']){
    const g = all.filter(p => p.pose === pose);
    if (g.length >= 2 && g[0].date !== g[g.length-1].date) return {a:g[0].id, b:g[g.length-1].id};
  }
  return {a: all[0].id, b: all[all.length-1].id};
}

/* ---- photo backup validation (pure; hostile files stay inert) ----- */
const PHOTO_CAP = 500;                 // photos per backup file
const PHOTO_BYTES_CAP = 8*1024*1024;   // decoded, per photo
const DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
function sniffImageType(bytes){
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0]===0xFF && bytes[1]===0xD8 && bytes[2]===0xFF) return 'image/jpeg';
  if (bytes[0]===0x89 && bytes[1]===0x50 && bytes[2]===0x4E && bytes[3]===0x47) return 'image/png';
  const s = i => String.fromCharCode(bytes[i], bytes[i+1], bytes[i+2], bytes[i+3]);
  if (s(0) === 'RIFF' && s(8) === 'WEBP') return 'image/webp';
  return null;
}
function base64ToBytes(b64){
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToBase64(bytes){
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/* One clean photo record (meta + decoded bytes) or null. The declared
   MIME type is never trusted: the magic bytes must agree, so an HTML
   or SVG payload wearing a .jpeg label is rejected, not stored.
   Notes are plain strings, capped, and escaped again at render. */
function cleanBackupPhoto(p){
  if (!isObj(p) || !isRealDate(p.date) || !POSES.includes(p.pose)) return null;
  if (typeof p.data !== 'string' || p.data.length > (PHOTO_BYTES_CAP * 4/3) + 64) return null;
  const m = DATA_URL_RE.exec(p.data);
  if (!m || m[2].length % 4 !== 0) return null;
  let bytes;
  try { bytes = base64ToBytes(m[2]); } catch (e) { return null; }
  if (!bytes.length || bytes.length > PHOTO_BYTES_CAP) return null;
  const type = sniffImageType(bytes);
  if (!type || type !== 'image/' + m[1]) return null;
  const dim = v => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 1 && n <= 8000 ? n : 0; };
  return {
    id: cleanId(p.id) || _uid(), date: p.date, pose: p.pose,
    note: typeof p.note === 'string' ? p.note.slice(0, 200) : '',
    w: dim(p.w), h: dim(p.h), bytes: bytes.length, type,
    createdAt: Number.isFinite(Number(p.createdAt)) ? Number(p.createdAt) : Date.now(),
    data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}
/* Whole file: throws only when it is not a photo backup at all;
   individual bad photos are counted and skipped, never fatal.
   Dedupe by id inside the file (first wins). */
function validatePhotoBackup(obj){
  if (!isObj(obj) || !Array.isArray(obj.photos))
    throw Error('That is not a progress-photo backup, so nothing was changed. Pick the file exported from Settings, Progress photos.');
  if (obj.photos.length > PHOTO_CAP)
    throw Error('That file holds more than ' + PHOTO_CAP + ' photos, so nothing was changed.');
  const seen = new Set(), photos = [];
  let rejected = 0;
  for (const p of obj.photos){
    const c = cleanBackupPhoto(p);
    if (!c || seen.has(c.id)) { rejected++; continue; }
    seen.add(c.id); photos.push(c);
  }
  return {photos, rejected};
}

/* ---------- IndexedDB ------------------------------------------------ */
const DB_NAME = 'forge-proof-photos', STORE = 'photos';
let _db = null;
/* IndexedDB, versioned, one store. Opening is lazy and failure is a
   normal outcome, not an exception path: private browsing, storage
   pressure and older WebKit all land here, and the UI must say photos
   are unavailable while the rest of the app carries on. Bytes are
   ArrayBuffer plus MIME type, never Blob (broken in older WebKit), and
   object URLs are minted lazily and cached per photo. A schema change
   means a version bump and an upgrade path that keeps every photo --
   there is no server copy to fall back on. */
function openDb(){
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(Error('no-idb'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, {keyPath: 'id'});
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error || Error('idb-open'));
    req.onblocked = () => reject(Error('idb-blocked'));
  });
}
const idbReq = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});
async function idb(mode, fn){
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let result;
    Promise.resolve(fn(tx.objectStore(STORE))).then(r => { result = r; }, reject);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || Error('idb-abort'));
  });
}
const idbAll    = () => idb('readonly',  s => idbReq(s.getAll()));
const idbPut    = rec => idb('readwrite', s => idbReq(s.put(rec)));
const idbDelete = id => idb('readwrite', s => idbReq(s.delete(id)));

/* ---------- module state (never persisted except via IDB / state) ---- */
let _photos = null;          // null = not loaded yet, [] = loaded empty
let _loadPromise = null, _loadError = false, _estimate = null;
let _filter = 'all', _site = null, _pending = null;
const _urls = new Map();
const byDate = (a,b) => a.date < b.date ? -1 : a.date > b.date ? 1
  : (a.createdAt||0) - (b.createdAt||0);
function urlFor(p){
  if (!_urls.has(p.id))
    _urls.set(p.id, URL.createObjectURL(new Blob([p.data], {type: p.type || 'image/jpeg'})));
  return _urls.get(p.id);
}
function dropUrl(id){
  if (_urls.has(id)) { try { URL.revokeObjectURL(_urls.get(id)); } catch (e) {} _urls.delete(id); }
}
/* Load once, then re-render only if a surface that shows photos is
   actually on screen — a background load must never yank another
   screen (or a workout in progress) out from under the user. */
function ensureLoaded(){
  if (_photos !== null || _loadPromise) return _loadPromise;
  _loadPromise = (async () => {
    try {
      const rows = await idbAll();
      _photos = (Array.isArray(rows) ? rows : [])
        .filter(p => isObj(p) && cleanId(p.id) && isRealDate(p.date) && p.data)
        .map(p => ({...p, pose: POSES.includes(p.pose) ? p.pose : 'other',
                    note: typeof p.note === 'string' ? p.note.slice(0,200) : ''}))
        .sort(byDate);
    } catch (e) { _photos = []; _loadError = true; }
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate)
        _estimate = await navigator.storage.estimate();
    } catch (e) {}
    if (typeof document !== 'undefined' &&
        (document.getElementById('pp-photos') || document.getElementById('pp-settings')))
      _render();
  })();
  return _loadPromise;
}
const photoById = id => (_photos || []).find(p => p.id === id) || null;
const photoBytes = () => (_photos || []).reduce((a,p) => a + (Number(p.bytes) ||
  (p.data && p.data.byteLength) || 0), 0);

/* ---------- image import: decode, orient, shrink, strip EXIF -------- */
async function decodeImage(file){
  if (typeof createImageBitmap === 'function'){
    /* 'from-image' bakes the EXIF orientation into the bitmap, so a
       portrait phone photo stays portrait after the re-encode drops
       the EXIF that used to say so. Older WebKit rejects the options
       object, hence the plain retry. */
    try { return await createImageBitmap(file, {imageOrientation: 'from-image'}); }
    catch (e) { try { return await createImageBitmap(file); } catch (e2) {} }
  }
  return new Promise((resolve, reject) => {
    const u = URL.createObjectURL(file), img = new Image();
    img.onload = () => { img._ppUrl = u; resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(u); reject(Error('decode')); };
    img.src = u;   /* modern browsers apply EXIF orientation to <img> */
  });
}
async function compressPhoto(file){
  const src = await decodeImage(file);
  const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
  if (!sw || !sh) throw Error('decode');
  const {w, h} = fitDimensions(sw, sh, 1200);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);  /* JPEG has no alpha */
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  if (src.close) src.close();
  if (src._ppUrl) URL.revokeObjectURL(src._ppUrl);
  const blob = await new Promise(resolve => {
    if (canvas.toBlob) canvas.toBlob(resolve, 'image/jpeg', 0.82);
    else resolve(null);
  });
  let buffer;
  if (blob) buffer = await blob.arrayBuffer();
  else {  /* very old WebKit: data URL, same re-encode, EXIF still gone */
    const b64 = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
    const bytes = base64ToBytes(b64);
    buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return {data: buffer, type: 'image/jpeg', w, h, bytes: buffer.byteLength};
}
function pickFile(accept, onFile){
  const input = document.createElement('input');
  input.type = 'file'; input.accept = accept; input.style.display = 'none';
  document.body.appendChild(input);
  input.addEventListener('change', () => {
    const f = input.files && input.files[0];
    input.remove();
    if (f) onFile(f);
  });
  input.click();
}

/* ---------- shared bits of markup ------------------------------------ */
const sheet = (label, inner) =>
  `<div class="overlay" role="presentation" data-action="cancel-modal"><div class="modal sheet" role="dialog" aria-modal="true" aria-label="${_esc(label)}" data-action="noop"><div class="sheet-head"><div class="sheet-grab"></div><button class="sheet-close" data-action="cancel-modal" aria-label="Close">${_ic('x')}</button></div>${inner}</div></div>`;
const poseSeg = pose =>
  `<div class="health-label">Pose</div><div class="segmented" role="group" aria-label="Pose">${POSES.map(p =>
    `<button data-action="pphoto-pose" data-pose="${p}" class="${pose===p?'selected':''}" aria-pressed="${pose===p}">${POSE_LABELS[p]}</button>`).join('')}</div>`;
const daysAgo = date => {
  const d = daysBetween(date, _today());
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
};
const photoAlt = p => POSE_LABELS[p.pose] + ' progress photo, ' + _fmtDate(p.date);
const thumb = (p, action, extra) =>
  `<button class="pp-tile" data-action="${action}" data-id="${_esc(p.id)}" ${extra||''}>
     <img src="${_esc(urlFor(p))}" alt="${_esc(photoAlt(p))}" loading="lazy">
     <span class="pp-tile-date">${_esc(_fmtDate(p.date))}</span>
     <span class="pp-tile-pose">${POSE_LABELS[p.pose]}</span></button>`;

/* ---------- photos section ------------------------------------------- */
function sectionHtml(){
  ensureLoaded();
  const head = `<div class="cardhead"><h3>${_ic('camera')} Progress photos</h3></div>`; /* v58: count lives in the answer line, no pill repeating it */
  if (_photos === null)
    return `<section class="card" id="pp-photos" style="margin-top:16px">${head}<p class="sub">Loading your photos from this device…</p></section>`;
  if (_loadError)
    return `<section class="card" id="pp-photos" style="margin-top:16px">${head}
      <p class="sub">This browser would not open its photo storage, so photos are unavailable here. Your workouts and measurements are unaffected.</p></section>`;
  const all = _photos.slice().sort((a,b) => byDate(b,a));   // newest first
  const shown = _filter === 'all' ? all : all.filter(p => p.pose === _filter);
  const latest = all[0];
  return `<section class="card" id="pp-photos" style="margin-top:16px">${head}
  ${!all.length ? `
    <p class="sub">The scale lies some weeks. A photo every few weeks, same light and pose, does not.</p>
    <div class="empty pp-empty"><h3>No photos yet</h3><p>Front, side and back today gives every later photo something honest to stand next to.</p></div>`
  : `
    <p class="sub"><strong style="color:var(--text)">${all.length} photo${all.length===1?'':'s'}</strong>, latest ${POSE_LABELS[latest.pose].toLowerCase()} ${daysAgo(latest.date)}, ${formatBytes(photoBytes())} on this device</p>
    <div class="segmented pp-filter" role="group" aria-label="Show pose">${['all',...POSES].map(p =>
      `<button data-action="pphoto-filter" data-pose="${p}" class="${_filter===p?'selected':''}" aria-pressed="${_filter===p}">${p==='all'?'All':POSE_LABELS[p]}</button>`).join('')}</div>
    ${shown.length ? `<div class="pp-grid">${shown.map(p => thumb(p,'pphoto-open')).join('')}</div>`
      : `<p class="hint" style="margin-top:14px">No ${POSE_LABELS[_filter].toLowerCase()} photos yet.</p>`}`}
  <div class="actions">
    <button class="btn" data-action="pphoto-add">Add photo</button>
    ${all.length >= 2 ? `<button class="btn secondary" data-action="pphoto-compare-open">Compare</button>` : ''}
  </div>
  <details class="info-more"><summary>Privacy and backups</summary>
    <p>Photos never leave this device. The app makes no network request with them, and each one is re-encoded as it is added, which strips location and camera data from the file. They are <strong>not</strong> inside the normal workout backup — export them separately in Settings, because browser storage can be cleared by the phone under storage pressure and that file is the copy that survives.${_estimate && _estimate.quota ? ` This app is using about ${formatBytes(_estimate.usage||0)} of roughly ${formatBytes(_estimate.quota)} the browser allows it.` : ''}</p>
  </details></section>`;
}

/* ---------- measurements section ------------------------------------- */
function meas(){
  const s = _state();
  if (!isObj(s.measurements) || !Array.isArray(s.measurements.entries))
    s.measurements = cleanMeasurements(s.measurements);
  return s.measurements;
}
const measUnit = () => meas().unit || (_state().units === 'kg' ? 'cm' : 'in');
const fmtMeas = (cm, unit) => cmToDisplay(cm, unit).toFixed(1) + ' ' + unit;
const fmtDelta = (cm, unit) => {
  const v = cmToDisplay(cm, unit);
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' ' + unit;
};
function measChartHtml(sorted, unit){
  const values = sorted.map(e => ({y: cmToDisplay(e.cm, unit), date: e.date}));
  const {pts} = chartPoints(values, 360, 208);
  const first = values[0], last = values[values.length-1];
  const label = i => values.length <= 6 || i === 0 || i === values.length-1;
  const anchor = x => x < 50 ? 'start' : x > 310 ? 'end' : 'middle';
  const path = pts.map((p,i) => `${i?'L':'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  return `<svg class="chart" viewBox="0 0 360 208" role="img" aria-label="Measurement chart: ${first.y.toFixed(1)} to ${last.y.toFixed(1)} ${_esc(unit)}">
    ${[30,99,168].map(y => `<line x1="14" y1="${y}" x2="346" y2="${y}" stroke="var(--line)" stroke-dasharray="3 5"/>`).join('')}
    ${pts.length > 1 ? `<path d="${path}" stroke="var(--chart-1)" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
    ${pts.map((p,i) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${i===pts.length-1?5.5:4}" fill="var(--chart-1)" stroke="var(--panel)" stroke-width="2.5"/>${label(i) ? `<text x="${p.x.toFixed(1)}" y="${Math.max(15,p.y-12).toFixed(1)}" text-anchor="${anchor(p.x)}" fill="var(--text)" font-size="14" font-weight="750">${p.val.toFixed(1)}</text>` : ''}`).join('')}
    <text x="14" y="198" fill="var(--muted)" font-size="13">${_esc(_fmtDate(first.date))}</text>
    ${values.length > 1 ? `<text x="346" y="198" text-anchor="end" fill="var(--muted)" font-size="13">${_esc(_fmtDate(last.date))}</text>` : ''}
  </svg>`;
}
function measurementsHtml(){
  const m = meas(), unit = measUnit();
  const withData = SITES.filter(s => entriesFor(m.entries, s.id).length);
  if (!_site || !withData.some(s => s.id === _site))
    _site = (withData.find(s => s.id === 'waist') || withData[0] || {}).id || null;
  const unitSeg = `<div class="segmented pp-unitseg" role="group" aria-label="Measurement units">${['in','cm'].map(u =>
    `<button data-action="pmeas-unit" data-unit="${u}" class="${unit===u?'selected':''}" aria-pressed="${unit===u}">${u==='in'?'Inches':'cm'}</button>`).join('')}</div>`;
  const head = `<div class="cardhead"><h3>${_ic('activity')} Measurements</h3>${unitSeg}</div>`;
  if (!withData.length)
    return `<section class="card" id="pp-meas" style="margin-top:16px">${head}
      <p class="sub">A tape measure catches what the scale misses — waist down and arms up can weigh exactly the same.</p>
      <div class="empty pp-empty"><h3>Nothing measured yet</h3><p>Waist and chest once a month is plenty to start.</p></div>
      <div class="actions"><button class="btn" data-action="pmeas-add">Add measurement</button></div>
      ${measInfo()}</section>`;
  const rows = withData.map(s => {
    const list = entriesFor(m.entries, s.id), last = list[list.length-1], first = changeSinceFirst(list);
    return `<button class="pp-row${_site===s.id?' pp-row--on':''}" data-action="pmeas-site" data-site="${s.id}" aria-pressed="${_site===s.id}">
      <span class="pp-row-main"><strong>${s.label}</strong><span>${_esc(_fmtDate(last.date))}</span><span>${first ? `${fmtDelta(first.deltaCm, unit)} since first` : 'First reading'}</span></span>
      <span class="pp-row-num">${fmtMeas(last.cm, unit)}</span></button>`;
  }).join('');
  const site = siteById(_site), list = entriesFor(m.entries, _site);
  const last = list[list.length-1], c30 = changeSince(list, 30), cFirst = changeSinceFirst(list);
  return `<section class="card" id="pp-meas" style="margin-top:16px">${head}
  <div class="pp-rows">${rows}</div>
  <div class="chart-answer"><strong>${fmtMeas(last.cm, unit)}</strong><span>${site.label} on ${_esc(_fmtDate(last.date))}${c30 ? `, ${fmtDelta(c30.deltaCm, unit)} over ${c30.days} days` : cFirst ? `, ${fmtDelta(cFirst.deltaCm, unit)} over ${cFirst.days} days` : ''}</span></div>
  ${list.length > 1 ? measChartHtml(list, unit)
    : `<p class="hint" style="margin-top:10px">One reading is a starting line. The trend appears from the second.</p>`}
  <div class="statrow" style="margin-top:14px">
    <div class="statitem"><span>Latest</span><strong>${fmtMeas(last.cm, unit)}</strong><span>${_esc(_fmtDate(last.date))}</span></div>
    <div class="statitem"><span>About 30 days</span><strong>${c30 ? fmtDelta(c30.deltaCm, unit) : '—'}</strong><span>${c30 ? 'over ' + c30.days + ' days' : 'no reading near 30 days back'}</span></div>
    <div class="statitem"><span>Since first</span><strong>${cFirst ? fmtDelta(cFirst.deltaCm, unit) : '—'}</strong><span>${cFirst ? _esc(_fmtDate(cFirst.from.date)) : 'one reading so far'}</span></div>
    <div class="statitem"><span>Readings</span><strong>${list.length}</strong><span>${site.label.toLowerCase()}</span></div>
  </div>
  <h3 class="pp-subhead">Recent ${site.label.toLowerCase()} readings</h3>
  <div class="pp-rows">${list.slice(-6).reverse().map(e =>
    `<button class="pp-row" data-action="pmeas-edit-open" data-id="${_esc(e.id)}">
       <span class="pp-row-main"><strong>${fmtMeas(e.cm, unit)}</strong><span>${_esc(_fmtDate(e.date))}</span></span>
       <span class="pp-row-edit">Edit</span></button>`).join('')}</div>
  <div class="actions"><button class="btn" data-action="pmeas-add">Add measurement</button></div>
  ${measInfo()}</section>`;
}
const measInfo = () => `<details class="info-more"><summary>Measuring well, and privacy</summary>
  <p>Same time of day, same spot, tape snug but not digging in, muscles relaxed — consistency matters more than the exact landmark. Monthly beats weekly: tape error is a few millimetres, real change takes longer. Measurements stay on this device, are left out of the backup without health data, and never appear on share cards.</p></details>`;

/* ---------- settings card -------------------------------------------- */
function settingsHtml(){
  ensureLoaded();
  const n = _photos ? _photos.length : null;
  const est = Math.round(photoBytes() * 4/3 + (n || 0) * 300);
  return `<div class="set-group"><h2 class="set-group-head">Progress photos</h2>
  <section class="card settings-block set-card" id="pp-settings"><div class="set-block">
  <div class="set-row-main"><span class="set-label">${n === null ? 'Loading your photos…'
    : n ? `${n} photo${n===1?'':'s'} using ${formatBytes(photoBytes())}`
        : 'No progress photos yet'}</span>
  <span class="set-desc">${n ? 'On this device only. Not in the workout backup — back them up separately and keep the file private.'
    : 'Add them from Milestones. Photos are not in the workout backup.'}</span></div>
  <details class="info-more"><summary>Why photos are separate</summary>
   <p>The workout backup stays small enough to export often; photos would make it many megabytes${n ? ` — this set exports at about ${formatBytes(est)}` : ''}. The photo file is the photos themselves, and browser storage alone can be cleared by the phone, so keep an export somewhere private. Importing merges: photos already here are kept and duplicates are skipped.</p></details>
  <div class="actions">
    <button class="btn secondary" data-action="pphoto-export" ${n ? '' : 'disabled'}>Back up photos</button>
    <button class="btn secondary" data-action="pphoto-import">Restore photos</button>
  </div></div></section></div>`;
}

/* ---------- modals --------------------------------------------------- */
function photoFormHtml(m, isNew){
  const p = isNew ? _pending : photoById(m.id);
  if (!p) return sheet('Progress photo', `<h2>That photo is gone</h2><p class="hint">It may have been removed already.</p>`);
  const src = isNew ? p.url : urlFor(p);
  return sheet(isNew ? 'Add progress photo' : 'Edit photo details', `
  <h2>${isNew ? 'Add progress photo' : 'Edit details'}</h2>
  <div class="pp-big pp-big--form"><img src="${_esc(src)}" alt="Progress photo being ${isNew ? 'added' : 'edited'}"></div>
  ${isNew ? `<p class="hint">Shrunk to ${p.w} × ${p.h} and re-encoded on this device — location and camera data are already gone. Nothing was uploaded.</p>` : ''}
  ${poseSeg(m.pose || 'front')}
  <div class="field pp-field"><label for="pp-date">Date taken</label>
    <input id="pp-date" type="date" max="${_today()}" value="${_esc(m.date || _today())}"></div>
  <div class="field pp-field"><label for="pp-note">Note (optional)</label>
    <input id="pp-note" type="text" maxlength="200" value="${_esc(m.note || '')}" autocomplete="off" placeholder="e.g. End of week 12"></div>
  <div class="modal-buttons">
    <button class="btn ghost" data-action="cancel-modal">Cancel</button>
    <button class="btn" data-action="${isNew ? 'pphoto-save-new' : 'pphoto-save-edit'}">${isNew ? 'Save photo' : 'Save'}</button>
  </div>`);
}
function photoViewHtml(m){
  const p = photoById(m.id);
  if (!p) return sheet('Progress photo', `<h2>That photo is gone</h2><p class="hint">It may have been removed already.</p>`);
  return sheet(photoAlt(p), `
  <h2>${POSE_LABELS[p.pose]}, ${_esc(_fmtDate(p.date))}</h2>
  <p class="hint">${daysAgo(p.date)}${p.note ? '. ' + _esc(p.note) : ''}</p>
  <div class="pp-big"><img src="${_esc(urlFor(p))}" alt="${_esc(photoAlt(p))}"></div>
  <div class="actions">
    <button class="btn secondary" data-action="pphoto-edit-open" data-id="${_esc(p.id)}">Edit details</button>
    ${(_photos||[]).length >= 2 ? `<button class="btn secondary" data-action="pphoto-compare-open" data-id="${_esc(p.id)}">Compare</button>` : ''}
  </div>
  <div class="actions actions--stack"><button class="btn danger" data-action="pphoto-delete-open" data-id="${_esc(p.id)}">Delete photo</button></div>`);
}
function compareHtml(m){
  const a = photoById(m.a), b = photoById(m.b);
  if (!a || !b) return sheet('Compare photos', `<h2>Pick two photos</h2><p class="hint">One of those photos is no longer here.</p>`);
  const days = Math.abs(daysBetween(a.date, b.date));
  const weeks = days >= 14 ? `, about ${Math.round(days/7)} weeks` : '';
  const side = (p, slot) => `<div class="pp-cmp-side">
      <div class="pp-cmp-img"><img src="${_esc(urlFor(p))}" alt="${_esc(photoAlt(p))}"></div>
      <strong>${_esc(_fmtDate(p.date))}</strong>
      <span>${POSE_LABELS[p.pose]}</span>${p.note ? `<span>${_esc(p.note)}</span>` : ''}
      <button class="btn secondary pp-cmp-change" data-action="pphoto-compare-pick" data-slot="${slot}">Change</button></div>`;
  let picker = '';
  if (m.picking){
    const keep = m.picking === 'a' ? b : a;
    const rest = (_photos || []).filter(p => p.id !== keep.id)
      .sort((x,y) => (x.pose === keep.pose ? 0 : 1) - (y.pose === keep.pose ? 0 : 1) || byDate(y,x));
    picker = `<h3 class="pp-subhead">Choose the ${m.picking === 'a' ? 'first' : 'second'} photo</h3>
      <p class="hint">Same pose first — ${POSE_LABELS[keep.pose].toLowerCase()} against ${POSE_LABELS[keep.pose].toLowerCase()} is the honest comparison.</p>
      <div class="pp-grid">${rest.map(p => thumb(p,'pphoto-compare-choose')).join('')}</div>
      <div class="actions"><button class="btn ghost" data-action="pphoto-compare-pick" data-slot="">Keep these two</button></div>`;
  }
  return sheet('Compare progress photos', `
  <h2>${days === 0 ? 'Same day' : days + ' day' + (days===1?'':'s') + ' apart'}${weeks}</h2>
  <p class="hint">${a.pose === b.pose ? POSE_LABELS[a.pose] + ' against ' + POSE_LABELS[b.pose].toLowerCase() + ', both shown whole and unstretched.'
    : 'Different poses, so read it loosely — same pose is the fair fight.'} Light, pump and time of day all move a photo; the trend across several is the truth.</p>
  <div class="pp-cmp">${side(a,'a')}${side(b,'b')}</div>${picker}`);
}
function measEditHtml(m){
  const unit = measUnit();
  const e = m.id ? meas().entries.find(x => x.id === m.id) : null;
  if (m.id && !e) return sheet('Measurement', `<h2>That reading is gone</h2><p class="hint">It may have been removed already.</p>`);
  const siteId = e ? e.site : (m.site || _site || 'waist');
  return sheet(e ? 'Edit measurement' : 'Add measurement', `
  <h2>${e ? 'Edit measurement' : 'Add measurement'}</h2>
  <p class="hint">Tape snug, muscles relaxed, same spot as last time. One reading per site per day — saving again updates that day.</p>
  <div class="field pp-field"><label for="pp-meas-site">Site</label>
    <select id="pp-meas-site">${SITES.map(s =>
      `<option value="${s.id}" ${s.id===siteId?'selected':''}>${s.label}</option>`).join('')}</select></div>
  <div class="pp-fields">
    <div class="field"><label for="pp-meas-value">Reading (${unit==='in'?'inches':'cm'})</label>
      <input id="pp-meas-value" type="number" inputmode="decimal" step="0.1" min="0"
        value="${e ? cmToDisplay(e.cm, unit).toFixed(1) : ''}" placeholder="${unit==='in' ? 'e.g. 33.5' : 'e.g. 85.0'}"></div>
    <div class="field field--wide pp-meas-date"><label for="pp-meas-date">Date</label>
      <input id="pp-meas-date" type="date" max="${_today()}" value="${_esc(e ? e.date : _today())}"></div>
  </div>
  <div class="modal-buttons">
    <button class="btn ghost" data-action="cancel-modal">Cancel</button>
    <button class="btn" data-action="pmeas-save">Save</button>
  </div>
  ${e ? `<div class="actions actions--stack"><button class="btn danger" data-action="pmeas-delete-open" data-id="${_esc(e.id)}">Delete reading</button></div>` : ''}`);
}
function modalHtml(m){
  if (!m || typeof m.type !== 'string') return null;
  if (m.type === 'pphoto-new') return photoFormHtml(m, true);
  if (m.type === 'pphoto-edit') return photoFormHtml(m, false);
  if (m.type === 'pphoto-view') return photoViewHtml(m);
  if (m.type === 'pphoto-compare') return compareHtml(m);
  if (m.type === 'pphoto-delete'){
    const p = photoById(m.id);
    return sheet('Delete photo', `<h2>Delete this photo?</h2>
      <p>${p ? POSE_LABELS[p.pose] + ', ' + _esc(_fmtDate(p.date)) + '. ' : ''}It is removed from this device for good. There is no copy anywhere else unless you backed up your photos — the normal workout backup does not hold them.</p>
      <div class="modal-buttons"><button class="btn ghost" data-action="cancel-modal">Keep it</button>
      <button class="btn danger" data-action="pphoto-delete-yes" data-id="${_esc(m.id||'')}">Delete photo</button></div>`);
  }
  if (m.type === 'pmeas-edit') return measEditHtml(m);
  if (m.type === 'pmeas-delete'){
    const e = meas().entries.find(x => x.id === m.id);
    return sheet('Delete reading', `<h2>Delete this reading?</h2>
      <p>${e ? _esc(siteById(e.site).label) + ', ' + fmtMeas(e.cm, measUnit()) + ' on ' + _esc(_fmtDate(e.date)) + '. ' : ''}The trend recalculates without it. Your other readings are unaffected.</p>
      <div class="modal-buttons"><button class="btn ghost" data-action="cancel-modal">Keep it</button>
      <button class="btn danger" data-action="pmeas-delete-yes" data-id="${_esc(m.id||'')}">Delete reading</button></div>`);
  }
  return null;
}

/* ---------- actions -------------------------------------------------- */
function readPhotoForm(m){
  m.date = _val('pp-date') || ''; /* v63: a cleared date is an error to show, not a silent keep */
  const note = _el('pp-note'); if (note) m.note = String(note.value);
  return m;
}
function validPastDate(date, what){
  if (!isRealDate(date)) { _toast('Pick a real date for ' + what + '.'); return false; }
  if (date > _today()) { _toast('That date is in the future — ' + what + ' can only be today or earlier.'); return false; }
  return true;
}
async function addPhotoFile(file){
  if (!/^image\//.test(file.type || '') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '')){
    _toast('That file is not a photo the app can read. Pick an image.'); return;
  }
  _toast('Preparing your photo on this device…');
  try {
    const c = await compressPhoto(file);
    if (_pending && _pending.url) URL.revokeObjectURL(_pending.url);
    _pending = {...c, url: URL.createObjectURL(new Blob([c.data], {type: c.type}))};
    _setModal({type:'pphoto-new', pose: _filter !== 'all' ? _filter : 'front',
               date: _today(), note: ''});
    _renderModal();
  } catch (e) {
    _toast('This browser could not decode that image. A JPEG or PNG export of it will work.');
  }
}
async function exportPhotos(){
  await ensureLoaded();
  if (!_photos.length) { _toast('No progress photos to export yet.'); return; }
  const photos = _photos.map(p => ({
    id: p.id, date: p.date, pose: p.pose, note: p.note || '',
    w: p.w || 0, h: p.h || 0, createdAt: p.createdAt || null,
    data: 'data:' + (p.type || 'image/jpeg') + ';base64,' +
          bytesToBase64(new Uint8Array(p.data)) }));
  const json = JSON.stringify({app:'Forge Workout Tracker', kind:'progress-photos',
    version: 1, exportedAt: new Date().toISOString(), photos});
  /* v60: feedback waits for the file to go somewhere, and cancelling the
     share sheet is quiet rather than a false "exported". */
  const r = await Promise.resolve(_download('forge-progress-photos-' + _today() + '.json', json, 'application/json'));
  const path = (r && r.path) || 'download';
  if (path === 'shared' || path === 'download')
    _toast(_photos.length + ' photo' + (_photos.length===1?'':'s') +
      (path === 'shared' ? ' handed to the share sheet, about ' : ' exported, about ') +
      formatBytes(json.length) + '. Keep that file somewhere private.');
  return r;
}
async function importPhotosFile(file){
  try {
    if (file.size > 400*1024*1024) throw Error('That file is far too large to be a photo backup, so nothing was changed.');
    const obj = JSON.parse(await file.text());
    const {photos, rejected} = validatePhotoBackup(obj);
    await ensureLoaded();
    if (_loadError) throw Error('This browser would not open its photo storage, so nothing was imported.');
    const have = new Set(_photos.map(p => p.id));
    const fresh = photos.filter(p => !have.has(p.id));
    for (const p of fresh) await idbPut(p);
    _photos = _photos.concat(fresh).sort(byDate);
    _render();
    _toast(fresh.length + ' photo' + (fresh.length===1?'':'s') + ' imported' +
      (photos.length - fresh.length ? ', ' + (photos.length - fresh.length) + ' already here' : '') +
      (rejected ? ', ' + rejected + ' unreadable skipped' : '') + '. Nothing was replaced.');
  } catch (e) {
    _toast(e && e.message && /photo|file|storage/i.test(e.message) ? e.message
      : 'That file could not be read as a progress-photo backup, so nothing was changed.');
  }
}

function action(act, target){
  if (typeof act !== 'string' || !(act.startsWith('pphoto-') || act.startsWith('pmeas-')))
    return false;
  const d = (target && target.dataset) || {};
  const done = msg => { _setModal(null); _render(); if (msg) _toast(msg); return true; };

  if (act === 'pphoto-add'){ pickFile('image/*', addPhotoFile); return true; }
  if (act === 'pphoto-filter'){ _filter = POSES.includes(d.pose) ? d.pose : 'all'; _render(); return true; }
  if (act === 'pphoto-open'){ if (photoById(d.id)){ _setModal({type:'pphoto-view', id:d.id}); _renderModal(); } return true; }
  if (act === 'pphoto-pose'){
    const m = _modal();
    if (m && POSES.includes(d.pose)){ readPhotoForm(m); m.pose = d.pose; _renderModal(); }
    return true;
  }
  if (act === 'pphoto-save-new'){
    const m = readPhotoForm(_modal() || {});
    if (!_pending || !validPastDate(m.date, 'a progress photo')) return true;
    const rec = {id: _uid(), date: m.date, pose: POSES.includes(m.pose) ? m.pose : 'front',
      note: String(m.note || '').trim().slice(0,200), w: _pending.w, h: _pending.h,
      bytes: _pending.bytes, type: _pending.type, createdAt: Date.now(), data: _pending.data};
    (async () => {
      try {
        await ensureLoaded(); await idbPut(rec);
        _photos = (_photos || []).concat(rec).sort(byDate);
        if (_pending && _pending.url) URL.revokeObjectURL(_pending.url);
        _pending = null;
        try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
        done(POSE_LABELS[rec.pose] + ' photo saved on this device.');
      } catch (e) { _toast('The photo could not be saved — this browser may be out of storage. Nothing else was changed.'); }
    })();
    return true;
  }
  if (act === 'pphoto-edit-open'){
    const p = photoById(d.id);
    if (p){ _setModal({type:'pphoto-edit', id:p.id, pose:p.pose, date:p.date, note:p.note||''}); _renderModal(); }
    return true;
  }
  if (act === 'pphoto-save-edit'){
    const m = readPhotoForm(_modal() || {}), p = photoById(m.id);
    if (!p || !validPastDate(m.date, 'a progress photo')) return true;
    Object.assign(p, {date: m.date, pose: POSES.includes(m.pose) ? m.pose : p.pose,
                      note: String(m.note || '').trim().slice(0,200)});
    _photos.sort(byDate);
    idbPut(p).catch(() => _toast('That change could not be saved to photo storage.'));
    return done('Photo details updated.');
  }
  if (act === 'pphoto-delete-open'){ _setModal({type:'pphoto-delete', id:d.id}); _renderModal(); return true; }
  if (act === 'pphoto-delete-yes'){
    const id = d.id;
    (async () => {
      try { await idbDelete(id); } catch (e) {}
      _photos = (_photos || []).filter(p => p.id !== id);
      dropUrl(id);
      done('Photo deleted from this device.');
    })();
    return true;
  }
  if (act === 'pphoto-compare-open'){
    const s = suggestCompare(_photos || [], d.id || null);
    if (!s){ _toast('Two photos make a comparison — add one more.'); return true; }
    _setModal({type:'pphoto-compare', a:s.a, b:s.b, picking:null}); _renderModal(); return true;
  }
  if (act === 'pphoto-compare-pick'){
    const m = _modal();
    if (m && m.type === 'pphoto-compare'){ m.picking = (d.slot === 'a' || d.slot === 'b') ? d.slot : null; _renderModal(); }
    return true;
  }
  if (act === 'pphoto-compare-choose'){
    const m = _modal();
    if (m && m.type === 'pphoto-compare' && m.picking && photoById(d.id)){
      m[m.picking] = d.id; m.picking = null;
      const a = photoById(m.a), b = photoById(m.b);
      if (a && b && a.date > b.date){ const t = m.a; m.a = m.b; m.b = t; }
      _renderModal();
    }
    return true;
  }
  if (act === 'pphoto-export'){ exportPhotos(); return true; }
  if (act === 'pphoto-import'){ pickFile('application/json,.json,.txt,text/plain', importPhotosFile); return true; }

  if (act === 'pmeas-unit'){
    if (d.unit === 'in' || d.unit === 'cm'){ meas().unit = d.unit; _save(); _render(); }
    return true;
  }
  if (act === 'pmeas-site'){ if (siteById(d.site)){ _site = d.site; _render(); } return true; }
  if (act === 'pmeas-add'){ _setModal({type:'pmeas-edit', id:null, site:_site || 'waist'}); _renderModal(); return true; }
  if (act === 'pmeas-edit-open'){ _setModal({type:'pmeas-edit', id:d.id}); _renderModal(); return true; }
  if (act === 'pmeas-save'){
    const m = _modal() || {}, unit = measUnit();
    const site = siteById(_val('pp-meas-site'));
    const date = _val('pp-meas-date'), raw = Number(_val('pp-meas-value'));
    if (!site) return true;
    if (!validPastDate(date, 'a measurement')) return true;
    if (!Number.isFinite(raw) || raw <= 0){ const _e=_el('pp-meas-value');
      if (_e && typeof v63ShowErr === 'function') v63ShowErr(_e,'Enter the tape reading as a number first. Nothing was changed.','error');
      else _toast('Enter the tape reading first.'); return true; }
    const cm = displayToCm(raw, unit);
    if (cm < site.lo || cm > site.hi){
      const _msg = site.label + ' must be between ' +
        cmToDisplay(site.lo, unit).toFixed(0) + ' and ' + cmToDisplay(site.hi, unit).toFixed(0) +
        ' ' + unit + '. Check the unit toggle too. Nothing was changed.';
      const _e = _el('pp-meas-value');
      if (_e && typeof v63ShowErr === 'function') v63ShowErr(_e, _msg, 'error'); else _toast(_msg);
      return true;
    }
    const list = meas().entries;
    const clash = list.find(e => e.date === date && e.site === site.id && e.id !== m.id);
    if (clash) meas().entries = list.filter(e => e.id !== clash.id);
    const existing = m.id ? meas().entries.find(e => e.id === m.id) : null;
    if (existing) Object.assign(existing, {date, site: site.id, cm});
    else meas().entries.push({id: _uid(), date, site: site.id, cm});
    _state().measurements = cleanMeasurements(meas());
    _site = site.id; _save();
    return done(site.label + ' ' + fmtMeas(cm, unit) + ' saved' +
      (clash ? ' — it replaced that day’s earlier reading.' : '.'));
  }
  if (act === 'pmeas-delete-open'){ _setModal({type:'pmeas-delete', id:d.id}); _renderModal(); return true; }
  if (act === 'pmeas-delete-yes'){
    meas().entries = meas().entries.filter(e => e.id !== d.id);
    _save();
    return done('Reading deleted — the trend recalculated.');
  }
  return true;   /* our prefix, unknown verb: swallow, never fall through */
}

/* ---------- wipe ----------------------------------------------------- */
/* Deletes the whole IDB database and empties measurements in memory.
   Deliberately does NOT save(): delete-all removes the app's
   localStorage keys and leaves them absent, and a save() here would
   resurrect one. Safe to call in either order. */
async function wipe(){
  for (const id of [..._urls.keys()]) dropUrl(id);
  if (_pending && _pending.url) { try { URL.revokeObjectURL(_pending.url); } catch (e) {} }
  _pending = null; _photos = []; _loadPromise = null; _loadError = false;
  _filter = 'all'; _site = null; _estimate = null;
  try { _state().measurements = {unit: null, entries: []}; } catch (e) {}
  if (_db){ try { _db.close(); } catch (e) {} _db = null; }
  await new Promise(resolve => {
    if (typeof indexedDB === 'undefined') return resolve();
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  _photos = null;   /* next surface reloads a genuinely empty database */
}

/* ---------- CSS (existing tokens only; both themes come free) ------- */
const CSS = `
.pp-empty{margin-top:14px;padding:20px 18px}
.pp-filter{margin-top:14px}
.pp-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--gap-tile,10px);margin-top:14px}
@media(min-width:720px){.pp-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
.pp-tile{display:flex;flex-direction:column;gap:2px;min-width:0;min-height:44px;padding:0;border:0;background:transparent;color:var(--text);cursor:pointer;text-align:left;font:inherit}
.pp-tile img{width:100%;aspect-ratio:3/4;object-fit:contain;background:var(--photo-bg);border:1px solid var(--divider);border-radius:12px;display:block}
.pp-tile-date{font-size:var(--fs-role-meta,13px);font-weight:700;line-height:1.35;margin-top:6px;overflow-wrap:break-word}
.pp-tile-pose{font-size:13px;color:var(--muted);line-height:1.35}
.pp-big{margin-top:14px}
.pp-big img{width:100%;max-height:52vh;object-fit:contain;background:var(--photo-bg);border:1px solid var(--divider);border-radius:14px;display:block}
.pp-big--form img{max-height:34vh}
.pp-field{margin-top:14px}
.pp-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:14px}
.pp-fields .pp-meas-date{grid-column:1/-1}
.pp-fields .field{min-width:0}
@media(max-width:360px){.pp-fields{grid-template-columns:minmax(0,1fr)}}
.pp-cmp{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--gap-tile,10px);margin-top:14px}
.pp-cmp-side{display:flex;flex-direction:column;gap:2px;min-width:0}
.pp-cmp-img img{width:100%;aspect-ratio:3/4;object-fit:contain;background:var(--photo-bg);border:1px solid var(--divider);border-radius:12px;display:block}
.pp-cmp-side strong{font-size:15px;line-height:1.35;margin-top:8px;overflow-wrap:break-word}
.pp-cmp-side span{font-size:var(--fs-role-meta,13px);color:var(--muted);line-height:1.45;overflow-wrap:break-word}
.pp-cmp-change{width:100%;min-height:44px;margin-top:8px}
.pp-unitseg{flex:0 0 132px;width:132px}
.pp-rows{margin-top:4px}
.pp-row{display:flex;align-items:center;gap:12px;width:100%;min-height:56px;padding:10px 12px;border:0;border-bottom:1px solid var(--divider);background:transparent;color:var(--text);cursor:pointer;text-align:left;font:inherit;border-radius:12px}
.pp-row:last-child{border-bottom:0}
.pp-row--on{background:var(--accent-soft)}
.pp-row-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.pp-row-main strong{font-size:15px;line-height:1.35}
.pp-row-main span{font-size:var(--fs-role-meta,13px);color:var(--muted);line-height:1.45}
.pp-row-num{font-size:var(--type-value-sm,16px);font-weight:700;white-space:nowrap}
.pp-row-edit{font-size:var(--fs-role-meta,13px);font-weight:700;color:var(--mint);white-space:nowrap}
.pp-subhead{margin-top:var(--sp-5,20px);font-size:15px}
`;
if (typeof document !== 'undefined' && !document.getElementById('proof-photos-css')){
  const style = document.createElement('style');
  style.id = 'proof-photos-css';
  style.textContent = CSS;
  (document.head || document.documentElement).appendChild(style);
}

root.ProofPhotos = {
  sectionHtml, measurementsHtml, settingsHtml, modalHtml, action,
  wipe, cleanMeasurements,
  photoCount: () => (_photos ? _photos.length : 0),
  _test: {POSES, SITES, isRealDate, daysBetween, fitDimensions, formatBytes,
    cmToDisplay, displayToCm, entriesFor, changeSince, changeSinceFirst,
    chartPoints, suggestCompare, sniffImageType, cleanBackupPhoto,
    validatePhotoBackup, bytesToBase64, base64ToBytes, cleanId,
    PHOTO_CAP, PHOTO_BYTES_CAP, MEAS_CAP},
};
})(typeof window !== 'undefined' ? window : globalThis);
