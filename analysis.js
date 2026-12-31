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
function jpeg(video,x,y,w,h,maxWidth){
  const c=document.createElement('canvas');
  const scale = Math.min(1,maxWidth/Math.max(w,h));
  c.width = Math.max(1,Math.round(w*scale));
  c.height = Math.max(1,Math.round(h*scale));
  c.getContext('2d').drawImage(video,x,y,w,h,0,0,c.width,c.height);
  return {type:'image',mimeType:'image/jpeg',data:c.toDataURL('image/jpeg',0.70).split(',')[1]};
}
export async function analyze(url,selection,question,formation,signal,progress){
  const video=document.createElement('video');video.muted=true;video.preload='auto';
  const server=new McpServer({name:'rally-frames',version:'1.0'});
  const client=new Client({name:'rally-lens',version:'1.0'});
  const cache=new Map();
  // Tool scope is limited to the active pause and file.
  server.registerTool('nearby_frames',{description:'Read up to three timestamps relative to the pause, in seconds. Each yields a wide frame and a close-up of the selected area.',inputSchema:{offsets:z.array(z.number().min(-4).max(4)).min(1).max(3)}},async({offsets})=>{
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
  try {
    await eventOnce(video,'loadeddata',()=>{video.src=url});
    const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);await client.connect(a);
    const tools=(await client.listTools()).tools.map(t=>({type:'function',name:t.name,description:t.description,parameters:t.inputSchema,strict:false}));
    const input=[{role:'user',content:JSON.stringify({question,pausedSeconds:selection.t,selectedArea:{x:selection.x,y:selection.y,width:selection.width,height:selection.height},nearSideMarkers:formation,coordinates:'normalized rectangle from top left. Markers use user labels. Suggested positions are matched by location only. Treat suggested identities and estimated positions as uncertain.'})}];
    for(let turn=0;turn<3;turn++){
      progress(turn?'Reviewing frame evidence…':'Requesting nearby frames…');
      const res=await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input,tools,finish:turn===2}),signal});
      if(!res.ok)throw Error(await res.text());
      const output=await res.json(), calls=output.filter(o=>o.type==='function_call');
      if(!calls.length){
        const result=output.flatMap(o=>o.content||[]).map(c=>c.text||c.refusal||'').join('\n').trim();
        if(!result)throw Error('No answer returned. Try a narrower question.');return result;
      }
      input.push(...output);
      for(const call of calls){
        const result=await client.callTool({name:call.name,arguments:JSON.parse(call.arguments)});
        input.push({type:'function_call_output',call_id:call.call_id,output:result.content.map(c=>c.type==='image'?{type:'input_image',image_url:'data:image/jpeg;base64,'+c.data}:{type:'input_text',text:c.text})});
      }
    }
    throw Error('Frame request limit reached. Try a narrower question.');
  }finally{video.removeAttribute('src');video.load();await client.close();await server.close()}
}
