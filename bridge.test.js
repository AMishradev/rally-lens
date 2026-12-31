import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {createServer,request} from 'node:http';
import {chmod,lstat,mkdtemp,readFile,rm,unlink,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createBridge,callBrowser} from './bridge.js';

// Use a private temporary directory and a second Unix socket for the test
// HTTP transport. No browser, TCP port, real match, or API key is needed.
async function setup(t,options) {
  const root=await mkdtemp(join(tmpdir(),'rl-test-'));
  const oldTemp=process.env.TMPDIR;
  process.env.TMPDIR=root;
  const port=4317, socketPath=join(root,'http.sock');
  const bridge=createBridge(options);
  const http=createServer(bridge.handle);
  t.after(async()=>{
    await bridge.close();
    if (http.listening) await new Promise(resolve=>http.close(resolve));
    if (oldTemp===undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR=oldTemp;
    await rm(root,{recursive:true,force:true});
  });
  await bridge.listen(port);
  await once(http.listen(socketPath),'listening');
  const send=(path,data={},headers={})=>new Promise((resolve,reject)=>{
    const req=request({method:'POST',path:'/api/bridge/'+path,socketPath,agent:false,
      headers:{'content-type':'application/json',...headers}},resolve);
    req.on('error',reject);
    req.end(typeof data==='string' ? data : JSON.stringify(data));
  });
  async function post(data) {
    const res=await send('result',data);
    res.resume();
    return res.statusCode;
  }
  async function connect() {
    const res=await send('connect');
    assert.equal(res.statusCode,200);
    assert.match(res.headers['content-type'],/application\/x-ndjson/);
    assert.equal(res.headers['cache-control'],'no-store');
    const stream=createInterface({input:res})[Symbol.asyncIterator]();
    const next=async()=>JSON.parse((await stream.next()).value);
    const {connected,token}=await next();
    assert.equal(connected,true);
    assert.ok(token);
    return {token,next,disconnect:()=>res.destroy()};
  }
  const dir=join(root,'rally-lens-'+process.getuid());
  return {bridge,port,connect,post,send,dir,path:join(dir,port+'.sock'),
    call:(...args)=>callBrowser(String(port),...args)};
}

test('requires opt-in, keeps one tab and matches out-of-order results to their callers',async t=>{
  const {call,connect,send,post}=await setup(t);
  await assert.rejects(call('status'),/Connect a Rally Lens tab/);
  const {token,next}=await connect();
  assert.equal((await send('connect')).statusCode,409);
  const first=call('playback',{time:84});
  const a=await next();
  assert.deepEqual(a,{id:a.id,name:'playback',args:{time:84}});
  const second=call('rally_status');
  const b=await next();
  assert.notEqual(a.id,b.id);
  assert.equal(await post({id:b.id,token:'wrong',result:false}),403);
  assert.equal(await post({id:b.id,token,result:'bad',error:'bad'}),400);
  assert.equal(await post({id:b.id,token,result:null}),200);
  assert.equal(await second,null);
  assert.equal(await post({id:b.id,token,result:true}),404);
  const result={name:'Équipe 🏐',data:'a'.repeat(200_000)};
  assert.equal(await post({token,id:a.id,result}),200);
  assert.deepEqual(await first,result);
  const error=assert.rejects(call('bad_action'),/Choose a match/);
  assert.equal(await post({token,id:(await next()).id,error:'Choose a match'}),200);
  await error;
});

test('disconnect revokes all pending requests, and a new tab cannot reuse old results',async t=>{
  const {call,connect,post,path}=await setup(t);
  const tab=await connect();
  const partial=createConnection(path);
  t.after(()=>partial.destroy());
  await once(partial,'connect');
  partial.write('{"name":"playback",');
  const calls=Array.from({length:8},()=>assert.rejects(call('capture_frames'),/disconnected/));
  for (let i=0;i<8;i++) await tab.next();
  await assert.rejects(call('status'),/busy/);
  tab.disconnect();
  await Promise.all(calls);
  await assert.rejects(call('status'),/Connect a Rally Lens tab/);
  const replacement=await connect();
  assert.notEqual(replacement.token,tab.token);
  const stale=once(partial,'data');
  partial.write('"args":{}}\n');
  assert.match(JSON.parse((await stale)[0]).error,/Connect a Rally Lens tab/);
  const result=call('rally_status');
  const {id}=await replacement.next();
  assert.equal(await post({token:tab.token,id,result:'old'}),403);
  assert.equal(await post({token:replacement.token,id,result:'new'}),200);
  assert.equal(await result,'new');
});

test('timeouts and caller cancellation send cancel records and reject late results',async t=>{
  const {call,connect,post}=await setup(t,{timeoutMs:100});
  const {token,next}=await connect();
  const abort=new AbortController();
  const cancelled=assert.rejects(call('playback',{},abort.signal),{name:'AbortError'});
  const a=await next();
  abort.abort();
  await cancelled;
  assert.deepEqual(await next(),{cancel:a.id});
  assert.equal(await post({token,id:a.id,result:true}),404);
  await assert.rejects(call('playback',{},abort.signal),{name:'AbortError'});
  const expired=assert.rejects(call('capture_frames'),/timed out/);
  const b=await next();
  await expired;
  assert.deepEqual(await next(),{cancel:b.id});
  assert.equal(await post({token,id:b.id,result:false}),404);
});

test('rejects malformed or oversized messages, including chunked uploads',async t=>{
  const {send,call}=await setup(t);
  assert.equal((await send('connect','{')).statusCode,400);
  assert.equal((await send('connect',[])).statusCode,400);
  assert.equal((await send('other')).statusCode,404);
  assert.equal((await send('connect','a'.repeat(1025),{'transfer-encoding':'chunked'})).statusCode,413);
  assert.equal((await send('result','',{'content-length':16*1024*1024+1})).statusCode,413);
  await assert.rejects(call('invalid name',{}),/command name/);
  await assert.rejects(call('status',[]),/argument object/);
  await assert.rejects(call('save_note',{note:'a'.repeat(1024*1024)}),/too large/);
  await assert.rejects(callBrowser('../other','status'),/Invalid Rally Lens port/);
});

test('keeps the socket private, refuses collisions and can restart on the same port',async t=>{
  const {bridge,port,dir,path,call,connect}=await setup(t);
  assert.equal((await lstat(dir)).mode&0o777,0o700);
  assert.ok((await lstat(path)).isSocket());
  await assert.rejects(createBridge().listen(port),{code:'EADDRINUSE'});
  const tab=await connect();
  const pending=assert.rejects(call('status'),/disconnected/);
  await tab.next();
  await bridge.close();
  await pending;
  await assert.rejects(call('status'),/Start Rally Lens/);
  await bridge.listen(port);
  await assert.rejects(call('status'),/Connect a Rally Lens tab/);
  await bridge.close();
  await chmod(dir,0o755);
  await assert.rejects(bridge.listen(port),/must be private/);
  await chmod(dir,0o700);
  await writeFile(path,'keep me');
  await assert.rejects(bridge.listen(port),{code:'EADDRINUSE'});
  assert.equal(await readFile(path,'utf8'),'keep me');
  await unlink(path);
  const crash=spawnSync(process.execPath,['-e',
    "require('node:net').createServer().listen(process.argv[1],()=>process.exit(0))",path]);
  assert.equal(crash.status,0);
  assert.ok((await lstat(path)).isSocket());
  await bridge.listen(port);
  await assert.rejects(call('status'),/Connect a Rally Lens tab/);
});
