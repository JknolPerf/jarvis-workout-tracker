/* ============================================================================
   switcher.js — v58 Step 6: Strong / Hevy CSV import + first-run onboarding.

   Loaded BEFORE the main inline script, like coach.js. Nothing at load time
   touches a main-script global or the DOM: the pure parsers below run in
   Node with no document, and every app global (state, APP, esc, ic, save,
   render, modal, _cleanSession …) is read inside a function, at call time,
   after the inline script has defined it. Top-level let/const in the inline
   script live in the shared global lexical environment, so bare names here
   resolve to them; assigning `modal` likewise. No network calls, ever: the
   file the user picks is read on this device and nowhere else.

   ---- Export formats, as verified December 2026 --------------------------
   Both apps export one row per set, the workout repeated on every row.

   Strong (Profile > Settings > Export Workouts) has THREE layouts in the
   wild, told apart only by the header row
   (https://gymlog.info/analyze/strong-workout-data/ , corroborated by
   https://griptapp.com/help/export-workouts-from-strong and
   https://www.formlensapp.com/guides/import-hevy-strong-workouts-csv ):
     a) No-unit (comma): Date, Workout Name, Duration ("1h 5m"), Exercise
        Name, Set Order, Weight, Reps, Distance, Seconds, Notes,
        Workout Notes, RPE. Weight has NO unit anywhere in the file — it is
        whatever the Strong app was set to — so the review screen must ask,
        never guess silently. A 2.2x history is worse than one question.
     b) Per-row units (incl. Android): Weight + Weight Unit (kg/lbs),
        Distance + Distance Unit, Workout Duration ("58m", sometimes a
        plain second count in re-saved files).
     c) Metric (6.2.4-era, semicolons, every value quoted): Workout #,
        Duration (sec), Weight (kg), Distance (meters).
   Date is like "2026-07-27 06:52:00". Set Order is 1,2,3… for working sets
   and a letter for special ones: W warm-up, F failure, D drop
   (https://badger.fit/guides/strong-alternative/ and the FormLens guide
   above); "Rest Timer" rows are rests between sets, not sets, and are
   skipped. Column order varies, so columns are found by name.

   Hevy (Profile > Settings > Export & Import Data > Export Workouts),
   every field quoted, newest first
   (https://git.svdecoder.org/svdecoder/localfitness/src/commit/cbf8bc2b36357503bcc7d885a2c3f85cd3ce53ad/docs/import-formats.md
   — a parser checked against a real export — plus
   https://griptapp.com/help/export-workouts-from-hevy and
   https://vayenapp.com/en-us/switch/from-hevy/ ):
     title,start_time,end_time,description,exercise_title,superset_id,
     exercise_notes,set_index,set_type,weight_kg,reps,distance_km,
     duration_seconds,rpe
   The imperial export swaps weight_kg/distance_km for weight_lbs/
   distance_miles. set_type is normal/warmup/dropset/failure (some tools
   also write drop / cool down, accepted here). set_index restarts at 0 per
   exercise block. Times are the phone's local wall clock with no zone and
   follow the phone locale: "2 Sep 2024, 18:05" or "Sep 2, 2024, 6:05 PM",
   occasionally ISO. Rows sharing title + start_time are one workout; there
   is no workout id in either format.

   ---- How imported work lands in this app ---------------------------------
   * Weights: this app stores canonical pounds (set.weightLb; state.units
     is display only, see fromLb/toLb). kg converts at 2.20462262, the same
     factor the app uses, rounded to 2dp so 100 kg reads back as 100.0 kg.
     Blank/0 weight is bodyweight (weightLb null), exactly as logged here.
   * dayId: "imported-strong" / "imported-hevy", NEVER a default day id
     (mon/tue/…). _cleanSession only needs a slug dayId and keeps our
     dayName when DAYS[dayId] is unknown, history/detail/edit all render
     from dayName + the session's own template, and — the real reason —
     ensureProgramRun() seeds the default 12-week program from the first
     default-day session, so an imported Monday must never invent a
     program run or a week number. Imported sessions also never count
     toward a program's core days, which is honest: they were not it.
   * Every built session is passed through the app's own _cleanSession
     before it is added, so the same caps and whitelists that guard a
     crafted backup guard a crafted CSV. The parsers additionally cap
     rows/sessions/names and reject absurd values up front, and every name
     is escaped at render, so script in a CSV is inert text.
   * One record per exercise per session (the cleaner's invariant): an
     exercise logged twice in one workout, or two source names the user
     maps to the same library move, merge their sets in file order.
   * Set types keep the v53 counting rule: warmup counts for nothing, drop
     is volume but never records/progression, failure is a main set.
   * RPE has no per-set home here; the last main set's RPE becomes the
     record's effort band (rir 0 / 1.5 / 3.5) when it is a sane 5–10.
   * Timed and distance sets have no reps, and a set here cannot be done
     without reps — inventing reps would falsify volume and records.
     Cardio (distance, or a cardio name) becomes cardioMin; the detail
     ("Treadmill: 5 km in 25 min", "Plank: 60 sec") is kept in the session
     notes. A cardio-only workout cannot be stored at all (_cleanSession
     requires an exercise record), so it is counted and named in the
     review, never silently dropped.
   * Merge only, never replace: duplicates (same date + same exercises and
     done sets, ignoring name/notes/duration, so a renamed re-import still
     dedupes) are skipped, existing data is untouched, and the last import
     can be undone in one tap (state.lastImport, cleaned defensively).
   * Unmatched exercises default to a custom slug id, which the app renders
     safely everywhere (exFor falls back to the id) but plainly — no photo,
     no muscle group, not in the Progress picker — so the review screen
     nudges mapping to the library, and skip is always the user's choice,
     never the default. Data is not lost by default.
   ========================================================================== */
(function(){
'use strict';

var KG_TO_LB=2.20462262;              /* the app's own factor (fromLb/toLb) */
var MAX_TEXT=30*1024*1024, MAX_ROWS=250000, MAX_SESSIONS=10000;
var MAX_EXERCISES_PER_SESSION=60, MAX_SETS_PER_EXERCISE=40; /* _cleanSession caps */

/* ---------- small pure helpers (no DOM, no app globals) ---------- */
function isObj(v){return Boolean(v)&&typeof v==='object'&&!Array.isArray(v)}
function str(v,n){return typeof v==='string'?v.slice(0,n):''}
function trimStr(v,n){return str(typeof v==='string'?v.trim():'',n)}
/* Numbers as both apps (and spreadsheet re-saves) write them: "82.5",
   "82,5" in a semicolon locale, " 100 ", "". Anything else is null, not 0 —
   a blank weight is bodyweight and a blank rep count is not a set. */
function num(v){
  if(v==null)return null;
  if(typeof v==='number')return Number.isFinite(v)?v:null;
  var t=String(v).trim();
  if(!t)return null;
  if(/^-?\d+,\d+$/.test(t))t=t.replace(',','.');
  if(!/^-?(\d+\.?\d*|\.\d+)$/.test(t))return null;
  var n=Number(t);return Number.isFinite(n)?n:null;
}
function round2(n){return Math.round(n*100)/100}
function isRealDate(y,m,d){
  if(!(y>=1990&&y<=2100&&m>=1&&m<=12&&d>=1&&d<=31))return false;
  var dt=new Date(y,m-1,d,12);
  return dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d;
}
function dateKey(y,m,d){return y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0')}

var MONTHS={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,sept:9,oct:10,nov:11,dec:12,
  /* a phone in French writes these into a Hevy file; cheap to accept */
  janv:1,fevr:2,'févr':2,mars:3,avr:4,mai:5,juin:6,juil:7,aout:8,'août':8,octo:10,nove:11,dece:12,'déc':12};
/* Parse the wall-clock stamps the two apps actually write, plus ISO and a
   spreadsheet-mangled slash date. Returns {date:'YYYY-MM-DD', at:ms|null}
   or null. The date is the calendar day as written — no zone conversion,
   so a workout never slides to a neighbouring day. Slash dates: a part
   over 12 decides; a truly ambiguous one reads month-first (real exports
   are ISO or month-name, so this only ever sees hand-re-saved files). */
function parseStamp(v){
  var t=String(v==null?'':v).trim();
  if(!t)return null;
  var y,m,d,hh=12,mm=0,ss=0,hasTime=false,mt;
  function time(s){
    var q=String(s||'').match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?/);
    if(!q)return;
    hh=Number(q[1]);mm=Number(q[2]);ss=Number(q[3]||0);hasTime=true;
    if(q[4]){var pm=/^[Pp]/.test(q[4]);if(pm&&hh<12)hh+=12;if(!pm&&hh===12)hh=0}
    if(hh>23||mm>59||ss>59){hh=12;mm=0;ss=0;hasTime=false}
  }
  if((mt=t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](.+))?$/))){y=+mt[1];m=+mt[2];d=+mt[3];time(mt[4])}
  else if((mt=t.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[ ,]+(.+))?$/))){y=+mt[1];m=+mt[2];d=+mt[3];time(mt[4])}
  else if((mt=t.match(/^(\d{1,2})[ .\-]+([A-Za-zÀ-ÿ]+)\.?[ ,]+(\d{4})(?:[ ,]+(.+))?$/))){
    d=+mt[1];m=MONTHS[mt[2].toLowerCase().slice(0,4)]||MONTHS[mt[2].toLowerCase().slice(0,3)];y=+mt[3];time(mt[4])}
  else if((mt=t.match(/^([A-Za-zÀ-ÿ]+)\.?[ ]+(\d{1,2})(?:st|nd|rd|th)?[ ,]+(\d{4})(?:[ ,]+(.+))?$/))){
    m=MONTHS[mt[1].toLowerCase().slice(0,4)]||MONTHS[mt[1].toLowerCase().slice(0,3)];d=+mt[2];y=+mt[3];time(mt[4])}
  else if((mt=t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(.+))?$/))){
    var a=+mt[1],b=+mt[2];y=+mt[3];
    if(a>12&&b<=12){d=a;m=b}else{m=a;d=b}
    time(mt[4])}
  else return null;
  if(!m||!isRealDate(y,m,d))return null;
  return {date:dateKey(y,m,d),at:hasTime?new Date(y,m-1,d,hh,mm,ss).getTime():null};
}
/* Strong durations: "1h 5m", "58m", "1h", "65 min", Duration (sec) plain
   seconds, and re-saved plain numbers. A session left running overnight
   is not a 14-hour workout, so anything over 10 hours is dropped rather
   than stored as a fact every average then has to carry. */
