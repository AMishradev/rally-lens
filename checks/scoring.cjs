// Exercise saved events with the same end-line video as film-room.cjs.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');

async function run(page) {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/analyze',route=>route.abort());
  const click=id=>page.click('#'+id);
  const text=id=>page.textContent('#'+id);
  const open=async()=>{
    await page.goto('http://127.0.0.1:'+(process.env.PORT||4317));
    await page.setInputFiles('#file',resolve(process.argv[2]));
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
  async function check(near,far,server) {
    assert.equal(await text('teamName'),'France · R'+near);
    assert.equal(await text('farName'),'Poland · R'+far);
    assert.match(await text('serveLabel'),new RegExp(server));
    await page.waitForFunction(team=>document.querySelector('.tb-serving')?.textContent.includes(team),['Chinenyeze','Patry'].includes(server)?'France':'Poland');
  }
  await open();
  await click('preset');
  await page.waitForFunction(()=>!document.querySelector('video').seeking && document.querySelector('#teamName').textContent.includes('France'));
  await jump(86);
  await click('wonNear');
  await jump(90);
  await click('wonFar');
  await jump(94);
  await click('rotate');
  await open();
  await jump(84);
  await check(1,2,'Huber');
  assert.match(await text('upcoming'),/1:26/);
  await click('wonFar');
  await click('cancelScore');
  assert.equal(await page.locator('#changes > div').count(),4);
  await click('rescore');
  await click('newScore');
  assert.equal(await page.isVisible('#savedScore'),false);
  await click('wonFar');
  await click('play');
  await page.waitForFunction(()=>document.querySelector('video').currentTime>86.1);
  await click('play');
  await check(1,2,'Huber');
  await jump(88);
  await click('wonFar');
  await jump(91);
  await check(1,2,'Huber');
  await click('wonNear');
  await jump(97);
  await click('wonNear');
  await check(2,2,'Chinenyeze');
  await open();
  await jump(97);
  await check(2,2,'Chinenyeze');
  await page.selectOption('#scoreLogs','1');
  await check(3,3,'Patry');
  await jump(85);
  await click('wonFar');
  await click('newScore');
  assert.equal(await page.locator('#changes > div').count(),2);
  await jump(97);
  await check(1,2,'Huber');
  await page.selectOption('#scoreLogs','1');
  await jump(85);
  await click('wonFar');
  await click('insertScore');
  assert.equal(await page.locator('#changes > div').count(),5);
  await jump(91);
  await check(2,3,'Kurek');
  assert.deepEqual(errors,[]);
  console.log('Passed scoring runs, replay, separate logs, cancellation, insertion, rewind and reload.');
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {await run(await browser.newPage({viewport:{width:1440,height:1024}}));}
  finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
