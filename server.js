import { listMatches, streamMatch } from './library.js';
import { createBridge } from './bridge.js';
import {models,analysisRequest} from './coach.js';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';

const port = Number(process.env.PORT || 4317);
const origin = 'http://127.0.0.1:' + port;
const root = resolve('dist');
const bridge = createBridge();
const types = {'.woff2':'font/woff2','.wasm':'application/wasm', '.html':'text/html', '.js':'text/javascript', '.css':'text/css'};
const server = http.createServer(async (req,res) => {
  res.setHeader('X-Frame-Options','DENY');
  const send = (code, body, type='text/plain') => {res.writeHead(code, {'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(body)};
  try {
    if (req.headers.host !== new URL(origin).host) return send(403,'Open '+origin);
    if (req.url.startsWith('/api/bridge/')) {
      if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
        return send(403,'Use the MCP control in Rally Lens.');
      if (!bridgeReady) return send(503,'MCP is unavailable. Check the app server log.');
      return await bridge.handle(req,res);
    }
    if (req.url==='/api/coach' && req.method==='GET') {
      return send(200,JSON.stringify(models(process.env)),'application/json');
    }
    if (req.url === '/api/analyze' && req.method === 'POST') {
      if(req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') return send(403,'Invalid origin');
      if(!process.env.OPENAI_API_KEY) return send(503,'Add OPENAI_API_KEY to .env and restart Rally Lens.');
      const chunks=[]; let size=0;
      for await (const chunk of req) {size+=chunk.length;if(size>20_000_000)return send(413,'Frame request too large');chunks.push(chunk)}
      const body=analysisRequest(JSON.parse(Buffer.concat(chunks)));
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      const upstream=await fetch('https://api.openai.com/v1/responses',{
        method:'POST',headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify(body),signal:AbortSignal.any([controller.signal, AbortSignal.timeout(240000)])
      });
      const data=await upstream.json();
      if(upstream.status===401) return send(401,'OpenAI rejected the server key. Check OPENAI_API_KEY and restart Rally Lens.');
      if(data.error?.code==='model_not_found') return send(upstream.status,body.model+' is unavailable for this API project. Choose another model or update the server settings.');
      if(!upstream.ok)return send(upstream.status,data.error?.message || 'OpenAI request failed');
      if(data.status==='incomplete')return send(502,'The model stopped early. Try a more specific question or Quick mode.');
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
});
let bridgeReady=false;
server.listen(port,'127.0.0.1',async ()=>{
  try { await bridge.listen(port); bridgeReady=true; }
  catch (error) { console.error('MCP control unavailable:',error.message); }
  console.log('Open '+origin);
});
async function stop() {
  bridgeReady=false;
  server.close();
  server.closeAllConnections();
  await bridge.close();
}
process.once('SIGTERM',stop);
process.once('SIGINT',stop);
