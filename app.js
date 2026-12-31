import '@fontsource-variable/inter';
import {openingMarkers} from './paris.js';
import {createBoard} from './board.js';
import './board.css';
import {createScout} from './scout.js';
import {selectRegion, movablePanel, outline} from './selection.js';
import {bookmarkShelf, still} from './bookmarks.js';
import {trackInterval} from './rally.js';
import {analyze,eventOnce} from './analysis.js';
import {attachControls,captureFrames} from './assistant.js';
import {createFormation,suggestions,fitLineup} from './tracker.js';
import {detect, prepareDetector} from './detection.js';
const $=id=>document.getElementById(id), v=$('video'), canvas=$('ink'),ctx=canvas.getContext('2d');
const rows=Array.from({length:6},(_,i)=>({label:String(i+1),pass:i>=3,keys:[]}));
let layout = null, proposal = null, refitting = false, swapFirst = null, suppressReuse = false;
let pathKey='',lastPosition=0;
let chosen=null,url='',fileKey='',area=null,request=null,result=null,frozen=null,a=null,b=null,loop=false;
const status=s=>$('status').textContent=s;
function save() {
  if (!pathKey) return;
  try {
    // Preserve manual placements exactly and keep long, automatically
    // sampled paths small enough for local storage.
    const stored=rows.map(row=>({...row,keys:row.keys.map(k=>{
      if(!k.auto) return k;
      const p=k.p;
      return {t:+k.t.toFixed(4),auto:true,p:p && {...p,x:+p.x.toFixed(5),y:+p.y.toFixed(5)}};
    })}));
    localStorage.setItem(pathKey,JSON.stringify(stored));
  } catch {status('Could not store player paths. Check free space in your browser.');}
}
function rememberTime() {
  if(!fileKey || !v.videoWidth || !Number.isFinite(v.currentTime)) return;
  try {localStorage.setItem(fileKey+':resume',String(v.currentTime));} catch {}
}
window.addEventListener('pagehide',()=>{rememberTime();save();});
// A different rotation or substitute must not inherit the previous lineup's
// recorded paths. Revisiting the same event restores its original markers.
function switchPaths(state) {
  // Replaying a corrected point can change a later lineup without changing
  // that later event's id. Keep paths separate even when this happens.
  const base=state ? fileKey+':paths:'+state.period : fileKey;
  const identity=state && [state.team,...state.players.map(p=>[p.zone,p.label,p.number,!!p.libero])];
  const next=state ? base+':'+JSON.stringify(identity) : base;
  if (pathKey===next) return;
  save();
  pathKey=next;
  let saved;
  try {
    saved=JSON.parse(localStorage.getItem(pathKey));
    if(!saved && state) {
      const old=JSON.parse(localStorage.getItem(base));
      if (old?.length===6 && old.every((row,i)=>row.label===state.players[i].label)) saved=old;
    }
  } catch {}
  const opening=!saved && openingMarkers(state,fileKey);
  rows.forEach((row,i)=>{
    Object.assign(row,saved?.[i] || {label:String(i+1),pass:i>=3,keys:[]});
    if (state) {
      row.label=state.players[i].label;
      row.pass=state.players[i].pass;
      if (opening) row.keys=[{t:84,p:opening[i]}];
    }
  });
}
const board=createBoard($('board'),{stamp,status,seek:t=>{v.pause();seekTo(t);}});
const scout=createScout({
  switchPaths,
  video:v,rows,stamp,seek:seekTo,status,reset:resetTracker,view:roster,
  markers:()=>formationAt(v.currentTime),accept:acceptSetup,
  stopEditing:()=>{ chosen=swapFirst=null; closeAsk(); },
  show:points=>{proposal=points;updateSetup();draw();},
  detectFrame:async()=>{
    if (preparing || v.seeking || frozen) throw Error('Wait for tracking to finish or close the saved frame.');
    const generation=epoch;
    await warmup();
    while (busy && generation===epoch) await new Promise(resolve=>setTimeout(resolve,25));
    if (generation!==epoch || !ready) throw Error('Frame changed or detector unavailable.');
    if (Math.abs(v.currentTime-detectionTime)<.01) return detections;
    busy=true;
    try {
      const result=await detect(v);
      if (generation!==epoch) throw Error('Frame changed.');
      detections=result;
      detectionTime=v.currentTime;
      return result;
    } finally { busy=false; }
  }
});
const setup=()=>scout.layout || layout;
function syncBoard(points) {
  const court=scout.policy.court;
  board.update({near:scout.state,far:scout.state?.far,serving:scout.state?.serving,time:v.currentTime,
    points:court ? points.map(p=>p ? {...court.metres(p),estimated:Boolean(p.estimated),suggested:Boolean(p.suggested)} : null) : []});
}
function updateSetup() {
  $('apply').hidden = !proposal;
  $('refit').hidden = !setup() || Boolean(proposal) || Boolean(frozen);
  $('refit').disabled = refitting;
  $('swap').disabled = !setup() || Boolean(frozen) || refitting;
  $('swap').textContent = swapFirst === null ? 'Swap two rings' : 'Cancel swap';
  $('swap').setAttribute('aria-pressed',swapFirst !== null);
  const count = proposal?.filter(p=>p && !p.estimated).length;
  $('setup').textContent = swapFirst !== null ?
    (swapFirst === -1 ? 'Click the first ring on the court.' : 'Click the ring to swap with '+rows[swapFirst].label+'.') :
    refitting ? 'Looking for players…' :
    proposal && scout.state ? count+'/6 proposed · Check labels. Missing or conflicting players stay blank.' :
    proposal ? count+' detected. Purple labels are proposed by position. Amber rings are estimates. Play or Mark in accepts the setup.' :
    scout.state ? 'Drag a ring while paused to correct it, or choose + to place a missing player.' :
    layout ? 'Setup saved for this match. Pause at the next serve receive to reuse it.' :
    'Place all six rings to remember your setup.';
}
function rememberSetup() {
  if (scout.state) return;
  const points = rows.map(row=>position(row,v.currentTime));
  if (!points.every(Boolean)) return;
  layout = points.map(({x,y})=>({x,y}));
  try { localStorage.setItem(fileKey+':setup',JSON.stringify(layout)); }
  catch { status('Could not save the setup in this browser.'); }
}
function proposeSetup() {
  if (refitting && !v.seeking && Math.abs(v.currentTime-detectionTime)<.01) {
    refitting = false;
    proposal = fitLineup(setup(),detections,scout.policy);
    if (!proposal && !scout.state) proposal=layout.map(p=>({...p,estimated:true,suggested:true}));
    if (!proposal) status('No matching near-side players. Check the court, colours and frame.');
    updateSetup();
    return;
  }
  if (!setup() || !$('reuse').checked || proposal || suppressReuse || chosen!==null ||
      !v.paused || frozen || v.seeking || Math.abs(v.currentTime-detectionTime)>.01 ||
      rows.some(row=>position(row,v.currentTime))) return;
  proposal = fitLineup(setup(),detections,scout.policy);
  updateSetup();
}
function acceptSetup() {
  if (!proposal) return;
  scout.cancelScan();
  const time = v.currentTime;
  rows.forEach((row,i)=>{
    // Inserting a setup while reviewing an earlier rally must not erase later ones.
    setAnchor(row,time,proposal[i]);
  });
  proposal = null;
  resetTracker(false);
  save();
  roster();
}
$('apply').onclick = acceptSetup;
$('refit').onclick = async () => {
  v.pause();
  chosen = swapFirst = null;
  resetTracker(false);
  refitting = true;
  updateSetup();
  await warmup();
  if (!refitting) return;
  if (!ready) {
    refitting = false;
    proposal = scout.state ? null : layout.map(p=>({...p,estimated:true,suggested:true}));
    updateSetup();
  } else proposeSetup();
};
$('reuse').onchange = () => {
  if (!$('reuse').checked) proposal = null;
  else { suppressReuse = false; warmup(); proposeSetup(); }
  updateSetup();
};
$('swap').onclick = () => {
  v.pause();
  chosen = null;
  swapFirst = swapFirst === null ? -1 : null;
  roster();
};
function swapAt(p) {
  const points = formationAt(v.currentTime).map(m=>m.point);
  const distances = points.map(q=>q ? Math.hypot((q.x-p.x)*canvas.width,(q.y-p.y)*canvas.height) : Infinity);
  const nearest = Math.min(...distances);
  if (nearest > Math.max(24,canvas.width*.04)) return status('Click a labeled ring to swap.');
  const index = distances.indexOf(nearest);
  if (swapFirst === -1) { swapFirst=index; updateSetup(); return; }
  if (swapFirst === index) return;
  const first = swapFirst;
  swapFirst = null;
  acceptSetup();
  place(first,{x:points[index].x,y:points[index].y});
  place(index,{x:points[first].x,y:points[first].y});
  roster();
  status('Rings swapped. Passer assignments stay with their names.');
}
function roster(){
  updateSetup();
  $('roster').replaceChildren();
  rows.forEach((r,i)=>{
    const selected=scout.state?.players[i] || r;
    const row=document.createElement('div');row.className='row';
    const btn=document.createElement('button');btn.textContent=position(r,v.currentTime)?'●':'+';btn.title=btn.ariaLabel='Place player '+(i+1);btn.classList.toggle('active',chosen===i);
    btn.onclick=()=>{if(!v.videoWidth)return status('Open a video first.');v.pause();closeAsk();swapFirst=null;chosen=i;roster();$('stage').scrollIntoView({block:'nearest'});status('Click between this player’s shoes.')};
    const name=document.createElement('input');name.type='text';name.value=selected.label;name.readOnly=Boolean(scout.state);if(name.readOnly)name.title='Use Lineup or Sub / libero to edit';name.maxLength=24;name.ariaLabel='Player name or jersey '+(i+1);name.oninput=()=>{r.label=name.value;save();draw()};
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=selected.pass;check.onchange=()=>{if(scout.state)scout.passer(i,check.checked);else{r.pass=check.checked;save();draw()}};label.append(check,' Passer');row.append(btn,name,label);$('roster').append(row);
  });
}
function nextKeyIndex(keys,time) {
  let left = 0, right = keys.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (keys[mid].t <= time + .002) left = mid + 1;
    else right = mid;
  }
  return left;
}