function durationMin(v,isSeconds){
  var t=String(v==null?'':v).trim().toLowerCase();
  if(!t)return null;
  var mins=null,m;
  if((m=t.match(/^(?:(\d+(?:[.,]\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+(?:[.,]\d+)?)\s*m(?:in(?:utes?)?)?)?\s*(?:(\d+)\s*s(?:ec(?:onds?)?)?)?$/))&&(m[1]||m[2]||m[3])){
    mins=(num(m[1])||0)*60+(num(m[2])||0)+(num(m[3])||0)/60;
  }else if((m=t.match(/^(\d+):(\d{2})(?::(\d{2}))?$/))){
    mins=m[3]!=null?Number(m[1])*60+Number(m[2])+Number(m[3])/60:Number(m[1])*60+Number(m[2]);
  }else{
    var n=num(t);if(n==null)return null;
    mins=isSeconds?n/60:(n>=300?n/60:n); /* 3900 is seconds, 58 is minutes */
  }
  mins=Math.round(mins);
  return mins>0&&mins<=600?mins:null;
}

/* ---------- CSV ---------- */
/* Delimiter sniff on the header line, counting only outside quotes: a
   semicolon Strong export quotes every value, and a comma export can hold
   semicolons inside a workout name. */
function sniffDelimiter(text){
  var line='',inQ=false;
  for(var i=0;i<text.length;i++){
    var c=text[i];
    if(c==='"'){if(inQ&&text[i+1]==='"'){i++;continue}inQ=!inQ;continue}
    if(!inQ&&(c==='\n'||c==='\r'))break;
    if(!inQ)line+=c;
  }
  var counts={',':0,';':0,'\t':0};
  for(var j=0;j<line.length;j++)if(counts[line[j]]!=null)counts[line[j]]++;
  var best=',';
  Object.keys(counts).forEach(function(k){if(counts[k]>counts[best])best=k});
  return counts[best]>0?best:',';
}
/* One honest CSV reader: BOM, CRLF/CR/LF, quoted commas and newlines,
   doubled quotes, a trailing line with no newline. Caps throw a friendly
   error instead of chewing through a hostile file. */
function parseCSV(text){
  if(typeof text!=='string')throw Error('That file could not be read as text.');
  if(text.length>MAX_TEXT)throw Error('That file is far too large to be a Strong or Hevy export.');
  if(text.charCodeAt(0)===0xFEFF)text=text.slice(1);
  var delim=sniffDelimiter(text);
  var rows=[],row=[],field='',inQ=false,i=0;
  function endField(){row.push(field);field=''}
  function endRow(){endField();if(row.length>1||row[0].trim()!=='')rows.push(row);row=[];
    if(rows.length>MAX_ROWS+1)throw Error('That file has more rows than a workout export should. Nothing was imported.')}
  while(i<text.length){
    var c=text[i];
    if(inQ){
      if(c==='"'){if(text[i+1]==='"'){field+='"';i+=2;continue}inQ=false;i++;continue}
      field+=c;i++;continue;
    }
    if(c==='"'&&field===''){inQ=true;i++;continue}
    if(c===delim){endField();i++;continue}
    if(c==='\r'){if(text[i+1]==='\n')i++;endRow();i++;continue}
    if(c==='\n'){endRow();i++;continue}
    field+=c;i++;
  }
  if(field!==''||row.length)endRow();
  if(!rows.length)return {delimiter:delim,headers:[],rows:[]};
  var headers=rows[0].map(function(h){return String(h).trim()});
  return {delimiter:delim,headers:headers,rows:rows.slice(1)};
}
function headerIndex(headers){
  var map=Object.create(null);
  headers.forEach(function(h,i){var k=String(h).trim().toLowerCase();if(k&&map[k]==null)map[k]=i});
  return function(){
    for(var i=0;i<arguments.length;i++){var k=String(arguments[i]).toLowerCase();if(map[k]!=null)return map[k]}
    return -1;
  };
}
/* Detection reads the header row only and commits to nothing it cannot
   prove: three Strong layouts and Hevy are told apart by column names,
   columns are then found by name because order varies, and an
   unrecognised file is refused whole rather than half-parsed. The one
   ambiguity no header can settle -- Strong's no-unit weights -- is
   carried through to the review screen as a question. Never guess a
   unit: a 2.2x history is worse than one question. */
function detect(input){
  var headers=Array.isArray(input)?input:(input&&Array.isArray(input.headers)?input.headers:
    (typeof input==='string'?parseCSV(input).headers:[]));
  var has=function(n){return headers.some(function(h){return String(h).trim().toLowerCase()===n})};
  if(has('exercise_title')&&(has('start_time')||has('set_type')))return 'hevy';
  if(has('exercise name')&&(has('set order')||has('workout name')))return 'strong';
  return null;
}
function cell(row,idx){return idx>=0&&idx<row.length?String(row[idx]==null?'':row[idx]):''}

/* Cardio by name, only ever used for a set with time/distance and no reps,
   so "Rowing" with reps logged stays a strength record. */
var CARDIO_RE=/\b(run|running|treadmill|jog|walk|walking|hike|hiking|cycl|bike|biking|elliptical|stair|swim|rowing machine|erg|skierg|assault|spin|sprint|cardio|stepmill|arc trainer|cross trainer)\b/i;
function fmtKm(km){return (Math.round(km*100)/100)+' km'}
function timedNote(name,seconds,km){
  var bits=[];
  if(km>0)bits.push(fmtKm(km));
  if(seconds>0)bits.push(seconds>=120?Math.round(seconds/60)+' min':Math.round(seconds)+' sec');
  return bits.length?name+': '+bits.join(' in '):null;
}

/* A parsed set is {weightLb,reps,type?,rpe?} with reps already sane, or
   null. Absurd values are rejected here AND by _cleanSet later: a 1e308
   weight or 5000 reps must never reach volume, charts or a training max. */
function saneSet(weightLb,reps,type,rpe){
  var r=reps!=null&&reps>=1&&reps<=500?Math.round(reps):null;
  if(r==null)return null;
  var w=(weightLb!=null&&weightLb>0&&weightLb<=2000)?round2(weightLb):null;
  var out={weightLb:w,reps:r};
  if(type==='warmup'||type==='drop'||type==='failure')out.type=type;
  if(rpe!=null&&rpe>=5&&rpe<=10)out.rpe=rpe;
  return out;
}
function newRawSession(source,date,title){
  return {source:source,date:date,title:title||'Workout',startedAt:null,finishedAt:null,
    durationMin:null,notes:'',exercises:[],cardioSec:0,extraNotes:[]};
}
function rawExercise(session,name,supersetId){
  /* Consecutive-or-not, one raw record per source name per session: the
     app stores one record per exercise, and merging here keeps file order
     within the exercise instead of the cleaner dropping a second record. */
  for(var i=0;i<session.exercises.length;i++)
    if(session.exercises[i].name===name){
      if(supersetId&&!session.exercises[i].supersetId)session.exercises[i].supersetId=supersetId;
      return session.exercises[i];
    }
  if(session.exercises.length>=MAX_EXERCISES_PER_SESSION)return null;
  var e={name:name,supersetId:supersetId||null,notes:[],sets:[]};
  session.exercises.push(e);return e;
}
function addNote(list,text){
  var t=trimStr(text,400);
  if(t&&list.indexOf(t)<0&&list.length<40)list.push(t);
}
function addTimed(session,name,seconds,km,counts){
  seconds=(seconds!=null&&seconds>0&&seconds<=86400)?seconds:0;
  km=(km!=null&&km>0&&km<=1000)?km:0;
  if(!seconds&&!km){counts.skippedSets++;return}
  if(km>0||CARDIO_RE.test(name)){session.cardioSec+=seconds;counts.cardioSets++}
  else counts.timedSets++;
  var n=timedNote(name,seconds,km);
  if(n)addNote(session.extraNotes,n);
}
function finishParsed(source,map,counts,extra){
  var sessions=[];
  map.forEach(function(s){sessions.push(s)});
  sessions.sort(function(a,b){return a.date.localeCompare(b.date)||((a.startedAt||0)-(b.startedAt||0))});
  if(sessions.length>MAX_SESSIONS)throw Error('That file holds more workouts than this app will import at once. Nothing was imported.');
  var out={source:source,sessions:sessions,counts:counts,needsUnit:false,assumedUnit:null,heaviest:null};
  if(extra)Object.keys(extra).forEach(function(k){out[k]=extra[k]});
  return out;
}
function baseCounts(){return {rows:0,restRows:0,badRows:0,skippedSets:0,cardioSets:0,timedSets:0}}

/* ---------- Strong ---------- */
function parseStrong(input,opts){
  opts=opts||{};
  var csv=typeof input==='string'?parseCSV(input):input;
  var col=headerIndex(csv.headers);
  var iDate=col('date'),iName=col('workout name'),iEx=col('exercise name'),
      iOrder=col('set order'),iReps=col('reps'),iSec=col('seconds'),
      iNotes=col('notes'),iWNotes=col('workout notes'),iRpe=col('rpe'),
      iNum=col('workout #','workout number'),
      iWeightKg=col('weight (kg)'),iWeight=col('weight'),iWUnit=col('weight unit'),
      iDistM=col('distance (meters)','distance (metres)'),iDist=col('distance'),iDUnit=col('distance unit'),
      iDurSec=col('duration (sec)','duration (seconds)'),iDur=col('duration','workout duration');
  if(iDate<0||iEx<0)throw Error('That does not look like a Strong export — the Date or Exercise Name column is missing.');
  var needsUnit=iWeightKg<0&&iWUnit<0;
  var assumed=opts.defaultUnit==='kg'?'kg':'lb';
  var counts=baseCounts(),map=new Map(),heaviest=null;
  csv.rows.forEach(function(row){
    counts.rows++;
    var order=cell(row,iOrder).trim();
    if(/^rest( timer)?$/i.test(order)){counts.restRows++;return}
    var stamp=parseStamp(cell(row,iDate));
    var exName=trimStr(cell(row,iEx),120);
    if(!stamp||!exName){counts.badRows++;return}
    var title=trimStr(cell(row,iName),80)||'Workout';
    var key=(iNum>=0&&cell(row,iNum).trim()?'#'+cell(row,iNum).trim()+'|':'')+
      cell(row,iDate).trim()+'|'+title;
    var s=map.get(key);
    if(!s){
      s=newRawSession('strong',stamp.date,title);
      s.startedAt=stamp.at;
      s.durationMin=iDurSec>=0?durationMin(cell(row,iDurSec),true):durationMin(cell(row,iDur),false);
      if(s.startedAt&&s.durationMin)s.finishedAt=s.startedAt+s.durationMin*60000;
      s.notes=trimStr(cell(row,iWNotes),2000);
      map.set(key,s);
    }
    if(!s.notes)s.notes=trimStr(cell(row,iWNotes),2000);
    var type=null;
    if(/^[Ww](\d+)?$/.test(order)||/^warm/i.test(order))type='warmup';
    else if(/^[Ff](\d+)?$/.test(order)||/^fail/i.test(order))type='failure';
    else if(/^[Dd](\d+)?$/.test(order)||/^drop/i.test(order))type='drop';
    var rawW=iWeightKg>=0?num(cell(row,iWeightKg)):num(cell(row,iWeight));
    var unit=iWeightKg>=0?'kg':(iWUnit>=0?( /kg/i.test(cell(row,iWUnit))?'kg':(/lb/i.test(cell(row,iWUnit))?'lb':assumed) ):assumed);
    if(rawW!=null&&rawW>0&&(!heaviest||rawW>heaviest.value))heaviest={value:rawW,name:exName};
    var weightLb=rawW==null?null:(unit==='kg'?rawW*KG_TO_LB:rawW);
    var reps=num(cell(row,iReps));
    if(reps==null||reps<1){
      var km=null;
      if(iDistM>=0){var dm=num(cell(row,iDistM));km=dm==null?null:dm/1000}
      else if(iDist>=0){var dv=num(cell(row,iDist));var du=cell(row,iDUnit).toLowerCase();
        km=dv==null?null:(/mi/.test(du)?dv*1.609344:/^m(eters?|etres?)?$/.test(du.trim())?dv/1000:
          (iDUnit<0&&assumed==='lb'&&needsUnit?dv*1.609344:dv))}
      addTimed(s,exName,num(cell(row,iSec)),km,counts);
      return;
    }
    var set=saneSet(weightLb,reps,type,num(cell(row,iRpe)));
    if(!set){counts.skippedSets++;return}
    var e=rawExercise(s,exName,null);
    if(!e||e.sets.length>=MAX_SETS_PER_EXERCISE){counts.skippedSets++;return}
    e.sets.push(set);
    addNote(e.notes,cell(row,iNotes));
  });
  return finishParsed('strong',map,counts,{needsUnit:needsUnit,assumedUnit:needsUnit?assumed:null,heaviest:heaviest});
}

/* ---------- Hevy ---------- */
function parseHevy(input,opts){
  var csv=typeof input==='string'?parseCSV(input):input;
  var col=headerIndex(csv.headers);
  var iTitle=col('title'),iStart=col('start_time'),iEnd=col('end_time'),
      iDesc=col('description'),iEx=col('exercise_title'),iSuper=col('superset_id'),
      iExNotes=col('exercise_notes'),iType=col('set_type'),
      iKg=col('weight_kg'),iLbs=col('weight_lbs','weight_lb'),iReps=col('reps'),
      iKm=col('distance_km'),iMi=col('distance_miles','distance_mi'),
      iSec=col('duration_seconds'),iRpe=col('rpe');
  if(iStart<0||iEx<0)throw Error('That does not look like a Hevy workout export — the start_time or exercise_title column is missing.');
  var counts=baseCounts(),map=new Map();
  csv.rows.forEach(function(row){
    counts.rows++;
    var stamp=parseStamp(cell(row,iStart));
    var exName=trimStr(cell(row,iEx),120);
    if(!stamp||!exName){counts.badRows++;return}
    var title=trimStr(cell(row,iTitle),80)||'Workout';
    var key=cell(row,iStart).trim()+'|'+title;
    var s=map.get(key);
    if(!s){
      s=newRawSession('hevy',stamp.date,title);
      s.startedAt=stamp.at;
      var end=parseStamp(cell(row,iEnd));
      if(end&&end.at&&stamp.at&&end.at>stamp.at){
        var mins=Math.round((end.at-stamp.at)/60000);
        if(mins>0&&mins<=600){s.durationMin=mins;s.finishedAt=end.at}
      }
      s.notes=trimStr(cell(row,iDesc),2000);
      map.set(key,s);
    }
    if(!s.notes)s.notes=trimStr(cell(row,iDesc),2000);
    var rawType=cell(row,iType).trim().toLowerCase().replace(/[\s_-]+/g,'');
    var type=(rawType==='warmup'||rawType==='cooldown'||rawType==='2')?'warmup':
      (rawType==='dropset'||rawType==='drop'||rawType==='3')?'drop':
      (rawType==='failure'||rawType==='fail'||rawType==='4')?'failure':null;
    var kg=iKg>=0?num(cell(row,iKg)):null, lbs=iLbs>=0?num(cell(row,iLbs)):null;
    var weightLb=kg!=null&&kg!==0?kg*KG_TO_LB:(lbs!=null?lbs:(kg!=null?0:null));
    var reps=num(cell(row,iReps));
    if(reps==null||reps<1){
      var km=iKm>=0?num(cell(row,iKm)):null;
      if((km==null||km===0)&&iMi>=0){var mi=num(cell(row,iMi));km=mi==null?km:mi*1.609344}
      addTimed(s,exName,num(cell(row,iSec)),km,counts);
      return;
    }
    var set=saneSet(weightLb,reps,type,num(cell(row,iRpe)));
    if(!set){counts.skippedSets++;return}
    var sup=trimStr(cell(row,iSuper),24);
    var e=rawExercise(s,exName,sup||null);
    if(!e||e.sets.length>=MAX_SETS_PER_EXERCISE){counts.skippedSets++;return}
    e.sets.push(set);
    addNote(e.notes,cell(row,iExNotes));
  });
  return finishParsed('hevy',map,counts,null);
}

/* ---------- exercise matching ----------
   Strong and Hevy both name a move "Bench Press (Barbell)"; this library
   says "Barbell bench press". Matching is therefore: a curated alias table
   for the names those libraries actually use, then the library's own names
   normalized the same way, then the equipment suffix moved to the front.
   Deliberately NO fuzzy/edit-distance matching: a wrong automatic match
   quietly poisons records and progression for years, while an unmatched
   name costs one tap in the review screen. Moves this library genuinely
   does not have (shrugs, leg adduction, sled work, cleans…) stay unmatched
   on purpose rather than being forced onto a neighbour. */
function normalizeName(name){
  var t=String(name==null?'':name).toLowerCase();
  try{t=t.normalize('NFD').replace(/[\u0300-\u036f]/g,'')}catch(e){}
  t=t.replace(/['’`]/g,'').replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ');
  t=' '+t.trim().replace(/\s+/g,' ')+' ';
  var swaps=[
    [/\bdb\b/g,'dumbbell'],[/\bdumbells?\b/g,'dumbbell'],[/\bbbs?\b/g,'barbell'],
    [/\btricep\b/g,'triceps'],[/\bbicep\b/g,'biceps'],[/\bflyes?\b/g,'fly'],
    [/\bext\b/g,'extension'],[/\bpull ups?\b/g,'pull up'],[/\bpullups?\b/g,'pull up'],
    [/\bchin ups?\b/g,'chin up'],[/\bchinups?\b/g,'chin up'],
    [/\bpush ups?\b/g,'push up'],[/\bpushups?\b/g,'push up'],
    [/\bsit ups?\b/g,'sit up'],[/\bsitups?\b/g,'sit up'],
    [/\bpull down\b/g,'pulldown'],[/\bpush down\b/g,'pushdown'],
    [/\bdead lift\b/g,'deadlift'],[/\bromanian deadlifts\b/g,'romanian deadlift'],
    [/\brdl\b/g,'romanian deadlift'],[/\bohp\b/g,'overhead press'],
    [/\bcrunches\b/g,'crunch'],[/\bcurls\b/g,'curl'],[/\braises\b/g,'raise'],
    [/\bextensions\b/g,'extension'],[/\bdips\b/g,'dip'],[/\brows\b/g,'row'],
    [/\bsquats\b/g,'squat'],[/\blunges\b/g,'lunge'],[/\bpresses\b/g,'press'],
    [/\b1 arm\b/g,'one arm'],[/\bsingle arm\b/g,'one arm'],
    [/\b1 leg\b/g,'single leg'],[/\bone leg\b/g,'single leg'],
    [/\bezbar\b/g,'ez bar'],[/\btbar\b/g,'t bar'],[/\bbody weight\b/g,'bodyweight'],
    [/\bhamstrings\b/g,'hamstring'],[/\bcalves\b/g,'calf'],[/\babs\b/g,'ab']
  ];
  swaps.forEach(function(p){t=t.replace(p[0],p[1])});
  return t.trim().replace(/\s+/g,' ');
}
/* Source name (Strong/Hevy wording) -> this library's id. Every id is
   checked against the real 119-exercise library in the unit tests, so a
   renamed library move fails a test instead of silently unmatching. */
var ALIAS_SOURCE={
  /* squat / hinge / legs */
  'Squat (Barbell)':'barbell-back-squat','Barbell Squat':'barbell-back-squat',
  'Back Squat':'barbell-back-squat','Squat':'barbell-back-squat',
  'Front Squat (Barbell)':'front-squat','Deadlift (Barbell)':'barbell-deadlift',
  'Deadlift':'barbell-deadlift','Conventional Deadlift':'barbell-deadlift',
  /* sumo, back extensions and kickbacks have no honest home here: unmatched */'Deadlift (Smith Machine)':'barbell-deadlift',
  'Romanian Deadlift (Barbell)':'romanian-deadlift','Romanian Deadlift (Dumbbell)':'romanian-deadlift',
  'Romanian Deadlift (Smith Machine)':'romanian-deadlift',
  'Stiff Leg Deadlift':'stiff-legged-deadlift','Stiff Legged Deadlift (Barbell)':'stiff-legged-deadlift',
  'Straight Leg Deadlift':'stiff-legged-deadlift',
  'Single Leg Romanian Deadlift (Dumbbell)':'single-leg-romanian-deadlift',
  'Leg Press (Machine)':'leg-press','Leg Press':'leg-press','Seated Leg Press':'leg-press',
  'Leg Extension (Machine)':'leg-extension','Leg Extensions':'leg-extension',
  'Lying Leg Curl (Machine)':'lying-leg-curl','Leg Curl (Machine)':'leg-curl',
  'Seated Leg Curl (Machine)':'leg-curl','Seated Leg Curl':'leg-curl',
  'Standing Leg Curl':'leg-curl','Hamstring Curl':'leg-curl',
  'Hack Squat (Machine)':'hack-squat','Hack Squat (Barbell)':'hack-squat',
  'Smith Machine Squat':'smith-machine-squat','Squat (Smith Machine)':'smith-machine-squat',
  'Squat (Machine)':'smith-machine-squat','Box Squat (Barbell)':'box-squat',
  'Goblet Squat (Dumbbell)':'goblet-squat','Goblet Squat (Kettlebell)':'goblet-squat',
  'Squat (Dumbbell)':'goblet-squat','Bulgarian Split Squat (Dumbbell)':'bulgarian-split-squat',
  'Split Squat':'bulgarian-split-squat','Split Squat (Dumbbell)':'bulgarian-split-squat',
  'Lunge (Barbell)':'barbell-lunge','Lunge (Dumbbell)':'dumbbell-lunge',
  'Walking Lunge':'dumbbell-lunge','Walking Lunge (Dumbbell)':'dumbbell-lunge',
  'Reverse Lunge (Dumbbell)':'dumbbell-lunge','Reverse Lunge (Barbell)':'barbell-lunge',
  'Lunge':'dumbbell-lunge','Step Up':'dumbbell-step-up','Step Up (Dumbbell)':'dumbbell-step-up',
  'Dumbbell Step Up':'dumbbell-step-up','Good Morning (Barbell)':'good-morning',
  'Good Mornings':'good-morning','Hip Thrust (Barbell)':'barbell-hip-thrust',
  'Hip Thrust':'barbell-hip-thrust','Hip Thrust (Machine)':'barbell-hip-thrust',
  'Hip Thrust (Smith Machine)':'barbell-hip-thrust',
  'Glute Bridge':'barbell-glute-bridge','Glute Bridge (Barbell)':'barbell-glute-bridge',
  'Barbell Glute Bridge':'barbell-glute-bridge','Single Leg Glute Bridge':'single-leg-glute-bridge',
  'Cable Kickback':'cable-glute-kickback','Glute Kickback (Cable)':'cable-glute-kickback',
  'Kickback (Cable)':'cable-glute-kickback','Hip Abduction (Machine)':'hip-abduction-machine',
  'Hip Abduction':'hip-abduction-machine','Abductor Machine':'hip-abduction-machine',
  'Cable Pull Through':'cable-pull-through','Pull Through (Cable)':'cable-pull-through',
  'Glute Ham Raise':'glute-ham-raise','Glute Hamstring Raise':'glute-ham-raise',
  'Nordic Hamstring Curl':'nordic-hamstring-curl','Nordic Curl':'nordic-hamstring-curl',
  'Nordic Hamstrings Curls':'nordic-hamstring-curl',
  'Standing Calf Raise (Machine)':'standing-calf-raise','Calf Raise (Machine)':'standing-calf-raise',
  'Calf Raise':'standing-calf-raise','Standing Calf Raise (Barbell)':'barbell-standing-calf-raise',
  'Standing Calf Raise (Smith Machine)':'barbell-standing-calf-raise',
  'Seated Calf Raise (Machine)':'seated-calf-raise','Calf Press':'leg-press-calf-raise',
  'Leg Press Calf Raise':'leg-press-calf-raise','Calf Raise (Leg Press)':'leg-press-calf-raise',
  'Donkey Calf Raise':'donkey-calf-raise','Single Leg Calf Raise':'standing-calf-raise',
  /* chest */
  'Bench Press (Barbell)':'barbell-bench-press','Bench Press':'barbell-bench-press',
  'Flat Bench Press':'barbell-bench-press','Bench Press (Dumbbell)':'dumbbell-bench-press',
  'Bench Press (Machine)':'machine-chest-press','Chest Press (Machine)':'machine-chest-press',
  'Chest Press':'machine-chest-press','Iso Lateral Chest Press (Machine)':'machine-chest-press',
  'Bench Press (Smith Machine)':'machine-chest-press',
  'Incline Bench Press (Barbell)':'incline-barbell-bench-press',
  'Incline Bench Press':'incline-barbell-bench-press',
  'Incline Bench Press (Dumbbell)':'incline-db-press','Incline Dumbbell Press':'incline-db-press',
  'Incline Press (Dumbbell)':'incline-db-press',
  'Incline Bench Press (Smith Machine)':'smith-machine-incline-press',
  'Incline Chest Press (Machine)':'smith-machine-incline-press',
  'Decline Bench Press (Barbell)':'decline-barbell-bench-press',
  'Decline Bench Press':'decline-barbell-bench-press',
  'Decline Bench Press (Dumbbell)':'decline-dumbbell-bench-press',
  'Close Grip Bench Press (Barbell)':'close-grip-bench-press','Close Grip Bench Press':'close-grip-bench-press',
  'Chest Fly (Dumbbell)':'db-flye','Fly (Dumbbell)':'db-flye','Dumbbell Fly':'db-flye',
  'Flat Dumbbell Fly':'db-flye','Incline Dumbbell Fly':'db-flye',
  'Chest Fly (Machine)':'pec-deck-fly','Pec Deck':'pec-deck-fly','Pec Deck Fly':'pec-deck-fly',
  'Butterfly (Machine)':'pec-deck-fly','Chest Fly (Cable)':'standing-cable-chest-fly',
  'Cable Fly':'standing-cable-chest-fly','Cable Fly Crossover':'standing-cable-chest-fly',
  'Cable Crossover':'standing-cable-chest-fly','High Cable Fly':'standing-cable-chest-fly',
  'Low Cable Fly':'standing-cable-chest-fly','Push Up':'push-up','Push Up (Weighted)':'push-up',
  'Incline Push Up':'incline-push-up','Dip':'bar-dip','Dips':'bar-dip','Chest Dip':'bar-dip',
  'Triceps Dip':'bar-dip','Dip (Weighted)':'bar-dip','Weighted Dip':'bar-dip',
  'Assisted Dip':'bar-dip','Dip (Assisted)':'bar-dip','Bench Dip':'bench-dip',
  /* back */
  'Pull Up':'pull-up-assisted-pulldown','Pull Up (Weighted)':'pull-up-assisted-pulldown',
  'Weighted Pull Up':'pull-up-assisted-pulldown','Pull Up (Assisted)':'pull-up-assisted-pulldown',
  'Assisted Pull Up':'pull-up-assisted-pulldown','Wide Grip Pull Up':'pull-up-assisted-pulldown',
  'Chin Up':'chin-up','Chin Up (Weighted)':'chin-up','Chin Up (Assisted)':'chin-up',
  'Lat Pulldown (Cable)':'lat-pulldown','Lat Pulldown':'lat-pulldown',
  'Lat Pulldown (Machine)':'lat-pulldown','Wide Grip Lat Pulldown':'lat-pulldown',
  'Close Grip Lat Pulldown':'close-grip-lat-pulldown','V Bar Pulldown':'close-grip-lat-pulldown',
  'Lat Pulldown (Close Grip)':'close-grip-lat-pulldown',
  'Single Arm Lat Pulldown':'one-arm-lat-pulldown','One Arm Lat Pulldown (Cable)':'one-arm-lat-pulldown',
  'Straight Arm Lat Pulldown (Cable)':'straight-arm-pulldown','Straight Arm Pulldown':'straight-arm-pulldown',
  'Straight Arm Lat Pulldown':'straight-arm-pulldown',
  'Bent Over Row (Barbell)':'bent-over-row','Barbell Row':'bent-over-row','Bent Over Row':'bent-over-row',
  'Pendlay Row':'bent-over-row','Bent Over Row (Dumbbell)':'one-arm-db-row',
  'Dumbbell Row':'one-arm-db-row','One Arm Dumbbell Row':'one-arm-db-row',
  'Single Arm Row (Dumbbell)':'one-arm-db-row','Row (Dumbbell)':'one-arm-db-row',
  'Seated Cable Row':'seated-cable-row','Seated Row (Cable)':'seated-cable-row',
  'Seated Cable Row V Grip (Cable)':'seated-cable-row','Cable Row':'seated-cable-row',
  'Low Row (Cable)':'seated-cable-row','Seated Row (Machine)':'chest-supported-row',
  'Row (Machine)':'chest-supported-row','Chest Supported Row':'chest-supported-row',
  'Chest Supported Row (Dumbbell)':'chest-supported-row','Iso Lateral Row (Machine)':'chest-supported-row',
  'Machine Row':'chest-supported-row','T Bar Row':'t-bar-row','T Bar Row (Machine)':'t-bar-row',
  'Landmine Row':'t-bar-row','Inverted Row':'inverted-row','Bodyweight Row':'inverted-row',
  'Renegade Row (Dumbbell)':'renegade-row','Face Pull (Cable)':'face-pull','Face Pull':'face-pull',
  /* shoulders */
  'Overhead Press (Barbell)':'barbell-overhead-press','Overhead Press':'barbell-overhead-press',
  'Military Press':'barbell-overhead-press','Shoulder Press (Barbell)':'barbell-overhead-press',
  'Strict Press':'barbell-overhead-press','Seated Overhead Press (Barbell)':'barbell-overhead-press',
  'Shoulder Press (Dumbbell)':'seated-db-shoulder-press',
  'Seated Shoulder Press (Dumbbell)':'seated-db-shoulder-press',
  'Dumbbell Shoulder Press':'seated-db-shoulder-press','Overhead Press (Dumbbell)':'seated-db-shoulder-press',
  'Shoulder Press (Machine)':'machine-shoulder-press','Shoulder Press (Smith Machine)':'machine-shoulder-press',
  'Arnold Press (Dumbbell)':'arnold-press','Arnold Press':'arnold-press',
  'Push Press (Barbell)':'push-press','Push Press':'push-press',
  'Lateral Raise (Dumbbell)':'db-lateral-raise','Lateral Raise':'db-lateral-raise',
  'Side Lateral Raise':'db-lateral-raise','Lateral Raise (Cable)':'cable-lateral-raise',
  'Lateral Raise (Machine)':'cable-lateral-raise',
  'Seated Lateral Raise (Dumbbell)':'seated-dumbbell-lateral-raise',
  'Seated Lateral Raise (Cable)':'seated-cable-lateral-raise',
  'Front Raise (Dumbbell)':'dumbbell-front-raise','Front Raise':'dumbbell-front-raise',
  'Front Raise (Cable)':'dumbbell-front-raise','Front Raise (Barbell)':'dumbbell-front-raise',
  'Upright Row (Barbell)':'upright-row','Upright Row (Cable)':'upright-row',
  'Upright Row (Dumbbell)':'upright-row','Upright Row':'upright-row',
  'Reverse Fly (Dumbbell)':'reverse-dumbbell-fly','Rear Delt Fly (Dumbbell)':'reverse-dumbbell-fly',
  'Bent Over Lateral Raise':'reverse-dumbbell-fly',
  'Reverse Fly (Machine)':'reverse-pec-deck','Rear Delt Fly (Machine)':'reverse-pec-deck',
  'Reverse Pec Deck':'reverse-pec-deck','Rear Delt Machine':'reverse-pec-deck',
  'Reverse Fly (Cable)':'cable-rear-delt-fly','Rear Delt Fly (Cable)':'cable-rear-delt-fly',
  /* arms */
  'Biceps Curl (Barbell)':'barbell-curl','Barbell Curl':'barbell-curl','Curl (Barbell)':'barbell-curl',
  'Biceps Curl (Dumbbell)':'db-curl','Dumbbell Curl':'db-curl','Curl (Dumbbell)':'db-curl',
  'Biceps Curl':'db-curl','Alternating Dumbbell Curl':'db-curl',
  'Biceps Curl (Cable)':'cable-curl','Cable Curl':'cable-curl','Curl (Cable)':'cable-curl',
  'Behind the Back Curl (Cable)':'cable-curl','Bayesian Curl':'cable-curl',
  'Biceps Curl (EZ Bar)':'ez-bar-curl','EZ Bar Curl':'ez-bar-curl','Curl (EZ Bar)':'ez-bar-curl',
  'Hammer Curl (Dumbbell)':'hammer-curl','Hammer Curl':'hammer-curl',
  'Hammer Curl (Cable)':'hammer-curl','Rope Hammer Curl':'hammer-curl',
  'Preacher Curl (Barbell)':'preacher-curl','Preacher Curl (Dumbbell)':'preacher-curl',
  'Preacher Curl (Machine)':'preacher-curl','Preacher Curl (EZ Bar)':'preacher-curl',
  'Preacher Curl':'preacher-curl','Incline Curl (Dumbbell)':'incline-dumbbell-curl',
  'Incline Dumbbell Curl':'incline-dumbbell-curl','Concentration Curl':'concentration-curl',
  'Concentration Curl (Dumbbell)':'concentration-curl',
  'Reverse Curl (Barbell)':'reverse-barbell-curl','Reverse Curl':'reverse-barbell-curl',
  'Reverse Curl (EZ Bar)':'reverse-barbell-curl',
  'Triceps Pushdown (Cable)':'rope-triceps-pushdown','Triceps Pushdown':'rope-triceps-pushdown',
  'Triceps Rope Pushdown':'rope-triceps-pushdown','Rope Pushdown':'rope-triceps-pushdown',
  'Triceps Pushdown (Cable Straight Bar)':'rope-triceps-pushdown',
  'Triceps Pushdown (Cable V Bar)':'rope-triceps-pushdown','Pushdown (Cable)':'rope-triceps-pushdown',
  'Overhead Triceps Extension (Cable)':'overhead-cable-triceps-ext',
  'Triceps Extension (Cable)':'overhead-cable-triceps-ext',
  'Cable Overhead Triceps Extension':'overhead-cable-triceps-ext',
  'Overhead Triceps Extension (Dumbbell)':'lying-dumbbell-triceps-extension',
  'Triceps Extension (Dumbbell)':'lying-dumbbell-triceps-extension',
  'Single Arm Triceps Extension (Dumbbell)':'lying-dumbbell-triceps-extension',
  'Lying Triceps Extension (Dumbbell)':'lying-dumbbell-triceps-extension',
  'Skullcrusher (Barbell)':'skullcrusher','Skullcrusher (EZ Bar)':'skullcrusher',
  'Skull Crusher':'skullcrusher','Lying Triceps Extension (Barbell)':'skullcrusher',
  'Triceps Extension (Machine)':'machine-triceps-extension',
  'Tate Press (Dumbbell)':'tate-press',
  'Wrist Curl (Barbell)':'barbell-wrist-curl','Wrist Curl':'barbell-wrist-curl',
  'Wrist Curl (Dumbbell)':'dumbbell-wrist-curl',
  'Reverse Wrist Curl (Dumbbell)':'reverse-dumbbell-wrist-curl',
  'Reverse Wrist Curl (Barbell)':'reverse-dumbbell-wrist-curl',
  'Farmers Walk':'farmers-walk','Farmer Walk':'farmers-walk','Farmers Carry':'farmers-walk',
  'Plate Pinch':'plate-pinch','Wrist Roller':'wrist-roller',
  /* core */
  'Crunch':'crunches','Crunch (Weighted)':'crunches','Cable Crunch':'cable-crunch',
  'Crunch (Cable)':'cable-crunch','Kneeling Cable Crunch':'cable-crunch',
  'Crunch (Machine)':'machine-crunch','Abdominal Crunch (Machine)':'machine-crunch',
  'Machine Crunch':'machine-crunch','Hanging Leg Raise':'hanging-leg-raise',
  'Hanging Knee Raise':'hanging-leg-raise','Leg Raise':'lying-leg-raise',
  'Lying Leg Raise':'lying-leg-raise','Leg Raise Parallel Bars':'captains-chair-knee-raise',
  'Captains Chair Knee Raise':'captains-chair-knee-raise','Knee Raise':'captains-chair-knee-raise',
  'Reverse Crunch':'reverse-crunch','Russian Twist':'russian-twist',
  'Russian Twist (Weighted)':'russian-twist','Plank':'plank','Side Plank':'side-plank',
  'Ab Wheel':'ab-wheel-rollout','Ab Wheel Rollout':'ab-wheel-rollout','Ab Rollout':'ab-wheel-rollout',
  'Sit Up':'sit-up','Sit Up (Weighted)':'sit-up','Bicycle Crunch':'bicycle-crunch',
  'Mountain Climber':'mountain-climbers','Mountain Climbers':'mountain-climbers',
  'Dead Bug':'dead-bug','Pallof Press':'pallof-press','Pallof Press (Cable)':'pallof-press',
  'Oblique Crunch':'oblique-crunch','Jackknife Sit Up':'jackknife-sit-up',
  'V Up':'jackknife-sit-up','Side Bend (Dumbbell)':'dumbbell-side-bend',
  'Side Bend':'dumbbell-side-bend','Windmill (Kettlebell)':'kettlebell-windmill',
  'Superman':'superman','Seated Lateral Raise':'seated-dumbbell-lateral-raise'
};
var ALIASES=Object.create(null);
Object.keys(ALIAS_SOURCE).forEach(function(k){ALIASES[normalizeName(k)]=ALIAS_SOURCE[k]});

var _libCache=null,_libIndex=null;
function libraryIndex(library){
  if(_libCache===library&&_libIndex)return _libIndex;
  var idx=Object.create(null),ids=Object.create(null);
  (library||[]).forEach(function(e){
    if(!e||!e.id)return;ids[e.id]=e;
    var n=normalizeName(e.name||e.id);if(n&&idx[n]==null)idx[n]=e.id;
    var s=normalizeName(String(e.id).replace(/-/g,' '));if(s&&idx[s]==null)idx[s]=e.id;
  });
  _libCache=library;_libIndex={byName:idx,byId:ids};
  return _libIndex;
}
function matchExercise(name,library){
  library=library||appLibrary();
  if(!library||!library.length)return null;
  var idx=libraryIndex(library);
  var n=normalizeName(name);
  if(!n)return null;
  if(ALIASES[n]&&idx.byId[ALIASES[n]])return ALIASES[n];
  if(idx.byName[n])return idx.byName[n];
  /* "Bench Press (Barbell)" -> "barbell bench press"; also a trailing
     equipment word with no brackets, as some re-saved files have it. */
  var raw=String(name),m=raw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  var tries=[];
  if(m)tries.push(normalizeName(m[2]+' '+m[1]),normalizeName(m[1]+' '+m[2]));
  var eq=n.match(/^(.*) (barbell|dumbbell|cable|machine|smith machine|ez bar|kettlebell|bodyweight|weighted|assisted)$/);
  if(eq)tries.push(eq[2]+' '+eq[1]);
  /* a qualifier this library does not split on, only after the exact and
     rearranged tries have had their chance */
  tries.push(n.replace(/\b(weighted|assisted|bodyweight|seated|standing)\b/g,'').replace(/\s+/g,' ').trim());
  for(var i=0;i<tries.length;i++){
    var t=tries[i];if(!t||t===n)continue;
    if(ALIASES[t]&&idx.byId[ALIASES[t]])return ALIASES[t];
    if(idx.byName[t])return idx.byName[t];
  }
  return null;
}
/* A custom id the cleaner's slug rule accepts and a person can still read
   in history, where an unknown exercise shows as its id. Deterministic, so
   re-importing the same file makes the same exercise, not a twin. */
function customIdFor(name){
  var slug=normalizeName(name).replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60).replace(/-+$/,'');
  if(!slug){var h=0,s=String(name||'');for(var i=0;i<s.length;i++)h=((h*31)+s.charCodeAt(i))>>>0;slug='exercise-'+h.toString(36)}
  return 'custom-'+slug;
}

/* ---------- building app sessions, dedupe, undo record ---------- */
/* What makes two workouts the same workout: the day, and the work actually
   done. Name, notes, duration and dayId are left out on purpose, so
   re-importing a file after renaming a session here (or there) still
   dedupes, and an imported copy of a workout already logged by hand in
   this app is recognised too. Undone sets are not work done. */
function signature(s){
  if(!s||!Array.isArray(s.exercises))return '';
  var parts=[];
  s.exercises.forEach(function(e){
    var done=(e.sets||[]).filter(function(t){return t&&t.done&&t.reps!=null});
    if(!done.length)return;
    parts.push(e.id+'='+done.map(function(t){
      return (t.type||'w')[0]+':'+(Number(t.weightLb)>0?Math.round(Number(t.weightLb)*10)/10:'bw')+'x'+t.reps;
    }).join(','));
  });
  return s.date+'|'+parts.sort().join('|');
}
function effortBand(sets){
  var rpe=null;
  sets.forEach(function(t){if(t.type!=='warmup'&&t.type!=='drop'&&t.rpe!=null)rpe=t.rpe});
  if(rpe==null)return null;
  var left=10-rpe;
  return left<=0.5?0:(left<=2.5?1.5:3.5);
}
/* Distinct source exercises that carry real sets, in first-seen order, with
   what the review screen needs to say about each. */
function reviewNames(parsed,library){
  var seen=Object.create(null),out=[];
  parsed.sessions.forEach(function(s){
    s.exercises.forEach(function(e){
      if(!e.sets.length)return;
      if(!seen[e.name]){seen[e.name]={name:e.name,sessions:0,sets:0,matched:matchExercise(e.name,library)};out.push(seen[e.name])}
      seen[e.name].sessions++;seen[e.name].sets+=e.sets.length;
    });
  });
  return out;
}
function choiceFor(choices,name,matched){
  var c=choices?(typeof choices.get==='function'?choices.get(name):choices[name]):null;
  if(c==='skip'||c==='custom')return c;
  if(typeof c==='string'&&c.indexOf('id:')===0)return c;
  if(typeof c==='string'&&c)return 'id:'+c;
  return matched?'id:'+matched:'custom';
}
/* Parsed file + the user's per-exercise choices -> sessions in this app's
   shape, plus honest counts. Pure: the caller supplies the library, the
   existing sessions, an id maker and (in the app) _cleanSession itself, so
   the unit tests can run the very same path against the real cleaner. */
function buildSessions(parsed,choices,opts){
  opts=opts||{};
  var library=opts.library||appLibrary()||[];
  var names=reviewNames(parsed,library);
  var byName=Object.create(null),usedCustom=Object.create(null);
  names.forEach(function(n){
    var c=choiceFor(choices,n.name,n.matched);
    if(c==='skip'){byName[n.name]=null;return}
    if(c==='custom'){
      var id=customIdFor(n.name),base=id,k=2;
      while(usedCustom[id]&&usedCustom[id]!==n.name)id=base+'-'+(k++);
      usedCustom[id]=n.name;byName[n.name]=id;return;
    }
    var wanted=c.slice(3);
    byName[n.name]=libraryIndex(library).byId[wanted]?wanted:customIdFor(n.name);
  });
  var existing=new Set();
  (opts.existing||[]).forEach(function(s){var g=signature(s);if(g&&g.indexOf('=')>0)existing.add(g)});
  var makeId=opts.newId||function(){return 's-'+Date.now()+'-'+Math.random().toString(36).slice(2)};
  var label=parsed.source==='hevy'?'Hevy':'Strong';
  var sessions=[],counts={found:parsed.sessions.length,imported:0,duplicates:0,
    cardioOnly:0,empty:0,skippedExercises:0,sets:0};
  parsed.sessions.forEach(function(raw){
    var records=[],notes=[];
    if(raw.notes)notes.push(raw.notes);
    raw.exercises.forEach(function(e){
      if(!e.sets.length)return;
      var id=byName[e.name];
      if(!id){counts.skippedExercises++;return}
      var rec=null;
      for(var i=0;i<records.length;i++)if(records[i].id===id)rec=records[i];
      if(!rec){rec={id:id,sets:[],_superset:e.supersetId||null,_rawSets:[]};records.push(rec)}
      if(e.supersetId&&!rec._superset)rec._superset=e.supersetId;
      e.sets.forEach(function(t){
        if(rec.sets.length>=MAX_SETS_PER_EXERCISE)return;
        var set={weightLb:t.weightLb,reps:t.reps,done:true};
        if(t.type)set.type=t.type;
        rec.sets.push(set);rec._rawSets.push(t);
      });
      e.notes.forEach(function(n){addNote(notes,e.name+': '+n)});
    });
    raw.extraNotes.forEach(function(n){addNote(notes,n)});
    if(!records.length){
      if(raw.cardioSec>0||raw.extraNotes.length)counts.cardioOnly++;else counts.empty++;
      return;
    }
    /* A Hevy superset survives as this app stores one: a contiguous
       run of two to four adjacent moves (see _repairSupersets). A
       longer run imports its first four as the group and the rest as
       ordinary exercises; a split group imports run by run, and the
       app's own repair keeps the first run of an id. */
    var dayExercises=records.map(function(rec,i){
      var main=rec.sets.filter(function(t){return t.type!=='warmup'&&t.type!=='drop'});
      var reps=(main.length?main:rec.sets).map(function(t){return t.reps});
      var low=Math.max(1,Math.min.apply(null,reps)),high=Math.max(low,Math.max.apply(null,reps));
      var n=Math.max(1,main.length);
      var item={id:rec.id,sets:Math.min(20,n),low:low,high:high,
        reps:n+' × '+(low===high?low:low+'–'+high),rest:'90 sec',restSec:90};
      var g=rec._superset;
      if(g){
        var ga=i;while(ga>0&&records[ga-1]._superset===g)ga--;
        var gb=i;while(gb<records.length-1&&records[gb+1]._superset===g)gb++;
        if(gb-ga+1>=2&&i-ga<4)
          item.supersetId='ss-'+String(g).replace(/[^A-Za-z0-9_-]/g,'').slice(0,16);
      }
      return item;
    });
    var exercises=records.map(function(rec){
      var out={id:rec.id,sets:rec.sets};
      var rir=effortBand(rec._rawSets);
      if(rir!=null)out.rir=rir;
      return out;
    });
    var cardioMin=raw.cardioSec>0?Math.min(600,Math.round(raw.cardioSec/60)):'';
    var s={id:makeId(),dayId:'imported-'+parsed.source,date:raw.date,
      dayName:raw.title,dayFocus:'Imported from '+label,dayCardio:0,
      startedAt:raw.startedAt,finishedAt:raw.finishedAt,
      cardioMin:cardioMin||'',cardioRpe:'',notes:notes.join('\n').slice(0,2000),energy:'',
      exercises:exercises,dayExercises:dayExercises,absExercises:[]};
    if(raw.durationMin)s.durationMin=raw.durationMin;
    if(typeof opts.clean==='function'){
      var cleaned=opts.clean(s,false);
      if(!cleaned){counts.empty++;return}
      s=cleaned;
    }
    var sig=signature(s);
    if(existing.has(sig)){counts.duplicates++;return}
    existing.add(sig);
    sessions.push(s);counts.imported++;
    counts.sets+=s.exercises.reduce(function(a,e){return a+e.sets.filter(function(t){return t.done}).length},0);
  });
  return {sessions:sessions,counts:counts,names:names};
}
/* state.lastImport, judged field by field like every other stored section:
   a crafted backup must not be able to make Undo delete arbitrary ids it
   never imported… beyond naming ids, which is all a backup could do to its
   own history anyway. Slug ids only, capped, absent when unusable. */
function cleanLastImport(raw){
  if(!isObj(raw)||!Array.isArray(raw.ids))return null;
  var ids=[],seen=Object.create(null);
  raw.ids.slice(0,MAX_SESSIONS).forEach(function(v){
    var t=typeof v==='string'?v.trim():'';
    if(/^[A-Za-z0-9._-]{1,80}$/.test(t)&&['__proto__','constructor','prototype'].indexOf(t)<0&&!seen[t]){
      seen[t]=1;ids.push(t)}
  });
  if(!ids.length)return null;
  var at=typeof raw.at==='number'&&Number.isFinite(raw.at)&&raw.at>0?raw.at:null;
  return {at:at,source:raw.source==='hevy'?'hevy':'strong',ids:ids};
}

/* ---------- app wiring (globals read here, never at load) ---------- */
function appState(){return typeof state!=='undefined'&&state?state:null}
function appLibrary(){return typeof APP!=='undefined'&&APP&&Array.isArray(APP.exercises)?APP.exercises:null}
function E(s){
  if(typeof esc==='function')return esc(s);
  return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]});
}
function I(n){return typeof ic==='function'?ic(n):''}
function toast(t){if(typeof showToast==='function')showToast(t)}
function persist(){if(typeof save==='function')save()}
function rerender(){if(typeof render==='function')render()}
function rerenderModal(){if(typeof renderModal==='function')renderModal()}
function setModal(m){modal=m;rerenderModal()} /* the inline script's let, shared lexical scope */
function plural(n,one,many){return n+' '+(n===1?one:(many||one+'s'))}
function fmtDay(key){
  if(typeof fmtDate==='function'&&/^\d{4}-\d{2}-\d{2}$/.test(key||'')){
    var y=key.slice(0,4);return fmtDate(key)+' '+y;
  }
  return key||'';
}

