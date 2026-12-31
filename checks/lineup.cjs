// Optional end-to-end check against the same private recording as serve-receive.
// The browser reads a local file. All model calls are intercepted before sending.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');

async function test(page,file) {
  const errors=[],requests=[];
  page.on('pageerror',error=>errors.push(error));
  await page.route('**/api/analyze',async route=>{
    const request=route.request().postDataJSON();
    requests.push(request);
    const reply=text=>route.fulfill({json:[{type:'message',content:[{type:'output_text',text}]}]});
    if (request.kind==='jerseys') {
      const images=request.input[0].content.filter(item=>item.type==='input_image');
      assert(images.length>=3 && images.every(im=>im.image_url.startsWith('data:image/jpeg')));
      return reply(JSON.stringify({readings:[{index:0,number:'2'}]}));
    }
    if (request.input.length===1) {
      return route.fulfill({json:[{type:'function_call',name:'previous_receives',call_id:'test',arguments:'{}'}]});
    }
    return reply('Compared');
  });
  const click=s=>page.click(s);
  const open=async()=>{
    await page.goto('http://127.0.0.1:'+(process.env.PORT||4317));
    await page.setInputFiles('#file',file);
    await page.waitForFunction(()=>document.querySelector('video').readyState>=2);
  };
  const jump=async t=>{
    await page.fill('#time',String(t));
    await page.press('#time','Enter');
    await page.waitForFunction(t=>{
      const v=document.querySelector('video');
      return !v.seeking && v.paused && Math.abs(v.currentTime-t)<.002;
    },t);
  };
  await open();
  await jump(84);
  await click('#editTeam');
  await page.fill('#team','France');
  await page.selectOption('#shirt','4');
  await page.selectOption('#contrast','0');
  await page.check('#usePreset');
  // Synthetic service order for testing the controls, not an official team sheet.
  for (const [i,n] of [9,1,4,11,17,2].entries()) {
    const row=page.locator('#starters .starter').nth(i);
    await row.locator('input').first().fill(String(n));
    await row.locator('[type=checkbox]').setChecked([9,17,2].includes(n));
    if (n===2) await row.locator('[type=radio]').check();
  }
  await page.fill('#regular','14');
  await click('#teamForm .primary');
  // Check the red #2 moving between the middle and right lanes, without any OCR
  // response or manual placements. Other teammates have the same shirt colour.
  for (const [t,x,y] of [[84,311,330],[142,475,330],[479,466,319],[1019,310,324],[4610,302,323]]) {
    if (t!==84) await jump(t);
    await page.locator('#apply').waitFor();
    await click('#apply');
    const point=await page.evaluate(t=>{
      const key=Object.keys(localStorage).find(k=>k.includes(':paths:'));
      return JSON.parse(localStorage.getItem(key))[5].keys.find(k=>Math.abs(k.t-t)<.002)?.p;
    },t);
    assert(point && Math.hypot(point.x*640-x,point.y*360-y)<25,'Wrong libero at '+t);
  }
  assert.equal(requests.length,0);
  await jump(84);
  await click('#read');
  await page.waitForFunction(()=>document.querySelector('#readResult').textContent.includes('#2'));
  await click('#log');
  await page.locator('#receives article').waitFor();
  await jump(142);
  await click('#snip');
  await page.fill('#question','Compare this to the previous receive');
  await click('#submit');
  await page.waitForFunction(()=>document.querySelector('#answer').textContent==='Compared');
  const context=JSON.parse(requests.at(-2).input[0].content[0].text).match;
  assert.equal(context.previous[0].t,84);
  assert(!JSON.stringify(context).includes('signature'));
  assert.equal(requests.at(-1).input.at(-1).output[1].type,'input_image');
  await click('#close');
  await click('#rotate');
  assert.equal(await page.textContent('#teamName'),'France · R2');
  await jump(150);
  await click('#rotate');
  assert.equal(await page.textContent('#teamName'),'France · R3');
  await jump(165);
  await click('#sub');
  await page.selectOption('#outgoing','0');
  await page.fill('#incoming','12');
  await click('#subForm .primary');
  await open();
  await jump(84);
  assert.equal(await page.textContent('#teamName'),'France · R1');
  await jump(180);
  assert.equal(await page.textContent('#teamName'),'France · R3');
  assert((await page.textContent('#zones')).includes('12'));
  assert.deepEqual(errors,[]);
  console.log('Passed five libero positions, simulated jersey and comparison calls, lineup edits and rewind.');
}

(async()=>{
  assert(process.argv[2],'Provide the test match path');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    await test(await browser.newPage({viewport:{width:1440,height:1000}}),path.resolve(process.argv[2]));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
