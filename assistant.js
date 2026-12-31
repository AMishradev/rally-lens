import {validateControl} from './controls.js';
import {eventOnce,jpeg} from './analysis.js';
import {still} from './bookmarks.js';

async function post(endpoint,body,signal) {
  const response=await fetch('/api/bridge/'+endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body),signal,cache:'no-store'
  });
  if (!response.ok) {
    const text=await response.text();
    let message;
    try { message=JSON.parse(text).error; } catch {}
    throw Error(message || text || 'MCP connection failed.');
  }
  return response;
}

// Keep command execution ordered while reading cancellations immediately.
// No reconnect on failure, navigation or reload. Consent lasts for one stream.
export function attachControls(run,status) {
  const toggle=document.getElementById('mcpToggle');
  const dialog=document.getElementById('mcpDialog');
  let active;
  function disconnect(message) {
    active?.abort();
    active=null;
    toggle.textContent='Connect MCP';
    toggle.setAttribute('aria-pressed','false');
    toggle.title='Let a connected assistant operate this tab';
    status(message);
  }
  async function connect() {
    const session=active=new AbortController();
    const {signal}=session;
    toggle.textContent='Cancel MCP';
    const pending=new Map();
    let token,tail=Promise.resolve();
    const fail=error=>{
      if (active===session) disconnect('MCP disconnected. '+error.message);
    };
    async function command({id,name,args},controller) {
      const job=AbortSignal.any([signal,controller.signal]);
      if (job.aborted) return;
      const reply={id,token};
      try { reply.result=await run(name,validateControl(name,args),job); }
      catch (error) { reply.error=error.message || 'Command failed.'; }
      try {
        if (!job.aborted) await post('result',reply,job);
      } catch (error) {
        if (!job.aborted) throw error;
      } finally { pending.delete(id); }
    }
    function receive(message) {
      if (message.connected) {
        token=message.token;
        toggle.textContent='Disconnect MCP';
        toggle.setAttribute('aria-pressed','true');
        toggle.title='This tab is available to local MCP clients. Click to end access.';
        status('MCP enabled for this tab. Choose Disconnect MCP to end access.');
      } else if (message.cancel) {
        pending.get(message.cancel)?.abort();
        pending.delete(message.cancel);
      } else if (token && message.id) {
        const controller=new AbortController();
        pending.set(message.id,controller);
        tail=tail.then(()=>command(message,controller)).catch(fail);
      }
    }
    try {
      const stream=await post('connect',{},signal);
      const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer='';
      while (!signal.aborted) {
        const {value,done}=await reader.read();
        if (done) throw Error('The app server closed the connection.');
        signal.throwIfAborted();
        const lines=(buffer+value).split('\n');
        buffer=lines.pop();
        for (const line of lines) if (line) receive(JSON.parse(line));
      }
    } catch (error) { fail(error); }
  }
  toggle.onclick=()=>{
    if (active) return disconnect('MCP disconnected.');
    dialog.returnValue='';
    dialog.showModal();
  };
  dialog.onclose=()=>{ if (!active && dialog.returnValue==='allow') connect(); };
  window.addEventListener('pagehide',()=>{ if (active) disconnect('MCP disconnected.'); });
}

// Decode independently so frame requests never change the visible playhead.
export async function captureFrames(video,overlay,options,signal) {
  const {time=video.currentTime,offsets=[0],crop,annotated=false}=options;
  if (time>video.duration) throw Error('Choose a time inside the match.');
  if (annotated) {
    if (!video.paused || video.seeking || video.readyState<2) throw Error('Pause on a decoded frame first.');
    return {times:[time],annotated,images:[{type:'image',mimeType:'image/jpeg',data:still(video,overlay).split(',')[1]}]};
  }
  const source=video.currentSrc;
  const decoder=document.createElement('video');
  decoder.muted=true;
  decoder.preload='auto';
  const images=[],times=[];
  function check() {
    signal.throwIfAborted();
    if (video.currentSrc!==source) throw Error('The match changed. Request frames again.');
  }
  const release=()=>{decoder.removeAttribute('src');decoder.load();};
  signal.addEventListener('abort',release,{once:true});
  try {
    await eventOnce(decoder,'loadeddata',()=>{decoder.src=source;});
    const {videoWidth:w,videoHeight:h}=decoder;
    for (const offset of offsets) {
      check();
      const target=Math.max(0,Math.min(decoder.duration-.001,time+offset));
      if (Math.abs(decoder.currentTime-target)>.00001) await eventOnce(decoder,'seeked',()=>{decoder.currentTime=target;});
      check();
      const {x=0,y=0,width=1,height=1}=crop || {};
      images.push(jpeg(decoder,x*w,y*h,width*w,height*h,960));
      times.push(decoder.currentTime);
    }
    return {times,crop,annotated,images};
  } finally {
    signal.removeEventListener('abort',release);
    release();
  }
}