var CSS=[
'.switch-stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:16px}',
'.switch-stat{background:var(--panel2);border:1px solid var(--divider);border-radius:14px;padding:12px 14px;min-width:0}',
'.switch-stat span{display:block;font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);font-weight:700}',
'.switch-stat strong{display:block;font-size:17px;line-height:1.3;margin-top:3px;overflow-wrap:break-word}',
'.switch-note{margin-top:12px;padding:12px 14px;border:1px solid var(--warn-line);background:var(--warn-soft);border-radius:14px;color:var(--text);font-size:13px;line-height:1.6}',
'.switch-note p{color:var(--text)}',
'.switch-exlist{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-top:12px}',
'.switch-exrow{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;padding:12px 14px;background:var(--panel2);border:1px solid var(--divider);border-radius:14px;min-width:0}',
'.switch-exname{font-weight:700;line-height:1.4;overflow-wrap:anywhere;min-width:0}',
'.switch-exmeta{font-size:13px;color:var(--muted);line-height:1.5;overflow-wrap:anywhere}',
'.switch-exrow select{width:100%;max-width:100%;min-width:0;min-height:48px;border-radius:12px}',
'.switch-actions{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-top:20px}',
'.switch-actions .btn{width:100%;min-height:50px}',
'.switch-seg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}',
'.switch-seg .btn{width:100%;min-height:48px}',
'.switch-h{margin-top:22px;font-size:16px}',
'.switch-paths{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-top:16px}',
'.switch-path{display:grid;grid-template-columns:40px minmax(0,1fr);gap:3px 13px;align-items:start;text-align:left;width:100%;min-height:68px;padding:15px 16px;border-radius:18px;border:1px solid var(--divider);background:var(--panel2);color:var(--text);cursor:pointer;font:inherit;-webkit-tap-highlight-color:transparent}',
'.switch-path:active{transform:scale(.99)}',
'.switch-path:focus-visible{outline:2px solid var(--mint);outline-offset:2px}',
'.switch-path-ico{grid-row:1/3;width:40px;height:40px;border-radius:13px;background:var(--icon-tile);color:var(--mint);display:grid;place-items:center}',
'.switch-path-ico .ico{width:20px;height:20px}',
'.switch-path strong{font-size:15.5px;font-weight:700;line-height:1.35;overflow-wrap:break-word;padding-top:2px}',
'.switch-path-sub{font-size:13px;color:var(--muted);line-height:1.5;overflow-wrap:break-word}',
'.switch-path-primary{background:var(--mintdark);border-color:transparent;color:var(--on-accent)}',
'.switch-path-primary .switch-path-ico{background:rgba(255,255,255,.22);color:var(--on-accent)}',
'.switch-path-primary .switch-path-sub{color:var(--on-accent);opacity:.85}',
'.switch-privacy{margin-top:18px;padding:0 2px}',
'.switch-dismiss{margin-top:8px;border-top:1px solid var(--divider);padding-top:6px}',
'@media(min-width:801px){.switch-stats{grid-template-columns:repeat(4,minmax(0,1fr))}.switch-paths{grid-template-columns:repeat(3,minmax(0,1fr))}.switch-path{align-content:start}}'
].join('\n');
var _wired=false;
function ensureCss(){
  if(typeof document==='undefined')return;
  if(!document.getElementById('switcher-css')){
    var st=document.createElement('style');st.id='switcher-css';st.textContent=CSS;
    document.head.appendChild(st);
  }
  if(!_wired){
    _wired=true;
    /* The app dispatches clicks only, so the review selects are ours to
       listen to. Counts update in place: re-rendering the sheet on every
       choice would throw away the scroll position halfway down a long
       exercise list, which is exactly where the choices are. */
    document.addEventListener('change',function(e){
      var el=e.target;
      if(!el||!el.matches||!el.matches('[data-switch-map]')||!_pending)return;
      var n=_pending.names[Number(el.getAttribute('data-switch-map'))];
      if(!n)return;
      _pending.choices[n.name]=el.value;
      refreshReviewCounts();
    });
  }
}
function sheet(label,body,closeAction){
  return '<div class="overlay" role="presentation" data-action="'+E(closeAction||'cancel-modal')+'">'+
    '<div class="modal sheet" role="dialog" aria-modal="true" aria-label="'+E(label)+'" data-action="noop">'+
    '<div class="sheet-head"><div class="sheet-grab"></div>'+
    '<button class="sheet-close" data-action="'+E(closeAction||'cancel-modal')+'" aria-label="Close">'+I('x')+'</button></div>'+
    body+'</div></div>';
}

