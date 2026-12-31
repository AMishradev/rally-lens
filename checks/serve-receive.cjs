// Optional browser regression for the 1:39:54 end-line recording, 640 x 360.
// Pass the local MP4 path as the first argument. No model API calls are made.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');

const stops = [
  [84, [[154,323],[311,330],[502,317],[385,283],[467,269],[523,283]]],
  [111.5, [[92,326],[313,318],[403,286],[255,256],[291,255],[375,254]]],
  [142, [[157,325],[313,325],[475,330],[246,289],[110,283],[536,286]]],
  [479, [[154,322],[287,324],[466,319],[120,279],[221,283],[528,282]]],
  [505, [[270,280],[300,315],[507,327],[283,258],[318,253],[368,262]]],
  [1019, [[151,327],[310,324],[470,322],[89,295],[243,283],[594,333]]],
  [1874, [[183,295],[451,288],[556,279],[268,258],[353,259],[414,264]]],
  [4348, [[186,305],[311,303],[481,302],[189,276],[415,261],[336,330]]],
  [4610, [[156,328],[302,323],[495,323],[423,280],[466,269],[518,281]]]
];

async function run(page,file) {
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/analyze',route=>route.abort());
  // Read the actual canvas draw calls, including the passer line, on each repaint.
  await page.addInitScript(()=>{
    const ctx = CanvasRenderingContext2D.prototype;
    for (const method of ['clearRect','fillText','lineTo']) {
      const draw = ctx[method];
      ctx[method] = function(...args) {
        if (this.canvas.id === 'ink') {
          if (method === 'clearRect') window.overlay = {labels:[],links:0};
          if (method === 'lineTo') window.overlay.links++;
          if (method === 'fillText') {
            const [,x,y] = args;
            window.overlay.labels.push([640*x/this.canvas.width,360*(y+9)/this.canvas.height]);
          }
        }
        return draw.apply(this,args);
      };
    }
  });
  const open = async()=>{
    await page.goto('http://127.0.0.1:'+(process.env.PORT || 4317));
    await page.setInputFiles('#file',file);
    await page.waitForFunction(()=>document.querySelector('video').readyState >= 2);
  };
  await open();
  let close = 0;
  for (const [time,feet] of stops) {
    await page.fill('#time',String(time));
    await page.press('#time','Enter');
    await page.waitForFunction(t=>{
      const v = document.querySelector('video');
      return !v.seeking && v.paused && Math.abs(v.currentTime-t)<.01;
    },time);
    if (time === stops[0][0]) {
      const canvas = page.locator('#ink');
      const {width,height} = await canvas.boundingBox();
      for (const [i,[x,y]] of feet.entries()) {
        await page.locator('#roster button').nth(i).click();
        await canvas.click({position:{x:x*width/640,y:y*height/360}});
      }
      await page.waitForFunction(()=>window.overlay.labels.length===6);
      await open();
      continue;
    }
    await page.waitForFunction(()=>!document.querySelector('#apply').hidden &&
      window.overlay.labels.length>=3 && window.overlay.links>0);
    const {labels} = await page.evaluate(()=>window.overlay);
    // Count nearby feet once each, independently of jersey assignment.
    const used = new Set();
    for (const [x,y] of feet) {
      const index = labels.findIndex(([a,b],i)=>!used.has(i) && Math.hypot(x-a,y-b)<25);
      if (index >= 0) used.add(index);
    }
    console.log(time,used.size+'/6 near marked feet');
    close += used.size;
  }
  assert(close>=38,'Fewer than 38 of 48 positions matched');
  assert.deepEqual(errors,[]);
}

(async()=>{
  assert(process.argv[2],'Provide the test match path');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({viewport:{width:1400,height:900}});
    await run(page,path.resolve(process.argv[2]));
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
