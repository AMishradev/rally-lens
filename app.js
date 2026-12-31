import {createScout} from './scout.js';
import {selectRegion, movablePanel, outline} from './selection.js';
import {bookmarkShelf, still} from './bookmarks.js';
import {trackInterval} from './rally.js';
import {analyze,eventOnce} from './analysis.js';
import {createFormation,suggestions,fitLineup} from './tracker.js';
import {detect, prepareDetector} from './detection.js';
const $=id=>document.getElementById(id), v=$('video'), canvas=$('ink'),ctx=canvas.getContext('2d');
const rows=Array.from({length:6},(_,i)=>({label:String(i+1),pass:i>=3,keys:[]}));
let layout = null, proposal = null, refitting = false, swapFirst = null, suppressReuse = false;
let pathKey='';
let chosen=null,url='',fileKey='',area=null,request=null,result=null,frozen=null,a=null,b=null,loop=false;
const status=s=>$('status').textContent=s;
function save(){if(!pathKey)return;try{localStorage.setItem(pathKey,JSON.stringify(rows))}catch{status('Browser storage unavailable.')}}
// A different rotation or substitute must not inherit the previous lineup's
// recorded paths. Revisiting the same event restores its original markers.
function switchPaths(state) {
  const next=state ? fileKey+':paths:'+state.period : fileKey;
  if (pathKey===next) return;
  save();
  pathKey=next;
  let saved;
  try { saved=JSON.parse(localStorage.getItem(pathKey)); } catch {}
  rows.forEach((row,i)=>{
    Object.assign(row,saved?.[i] || {label:String(i+1),pass:i>=3,keys:[]});
    if (state) {
      row.label=state.players[i].label;
      row.pass=state.players[i].pass;
    }
  });
}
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
    scout.state ? 'Check jersey labels after each rotation. Click a row to correct its ring.' :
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
    btn.onclick=()=>{if(!v.videoWidth)return status('Open a video first.');v.pause();closeAsk();swapFirst=null;chosen=i;roster();status('Click between this player’s shoes.')};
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