/* ---------- onboarding ---------- */
/* v69: "new here" means no real use anywhere, not just no workouts.
   Someone who imported health data, logged food, built a program or
   measured themselves has started, and being welcomed again reads as
   the app forgetting them. Settings and layout do NOT count: looking
   around first should not cost a new person their starting card, and
   an empty diet day (created just by viewing Home) is not a log. */
function _hasRealUse(st){
  var any=function(a){return Array.isArray(a)&&a.length>0};
  var keys=function(o){return !!(o&&typeof o==='object'&&Object.keys(o).length)};
  if(st.draft||st.programRun||any(st.sessions)||any(st.programRuns)||
     any(st.customPrograms)||any(st.absPresets)||st.lastBackupAt||
     st.lastImport||keys(st.planSwaps))return true;
  var h=st.health||{};
  if(h.lastImportAt||keys(h.days))return true;
  if(st.measurements&&any(st.measurements.entries))return true;
  var n=(typeof nutrition!=='undefined'&&nutrition)||null;
  if(n){
    if(n.proteinTargetG||n.calorieTarget||n.dietPlan||any(n.favourites)||
       (n.fasting&&(n.fasting.active||any(n.fasting.history))))return true;
    var days=n.days||{};
    for(var k in days){var d=days[k]||{};
      if(any(d.foods)||any(d.proteinLog)||any(d.waterLog)||d.proteinG>0||
         d.waterMl>0||d.waterGlasses>0||d.calories>0||
         (d.meals&&Object.keys(d.meals).some(function(m){return !!d.meals[m]})))return true;}
  }
  var p=(typeof dietProfile!=='undefined'&&dietProfile)||null;
  if(p&&(p.weight!==''&&p.weight!=null&&p.weight!==0||p.age!==''&&p.age!=null))return true;
  return false;
}
function onboardingHtml(){
  var st=appState();
  if(!st||st.onboarded===true||_hasRealUse(st))return '';
  ensureCss();
  var today=(typeof dayOfWeek==='function')?dayOfWeek():null;
  var path=function(cls,act,icon,title,sub){
    return '<button class="switch-path'+cls+'" data-action="'+act+'">'+
      '<span class="switch-path-ico" aria-hidden="true">'+I(icon)+'</span>'+
      '<strong>'+title+'</strong><span class="switch-path-sub">'+sub+'</span></button>';};
  return '<section class="card" style="margin-top:16px" aria-label="Getting started">'+
    '<div class="cardhead"><h3>'+I('dumbbell')+' New here? Start in a minute</h3></div>'+
    '<p class="sub">Pick whichever fits. You can change your mind any time \u2014 your logged workouts stay yours either way.</p>'+
    '<div class="switch-paths">'+
      path(' switch-path-primary','onboard-program','layers','Start a proven program',
        'Upper / lower, 5/3/1, GZCLP and more, about 50 minutes a session.')+
      path('','onboard-log','play','Log a workout today',
        today?'Today\u2019s session is ready \u2014 tap, log each set, done.':'Choose any day from the plan and log it now.')+
      path('','onboard-import','upload','Import from Strong or Hevy',
        'Strong and Hevy are other workout apps \u2014 bring your history with you.')+
    '</div>'+
    '<div class="note-row switch-privacy"><span class="note-ico" aria-hidden="true">'+I('shield')+'</span>'+
      '<div class="note-text"><strong>Private by design</strong>'+
      '<span>No account and no server. Everything you log stays on this device.</span></div></div>'+
    '<div class="switch-dismiss"><button class="dismiss-text dismiss-block" data-action="onboard-dismiss">Not now</button></div>'+
    '</section>';
}

