import {analyze} from './analysis.js';
import {sample,follow} from './tracker.js';
const $=id=>document.getElementById(id), v=$('video'), canvas=$('ink'),ctx=canvas.getContext('2d');
const rows=Array.from({length:6},(_,i)=>({label:String(i+1),pass:i>=3,keys:[]}));
let chosen=null,url='',fileKey='',point=null,request=null,a=null,b=null,loop=false,previous=null,last=-1;
const status=s=>$('status').textContent=s;
function save(){try{localStorage.setItem(fileKey,JSON.stringify(rows))}catch{status('Browser storage unavailable.')}}
function roster(){
  $('roster').replaceChildren();
  rows.forEach((r,i)=>{
    const row=document.createElement('div');row.className='row';
    const btn=document.createElement('button');btn.textContent=r.keys.length?'◎':'＋';btn.title=btn.ariaLabel='Place player '+(i+1);btn.classList.toggle('active',chosen===i);
    btn.onclick=()=>{if(!v.videoWidth)return status('Open a video first.');v.pause();closeAsk();chosen=i;roster();status('Click between this player’s shoes.')};
    const name=document.createElement('input');name.type='text';name.value=r.label;name.maxLength=24;name.ariaLabel='Player name or jersey '+(i+1);name.oninput=()=>{r.label=name.value;save();draw()};
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=r.pass;check.onchange=()=>{r.pass=check.checked;save();draw()};label.append(check,' Passer');row.append(btn,name,label);$('roster').append(row);
  });
}
function position(r,t){
  let best=null;for(let i=r.keys.length-1;i>=0;i--){if(r.keys[i].t<=t+.002){best=r.keys[i];break}}
  return best?.p;
}
function record(r,t,p){
  const i=r.keys.findIndex(k=>k.t>=t-.001);
  if(i===-1)r.keys.push({t,p});else if(Math.abs(r.keys[i].t-t)<.002)r.keys[i]={t,p};else r.keys.splice(i,0,{t,p});
}
function draw(){
  const w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);const pts=rows.map(r=>position(r,v.currentTime));
  ctx.strokeStyle='#5affea';ctx.lineWidth=2;
  if($('lines').checked){ctx.beginPath();ctx.setLineDash([7,6]);let started=false;
    pts.forEach((p,i)=>{if(p&&rows[i].pass){if(started)ctx.lineTo(p.x*w,p.y*h);else ctx.moveTo(p.x*w,p.y*h);started=true}});ctx.stroke();ctx.setLineDash([])}
  pts.forEach((p,i)=>{if(!p)return;ctx.beginPath();ctx.ellipse(p.x*w,p.y*h,Math.max(12,w*.022),Math.max(4,h*.011),0,0,Math.PI*2);ctx.stroke();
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
  rows.forEach((r,i)=>Object.assign(r,saved?.[i]||{label:String(i+1),pass:i>=3,keys:[]}));
  previous=null;last=-1;chosen=null;a=b=null;loop=false;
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
canvas.onclick=e=>{if(chosen===null)return;const r=rows[chosen];r.keys=r.keys.filter(k=>k.t<v.currentTime-.002);record(r,v.currentTime,locationOf(e));save();chosen=null;previous=null;roster();draw();status('Marker placed. Use the next + to add another player.')};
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
$('play').onclick=()=>{if(!v.videoWidth)return;if(v.paused){closeAsk();chosen=null;roster();v.play().catch(e=>status(e.message))}else v.pause()};
v.onplay=()=>{$('play').textContent='Pause'};v.onpause=()=>{$('play').textContent='Play';if(fileKey)save()};
v.onseeking=()=>{previous=null;last=-1};v.onseeked=draw;
$('rate').onchange=()=>v.playbackRate=Number($('rate').value);$('lines').onchange=draw;
function tick(){
 if(v.videoWidth){const t=v.currentTime;
 if(loop&&!v.paused&&t>=b){v.currentTime=a}
 else if(!v.seeking&&!v.paused&&$('follow').checked&&Math.abs(t-last)>=.08&&rows.some(r=>position(r,t))){
 const next=sample(v);
 if(previous&&t>last&&t-last<.4)rows.forEach(r=>{if(r.keys.length&&r.keys.at(-1).t<=last+.01){const p=position(r,last);if(p)record(r,t,follow(p,previous,next))}});
 previous=next;last=t;
 }else if(!$('follow').checked){previous=null}
 $('seek').value=t;$('time').textContent=stamp(t);draw()}requestAnimationFrame(tick)}
v.onended=()=>{if(loop){v.currentTime=a;v.play().catch(e=>status(e.message))}};
roster();tick();