async function warmup() {
  if (ready) return;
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
      return key && !next?.auto && (key.auto || key.p) && time-key.t <= 1.5;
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
  const reuse = setup() && $('reuse').checked && v.paused && !suppressReuse;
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

function draw(){
  const w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);const markers = frozen || formationAt(v.currentTime);
  scout.drawCourt(ctx,w,h);
  const pts = markers.map(marker=>marker.point);
  ctx.save();
  ctx.shadowColor = '#061822';
  ctx.shadowBlur = 3;
  ctx.lineWidth = 2.5;
  if (!frozen && $('hints').checked && Math.abs(v.currentTime-detectionTime) < .4) {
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
  pts.forEach((p,i)=>{if(!p)return;ctx.strokeStyle=swapFirst===i?'#ff6d91':p.estimated?'#ffbc4a':p.read?'#99e8ff':proposal || p.suggested?'#bdabff':'#5affea';ctx.beginPath();ctx.ellipse(p.x*w,p.y*h,Math.max(12,w*.022),Math.max(4,h*.011),0,0,Math.PI*2);ctx.stroke();
    ctx.font='bold 13px system-ui';ctx.textAlign='center';ctx.strokeStyle='#112020';ctx.lineWidth=3;ctx.strokeText(markers[i].label,p.x*w,p.y*h-9);ctx.fillStyle='white';ctx.fillText(markers[i].label,p.x*w,p.y*h-9);ctx.strokeStyle='#5affea';ctx.lineWidth=2});
  ctx.restore();
  if (area && v.paused) outline(ctx,area,true);
}
function fit(){if(!v.videoWidth)return;const s=$('stage'),scale=Math.min(s.clientWidth/v.videoWidth,s.clientHeight/v.videoHeight);
 const w=Math.round(v.videoWidth*scale),h=Math.round(v.videoHeight*scale);$('frame').style.cssText='width:'+w+'px;height:'+h+'px';canvas.width=w;canvas.height=h;draw()}
new ResizeObserver(fit).observe($('stage'));
function openMatch(source, name, key) {
  closeAsk();
  v.pause();
  if (fileKey) save();
  if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  url = source;
  fileKey = key;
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
  scout.load(key);
  resetTracker();chosen=null;a=b=null;loop=false;
  if ($('hints').checked || (setup() && $('reuse').checked) || ($('follow').checked && rows.some(r=>r.keys.length))) warmup();
  bounds();roster();v.src=url;$('title').textContent=name;status('Place or adjust your near-side players.');
}
$('file').onchange = () => {
  const f = $('file').files[0];
  if (f) openMatch(URL.createObjectURL(f), f.name, 'rally-v1:'+JSON.stringify([f.name,f.size,f.lastModified]));
  $('file').value = '';
};
async function loadLibrary() {
  const choices = $('choices');
  choices.textContent = 'Loading recordings…';
  $('refresh').disabled = true;
  try {
    const response = await fetch('/api/matches', {cache:'no-store'});
    if (!response.ok) throw Error();
    const matches = await response.json();
    choices.textContent = matches.length ? '' : 'Copy a match into the video folder with scp, then refresh here.';
    for (const match of matches) {
      const button = document.createElement('button');
      button.textContent = match.name;
      button.onclick = () => {
        $('matches').close();
        const key = 'rally-library:'+JSON.stringify([match.name,match.size,match.modified]);
        openMatch('/api/video?'+new URLSearchParams({name:match.name}), match.name, key);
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
$('dismiss').onclick = () => $('matches').close();
$('refresh').onclick = loadLibrary;
v.onloadedmetadata=()=>{$('empty').hidden=true;$('seek').max=v.duration;$('duration').textContent='/ '+stamp(v.duration);fit()};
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
selectRegion(canvas,{
  enabled: () => v.videoWidth && !scout.marking && chosen === null && swapFirst === null,
  get: () => area,
  preview: rect => { area = rect; draw(); },
  commit: showSelection,
  pause: pauseForSelection
});
movablePanel($('ask'),$('handle'),$('dock'));

function showResult(item) {
  result = item;
  $('response').hidden = false;
  $('return').textContent = '↗ '+stamp(item.area.t);
  $('asked').textContent = item.question;
  $('answer').textContent = item.answer;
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
  const active = request = new AbortController();
  const write = text => { if (request === active) $('answer').textContent = text; };
  result = null;
  $('response').hidden = true;
  $('saveStatus').textContent = '';
  $('submit').disabled = true;
  try {
    write('Preparing frames…');
    const answer = await analyze(url,selection,question,formation,active.signal,write,scout.context(selection.t));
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
$('prepare').onclick = async () => {
  if (preparing) { resetTracker(); status('Tracking cancelled.'); return; }
  scout.cancelScan();
  if (a === null || b === null) return status('Mark the start and end of a rally first.');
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
    status('Rally tracked. Play or scrub to check the rings.');
    save();
  } catch (error) {
    if (generation === epoch) status('Rally tracking stopped. '+error.message);
  } finally {
    decoder.removeAttribute('src');
    decoder.load();
    if (locked) busy = false;
    if (generation === epoch) resetTracker();
  }
};

function bounds(){$('loop').setAttribute('aria-pressed',loop);$('bounds').textContent=(a===null?'—':stamp(a))+' – '+(b===null?'—':stamp(b));$('loop').textContent=loop?'Loop on':'Loop off'}
$('start').onclick=()=>{if(!v.videoWidth)return;if(preparing)resetTracker();acceptSetup();a=v.currentTime;if(b<=a)b=null;loop=false;bounds()};
$('end').onclick=()=>{if(a===null||v.currentTime<=a)return status('Mark an earlier start first.');if(preparing)resetTracker();b=v.currentTime;bounds()};
$('loop').onclick=()=>{if(a===null||b===null)return status('Mark both rally boundaries first.');loop=!loop;if(loop)seekTo(a);bounds()};

$('play').onclick = async () => {
  if (!v.videoWidth) return;
  if (!v.paused) { v.pause(); return; }
  scout.cancelScan();
  scout.finishCourt();
  if (preparing) resetTracker();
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
  if (generation === epoch) v.play().catch(e=>status(e.message));
};
v.onplay=()=>{$('play').textContent='Pause'};v.onpause=()=>{$('play').textContent='Play';if(fileKey)save();proposeSetup()};
v.onseeking=()=>{scout.finishCourt();suppressReuse=false;resetTracker()};
v.onseeked=()=>{scout.sync(v.currentTime,true);roster();draw()};
$('rate').onchange=()=>v.playbackRate=Number($('rate').value);$('lines').onchange=draw;
function tick(){
 if(v.videoWidth){const t=v.currentTime;
 if (!v.seeking) scout.sync(t);
 if(loop&&!v.paused&&t>=b){v.currentTime=a}
 else if (!v.seeking && (refitting || $('hints').checked || (v.paused && setup() && $('reuse').checked) || (!v.paused && $('follow').checked))) {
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
