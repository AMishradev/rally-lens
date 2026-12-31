// Run against an isolated, running Rally Lens with the end-line match in its
// library. PORT=4317 node checks/mcp.mjs [FranceVPolandGoldMedal.mp4]
// Set RALLY_VIDEO_DIR too to exercise the local file picker in a fresh context.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const port=process.env.PORT || '4317', origin='http://127.0.0.1:'+port;
const matchName=process.argv[2] || 'FranceVPolandGoldMedal.mp4';
const client=new Client({name:'rally-lens-smoke',version:'1.0.0'});
const transport=new StdioClientTransport({
  command:process.execPath,args:['mcp.js'],env:{PORT:port,TMPDIR:tmpdir()}
});
const errors=[],paidRequests=[];

async function call(name,args={}) {
  const {isError,content}=await client.callTool({name,arguments:args});
  const [first,...images]=content;
  assert(!isError,name+' failed. '+first?.text);
  assert.equal(first?.type,'text',name+' did not return metadata');
  return {data:JSON.parse(first.text),images};
}
const state=async(name='rally_status',args)=>(await call(name,args)).data;
const playback=args=>state('playback',args);
const match=(action,options)=>state('match_action',{action,...options});
const board=(action,options)=>state('board_action',{action,...options});
async function rejected(name,args={},reason) {
  const {isError,content}=await client.callTool({name,arguments:args});
  assert.equal(isError,true,name+' unexpectedly succeeded');
  assert(content.length && content.every(part=>part.type==='text' && !part.text.includes(matchName)),
    name+' leaked match data after rejection');
  if (reason) assert.match(content[0].text,reason);
}

async function freshTab(browser) {
  const context=await browser.newContext({viewport:{width:1440,height:970},serviceWorkers:'block'});
  context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
  await context.route(url=>url.pathname==='/api/analyze' || url.hostname==='api.openai.com',route=>{
    paidRequests.push(route.request().method());
    return route.abort();
  });
  const page=await context.newPage();
  await page.goto(origin);
  return page;
}
async function connect(page,expected=200) {
  await page.click('#mcpToggle');
  const response=page.waitForResponse(r=>r.url()===origin+'/api/bridge/connect');
  await page.click('#mcpAllow');
  assert.equal((await response).status(),expected);
  if (expected===409) await page.locator('#status').filter({hasText:/already connected/i}).waitFor();
  await page.locator('#mcpToggle[aria-pressed="'+(expected===200)+'"]').waitFor();
}
const pausedAt=(page,time)=>page.waitForFunction(time=>{
  const v=document.querySelector('#video');
  return v.readyState>=2 && v.paused && !v.seeking && Math.abs(v.currentTime-time)<.01;
},time);

async function checkAccess(page) {
  const {tools}=await client.listTools();
  for (const name of ['list_matches','open_match','playback','rally_status','capture_frames','set_loop',
    'match_action','board_action','save_note','place_ring','track_rally','setup_match']) {
    assert(tools.some(t=>t.name===name),'Missing MCP tool '+name);
  }
  for (const [from,body,expected] of [[origin,'{',400],['https://example.invalid','{}',403]]) {
    const response=await fetch(origin+'/api/bridge/connect',{method:'POST',body,
      headers:{Origin:from,'Content-Type':'application/json'},signal:AbortSignal.timeout(5000)});
    await response.body.cancel();
    assert.equal(response.status,expected);
  }
  await rejected('list_matches',{},/connect/i);
  await rejected('rally_status',{},/connect/i);
  await connect(page);
  assert.equal((await state()).name,null);
  const {matches}=await state('list_matches');
  assert(matches.some(m=>m.name===matchName && m.size>0),'Test match missing from library');
  assert.equal((await state('open_match',{name:matchName})).name,matchName);
  assert.equal(await page.textContent('#title'),matchName);

  const second=await page.context().newPage();
  await second.goto(origin);
  await connect(second,409);
  assert.equal((await state()).name,matchName,'Second tab stole control');
  await second.close();
}

