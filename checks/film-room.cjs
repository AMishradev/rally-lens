// Exercise the production player, real decoder, rotation log, board and coaching
// workflow. The recording stays on this machine. All paid calls are mocked.
const {chromium}=require('playwright-core');
const {resolve}=require('node:path');
const assert=require('node:assert/strict');

async function test(p,path) {
  const errors=[],requests=[];
  p.on('pageerror',error=>errors.push(error));
  await p.route('**/api/analyze',async route=>{
    const body=route.request().postDataJSON();
    requests.push(body);
    if(requests.length===1) {
      return route.fulfill({json:[
        {type:'reasoning',id:'rs_a',encrypted_content:'test',summary:[]},
        {type:'function_call',name:'nearby_frames',arguments:'{"offsets":[-1,2]}',call_id:'fc_a'}
      ]});
    }
    return route.fulfill({json:[{type:'message',content:[{type:'output_text',text:'Watch the release at 1:26.'}]}]});
  });
  const get=s=>p.locator(s), click=s=>get(s).click(), text=s=>get(s).textContent();
  const drag=async(x,y,x2,y2)=>{
    await p.mouse.move(x,y);
    await p.mouse.down();
    await p.mouse.move(x2,y2,{steps:6});
    await p.mouse.up();
  };
  const open=async()=>{
    await p.goto('http://127.0.0.1:'+(process.env.PORT||4317));
    await p.setInputFiles('#file',path);
    await p.waitForFunction(()=>document.querySelector('video').readyState>=2);
  };
  const wait=async t=>p.waitForFunction(t=>{
    const v=document.querySelector('video');
    return !v.seeking && v.paused && Math.abs(v.currentTime-t)<.005;
  },t);
  const jump=async t=>{
    await get('#time').fill(String(t));
    await get('#time').press('Enter');
    await wait(t);
  };
  await open();
  await click('#preset');
  await wait(84);
  assert.match(await text('#serveLabel'),/99 Huber/);
  assert.match(await text('#nearHint'),/2 Grebennikov for 14/);
  assert.match(await text('#watch'),/#11 starts in Z6/);
  assert.equal(await get('.tb-player').count(),12);
  await click('[data-tool=video]');
  assert.match(await text('.tb-message'),/6 of 6/);
  await click('[data-player=near6]');
  assert.equal(await get('.tb-guides line').count(),3);
  await click('[data-tool=draw]');
  const box=await get('.tb-surface').boundingBox();
  await drag(box.x+100,box.y+300,box.x+170,box.y+200);
  assert.equal(await get('[data-route]').count(),1);
  await click('[data-tool=save]');
  await get('.tb-save input').fill('Test option');
  await click('.tb-save [type=submit]');
  await click('[data-tool=reset]');
  await click('[data-tool=compare]');
  assert(await get('.tb-ghosts path').count()>0);
  await click('[data-tool=recall]');
  await click('[data-cue=board]');
  assert.equal(requests.length,0);
  await click('#submit');
  await get('#answer .citation').waitFor();
  const initial=requests[0].input[0].content;
  assert.equal(initial.filter(part=>part.type==='input_image').length,6);
  const context=JSON.parse(initial[0].text);
  assert.equal(context.match.board.routes.length,1);
  assert.equal(context.match.far.team,'Poland');
  assert.equal(context.match.serving,'far');
  assert.equal(requests[0].mode,'quick');
  assert.equal(requests[1].mode,'quick');
  assert.equal(requests[1].input[1].encrypted_content,'test');
  assert.equal(requests[1].input.at(-1).output.filter(part=>part.type==='input_image').length,4);
  await click('#answer .citation');
  await wait(86);
  await get('#question').fill('Which option did you mean?');
  await get('#coachMode').selectOption('deep');
  await click('#submit');
  await get('#answer .citation').waitFor();
  assert.equal(requests[2].mode,'deep');
  assert.match(JSON.parse(requests[2].input[0].content[0].text).match.previousQuestion.answer,/release/);
  await click('#close');
  assert.equal(await get('#coachMode').inputValue(),'quick');
  await jump(84);
  await click('#log');
  await get('#receives .comparison').waitFor();
  await click('#prepare');
  await p.waitForFunction(()=>document.getElementById('status').textContent.startsWith('Tracked '),null,{timeout:120000});
  assert.match(await text('#bounds'),/1:24.*1:32/);
  await wait(84);
  await jump(86);
  await click('[data-tool=live]');
  await get('[data-player=near4][data-projection=tracked]').waitFor();
  const before=await get('[data-player=near4]').getAttribute('transform');
  await jump(87);
  await p.waitForFunction(old=>{
    const token=document.querySelector('[data-player=near4]');
    return token.dataset.projection==='tracked' && token.getAttribute('transform')!==old;
  },before);
  await click('[data-tool=move]');
  assert.equal(await get('[data-route]').count(),1);
  await jump(86);
  const tracked=await p.evaluate(()=>{
    const key=Object.keys(localStorage).find(k=>k.includes(':paths:'));
    return JSON.parse(localStorage.getItem(key)).map(row=>row.keys.find(k=>Math.abs(k.t-86)<.002)?.p);
  });
  assert(tracked.filter(Boolean).length>=4);
  assert(tracked.every(p=>!p || p.y>=.697));
  await jump(84);
  const video=await get('#ink').boundingBox();
  await drag(video.x+154/640*video.width,video.y+323/360*video.height,video.x+140/640*video.width,video.y+317/360*video.height);
  assert.match(await text('#status'),/Corrected 17/);
  assert.equal(await get('#ask').isVisible(),false);
  await jump(93);
  await click('#wonNear');
  assert.match(await text('#serveLabel'),/1 Chinenyeze/);
  assert.match(await text('#zones'),/14 Le Goff/);
  assert.match(await text('#farHint'),/17 Zatorski for 99/);
  await click('#rotate');
  assert.equal(await text('#teamName'),'France · R2');
  await jump(122);
  await click('#wonFar');
  assert.match(await text('#nearHint'),/2 Grebennikov for 1 /);
  assert.equal(await text('#farName'),'Poland · R3');
  await jump(126);
  await click('#wonFar');
  assert.equal(await text('#farName'),'Poland · R3');
  await click('#undoPoint');
  await click('#ends');
  assert.equal(await text('#teamName'),'Poland · R3');
  await open();
  await click('#resume');
  await wait(126);
  await jump(84);
  assert.equal(await text('#teamName'),'France · R1');
  assert.equal(await get('[data-route]').count(),1);
  await jump(96);
  assert.equal(await text('#teamName'),'France · R2');
  await jump(125);
  assert.match(await text('#nearHint'),/2 Grebennikov for 1 /);
  await jump(136);
  assert.equal(await text('#teamName'),'Poland · R3');
  await p.setViewportSize({width:390,height:844});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(requests.length,3);
  assert.deepEqual(errors,[]);
  console.log('Passed board, replay, marker correction, points, libero, change of ends, mobile layout and mocked coaching calls.');
}

(async()=>{
  assert(process.argv[2],'Provide the France–Poland 640 x 360 recording.');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:970}});
    await test(page,resolve(process.argv[2]));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