function setAnchor(row,time,p) {
  // Replace derived motion only up to the next user placement.
  const keys = row.keys;
  const at = nextKeyIndex(keys,time-.004);
  let end = at;
  while (end < keys.length && (keys[end].auto || keys[end].t <= time+.002)) end++;
  keys.splice(at,end-at,{t:time,p});
}

function position(row,time) {
  const keys = row.keys, left = nextKeyIndex(keys,time);
  const current = keys[left-1], next = keys[left];
  if (scout.state && current && current.t < scout.state.since-.002) return null;
  // Bridge brief occlusions only when both ends are known. Keep the whole
  // segment visibly estimated, including when a user supplies the end point.
  if (current?.auto && (!current.p || current.p.estimated) && next?.p && !next.p.estimated) {
    let index = left-1;
    while (keys[index]?.auto && (!keys[index].p || keys[index].p.estimated)) index--;
    const before = keys[index];
    if (before?.p && next.t-before.t <= 1) {
      const fraction = (time-before.t)/(next.t-before.t);
      return {
        x:before.p.x + fraction*(next.p.x-before.p.x),
        y:before.p.y + fraction*(next.p.y-before.p.y),
        estimated:true
      };
    }
  }
  if (!current?.p) return null;
  if (next?.p && next.auto && next.t-current.t < .28 && time > current.t) {
    const f = (time-current.t)/(next.t-current.t);
    return {
      suggested:current.p.suggested,
      x:current.p.x + f*(next.p.x-current.p.x),
      y:current.p.y + f*(next.p.y-current.p.y),
      estimated:current.p.estimated
    };
  }
  if ($('follow').checked && time-current.t > .55) {
    // While a live sample is in flight, flag a delayed ring in amber.
    // Never extend the grace period across a seek or a known loss.
    if (formation && busy && !v.seeking && time-current.t < .95) {
      return {...current.p,estimated:true};
    }
    return null;
  }
  return current.p;
}

