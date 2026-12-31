import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {z} from 'zod';

export function eventOnce(el, name, action) {
  return new Promise((resolve,reject)=>{
    const clean=()=>{clearTimeout(timer);el.removeEventListener(name,ok);el.removeEventListener('error',fail)};
    const ok=()=>{clean();resolve()}; const fail=()=>{clean();reject(Error('Could not decode the requested frame.'))};
    const timer=setTimeout(fail,12000);el.addEventListener(name,ok);el.addEventListener('error',fail);action();
  });
}
export function jpeg(video,x,y,w,h,maxWidth){
  const c=document.createElement('canvas');
  const scale = Math.min(1,maxWidth/Math.max(w,h));
  c.width = Math.max(1,Math.round(w*scale));
  c.height = Math.max(1,Math.round(h*scale));
  c.getContext('2d').drawImage(video,x,y,w,h,0,0,c.width,c.height);
  return {type:'image',mimeType:'image/jpeg',data:c.toDataURL('image/jpeg',0.85).split(',')[1]};
}
export async function analyze(url,selection,question,formation,signal,progress,match=null,mode='quick'){
  const video=document.createElement('video');video.muted=true;video.preload='auto';
  const server=new McpServer({name:'rally-frames',version:'1.0'});
  const client=new Client({name:'rally-lens',version:'1.0'});
  const cache=new Map();
  // Tool scope is limited to the active pause and file.
  server.registerTool('nearby_frames',{description:'Inspect up to four offsets from the pause, from −6 to +6 seconds. Use additional offsets when the first three supplied views are insufficient. Each yields a wide frame and a close-up of the selected area.',inputSchema:{offsets:z.array(z.number().min(-6).max(6)).min(1).max(4)}},async({offsets})=>{
    const content=[];
    for(const offset of offsets){
      signal.throwIfAborted();
      const t=Math.max(0,Math.min(video.duration-.001,selection.t+offset));
      if(!cache.has(t)){
        if(Math.abs(video.currentTime-t)>.00001)await eventOnce(video,'seeked',()=>{video.currentTime=t});
        const w=video.videoWidth, h=video.videoHeight;
        const x=selection.x*w, y=selection.y*h;
        const cw=selection.width*w, ch=selection.height*h;
        cache.set(t,[{type:'text',text:t.toFixed(2)+' seconds: wide view, then selected area.'},jpeg(video,0,0,w,h,960),jpeg(video,x,y,cw,ch,512)]);
      }
      content.push(...cache.get(t));
    }
    return {content};
  });
  if (match?.previous?.length) {
    server.registerTool('previous_receives',{
      description:'Compare up to three earlier logged serve receives for this same team and rotation. Each is a timestamp and full court image.',
      inputSchema:{}
    },async()=>{
      const content=[];
      for (const previous of match.previous) {
        signal.throwIfAborted();
        if (Math.abs(video.currentTime-previous.t)>.00001) await eventOnce(video,'seeked',()=>{video.currentTime=previous.t});
        content.push({type:'text',text:previous.t.toFixed(2)+' seconds, prior receive, full court'},
          jpeg(video,0,0,video.videoWidth,video.videoHeight,960));
      }
      return {content};
    });
  }
  try {
    await eventOnce(video,'loadeddata',()=>{video.src=url});
    const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);await client.connect(a);
    const tools=(await client.listTools()).tools.map(t=>({type:'function',name:t.name,description:t.description,parameters:t.inputSchema,strict:false}));
    const parts=content=>content.map(c=>c.type==='image'?
      {type:'input_image',detail:'high',image_url:'data:image/jpeg;base64,'+c.data}:
      {type:'input_text',text:c.text});
    // Give the coach immediate evidence. Calling the local frame tool here
    // saves a billable model round trip just to request the obvious frames.
    progress('Sampling before, at and after the pause…');
    const initial=await client.callTool({name:'nearby_frames',arguments:{offsets:[-.8,0,1.2]}});
    signal.throwIfAborted();
    if (initial.isError) throw Error('Could not capture nearby frames. Try another time.');
    const text=JSON.stringify({question,pausedSeconds:selection.t,selectedArea:{x:selection.x,y:selection.y,width:selection.width,height:selection.height},nearSideMarkers:formation,match,coordinates:'normalized rectangle from top left. Markers use user labels. Suggested identities use appearance and position. Jersey readings may be incorrect. Match rotation and substitutions are user-entered. Court metres run from left to right and from net toward camera. Treat suggested identities and estimated positions as uncertain.'});
    const input=[{role:'user',content:[{type:'input_text',text},...parts(initial.content)]}];
    for(let turn=0;turn<3;turn++){
      progress(turn?'Comparing additional frames…':'Reviewing the play with '+(mode==='quick'?'Quick':'Deep')+' analysis…');
      const res=await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input,tools,mode,finish:turn===2}),signal});
      if(!res.ok)throw Error(await res.text());
      const output=await res.json(), calls=output.filter(o=>o.type==='function_call');
      if(!calls.length){
        const result=output.filter(o=>o.type==='message' && o.phase!=='commentary').flatMap(o=>o.content||[]).map(c=>c.text||c.refusal||'').join('\n').trim();
        if(!result)throw Error('No answer returned. Try a narrower question.');return result;
      }
      input.push(...output);
      for(const call of calls){
        const result=await client.callTool({name:call.name,arguments:JSON.parse(call.arguments)});
        input.push({type:'function_call_output',call_id:call.call_id,output:parts(result.content)});
      }
    }
    throw Error('Frame request limit reached. Try a narrower question.');
  }finally{video.removeAttribute('src');video.load();await client.close();await server.close()}
}

// Only the explicit Read jerseys action sends these crops. No roster hints are
// included, so a model can't fill a missing number by eliminating teammates.
export async function readJerseys(video,people,signal) {
  const content=[];
  people.forEach(({rect,x,y},index)=>{
    // The worker uses a 416-pixel letterbox. Convert to native video pixels.
    const scale=Math.max(video.videoWidth,video.videoHeight)/416;
    const width=rect.width*scale, height=rect.height*scale;
    const left=Math.max(0,x*video.videoWidth-width*.45);
    const top=Math.max(0,y*video.videoHeight-height*.91);
    const crop=jpeg(video,left,top,Math.min(video.videoWidth-left,width*.9),
      Math.min(video.videoHeight-top,height*.54),512);
    content.push({type:'input_text',text:'Crop '+index},
      {type:'input_image',detail:'high',image_url:'data:image/jpeg;base64,'+crop.data});
  });
  const response=await fetch('/api/analyze',{method:'POST',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({kind:'jerseys',input:[{role:'user',content}]})});
  if (!response.ok) throw Error(await response.text());
  const output=await response.json();
  const text=output.filter(o=>o.type==='message').flatMap(o=>o.content||[]).find(c=>c.type==='output_text')?.text;
  if (!text) throw Error('No readable jersey response.');
  return JSON.parse(text).readings;
}