/* ---------- settings ---------- */
function settingsHtml(){
  var st=appState();if(!st)return '';
  ensureCss();
  var last=cleanLastImport(st.lastImport);
  var present=last?last.ids.filter(function(id){
    return (st.sessions||[]).some(function(s){return s.id===id})}).length:0;
  var when=last&&last.at?new Date(last.at).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):'';
  return '<div class="set-group"><h2 class="set-group-head">Import from another app</h2>'+
    '<section class="card settings-block set-card"><div class="set-block">'+
    '<div class="set-row-main"><span class="set-label">Strong or Hevy</span>'+
    '<span class="set-desc">Strong and Hevy are other workout apps. Bring in their CSV export — you review everything before it is added, duplicates are skipped, and it can be undone.</span></div>'+
    '<details class="info-more"><summary>Where to find the file</summary>'+
    '<p>Strong: Profile, then Settings, then Export Workouts. Hevy: Profile, then Settings, then Export &amp; Import Data, then Export Workouts. Save the CSV to this device, then choose it here.</p>'+
    '<p>The file is read on this device only and never uploaded. Warm-ups, drop sets, sets to failure, supersets, notes and cardio time come across; routines and templates are not in either export, and a cardio-only workout has nowhere to live here yet, so the review will name it rather than pretend. You also choose what happens to any exercise this library does not know.</p></details>'+
    (last&&present?'<p class="hint"><strong>Last import:</strong> '+E(plural(present,'workout'))+' from '+(last.source==='hevy'?'Hevy':'Strong')+(when?' on '+E(when):'')+'.</p>':'')+
    '<div class="actions"><button class="btn secondary actions-wide" data-action="switch-pick">Choose export file</button>'+
    (last&&present?'<button class="btn ghost actions-wide" data-action="switch-undo">Undo last import</button>':'')+
    '</div></div></section></div>';
}