let preparing = false;
let detectionTime = -1, detections = [], activeRows = [];
let formation, lastSample = -1, busy = false, epoch = 0, ready = false;
const tracking = text => $('tracking').textContent = text;

function resetTracker(clearDetections = true) {
  refitting = false;
  if (clearDetections) {
    ringDrag=null;
    scout.cancelScan();
    proposal = null;
    swapFirst = null;
    updateSetup();
    detectionTime = -1;
    detections = [];
  }
  activeRows = [];
  epoch++;
  preparing = false;
  $('prepare').textContent = 'Track rally';
  formation = null;
  lastSample = -1;
  tracking('');
}

let detectorAttempted=false;
async function warmup() {
  if (ready) return;
  detectorAttempted=true;
  tracking('Loading player detector…');
  try {
    await prepareDetector();
    ready = true;
    tracking('Player detector ready');
  } catch (error) {
    console.error(error);
    tracking('Detector unavailable. Check the model download and restart Rally Lens.');
  }
}

async function samplePlayers(time, follow) {
  if (busy || preparing || !ready || v.seeking || v.readyState < 2 || frozen) return;
  if (follow && time-lastSample < .075) return;
  if (!follow && !refitting && Math.abs(time-detectionTime) < (v.paused ? .002 : .075)) return;

  let indices;
  if (follow) {
    // A later placement can come into range while the other rows are already
    // following. Never replace recorded paths when playing a rally back.
    indices = rows.map(row=>nextKeyIndex(row.keys,time));
    const available = rows.map((row,i) => {
      const key = row.keys[indices[i]-1], next = row.keys[indices[i]];
      return key && !next?.auto && (key.auto || key.p) && time-key.t <= (activeRows[i]?3.25:1.5);
    });
    if (!formation || available.some((yes,i)=>{
      const key = rows[i].keys[indices[i]-1];
      return activeRows[i] ? (!yes || (!key.auto && key.t>lastSample+.002)) :
        (yes && position(rows[i],time));
    })) {
      const seeds = rows.map((row,i)=>available[i] ? position(row,time) : null);
      activeRows = seeds.map(Boolean);
      formation = seeds.some(Boolean) ? createFormation(seeds,time,scout.policy) : null;
    }
    lastSample = time;
  }
  if (!v.paused && !formation) return;
  const reuse = v.paused && $('reuse').checked && !suppressReuse && setup();
  if (!refitting && (!follow || !formation) && ((!$('hints').checked && !reuse) ||
      rows.every(row=>position(row,time)))) return;
  const generation = epoch;
  busy = true;
  try {
    if (Math.abs(time-detectionTime) > .001) {
      const people = await detect(v);
      if (generation !== epoch || v.seeking) return;
      detections = people;
      detectionTime = time;
    }
    if (!follow || !formation) { proposeSetup(); return; }
    const points = formation(detections,time);
    const missing = [];
    rows.forEach((row,i) => {
      if (!activeRows[i]) return;
      const key = row.keys[indices[i]-1];
      const p = points[i];
      if (!p) missing.push(row.label);
      if (key.t < time-.002 && (p || key.p)) {
        row.keys.splice(indices[i],0,{t:time,p,auto:true});
      }
    });
    tracking(missing.length ? 'Check rings for '+missing.join(', ') : 'Following players');
    if (v.paused) save();
  } catch (error) {
    console.error(error);
    ready = false;
    resetTracker();
    tracking('Tracking stopped. Pause and place a ring to retry.');
  } finally {
    busy = false;
  }
}

function place(index,p) {
  scout.cancelScan();
  const row = rows[index];
  setAnchor(row,v.currentTime,p);
  resetTracker(false);
  rememberSetup();
  save();
  if ($('follow').checked) warmup();
}

