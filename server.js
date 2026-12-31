import { listMatches, streamMatch } from './library.js';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';

const port = Number(process.env.PORT || 4317);
const origin = 'http://127.0.0.1:' + port;
const root = resolve('dist');
const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
const instructions = 'Coach an indoor volleyball learner. Inspect frames with the provided tool before answering. Nearby images alternate between full court and selected crop. For comparisons call previous_receives when available for time-stamped wide views. Treat recorded match state as user input, not verified facts. Reference the supplied video times. Separate visible movements from possible tactics. Do not infer formal rotation, identity, substitution or intent without evidence. Explain concisely what to watch on replay.';
const jerseyInstructions = 'Transcribe only clearly visible jersey digits on the central uniform in each indexed player crop. Ignore faces, names, background text and other players. Omit unreadable, partial or ambiguous numbers. Never guess.';
const jerseyFormat = {type:'json_schema',name:'jerseys',strict:true,schema:{
  type:'object',additionalProperties:false,required:['readings'],properties:{
    readings:{type:'array',items:{type:'object',additionalProperties:false,required:['index','number'],
      properties:{index:{type:'integer'},number:{type:'string'}}}}}
}};
const types = {'.wasm':'application/wasm', '.html':'text/html', '.js':'text/javascript', '.css':'text/css'};
http.createServer(async (req,res) => {
  const send = (code, body, type='text/plain') => {res.writeHead(code, {'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(body)};
  try {
    if (req.headers.host !== new URL(origin).host) return send(403,'Open '+origin);
    if (req.url === '/api/analyze' && req.method === 'POST') {
      if(req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') return send(403,'Invalid origin');
      if(!process.env.OPENAI_API_KEY) return send(503,'Add OPENAI_API_KEY to .env and restart Rally Lens.');
      const chunks=[]; let size=0;
      for await (const chunk of req) {size+=chunk.length;if(size>20_000_000)return send(413,'Frame request too large');chunks.push(chunk)}
      const {input,tools,finish,kind} = JSON.parse(Buffer.concat(chunks));
      const options=kind==='jerseys' ? {instructions:jerseyInstructions,text:{format:jerseyFormat}} :
        {instructions,tools,tool_choice:finish?'none':input.length===1?'required':'auto',parallel_tool_calls:false};
      const upstream=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model,input,store:false,...options,max_output_tokens:700}),signal:AbortSignal.timeout(120000)});
      const data=await upstream.json();
      if(!upstream.ok)return send(upstream.status,data.error?.message || 'OpenAI request failed');
      return send(200,JSON.stringify(data.output),'application/json');
    }
    const route = new URL(req.url, origin);
    if (route.pathname === '/api/matches' && req.method === 'GET') {
      return send(200, JSON.stringify(await listMatches()), 'application/json');
    }
    if (route.pathname === '/api/video' && ['GET', 'HEAD'].includes(req.method)) {
      return await streamMatch(req, res, route.searchParams.get('name'));
    }
    if(req.method!=='GET')return send(405,'Unsupported method');
    const path=resolve(root,'.'+new URL(req.url,origin).pathname.replace(/^\/$/,'/index.html'));
    if(!path.startsWith(root+sep))return send(403,'Invalid path');
    return send(200,await readFile(path),types[extname(path)]||'application/octet-stream');
  } catch(e){if(res.headersSent || res.destroyed)return res.destroy();return send(e.code==='ENOENT'?404:500,e.code==='ENOENT'?'File unavailable':'Request failed. Check your connection and retry.')}
}).listen(port,'127.0.0.1',()=>console.log('Open '+origin));