/* ---------- review ---------- */
var _pending=null,_lastResult=null;
function dryRun(){
  var st=appState();
  return buildSessions(_pending.parsed,_pending.choices,{
    library:appLibrary()||[],existing:(st&&st.sessions)||[],
    clean:typeof _cleanSession==='function'?_cleanSession:null,
    newId:function(){return 's-preview-'+Math.random().toString(36).slice(2)}});
}
function countsLine(c,parsed){
  var bits=[];
  if(c.duplicates)bits.push(plural(c.duplicates,'workout')+' already here, skipped');
  if(c.cardioOnly)bits.push(plural(c.cardioOnly,'cardio-only workout')+' cannot be stored yet');
  if(c.empty)bits.push(plural(c.empty,'workout')+' with no logged sets');
  if(parsed.counts.badRows)bits.push(plural(parsed.counts.badRows,'row')+' unreadable (bad date or no exercise)');
  if(parsed.counts.skippedSets)bits.push(plural(parsed.counts.skippedSets,'set')+' skipped (no reps, or an impossible value)');
  if(parsed.counts.restRows)bits.push(plural(parsed.counts.restRows,'rest-timer row')+' ignored');
  return bits.length?bits.join('. ')+'.':'Nothing had to be skipped.';
}
function refreshReviewCounts(){
  if(typeof document==='undefined'||!_pending)return;
  var run=dryRun(),c=run.counts;
  var set=function(id,text){var el=document.getElementById(id);if(el)el.textContent=text};
  set('switch-count-import',String(c.imported));
  set('switch-count-sets',String(c.sets));
  set('switch-count-dupes',String(c.duplicates));
  set('switch-counts-line',countsLine(c,_pending.parsed));
  var btn=document.getElementById('switch-confirm-btn');
  if(btn){btn.textContent=c.imported?'Import '+plural(c.imported,'workout'):'Nothing new to import';
    btn.disabled=!c.imported}
}
function exerciseRow(n,i,library,editable){
  var choice=choiceFor(_pending.choices,n.name,n.matched);
  var libName=function(id){var e=libraryIndex(library).byId[id];return e?e.name:id};
  var meta=plural(n.sessions,'workout')+' and '+plural(n.sets,'set')+
    (n.matched?', matched to '+libName(n.matched):', not in this library');
  if(!editable)
    return '<div class="switch-exrow"><div class="switch-exname">'+E(n.name)+'</div>'+
      '<div class="switch-exmeta">'+E(meta)+'</div></div>';
  var opts='<option value="custom"'+(choice==='custom'?' selected':'')+'>Keep as its own exercise</option>'+
    '<option value="skip"'+(choice==='skip'?' selected':'')+'>Skip this exercise</option>'+
    library.slice().sort(function(a,b){return String(a.name).localeCompare(String(b.name))})
      .map(function(e){return '<option value="id:'+E(e.id)+'"'+(choice==='id:'+e.id?' selected':'')+'>'+E(e.name)+'</option>'}).join('');
  return '<div class="switch-exrow"><div class="switch-exname">'+E(n.name)+'</div>'+
    '<div class="switch-exmeta">'+E(meta)+'</div>'+
    '<select class="settings-input" data-switch-map="'+i+'" aria-label="What to do with '+E(n.name)+'">'+opts+'</select></div>';
}
function reviewHtml(){
  ensureCss();
  if(!_pending)return sheet('Import workouts','<h2>Choose a file first</h2>'+
    '<p>There is no export waiting to be reviewed. Nothing was changed.</p>'+
    '<div class="switch-actions"><button class="btn secondary" data-action="switch-pick">Choose export file</button>'+
    '<button class="btn ghost" data-action="switch-cancel">Close</button></div>','switch-cancel');
  var parsed=_pending.parsed,library=appLibrary()||[];
  var run=dryRun(),c=run.counts;
  _pending.names=run.names;
  var dates=parsed.sessions.map(function(s){return s.date}).sort();
  var range=dates.length?(dates[0]===dates[dates.length-1]?fmtDay(dates[0]):
    fmtDay(dates[0])+' to '+fmtDay(dates[dates.length-1])):'—';
  var label=parsed.source==='hevy'?'Hevy':'Strong';
  var unmatched=run.names.filter(function(n){return !n.matched});
  var matched=run.names.filter(function(n){return n.matched});
  /* A select per exercise is 122 options; past about 80 distinct moves a
     phone sheet gets heavy, so matched rows go read-only and the ones that
     actually need a decision keep their picker. */
  var matchedEditable=run.names.length<=80;
  var rowFor=function(n,editable){return exerciseRow(n,run.names.indexOf(n),library,editable)};
  var unitBox='';
  if(parsed.needsUnit){
    var u=parsed.assumedUnit||'lb';
    unitBox='<div class="switch-note"><p><strong>This Strong file does not say whether weights are pounds or kilograms</strong> — older exports leave the unit out entirely.'+
      (parsed.heaviest?' The heaviest set in it is <strong>'+E(parsed.heaviest.value)+'</strong> on '+E(parsed.heaviest.name)+'. Which was that?':'')+'</p>'+
      '<div class="switch-seg" role="group" aria-label="Weight unit in this file">'+
      '<button class="btn '+(u==='lb'?'':'secondary ')+'smallbtn" data-action="switch-unit-lb" aria-pressed="'+(u==='lb')+'">Pounds (lb)</button>'+
      '<button class="btn '+(u==='kg'?'':'secondary ')+'smallbtn" data-action="switch-unit-kg" aria-pressed="'+(u==='kg')+'">Kilograms (kg)</button>'+
      '</div></div>';
  }
  return sheet('Review '+label+' import',
    '<h2>'+I('upload')+' Your '+label+' history</h2>'+
    '<p>'+E(plural(c.found,'workout'))+' found, '+E(range)+'. Nothing is added until you tap Import, and what is already here is never replaced.</p>'+
    '<div class="switch-stats">'+
      '<div class="switch-stat"><span>To import</span><strong id="switch-count-import">'+c.imported+'</strong></div>'+
      '<div class="switch-stat"><span>Sets</span><strong id="switch-count-sets">'+c.sets+'</strong></div>'+
      '<div class="switch-stat"><span>Already here</span><strong id="switch-count-dupes">'+c.duplicates+'</strong></div>'+
      '<div class="switch-stat"><span>Exercises</span><strong>'+matched.length+' of '+run.names.length+' matched</strong></div>'+
    '</div>'+
    '<p class="sub" id="switch-counts-line" style="margin-top:12px">'+E(countsLine(c,parsed))+'</p>'+
    unitBox+
    (unmatched.length?
      '<h3 class="switch-h">Not in this library ('+unmatched.length+')</h3>'+
      '<p class="sub">Keep each as its own exercise, map it to a library move so it gets photos, muscles and records, or skip it. Keeping is the default — no history is lost by tapping Import.</p>'+
      '<div class="switch-exlist">'+unmatched.map(function(n){return rowFor(n,true)}).join('')+'</div>':
      '<p class="sub" style="margin-top:16px">Every exercise matched this library.</p>')+
    (matched.length?
      '<details class="info-more"><summary>Matched exercises ('+matched.length+')</summary>'+
      '<p>'+(matchedEditable?'Change any that landed on the wrong move.':'Too many to edit comfortably in one sheet — unmatched moves above still have their picker.')+'</p>'+
      '<div class="switch-exlist">'+matched.map(function(n){return rowFor(n,matchedEditable)}).join('')+'</div></details>':'')+
    '<details class="info-more"><summary>How this import behaves</summary>'+
    '<p>Workouts merge into your history under their own names and dates; they do not start or join a program, so no week number is invented. Warm-ups count for nothing, drop sets count as volume but never as records, and sets to failure are main sets — the same rules as a workout logged here. Timed holds and cardio keep their detail in the session notes, and cardio time counts as cardio. A workout already here on the same day with the same exercises and sets is skipped, whatever it is called. You can undo the whole import afterwards from Settings.</p></details>'+
    '<div class="switch-actions">'+
      '<button class="btn" id="switch-confirm-btn" data-action="switch-confirm"'+(c.imported?'':' disabled')+'>'+
        (c.imported?'Import '+E(plural(c.imported,'workout')):'Nothing new to import')+'</button>'+
      '<button class="btn ghost" data-action="switch-cancel">Cancel</button>'+
    '</div>','switch-cancel');
}
function doneHtml(){
  var r=_lastResult||{imported:0,sets:0,duplicates:0,source:'strong'};
  return sheet('Import complete',
    '<h2>'+I('check')+' History imported</h2>'+
    '<p>'+E(plural(r.imported,'workout'))+' and '+E(plural(r.sets,'set'))+' from '+(r.source==='hevy'?'Hevy':'Strong')+
    ' are in your history now'+(r.duplicates?', and '+E(plural(r.duplicates,'workout'))+' you already had '+(r.duplicates===1?'was':'were')+' left exactly as '+(r.duplicates===1?'it was':'they were'):'')+
    '. Your records, charts and the coach already count them.</p>'+
    '<p class="sub" style="margin-top:10px">Changed your mind, or the units look wrong? Undo removes exactly these workouts and nothing else. It stays available in Settings until your next import.</p>'+
    '<div class="switch-actions"><button class="btn" data-action="switch-done-history">See my history</button>'+
    '<button class="btn ghost" data-action="switch-undo">Undo this import</button>'+
    '<button class="btn ghost" data-action="cancel-modal">Done</button></div>');
}
function undoHtml(){
  var st=appState(),last=st?cleanLastImport(st.lastImport):null;
  var present=last?last.ids.filter(function(id){
    return (st.sessions||[]).some(function(s){return s.id===id})}).length:0;
  return sheet('Undo last import',
    '<h2>Undo the last import?</h2>'+
    '<p>This removes the '+E(plural(present,'workout'))+' that import added — including any of them you have edited since — and nothing else. Workouts you logged here, and any earlier import, stay.</p>'+
    '<div class="switch-actions"><button class="btn danger" data-action="switch-undo-confirm">Remove imported workouts</button>'+
    '<button class="btn ghost" data-action="cancel-modal">Keep them</button></div>');
}
function modalHtml(m){
  if(!m||typeof m.type!=='string'||m.type.indexOf('switch-')!==0)return null;
  ensureCss();
  if(m.type==='switch-review')return reviewHtml();
  if(m.type==='switch-done')return doneHtml();
  if(m.type==='switch-undo')return undoHtml();
  return null;
}