let ringDrag=null;
function draw(){
  const w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);const markers = frozen || formationAt(v.currentTime);
  if (ringDrag?.point && !frozen) markers[ringDrag.index].point=ringDrag.point;
  scout.drawCourt(ctx,w,h);
  const pts = markers.map(marker=>marker.point);
  syncBoard(v.seeking ? [] : pts);
  ctx.save();
  ctx.shadowColor = '#061822';
  ctx.shadowBlur = 3;
  ctx.lineWidth = 2.5;
  if (!frozen && v.paused && $('hints').checked && Math.abs(v.currentTime-detectionTime) < .4) {
    ctx.strokeStyle = '#f6ffff';
    ctx.setLineDash([5,3]);
    for (const p of suggestions(detections,pts,scout.policy)) {
      ctx.beginPath();
      ctx.ellipse(p.x*w,p.y*h,Math.max(12,w*.022),Math.max(4,h*.011),0,0,Math.PI*2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  ctx.strokeStyle='#5affea';
  if ($('lines').checked) {
    ctx.beginPath();
    ctx.setLineDash([7,6]);
    let linked = false;
    const passers = markers.filter(m=>m.passer).map(m=>m.point);
    if (passers.every(Boolean)) passers.sort((a,b)=>a.x-b.x);
    for (const p of passers) {
      if (!p) { linked = false; continue; }
      if (linked) ctx.lineTo(p.x*w,p.y*h);
      else ctx.moveTo(p.x*w,p.y*h);
      linked = true;
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const captions=[];
  pts.forEach((p,i)=>{if(!p)return;ctx.strokeStyle=swapFirst===i?'#ff6d91':p.estimated?'#ffbc4a':p.read?'#99e8ff':proposal || p.suggested?'#bdabff':'#5affea';ctx.beginPath();ctx.ellipse(p.x*w,p.y*h,Math.max(12,w*.022),Math.max(4,h*.011),0,0,Math.PI*2);ctx.stroke();
    const jersey=scout.state?.players[i]?.number;
    const label=jersey && (!v.paused || w<550) ? '#'+jersey : markers[i].label;
    ctx.font='bold 13px "Inter Variable", sans-serif';
    const half=ctx.measureText(label).width/2+3;
    const x=Math.max(half,Math.min(w-half,p.x*w));
    let y=Math.max(14,p.y*h-9);
    while(y>30 && captions.some(c=>Math.abs(c.x-x)<half+c.half && Math.abs(c.y-y)<15)) y-=16;
    captions.push({x,y,half});
    ctx.textAlign='center';ctx.strokeStyle='#112020';ctx.lineWidth=3;
    ctx.strokeText(label,x,y);ctx.fillStyle='white';ctx.fillText(label,x,y);
    ctx.strokeStyle='#5affea';ctx.lineWidth=2;
  });
  ctx.restore();
  if (area && v.paused) outline(ctx,area,true);
}
function fit(){if(!v.videoWidth)return;const s=$('stage'),scale=Math.min(s.clientWidth/v.videoWidth,s.clientHeight/v.videoHeight);
 const w=Math.round(v.videoWidth*scale),h=Math.round(v.videoHeight*scale);$('frame').style.cssText='width:'+w+'px;height:'+h+'px';canvas.width=w;canvas.height=h;draw()}
new ResizeObserver(fit).observe($('stage'));
function openMatch(source, name, key) {
  closeAsk();
  v.pause();
  if (fileKey) {rememberTime();save();}
  if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  url = source;
  fileKey = key;
  lastPosition=0;
  try {lastPosition=Number(localStorage.getItem(fileKey+':resume'));} catch {}
  $('resume').hidden=!(lastPosition>5);
  $('resume').textContent='Resume '+stamp(lastPosition);
  bookmarks.load(key);
  $('time').setCustomValidity('');
  pathKey='';
  switchPaths(null);
  layout = null;
  try { layout = JSON.parse(localStorage.getItem(fileKey+':setup')); } catch {}
  if (!layout) {
    const anchors = rows.map(row=>row.keys.findLast(k=>!k.auto && k.p));
    if (anchors.every(Boolean) && Math.max(...anchors.map(k=>k.t))-Math.min(...anchors.map(k=>k.t)) < .1) {
      layout = anchors.map(k=>k.p);
    }
  }
  suppressReuse = false;
  scout.finishCourt();
  board.load(key);
  scout.load(key);
  resetTracker();chosen=null;a=b=null;loop=false;
  if ($('hints').checked || (setup() && $('reuse').checked) || ($('follow').checked && rows.some(r=>r.keys.length))) warmup();
  bounds();roster();v.src=url;$('title').textContent=name;status('Pause before a serve. Set up your teams or drag over the video to ask the coach.');
}
$('resume').onclick=()=>{
  if(!v.videoWidth) return;
  v.pause();
  seekTo(lastPosition);
  $('resume').hidden=true;
};
$('file').onchange = () => {
  const f = $('file').files[0];
  if (f) openMatch(URL.createObjectURL(f), f.name, 'rally-v1:'+JSON.stringify([f.name,f.size,f.lastModified]));
  $('file').value = '';
};
async function readLibrary(signal) {
  const response=await fetch('/api/matches',{cache:'no-store',signal});
  if (!response.ok) throw Error('Could not read the match library.');
  return response.json();
}
function openLibraryMatch(match) {
  const key='rally-library:'+JSON.stringify([match.name,match.size,match.modified]);
  openMatch('/api/video?'+new URLSearchParams({name:match.name}),match.name,key);
}
async function loadLibrary() {
  const choices = $('choices');
  choices.textContent = 'Loading recordings…';
  $('refresh').disabled = true;
  try {
    const matches = await readLibrary();
    choices.textContent = matches.length ? '' : 'Copy a match into the video folder with scp, then refresh here.';
    for (const match of matches) {
      const button = document.createElement('button');
      button.textContent = match.name;
      button.onclick = () => {
        $('matches').close();
        openLibraryMatch(match);
      };
      choices.append(button);
    }
  } catch {
    choices.textContent = 'Could not read the match library. Check the connection and folder permissions, then refresh.';
  } finally {
    $('refresh').disabled = false;
  }
}
$('library').onclick = () => { $('matches').showModal(); if (!$('refresh').disabled) loadLibrary(); };
$('openLibrary').onclick=()=>$('library').click();
$('openFile').onclick=()=>$('file').click();
$('dismiss').onclick = () => $('matches').close();
$('refresh').onclick = loadLibrary;
v.onloadedmetadata=()=>{v.playbackRate=Number($('rate').value);$('empty').hidden=true;$('seek').max=v.duration;$('duration').textContent='/ '+stamp(v.duration);fit()};
v.onerror=()=>status('This video could not be decoded. Try an H.264 MP4 or WebM.');
function locationOf(e){const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height}}
canvas.onclick = e => {
  if (scout.marking) return scout.mark(locationOf(e));
  if (swapFirst !== null) return swapAt(locationOf(e));
  if (chosen === null) return;
  acceptSetup();
  place(chosen,locationOf(e));
  chosen = null;
  roster();
  draw();
  status('Marker placed. Use the next + to add another player.');
};
$('hints').onchange = () => {
  if ($('hints').checked && v.videoWidth) warmup();
  draw();
};
$('follow').onchange = () => {
  resetTracker();
  if ($('follow').checked) warmup();
};
$('reset').onclick = () => {
  if (!v.videoWidth) return;
  v.pause();
  closeAsk();
  resetTracker();
  suppressReuse = true;
  chosen = null;
  for (const row of rows) {
    row.keys = row.keys.filter(key => key.t < v.currentTime-.002);
    row.keys.push({t:v.currentTime,p:null});
  }
  roster();
  save();
  draw();
  status('Place rings for this rally. Earlier positions are saved.');
};
function stamp(t) {
  const seconds = Math.floor(t);
  const hours = Math.floor(seconds/3600);
  const minutes = Math.floor(seconds/60)%60;
  const pad = number => String(number).padStart(2,'0');
  return (hours ? hours+':'+pad(minutes) : minutes) + ':' + pad(seconds%60);
}

function seekTo(t) {
  if (!v.videoWidth || !Number.isFinite(t)) return;
  suppressReuse = false;
  resetTracker();
  frozen = null;
  chosen = null;
  const target = Math.max(0,Math.min(v.duration,t));
  if (loop && (target < a || target >= b)) {
    loop = false;
    bounds();
  }
  v.currentTime = target;
  $('time').value = stamp(target);
  $('time').setCustomValidity('');
  roster();
  draw();
}
$('jump').onsubmit = e => {
  e.preventDefault();
  const input = $('time');
  const value = input.value.trim();
  const valid = /^(?:\d+:[0-5]?\d:|\d+:)?[0-5]?\d(?:\.\d+)?$/.test(value) || /^\d+(?:\.\d+)?$/.test(value);
  const target = value.split(':').reduce((sum,part)=>sum*60+Number(part),0);
  if (!v.videoWidth || !valid || target > v.duration) {
    input.setCustomValidity(!v.videoWidth ? 'Open a match first.' : 'Enter a time between 0:00 and '+stamp(v.duration)+' (m:ss or h:mm:ss).');
    input.reportValidity();
    return;
  }
  seekTo(target);
  document.activeElement.blur();
};
// Keep the typed value focused until a pointer click on Go submits the form.
$('jump').querySelector('button').onmousedown = e => e.preventDefault();
$('time').oninput = () => $('time').setCustomValidity('');
$('time').onfocus = e => e.target.select();
$('time').onblur = e => {
  e.target.setCustomValidity('');
  if (v.videoWidth && !$('jump').contains(e.relatedTarget)) e.target.value = stamp(v.currentTime);
};
$('time').onkeydown = e => { if (e.key === 'Escape') e.target.blur(); };
$('back').onclick = () => seekTo(v.currentTime-15);
$('forward').onclick = () => seekTo(v.currentTime+15);
$('seek').oninput = () => seekTo(Number($('seek').value));

function formationAt(time) {
  return rows.map((row,i) => {
    const player=scout.state?.players[i] || row;
    return {label:player.label,point:proposal ? proposal[i] : position(row,time),passer:player.pass,zone:player.zone};
  });
}

function closeAsk() {
  request?.abort();
  request = null;
  result = null;
  frozen = null;
  updateSetup();
  area = null;
  $('ask').hidden = true;
  $('coachMode').value = 'quick';
  $('response').hidden = true;
  $('answer').textContent = '';
  $('saveStatus').textContent = '';
  $('question').value = '';
  $('snip').setAttribute('aria-pressed','false');
  draw();
}

function showSelection(rect) {
  area = rect;
  $('ask').hidden = false;
  $('snip').setAttribute('aria-pressed','true');
  draw();
}
function pauseForSelection() {
  resetTracker(false);
  v.pause();
  chosen = null;
}
$('snip').onclick = () => {
  if (!v.videoWidth) return status('Open a video first.');
  pauseForSelection();
  roster();
  showSelection({x:.25,y:.25,width:.5,height:.5});
};
$('close').onclick = closeAsk;
const cues={
  receive:'Who owns each seam in this serve receive? Compare the passing line with any earlier receive in this rotation. Where would you serve next, and why?',
  setter:'Track the setter from before service contact to the first attack. What does their starting zone let the blockers predict, and what should I watch to verify it?',
  block:'Read the block and the defenders behind it. Which attacker has the best option, and how could the defense take it away?',
  board:'Compare my board positions and arrows with what happens on film. Which adjustment would you try, what does it expose, and how could the opponent respond?'
};
for (const button of document.querySelectorAll('[data-cue]')) button.onclick=()=>{
  if(!v.videoWidth) return status('Open a video first.');
  pauseForSelection();
  showSelection({x:.06,y:.26,width:.88,height:.72});
  $('question').value=cues[button.dataset.cue];
  $('question').focus({preventScroll:true});
  $('ask').scrollIntoView({block:'nearest'});
};
fetch('/api/coach').then(r=>r.json()).then(models=>{
  for(const option of $('coachMode').options) option.textContent+=' · '+models[option.value];
  $('read').title='Send player crops to '+models.jerseys+' using OpenAI credits';
}).catch(()=>{});
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !v.videoWidth ||
     document.querySelector('dialog[open]') || e.target.closest('input,textarea,button,select,summary,[contenteditable],#board')) return;
  if (e.key===' ') {e.preventDefault();$('play').click();}
  else if (e.key==='ArrowLeft' || e.key==='ArrowRight') {
    e.preventDefault();
    v.pause();
    seekTo(v.currentTime+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?1:1/30));
  } else if(e.key==='Escape') closeAsk();
});
// Pause-and-drag a ring to correct it without leaving the video. Only grab
// the ellipse itself; dragging a player's torso still creates a question.
canvas.addEventListener('pointerdown',e=>{
  if (!v.paused || !e.isPrimary || e.button!==0 || e.shiftKey || area || frozen || preparing ||
      v.seeking || !v.videoWidth || scout.marking || chosen!==null || swapFirst!==null) return;
  const start=locationOf(e);
  const d=formationAt(v.currentTime).map(({point:p})=>p ?
    Math.hypot((start.x-p.x)*canvas.width/Math.max(16,canvas.width*.024),
      (start.y-p.y)*canvas.height/Math.max(10,canvas.height*.015)) : Infinity);
  const min=Math.min(...d);
  if(min>1) return;
  ringDrag={id:e.pointerId,index:d.indexOf(min),start};
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove',e=>{
  if (ringDrag?.id!==e.pointerId) return;
  const p=locationOf(e),s=ringDrag.start;
  if(Math.hypot((p.x-s.x)*canvas.width,(p.y-s.y)*canvas.height)<3) return;
  ringDrag.point={x:Math.min(1,Math.max(0,p.x)),y:Math.min(1,Math.max(0,p.y))};
  draw();
});
canvas.addEventListener('pointerup',e=>{
  if(ringDrag?.id!==e.pointerId) return;
  const {index,point}=ringDrag;
  ringDrag=null;
  if(!point) return;
  acceptSetup();
  place(index,point);
  roster();
  status('Corrected '+rows[index].label+' at '+stamp(v.currentTime)+'.');
});
canvas.addEventListener('lostpointercapture',()=>{ringDrag=null;});
selectRegion(canvas,{
  enabled: () => v.videoWidth && !ringDrag && !scout.marking && chosen === null && swapFirst === null,
  get: () => area,
  preview: rect => { area = rect; draw(); },
  commit: showSelection,
  pause: pauseForSelection
});
movablePanel($('ask'),$('handle'),$('dock'));