async function checkFrames(page,args,targets) {
  const {data,images}=await call('capture_frames',args);
  assert.equal(images.length,targets.length);
  assert.equal(data.times.length,targets.length);
  for (const [i,image] of images.entries()) {
    assert(Math.abs(data.times[i]-targets[i])<.05,'Wrong capture time');
    assert.equal(image.type,'image');
    assert.equal(image.mimeType,'image/jpeg');
    const size=await page.evaluate(async data=>{
      const image=new Image();
      image.src='data:image/jpeg;base64,'+data;
      await image.decode();
      return [image.naturalWidth,image.naturalHeight];
    },image.data);
    assert.deepEqual(size,args.crop ? [320,180] : [640,360]);
  }
  assert.equal(new Set(images.map(image=>image.data)).size,targets.length,'Repeated frame');
  if (args.crop) assert.deepEqual(data.crop,args.crop);
  if (args.annotated) assert.equal(data.annotated,true);
  await pausedAt(page,84);
}

async function checkPlayback(page) {
  await playback({time:84,rate:.5,playing:false});
  await pausedAt(page,84);
  const current=await state();
  assert.equal(current.name,matchName);
  assert(current.duration>90 && Math.abs(current.time-84)<.01);
  assert.equal(current.rate,.5);
  assert.equal(current.playing,false);
  assert.equal(await page.locator('#video').evaluate(v=>v.playbackRate),.5);
  assert.equal((await playback({playing:true})).playing,true);
  await page.waitForFunction(()=>document.querySelector('#video').currentTime>84.05);
  await rejected('match_action',{action:'point',side:'near'},/pause/i);
  assert.equal((await playback({playing:false})).playing,false);
  await playback({time:84});
  await checkFrames(page,{offsets:[-.4,0,.4]},[83.6,84,84.4]);
  await checkFrames(page,{crop:{x:.25,y:.4,width:.5,height:.5}},[84]);
  await rejected('capture_frames',{crop:{x:.9,y:0,width:.5,height:.5}},/crop/i);
  await rejected('set_loop',{start:90,end:80});
  const {loop}=await state('set_loop',{start:83,end:88});
  assert.deepEqual(loop,{start:83,end:88,enabled:true});
  assert.match(await page.textContent('#bounds'),/1:23.*1:28/);
  assert.equal(await page.getAttribute('#loop','aria-pressed'),'true');
  await pausedAt(page,83);
}

async function checkBoard(page) {
  const token=page.locator('[data-player="near4"]'), player={side:'near',zone:4};
  const before=await token.getAttribute('transform');
  await rejected('board_action',{action:'move',...player,x:2});
  await board('move',{...player,x:2,y:3});
  const moved=await token.getAttribute('transform');
  assert.notEqual(moved,before);
  // Read the drawn token back in court metres independently of the MCP response.
  const position=await token.evaluate(el=>{
    const floor=el.ownerSVGElement.querySelector('[fill="url(#tb-turf)"]').getBBox();
    const {e,f}=el.transform.baseVal.getItem(0).matrix;
    return {x:(e-floor.x)*9/floor.width,y:(f-floor.y)*18/floor.height-9};
  });
  assert(Math.abs(position.x-2)<.01 && Math.abs(position.y-3)<.01,'Board token missed its target');
  const route=(await board('route',{...player,x:4,y:1})).board.routes.at(-1);
  assert.equal(route.from,'near4');
  assert.deepEqual(route.points.at(-1),[4,1]);
  assert.equal(await page.locator('[data-route]').count(),1);
  assert.equal((await board('undo')).board.routes.length,0);
  assert.equal(await token.getAttribute('transform'),moved);
  assert.equal(await page.locator('[data-route]').count(),0);
}