/* ---------- actions ---------- */
function parseAny(text,unit){
  var csv=parseCSV(text),kind=detect(csv);
  if(!kind)throw Error('That CSV is neither a Strong nor a Hevy workout export, so nothing was imported. In Hevy, export Workouts rather than measurements.');
  var parsed=kind==='hevy'?parseHevy(csv):parseStrong(csv,{defaultUnit:unit});
  if(!parsed.sessions.length)throw Error('No workouts were found in that file, so nothing was imported.');
  return parsed;
}
function openReview(text){
  var st=appState();
  var parsed=parseAny(text,st&&st.units==='kg'?'kg':'lb');
  _pending={text:text,parsed:parsed,choices:Object.create(null),names:[]};
  setModal({type:'switch-review'});
}
function pickFile(){
  if(typeof document==='undefined')return;
  var input=document.createElement('input');
  input.type='file';
  input.accept='.csv,text/csv,text/plain';
  input.style.display='none';
  document.body.appendChild(input);
  input.addEventListener('change',function(){
    var file=input.files&&input.files[0];
    input.remove();
    if(!file)return;
    if(file.size>MAX_TEXT){toast('That file is far too large to be a Strong or Hevy export.');return}
    var read=typeof file.text==='function'?file.text():new Promise(function(res,rej){
      var r=new FileReader();r.onload=function(){res(String(r.result||''))};r.onerror=rej;r.readAsText(file)});
    read.then(function(text){
      try{openReview(String(text))}
      catch(err){toast(err&&err.message?err.message:'That file could not be read. Nothing was changed.')}
    }).catch(function(){toast('That file could not be read. Nothing was changed.')});
  });
  input.click();
}
/* The only function here that writes. Everything before it is parsing,
   matching and review, so backing out costs nothing. Built sessions
   have already passed the app's own _cleanSession, duplicates are
   skipped rather than merged into existing workouts, existing data is
   untouched, and state.lastImport records exactly what arrived so one
   tap can undo the whole import. Merge only, never replace -- that is
   the promise the review screen makes, and this is where it is kept. */
