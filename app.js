import {analyze} from './analysis.js';
import {createFormation} from './tracker.js';
import {detect, prepareDetector} from './detection.js';
const $=id=>document.getElementById(id), v=$('video'), canvas=$('ink'),ctx=canvas.getContext('2d');
const rows=Array.from({length:6},(_,i)=>({label:String(i+1),pass:i>=3,keys:[]}));
let chosen=null,url='',fileKey='',point=null,request=null,a=null,b=null,loop=false;
const status=s=>$('status').textContent=s;
function save(){if(!fileKey)return;try{localStorage.setItem(fileKey,JSON.stringify(rows))}catch{status('Browser storage unavailable.')}}
function roster(){
  $('roster').replaceChildren();
  rows.forEach((r,i)=>{
    const row=document.createElement('div');row.className='row';
    const btn=document.createElement('button');btn.textContent=position(r,v.currentTime)?'◎':'＋';btn.title=btn.ariaLabel='Place player '+(i+1);btn.classList.toggle('active',chosen===i);
    btn.onclick=()=>{if(!v.videoWidth)return status('Open a video first.');v.pause();closeAsk();chosen=i;roster();status('Click between this player’s shoes.')};
    const name=document.createElement('input');name.type='text';name.value=r.label;name.maxLength=24;name.ariaLabel='Player name or jersey '+(i+1);name.oninput=()=>{r.label=name.value;save();draw()};
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=r.pass;check.onchange=()=>{r.pass=check.checked;save();draw()};label.append(check,' Passer');row.append(btn,name,label);$('roster').append(row);
  });
}
function position(row, time) {
  const keys = row.keys;
  let left = 0, right = keys.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (keys[mid].t <= time + .002) left = mid + 1;
    else right = mid;
  }
  const current = keys[left-1], next = keys[left];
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
      x:current.p.x + f*(next.p.x-current.p.x),
      y:current.p.y + f*(next.p.y-current.p.y),
      estimated:current.p.estimated
    };
  }
  if (ready && $('follow').checked && time-current.t > .55) return null;
  return current.p;
}

let formation, lastSample = -1, busy = false, epoch = 0, ready = false;
const tracking = text => $('tracking').textContent = text;