function showResult(item) {
  result = item;
  $('followUp').checked=true;
  $('response').hidden = false;
  $('return').textContent = '↗ '+stamp(item.area.t);
  $('asked').textContent = item.question;
  $('answer').replaceChildren();
  // Replay a cited moment without leaving the answer or making another call.
  for(const part of item.answer.split(/(\b(?:\d+:)?\d+:[0-5]\d(?:\.\d+)?\b)/)) {
    const t=part.split(':').reduce((n,x)=>n*60+Number(x),0);
    if(!part.includes(':') || !Number.isFinite(t) || t>v.duration) { $('answer').append(part); continue; }
    const link=document.createElement('button');
    link.textContent=part;
    link.type='button';
    link.className='citation';
    link.title='Jump to '+part;
    link.onclick=()=>{v.pause();seekTo(t);};
    $('answer').append(link);
  }
  $('saveStatus').textContent = '';
  $('bookmark').disabled = Boolean(item.id);
  $('bookmark').textContent = item.id ? 'Bookmarked' : 'Bookmark';
}
function revisit(item) {
  closeAsk();
  v.pause();
  seekTo(item.area.t);
  frozen = item.formation;
  updateSetup();
  showSelection(item.area);
  showResult(item);
  $('stage').scrollIntoView({block:'nearest'});
}
const bookmarks = bookmarkShelf({
  stamp, open:revisit,
  removed: id => {
    if (result?.id === id) showResult({...result,id:null});
  }
});
$('return').onclick = () => revisit(result);
$('bookmark').onclick = async () => {
  if (!result || result.id) return;
  const original = result;
  const item = {...result,id:crypto.randomUUID()};
  $('bookmark').disabled = true;
  try {
    await bookmarks.add(item);
    if (result === original) showResult(item);
  } catch {
    if (result !== original) return;
    $('bookmark').disabled = false;
    $('saveStatus').textContent = 'Bookmark could not be saved. Check browser storage.';
  }
};
$('ask').onsubmit = async e => {
  e.preventDefault();
  const question = $('question').value.trim();
  if (!question || !area || request || v.seeking || v.readyState < 2) return;
  v.pause();
  const selection = {...area,t:v.currentTime};
  const formation = frozen || formationAt(selection.t);
  draw();
  // Keep the frame and prompt together even if the user seeks while waiting.
  const draft = {match:fileKey,area:selection,formation,question,image:still(v,canvas)};
  const context={...scout.context(selection.t),board:board.context()};
  if (result && $('followUp').checked) context.previousQuestion={question:result.question,answer:result.answer.slice(0,3500),seconds:result.area.t};
  if (!frozen) {
    // Sparse recorded paths give the coach additional temporal context. Never
    // sample across a substitution or into an unrecorded stretch of movement.
    const movement=[];
    for (const offset of [-2,-1,-.5,.5,1,2]) {
      const t=selection.t+offset;
      if(t<0 || t>v.duration || scout.changesDuring(Math.min(selection.t,t),Math.max(selection.t,t))) continue;
      const points=rows.map(r=>{
        const i=nextKeyIndex(r.keys,t);
        const k=r.keys[i-1];
        if (!k?.p || t-k.t>.18) return null;
        return {x:+k.p.x.toFixed(3),y:+k.p.y.toFixed(3),estimated:!!k.p.estimated};
      });
      if (points.some(Boolean)) movement.push({seconds:t,points});
    }
    if(movement.length) context.estimatedMotionInMarkerOrder=movement;
  }
  const mode=$('coachMode').value;
  const active = request = new AbortController();
  const write = text => { if (request === active) $('answer').textContent = text; };
  result = null;
  $('response').hidden = true;
  $('saveStatus').textContent = '';
  $('submit').disabled = true;
  try {
    write('Preparing frames…');
    const answer = await analyze(url,selection,question,formation,active.signal,write,context,mode);
    if (request === active) {
      showResult({...draft,answer});
      if ($('question').value.trim() === question) $('question').value = '';
    }
  } catch (error) {
    write(error.message);
  } finally {
    if (request === active) request = null;
  }
};
async function prepareRally() {
  if (preparing) { resetTracker(); status('Tracking cancelled.'); return; }
  scout.cancelScan();
  if (!v.videoWidth || v.seeking) return status('Open a match and pause at the start of the rally.');
  v.pause();
  if (a===null || (b!==null && (v.currentTime<a-.01 || v.currentTime>b+.01))) {
    a=v.currentTime; b=null; loop=false;
  }
  if (b===null) {
    b=Math.min(a+8,v.duration,(scout.nextChange(a) ?? Infinity)-.01);
    if (b-a<.1) {b=null;return status('Choose an earlier frame to track.');}
    bounds();
  }
  if (Math.abs(a-v.currentTime)<.01 && !proposal && !rows.some(row=>position(row,a)) && setup()) {
    await warmup();
    if(!ready || v.seeking || Math.abs(a-v.currentTime)>.01) return;
    const token=epoch;
    while (busy && token===epoch) await new Promise(resolve=>setTimeout(resolve,30));
    if(token!==epoch) return;
    if(Math.abs(a-detectionTime)>.001) await samplePlayers(a,false);
    if(token!==epoch) return;
    if(!proposal) proposal=fitLineup(setup(),detections,scout.policy);
  }
  if (Math.abs(a-v.currentTime)<.01) acceptSetup();
  const start = a, end = b;
  if (scout.changesDuring(Math.min(start,v.currentTime),Math.max(end,v.currentTime))) return status('Track one lineup at a time. Seek to the marked start and check the interval.');
  const seeds = rows.map(row=>position(row,start));
  if (!seeds.some(Boolean)) {
    v.pause();
    seekTo(start);
    return status('Place rings at this starting frame, then choose Track rally again.');
  }
  v.pause();
  resetTracker();
  preparing = true;
  const generation = epoch;
  const decoder = document.createElement('video');
  decoder.muted = true;
  decoder.preload = 'auto';
  const check = () => {
    if (generation !== epoch) throw new Error('Cancelled');
  };
  let locked = false;
  try {
    $('prepare').textContent = 'Cancel tracking';
    await warmup();
    check();
    if (!ready) throw new Error('Player detector unavailable.');
    while (busy) {
      await new Promise(resolve=>setTimeout(resolve,30));
      check();
    }
    busy = locked = true;
    await eventOnce(decoder,'loadeddata',()=>{decoder.src=url});
    const paths = await trackInterval(rows,seeds,start,end,async time=>{
      check();
      $('prepare').textContent = 'Cancel · '+Math.round(100*(time-start)/(end-start))+'%';
      if (Math.abs(decoder.currentTime-time)>.00001) {
        await eventOnce(decoder,'seeked',()=>{decoder.currentTime=time});
      }
      check();
      const people = await detect(decoder);
      check();
      return people;
    },scout.policy);
    check();
    rows.forEach((row,i)=>row.keys = paths[i]);
    seekTo(start);
    const lost=rows.filter(row=>!row.keys[nextKeyIndex(row.keys,end)-1]?.p);
    const review=lost.length ? 'Check the final positions of '+lost.map(row=>row.label).join(', ')+'.' : 'Play or loop the clip to review movement.';
    status('Tracked '+stamp(start)+' – '+stamp(end)+'. '+review);
    save();
  } catch (error) {
    if (generation === epoch) status('Rally tracking stopped. '+error.message);
  } finally {
    decoder.removeAttribute('src');
    decoder.load();
    if (locked) busy = false;
    if (generation === epoch) resetTracker();
  }
}
$('prepare').onclick=prepareRally;

