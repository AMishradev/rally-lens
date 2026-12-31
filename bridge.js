import {randomBytes,randomUUID} from 'node:crypto';
import {lstat,mkdir,rmdir,unlink} from 'node:fs/promises';
import {createConnection,createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

const maxCommand=1024*1024, maxResult=16*maxCommand, maxPending=8;
const commandTimeout=40_000;
const line=value=>JSON.stringify(value)+'\n';
const object=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const problem=(status,message)=>Object.assign(Error(message),{status});

async function address(port,create=false) {
  if (!Number.isInteger(Number(port)) || Number(port)<1 || Number(port)>65535) throw Error('Invalid Rally Lens port.');
  if (!process.getuid) throw Error('The local bridge requires Unix-domain sockets.');
  const uid=process.getuid(), dir=join(tmpdir(),'rally-lens-'+uid);
  if (create) await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST') throw e;});
  const info=await lstat(dir);
  if (!info.isDirectory() || info.uid!==uid || info.mode&0o077) throw Error('The Rally Lens socket directory must be private and owned by this user.');
  const path=join(dir,Number(port)+'.sock');
  if (Buffer.byteLength(path)>=104) throw Error('The Rally Lens socket path is too long.');
  return path;
}

async function bind(server,path) {
  const start=()=>once(server.listen(path),'listening');
  try { await start(); }
  catch (error) {
    if (error.code!=='EADDRINUSE') throw error;
    // Recover a socket left by an unclean exit. Never replace a live listener,
    // another user's socket, a symlink, or an unrelated file.
    const info=await lstat(path);
    if (!info.isSocket() || info.uid!==process.getuid()) throw error;
    const probe=createConnection(path);
    try { await once(probe,'connect',{signal:AbortSignal.timeout(1500)}); throw error; }
    catch (e) { if (e.code!=='ECONNREFUSED') throw e; }
    finally { probe.destroy(); }
    const lock=path+'.cleanup';
    await mkdir(lock,{mode:0o700});
    try {
      const now=await lstat(path);
      if (now.dev!==info.dev || now.ino!==info.ino) throw error;
      await unlink(path);
      await start();
    } finally { await rmdir(lock); }
  }
}

// One request and one response per local socket. Keep it open during the call
// so an aborted stdio request can revoke the outstanding browser command.
function packet(socket,limit,timeout) {
  return new Promise((resolve,reject)=>{
    let bytes=0;
    const chunks=[];
    const timer=setTimeout(()=>finish(Error('The local bridge timed out.')),timeout);
    const closed=()=>finish(Error('The local bridge disconnected.'));
    function finish(error,value) {
      clearTimeout(timer);
      socket.off('data',read).off('close',closed).off('error',finish);
      if (error) reject(error);
      else resolve(value);
    }
    function read(chunk) {
      bytes+=chunk.length;
      if (bytes>limit) return finish(Error('Bridge message too large.'));
      chunks.push(chunk);
      const end=chunk.indexOf(10);
      if (end<0) return;
      if (end!==chunk.length-1) return finish(Error('Send one command per connection.'));
      try { finish(null,JSON.parse(Buffer.concat(chunks).toString())); }
      catch { finish(Error('Invalid bridge message.')); }
    }
    socket.on('data',read).once('close',closed).once('error',finish);
  });
}

async function body(req,limit) {
  const chunks=[];
  let bytes=0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    bytes+=chunk.length;
    if (bytes>limit) throw problem(413,'Bridge message too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw problem(400,'Expected a JSON object.'); }
}

function checkCommand(command) {
  if (!object(command) || typeof command.name!=='string' || !/^[a-zA-Z0-9_.-]{1,128}$/.test(command.name) || !object(command.args)) {
    throw Error('Expected a command name and argument object.');
  }
}

export function createBridge({timeoutMs=commandTimeout}={}) {
  let server,tab,uploads=0;
  const sockets=new Set(), pending=new Map();

  function revoke(connection) {
    if (!connection || tab!==connection) return;
    tab=null;
    for (const finish of pending.values()) finish({error:'The Rally Lens tab disconnected.'});
    connection.res.end();
  }

  async function accept(socket) {
    // A slow sender must not carry a command across a change of browser tab.
    const connection=tab;
    sockets.add(socket);
    socket.on('error',()=>socket.destroy());
    socket.once('close',()=>sockets.delete(socket));
    const reply=value=>{
      if (socket.destroyed || socket.writableEnded) return;
      socket.setTimeout(5000,()=>socket.destroy());
      socket.end(line(value));
    };
    try {
      const command=await packet(socket,maxCommand,5000);
      socket.once('data',()=>socket.destroy());
      checkCommand(command);
      if (!connection || tab!==connection || tab.res.destroyed) throw Error('Connect a Rally Lens tab to MCP first.');
      if (pending.size>=maxPending || tab.res.writableNeedDrain) throw Error('Rally Lens is busy. Try again shortly.');
      const {name,args}=command, id=randomUUID();
      function finish(response,cancel=false) {
        if (!pending.delete(id)) return;
        clearTimeout(timer);
        if (cancel && tab===connection) connection.res.write(line({cancel:id}));
        if (response) reply(response);
      }
      const timer=setTimeout(()=>finish({error:'The browser command timed out.'},true),timeoutMs);
      socket.once('close',()=>finish(null,true));
      pending.set(id,finish);
      connection.res.write(line({id,name,args}));
    } catch (error) { reply({error:error.message}); }
  }

  async function listen(port) {
    if (server) throw Error('This bridge is already listening.');
    server=createServer(accept);
    server.maxConnections=24;
    try { await bind(server,await address(port,true)); }
    catch (error) { server=null; throw error; }
  }

  async function close() {
    if (!server) return;
    const old=server;
    server=null;
    revoke(tab);
    for (const socket of sockets) if (!socket.writableEnded) socket.destroy();
    await new Promise(resolve=>old.close(resolve));
  }

  // The HTTP server checks Host, Origin, method and content type first.
  async function handle(req,res) {
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
    function send(status,value) {
      if (res.destroyed || res.headersSent) return;
      if (!req.complete) headers.Connection='close';
      res.writeHead(status,{...headers,'Content-Type':'application/json'});
      res.end(JSON.stringify(value));
    }
    const connect=req.url==='/api/bridge/connect', listener=server;
    if (!connect && req.url!=='/api/bridge/result') return send(404,{error:'Unknown bridge endpoint.'});
    if (!server?.listening) return send(503,{error:'The local bridge is unavailable.'});
    if (uploads>=maxPending+1) return send(429,{error:'Too many bridge requests.'});
    const limit=connect ? 1024 : maxResult;
    if (Number(req.headers['content-length'])>limit) return send(413,{error:'Bridge message too large.'});
    const timer=setTimeout(()=>send(408,{error:'Bridge upload timed out.'}),10_000);
    uploads++;
    try {
      const message=await body(req,limit);
      if (res.destroyed || res.headersSent) return;
      if (listener!==server || !server?.listening) return send(503,{error:'The local bridge is unavailable.'});
      if (!object(message)) throw problem(400,'Expected a JSON object.');
      if (connect) {
        if (tab) throw problem(409,'Another Rally Lens tab is already connected.');
        const connection=tab={res,token:randomBytes(32).toString('base64url')};
        res.once('close',()=>revoke(connection));
        res.once('error',()=>revoke(connection));
        res.writeHead(200,{...headers,'Content-Type':'application/x-ndjson; charset=utf-8'});
        res.write(line({connected:true,token:connection.token}));
        return;
      }
      if (!tab || message.token!==tab.token) throw problem(403,'Browser connection expired.');
      const finish=pending.get(message.id);
      if (!finish) throw problem(404,'This command is no longer pending.');
      const failed=Object.hasOwn(message,'error');
      if (failed===Object.hasOwn(message,'result') || (failed && typeof message.error!=='string')) {
        throw problem(400,'Send exactly one result or error.');
      }
      finish(failed ? {error:message.error} : {result:message.result});
      send(200,{ok:true});
    } catch (error) { send(error.status || 400,{error:error.status ? error.message : 'Invalid bridge request.'}); }
    finally { clearTimeout(timer); uploads--; }
  }
  return {listen,close,handle};
}

export async function callBrowser(port,name,args={},signal) {
  signal?.throwIfAborted();
  const command={name,args};
  checkCommand(command);
  const encoded=line(command);
  if (Buffer.byteLength(encoded)>maxCommand) throw Error('Bridge message too large.');
  let socket;
  try {
    const path=await address(port);
    const info=await lstat(path);
    if (!info.isSocket() || info.uid!==process.getuid()) throw Error('Invalid local bridge socket.');
    signal?.throwIfAborted();
    socket=createConnection({path,signal});
    const response=packet(socket,maxResult,commandTimeout+5000);
    socket.write(encoded);
    const value=await response;
    if (!object(value) || !Object.hasOwn(value,'result')) throw Error(value?.error || 'The browser command failed.');
    return value.result;
  } catch (error) {
    if (error.code==='ENOENT' || error.code==='ECONNREFUSED') throw Error('Start Rally Lens on port '+port+' and connect a tab to MCP.');
    throw error;
  } finally { socket?.destroy(); }
}