function commitImport(){
  var st=appState();
  if(!st||!_pending)return;
  /* Read the selects as they stand, too: the change listener is the live
     path, this is the belt to its braces if a sheet was re-rendered. */
  if(typeof document!=='undefined')
    document.querySelectorAll('[data-switch-map]').forEach(function(el){
      var n=_pending.names[Number(el.getAttribute('data-switch-map'))];
      if(n)_pending.choices[n.name]=el.value;
    });
  var run=buildSessions(_pending.parsed,_pending.choices,{
    library:appLibrary()||[],existing:st.sessions||[],
    clean:typeof _cleanSession==='function'?_cleanSession:null,
    newId:typeof uniqueId==='function'?uniqueId:(typeof _newId==='function'?_newId:undefined)});
  if(!run.sessions.length){toast('Nothing new to import — those workouts are already here.');return}
  st.sessions=(st.sessions||[]).concat(run.sessions);
  st.lastImport={at:Date.now(),source:_pending.parsed.source,
    ids:run.sessions.map(function(s){return s.id})};
  /* onboarded is left alone: sessions already hide the card, and undoing
     the only import should honestly make this a first run again */
  _lastResult={imported:run.counts.imported,sets:run.counts.sets,
    duplicates:run.counts.duplicates,source:_pending.parsed.source};
  _pending=null;
  persist();rerender();
  setModal({type:'switch-done'});
}
function go(to){
  if(typeof rootNavigate==='function')rootNavigate(to);
  else if(typeof navigate==='function')navigate(to);
}
function action(act,targetEl){
  if(typeof act!=='string')return false;
  if(act.indexOf('onboard-')===0){
    var st=appState();
    if(act==='onboard-dismiss'){
      if(st){st.onboarded=true;persist()}
      rerender();return true;
    }
    if(act==='onboard-program'){go('programs');return true}
    if(act==='onboard-import'){pickFile();return true}
    if(act==='onboard-log'){
      /* Exactly the hero's own start-today flow, nothing invented: a draft
         resumes, a training day starts today's session (the default split
         works with no program run), and a rest day goes to the plan to
         choose one. */
      if(st&&st.draft){if(typeof navigate==='function')navigate('workout');return true}
      var id=typeof dayOfWeek==='function'?dayOfWeek():null;
      if(id&&typeof startWorkout==='function')startWorkout(id);
      else go('plan');
      return true;
    }
    return false;
  }
  if(act.indexOf('switch-')!==0)return false;
  if(act==='switch-pick'){pickFile();return true}
  if(act==='switch-cancel'){_pending=null;setModal(null);return true}
  if(act==='switch-unit-lb'||act==='switch-unit-kg'){
    if(!_pending)return true;
    var choices=_pending.choices,text=_pending.text;
    try{
      _pending={text:text,parsed:parseAny(text,act==='switch-unit-kg'?'kg':'lb'),
        choices:choices,names:[]};
    }catch(err){toast('That file could not be re-read. Nothing was changed.');return true}
    rerenderModal();return true;
  }
  if(act==='switch-confirm'){commitImport();return true}
  if(act==='switch-done-history'){setModal(null);go('history');return true}
  if(act==='switch-undo'){
    var st2=appState();
    if(!st2||!cleanLastImport(st2.lastImport)){toast('There is no import to undo.');return true}
    setModal({type:'switch-undo'});return true;
  }
  if(act==='switch-undo-confirm'){
    var st3=appState(),last=st3?cleanLastImport(st3.lastImport):null;
    if(!st3||!last){setModal(null);return true}
    var ids=new Set(last.ids),before=(st3.sessions||[]).length;
    st3.sessions=(st3.sessions||[]).filter(function(s){return !ids.has(s.id)});
    delete st3.lastImport;
    _lastResult=null;
    persist();setModal(null);rerender();
    toast('Import undone — '+plural(before-st3.sessions.length,'workout')+' removed, everything else untouched.');
    return true;
  }
  return false;
}

var Switcher={
  settingsHtml:settingsHtml,
  onboardingHtml:onboardingHtml,
  action:action,
  modalHtml:modalHtml,
  cleanLastImport:cleanLastImport,
  _test:{parseCSV:parseCSV,detect:detect,parseStrong:parseStrong,parseHevy:parseHevy,
    parseAny:parseAny,matchExercise:matchExercise,signature:signature,
    buildSessions:buildSessions,reviewNames:reviewNames,normalizeName:normalizeName,
    customIdFor:customIdFor,parseStamp:parseStamp,durationMin:durationMin,
    effortBand:effortBand,ALIASES:ALIASES,ALIAS_SOURCE:ALIAS_SOURCE,
    cleanLastImport:cleanLastImport,countsLine:countsLine,openReview:openReview,
    pending:function(){return _pending}}
};
var root=typeof window!=='undefined'?window:globalThis;
root.Switcher=Switcher;
if(typeof module!=='undefined'&&module.exports)module.exports=Switcher;
})();