$('clearMarks').onclick=()=>{if(preparing)resetTracker();a=b=null;loop=false;bounds();};
function bounds(){$('clearMarks').hidden=a===null;$('loop').setAttribute('aria-pressed',loop);$('bounds').textContent=(a===null?'—':stamp(a))+' – '+(b===null?'—':stamp(b));$('loop').textContent=loop?'Loop on':'Loop off'}
$('start').onclick=()=>{if(!v.videoWidth)return;if(preparing)resetTracker();acceptSetup();a=v.currentTime;if(b<=a)b=null;loop=false;bounds()};
$('end').onclick=()=>{if(a===null||v.currentTime<=a)return status('Mark an earlier start first.');if(preparing)resetTracker();b=v.currentTime;bounds()};
$('loop').onclick=()=>{if(a===null||b===null)return status('Mark both rally boundaries first.');loop=!loop;if(loop)seekTo(a);bounds()};

async function togglePlayback(signal) {
  if (!v.videoWidth) return;
  if (!v.paused) { v.pause(); return; }
  scout.cancelScan();
  scout.finishCourt();
  if (preparing) resetTracker();
  ringDrag=null;
  if (!proposal && !suppressReuse && setup() && $('reuse').checked && !rows.some(r=>position(r,v.currentTime))) {
    const token=epoch;
    await warmup();
    while (busy && token===epoch) await new Promise(resolve=>setTimeout(resolve,25));
    if(token!==epoch) return;
    await samplePlayers(v.currentTime,false);
    if(token!==epoch) return;
    proposeSetup();
  }
  acceptSetup();
  suppressReuse = false;
  swapFirst = null;
  frozen = null;
  chosen = null;
  roster();
  const generation = epoch;
  if ($('follow').checked && rows.some(r=>position(r,v.currentTime))) {
    await warmup();
    if (generation !== epoch) return;
    await samplePlayers(v.currentTime,true);
  }
  signal?.throwIfAborted();
  if (generation === epoch) await v.play();
}
$('play').onclick=()=>togglePlayback().catch(e=>status(e.message));
v.onplay=()=>{$('play').textContent='Pause'};
v.onpause=()=>{
  $('play').textContent='Play';
  if(fileKey) {save();rememberTime();}
  proposeSetup();
};
v.onseeking=()=>{scout.finishCourt();suppressReuse=false;resetTracker()};
v.onseeked=()=>{scout.sync(v.currentTime,true);roster();draw()};
$('rate').onchange=()=>v.playbackRate=Number($('rate').value);$('lines').onchange=draw;
function tick(){
 if(v.videoWidth){const t=v.currentTime;
 if (!v.seeking) scout.sync(t);
 if (!ready && !busy && !preparing && !detectorAttempted && setup() && $('reuse').checked) warmup();
 if(loop&&!v.paused&&t>=b){v.currentTime=a}
 else if (!v.seeking && (refitting || (v.paused && ($('hints').checked || (setup() && $('reuse').checked))) || (!v.paused && $('follow').checked))) {
   samplePlayers(t,!v.paused && $('follow').checked);
 }
 $('seek').value=t;
 if (!$('jump').contains(document.activeElement)) $('time').value = stamp(t);
 if (area) {
   $('submit').disabled = Boolean(request) || v.seeking || v.readyState < 2;
   const caption = v.paused ? 'Selected area · '+stamp(t) : 'Ask at current frame';
   if ($('areaInfo').textContent !== caption) $('areaInfo').textContent = caption;
 }
 draw()}requestAnimationFrame(tick)}
