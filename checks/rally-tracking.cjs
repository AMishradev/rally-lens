// Optional end-to-end detector check using the 640×360 France–Poland recording.
// Run from the project root with node checks/rally-tracking.cjs /path/to/match.mp4.
// Coordinates in rally-reference.json are per-player feet in source pixels.
// Sample keys are tenths of a second after start. Null means not labelled.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const segments=require('./rally-reference.json');

async function inspect(page,segment) {
  return page.evaluate(async ({start,duration,team,liberoIndex,anchors,samples})=>{
    const {trackInterval}=await import('/rally.js');
    const {calibrate,endLine}=await import('/court.js');
    const seeds=anchors.map(([x,y])=>({x:x/640,y:y/360}));
    const court=calibrate(endLine);
    const policy={team,court,shirt:team==='France' ? 4 : 8,contrast:0,
      players:seeds.map((_,i)=>({libero:i===liberoIndex}))};
    const rows=seeds.map(p=>({keys:[{t:0,p}]}));
    const paths=await trackInterval(rows,seeds,0,duration,async t=>{
      await new Promise((resolve,reject)=>{
        video.onseeked=resolve;
        video.onerror=()=>reject(Error('Failed to seek test video'));
        video.currentTime=start+t;
      });
      return detect(video);
    },policy);

    let close=0, wrong=0, missing=0, estimated=0, beyondNet=0;
    paths.forEach((keys,i)=>{
      for (const key of keys) if (key.p && court.metres(key.p).y<0) beyondNet++;
      for (const [frame,expected] of Object.entries(samples)) {
        if (!expected[i]) continue;
        const [x,y]=expected[i];
        const p=keys.find(k=>Math.abs(k.t-frame/10)<.002)?.p;
        if (!p) {missing++;continue;}
        if (p.estimated) estimated++;
        if (Math.hypot(Math.round(640*p.x)-x,Math.round(360*p.y)-y)<25) close++;
        else wrong++;
      }
    });
    return {close,wrong,missing,estimated,beyondNet};
  },segment);
}

(async()=>{
  assert(process.argv[2],'Provide the path to the original test match.');
  const {createServer}=await import('vite');
  const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false}});
  let browser;
  try {
    await server.listen();
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    const page=await browser.newPage();
    await page.route('**/tracking-check.html',r=>r.fulfill({contentType:'text/html',
      body:'<video id="video" muted></video><input type="file">'}));
    await page.goto(server.resolvedUrls.local[0]+'tracking-check.html');
    await page.setInputFiles('input',resolve(process.argv[2]));
    await page.evaluate(async()=>{
      video.src=URL.createObjectURL(document.querySelector('input').files[0]);
      const {prepareDetector,detect}=await import('/detection.js');
      await prepareDetector();
      window.detect=detect;
    });
    const totals={close:0,wrong:0,missing:0,estimated:0,beyondNet:0};
    for (const segment of segments) {
      const result=await inspect(page,segment);
      console.log(segment.start,result);
      for (const key of Object.keys(result)) totals[key]+=result[key];
    }
    console.log('Nine segments, 128 marked player positions',totals);
    assert.equal(totals.close+totals.wrong+totals.missing,128);
    assert.equal(totals.beyondNet,0);
    assert(totals.close>=110 && totals.wrong<=8,'Check track continuity and identity through occlusions');
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