function resetTracker() {
  epoch++;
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

async function samplePlayers(time) {
  if (busy || !ready || time-lastSample < .075 || v.readyState < 2) return;
  // During a replay, wait until at least one visible ring needs a new sample.
  if (!formation) {
    const points = rows.map(r => position(r,time));
    if (!points.some(Boolean)) return;
    if (rows.every((r,i) => !points[i] || r.keys.at(-1).t > time+.002)) return;
    formation = createFormation(points,time);
  }
  const generation = epoch;
  lastSample = time;
  busy = true;
  try {
    const people = await detect(v);
    if (generation !== epoch) return;
    const points = formation(people,time);
    const missing = [];
    rows.forEach((row,i) => {
      const key = row.keys.at(-1);
      if (!key || (!key.auto && !key.p) || key.t > time+.002) return;
      const p = points[i];
      if (!p) missing.push(row.label);
      if (key.t < time-.002 && (p || key.p)) {
        row.keys.push({t:time,p,auto:true});
      }
    });
    if (points.every(p => !p) && rows.every(row => {
      const key = row.keys.at(-1);
      return !key || (!key.p && time-key.t > 1);
    })) formation = null;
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
  const row = rows[index];
  row.keys = row.keys.filter(k => k.t < v.currentTime-.002);
  row.keys.push({t:v.currentTime,p});
  resetTracker();
  save();
  if ($('follow').checked) warmup();
}

function draw(){
  const w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);const pts=rows.map(r=>position(r,v.currentTime));
  ctx.strokeStyle='#5affea';ctx.lineWidth=2;
  if ($('lines').checked) {
    ctx.beginPath();
    ctx.setLineDash([7,6]);
    let linked = false;
    for (let i=0; i<rows.length; i++) {
      if (!rows[i].pass) continue;
      const p = pts[i];
      if (!p) { linked = false; continue; }
      if (linked) ctx.lineTo(p.x*w,p.y*h);
      else ctx.moveTo(p.x*w,p.y*h);
      linked = true;
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  pts.forEach((p,i)=>{if(!p)return;ctx.strokeStyle=p.estimated?'#ffbc4a':'#5affea';ctx.beginPath();ctx.ellipse(p.x*w,p.y*h,Math.max(12,w*.022),Math.max(4,h*.011),0,0,Math.PI*2);ctx.stroke();
    ctx.font='bold 13px system-ui';ctx.textAlign='center';ctx.strokeStyle='#112020';ctx.lineWidth=3;ctx.strokeText(rows[i].label,p.x*w,p.y*h-9);ctx.fillStyle='white';ctx.fillText(rows[i].label,p.x*w,p.y*h-9);ctx.strokeStyle='#5affea';ctx.lineWidth=2});
  if(point){ctx.strokeStyle='#ffbc4a';ctx.setLineDash([8,4]);ctx.strokeRect((point.x-.05)*w,(point.y-.055)*h,.1*w,.11*h);ctx.setLineDash([])}
}
function fit(){if(!v.videoWidth)return;const s=$('stage'),scale=Math.min(s.clientWidth/v.videoWidth,s.clientHeight/v.videoHeight);
 const w=Math.round(v.videoWidth*scale),h=Math.round(v.videoHeight*scale);$('frame').style.cssText='width:'+w+'px;height:'+h+'px';canvas.width=w;canvas.height=h;draw()}
new ResizeObserver(fit).observe($('stage'));
function closeAsk(){request?.abort();request=null;point=null;$('ask').hidden=true;$('submit').disabled=false;draw()}
$('close').onclick=closeAsk;
function openMatch(source, name, key) {
  closeAsk();
  v.pause();
  if (fileKey) save();
  if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  url = source;
  fileKey = key;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(fileKey)); } catch {}
  rows.forEach((row,i) => {
    Object.assign(row,saved?.[i] || {label:String(i+1),pass:i>=3,keys:[]});
  });
  resetTracker();chosen=null;a=b=null;loop=false;
  if ($('follow').checked && rows.some(r=>r.keys.length)) warmup();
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
v.onloadedmetadata=()=>{$('empty').hidden=true;$('seek').max=v.duration;fit()};
v.onerror=()=>status('This video could not be decoded. Try an H.264 MP4 or WebM.');
function locationOf(e){const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height}}
canvas.onclick = e => {
  if (chosen === null) return;
  place(chosen,locationOf(e));
  chosen = null;
  roster();
  draw();
  status('Marker placed. Use the next + to add another player.');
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
canvas.ondblclick=e=>{if(!v.videoWidth)return;closeAsk();v.pause();chosen=null;roster();point={...locationOf(e),t:v.currentTime};$('question').value='';$('answer').textContent='';$('ask').hidden=false;$('question').focus();draw()};
$('ask').onsubmit=async e=>{e.preventDefault();if(!point||request)return;const active=request=new AbortController();$('submit').disabled=true;
 const write=s=>{if(request===active)$('answer').textContent=s};
 try{write('Preparing frames…');write(await analyze(url,point,$('question').value,rows.map(r=>({label:r.label,point:position(r,point.t),passer:r.pass})),active.signal,write))}
 catch(err){write(err.message)}finally{if(request===active){request=null;$('submit').disabled=false}}};
const stamp=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
function bounds(){$('bounds').textContent=(a===null?'—':stamp(a))+' – '+(b===null?'—':stamp(b));$('loop').textContent=loop?'Loop on':'Loop off'}
$('start').onclick=()=>{if(!v.videoWidth)return;a=v.currentTime;if(b<=a)b=null;loop=false;bounds()};
$('end').onclick=()=>{if(a===null||v.currentTime<=a)return status('Mark an earlier start first.');b=v.currentTime;bounds()};
$('loop').onclick=()=>{if(a===null||b===null)return status('Mark both rally boundaries first.');loop=!loop;if(loop)v.currentTime=a;bounds()};
$('seek').oninput=()=>{if(v.videoWidth){closeAsk();v.currentTime=Number($('seek').value)}};
$('play').onclick = async () => {
  if (!v.videoWidth) return;
  if (!v.paused) { v.pause(); return; }
  closeAsk();
  chosen = null;
  roster();
  const generation = epoch;
  if ($('follow').checked && rows.some(r=>position(r,v.currentTime))) {
    await warmup();
    if (generation !== epoch) return;
    await samplePlayers(v.currentTime);
  }
  if (generation === epoch) v.play().catch(e=>status(e.message));
};
v.onplay=()=>{$('play').textContent='Pause'};v.onpause=()=>{$('play').textContent='Play';if(fileKey)save()};
v.onseeking=resetTracker;v.onseeked=draw;
$('rate').onchange=()=>v.playbackRate=Number($('rate').value);$('lines').onchange=draw;
function tick(){
 if(v.videoWidth){const t=v.currentTime;
 if(loop&&!v.paused&&t>=b){v.currentTime=a}
 else if (!v.seeking && !v.paused && $('follow').checked) samplePlayers(t);
 $('seek').value=t;$('time').textContent=stamp(t);draw()}requestAnimationFrame(tick)}
v.onended=()=>{if(loop){v.currentTime=a;v.play().catch(e=>status(e.message))}};
roster();tick();