v.onended=()=>{if(loop){v.currentTime=a;v.play().catch(e=>status(e.message))}};
roster();tick();

// The assistant sees the same decoded film, lineup history and local sketch as
// the person watching. Do not expose paths, arbitrary UI actions or API calls.
function studyState() {
  const time=v.currentTime;
  if (v.videoWidth && !v.seeking) { scout.sync(time); draw(); }
  return {
    name:fileKey ? $('title').textContent : null,time,duration:Number.isFinite(v.duration)?v.duration:null,
    playing:!v.paused,rate:v.playbackRate,seeking:v.seeking,
    loop:{start:a,end:b,enabled:loop},
    feedback:$('status').textContent,
    tracking:{active:preparing,progress:preparing?$('prepare').textContent:undefined,
      detector:$('tracking').textContent,proposal:Boolean(proposal)},
    coordinates:'Ring points are fractions of the video from top left. Slot is a marker row, zone is a service position. Estimated and suggested points are unconfirmed.',
    formation:fileKey ? (frozen || formationAt(time)).map((marker,i)=>({...marker,slot:i+1})):[],
    savedFrame:Boolean(frozen),
    match:fileKey?scout.context(time):null,board:board.context()
  };
}

async function operate(name,args,signal) {
  signal.throwIfAborted();
  if (name==='rally_status') return studyState();
  if (name==='list_matches') return {matches:await readLibrary(signal)};
  if (name==='capture_frames') {
    if (!v.videoWidth || !Number.isFinite(v.duration)) throw Error('Open a match first.');
    draw();
    return captureFrames(v,canvas,args,signal);
  }
  if (document.querySelector('dialog[open]') || scout.marking || ringDrag || request || $('read').disabled)
    throw Error('Finish the active edit or analysis in Rally Lens first.');
  if (preparing && !(name==='track_rally' && args.cancel)) throw Error('A rally is being tracked. Wait for it or use track_rally with cancel=true.');
  const {action,...options}=args;
  if (name==='board_action') {
    board.control(action,options);
    return studyState();
  }
  if (name==='open_match') {
    if (!$('ask').hidden) throw Error('Close the coach panel before switching recordings.');
    const match=(await readLibrary(signal)).find(item=>item.name===args.name);
    if (!match) throw Error('Choose an exact name returned by list_matches.');
    signal.throwIfAborted();
    await eventOnce(v,'loadeddata',()=>openLibraryMatch(match));
    if ($('title').textContent!==match.name) throw Error('The match changed. Check rally_status.');
    return studyState();
  }
  if (!v.videoWidth || !Number.isFinite(v.duration) || v.seeking || v.readyState<2)
    throw Error('Open a match and wait for a frame to load.');
  const original=fileKey;
  const seek=async time=>{
    await eventOnce(v,'seeked',()=>seekTo(time));
    signal.throwIfAborted();
    if (original!==fileKey || Math.abs(v.currentTime-time)>.05) throw Error('Playback changed. Check rally_status.');
  };
  if (name==='playback') {
    if (args.time>v.duration) throw Error('Choose a time inside the match.');
    const play=args.playing ?? !v.paused;
    if (!play || args.time!==undefined) v.pause();
    if (args.rate!==undefined) {
      $('rate').value=String(args.rate);
      v.playbackRate=args.rate;
    }
    if (args.time!==undefined) await seek(args.time);
    if (play && v.paused) {
      await togglePlayback(signal);
      if (v.paused) throw Error('Playback was interrupted. Check the player in Rally Lens.');
    }
  } else if (name==='set_loop') {
    if (args.end>v.duration) throw Error('Choose an interval within the recording.');
    a=args.start ?? null;
    b=args.end ?? null;
    loop=args.enabled ?? true;
    bounds();
    if (a!==null) { v.pause(); await seek(a); }
  } else {
    if (!v.paused) throw Error('Pause at the frame to edit first.');
    if (frozen || (['match_action','setup_match'].includes(name) && !$('ask').hidden))
      throw Error('Close the saved frame or coach panel before editing.');
    if (name==='setup_match') {
      await scout.startMatch(args);
      return studyState();
    }
    if (name==='match_action') {
      const event=await scout.control(action,options,signal);
      return {...studyState(),event};
    }
    if (name==='save_note') {
      draw();
      const t=v.currentTime,id=crypto.randomUUID();
      await bookmarks.add({id,match:fileKey,area:{x:0,y:0,width:1,height:1,t},
        formation:formationAt(t),question:args.title,answer:args.note,image:still(v,canvas)});
      return {id,title:args.title,time:t};
    }
    if (name==='place_ring') {
      const i=args.slot-1;
      if (formationAt(v.currentTime)[i].label!==args.label) throw Error('The marker label changed. Check rally_status before editing.');
      acceptSetup();
      chosen=swapFirst=null;
      place(i,{x:args.x,y:args.y});
      roster();
    } else if (name==='track_rally') {
      if (args.cancel) {
        if (preparing) {resetTracker();status('Tracking cancelled.');}
      } else {
        const start=a ?? v.currentTime;
        if (Math.abs(start-v.currentTime)>.01) throw Error('Seek to the marked start or set new marks first.');
        if (b!==null && b-start>30) throw Error('Mark a rally of at most 30 seconds.');
        if (!formationAt(start).some(marker=>marker.point)) throw Error('Place rings or wait for a proposed formation at the start first.');
        // With seeds at the playhead, preparation starts synchronously. Work
        // continues in the normal cancellable local tracker, beyond this call.
        prepareRally().catch(error=>status(error.message));
        if (!preparing) throw Error($('status').textContent || 'Tracking could not start.');
      }
    } else throw Error('Unknown Rally Lens action.');
  }
  return studyState();
}
attachControls(operate,status);