async function checkRally(page) {
  const preset=await match('paris_preset');
  await pausedAt(page,84);
  assert.equal(await page.textContent('#teamName'),'France · R1');
  assert.match(await page.textContent('#farName'),/Poland/);
  assert.equal(await page.locator('.tb-player').count(),12);
  const {slot,label,point}=preset.formation.find(p=>p.zone===4);
  const edit={slot,label,x:point.x+.005,y:point.y};
  await rejected('place_ring',{...edit,label:'99 Stale'},/label/i);
  assert.deepEqual((await state()).formation[slot-1].point,point);
  const corrected=await state('place_ring',edit);
  assert.deepEqual(corrected.formation[slot-1].point,{x:edit.x,y:edit.y});
  await checkFrames(page,{annotated:true},[84]);
  assert.equal((await match('log_receive')).event.count,6);
  await page.locator('#receives article').waitFor();
  await rejected('match_action',{action:'log_receive'},/already/i);

  await state('set_loop',{start:84,end:84.4});
  let result=await state('track_rally');
  assert(result.tracking.active,'Local tracker did not start');
  const deadline=Date.now()+90000;
  while (result.tracking.active && Date.now()<deadline) {
    await delay(200);
    result=await state();
  }
  assert.equal(result.tracking.active,false);
  await pausedAt(page,84);
  assert.match(await page.textContent('#status'),/^Tracked /);
  const tracked=await playback({time:84.3});
  assert(tracked.formation.filter(p=>p.point).length>=4);
  assert(tracked.formation.some(p=>p.point && p.point.x!==corrected.formation[p.slot-1].point.x));
  await playback({time:84});
}

async function checkNotesAndRotation(page) {
  const note={title:'Check the seam',note:'Review the release'};
  await call('save_note',note);
  const card=page.locator('#cards article').filter({hasText:note.title});
  await card.waitFor();
  assert(await card.evaluate((el,text)=>el.textContent.includes(text) ||
    el.querySelector('textarea')?.value===text,note.note),'Saved card is missing the note');

  assert.equal((await playback({time:90})).loop.enabled,false);
  const won=await match('point',{side:'near'});
  assert.equal(won.match.rotation,2);
  assert.equal(won.match.serving,'near');
  assert.match(await page.textContent('#serveLabel'),/1 Chinenyeze/);
  await rejected('match_action',{action:'point',side:'far'},/already/i);
  const undone=await match('undo_point');
  assert.equal(undone.match.rotation,1);
  assert.equal(undone.match.serving,'far');
  const sub={side:'near',zone:4,label:'12 Test',passer:true};
  await rejected('match_action',{action:'substitute',...sub,zone:5},/libero/i);
  const replaced=await match('substitute',sub);
  assert.equal(replaced.match.players.find(p=>p.zone===4).label,sub.label);
  assert.match(await page.textContent('#zones'),/12 Test/);
  const earlier=await playback({time:84});
  assert.match(earlier.match.players.find(p=>p.zone===4).label,/17 Clévenot/);
}

async function checkNewLineup(page) {
  const dir=process.env.RALLY_VIDEO_DIR;
  if (dir) {
    await page.setInputFiles('#file',resolve(dir,matchName));
    await pausedAt(page,0);
    assert(await page.locator('#video').evaluate(v=>v.currentSrc.startsWith('blob:')));
  }
  await connect(page);
  if (!dir) await state('open_match',{name:matchName});
  const setup={near:{team:'Red team',players:['1','2','3','4','5','6'],passers:[1,4],
    setter:6,libero:{label:'8',middle:2}},serving:'far'};
  const {match}=await state('setup_match',setup);
  assert.equal(match.team,setup.near.team);
  const libero=match.players.find(p=>p.zone===5);
  assert(libero.libero && libero.label==='8');
  assert.match(await page.textContent('#zones'),/L 8/);
  await rejected('setup_match',setup);
  assert.deepEqual((await state()).match.players,match.players);
  await page.click('#mcpToggle');
  await rejected('rally_status');
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
  await client.connect(transport);
  const page=await freshTab(browser);
  await checkAccess(page);
  await checkPlayback(page);
  await checkRally(page);
  await checkBoard(page);
  await checkNotesAndRotation(page);
  await page.click('#mcpToggle');
  await page.locator('#mcpToggle[aria-pressed="false"]').waitFor();
  await rejected('capture_frames',{offsets:[0]});
  await rejected('playback',{time:86});
  await pausedAt(page,84);
  await connect(page);
  assert.equal((await state()).name,matchName);
  await page.reload();
  await page.locator('#mcpToggle[aria-pressed="false"]').waitFor();
  await rejected('rally_status',{},/connect/i);
  await page.context().close();
  await checkNewLineup(await freshTab(browser));
  assert.deepEqual(paidRequests,[],'A paid analysis request was attempted');
  assert.deepEqual(errors,[]);
  console.log('Passed MCP access, transport, captures, tracking, sketch, match edits, notes, new lineup and revocation.');
} finally {
  await Promise.allSettled([client.close(),browser.close()]);
}
