import {createFormation} from './tracker.js';

// Only fill short, bracketed losses with plausible travel. A deliberate
// removal, long absence or distant correction must remain a break.
function refine(path,previous) {
  let left=-1;
  for (let i=0;i<path.length;i++) {
    const key=path[i];
    if (!key.auto) { left=key.p ? i : -1; continue; }
    if (!key.p || key.p.estimated) continue;
    const from=path[left];
    if (from && i>left+1) {
      const dt=key.t-from.t;
      const dx=key.p.x-from.p.x, dy=key.p.y-from.p.y;
      if (dt<=.9 && Math.hypot(dx,dy)<.035+.4*dt) {
        for (let j=left+1;j<i;j++) {
          const f=(path[j].t-from.t)/dt;
          path[j].p={x:from.p.x+f*dx,y:from.p.y+f*dy,estimated:true};
        }
      }
    }
    left=i;
  }

  // A centred filter removes detector jitter without lagging a moving
  // player. Keep all manual keys exact and never smooth across a correction.
  return path.map((key,i)=>{
    const prev=path[i-1], next=path[i+1];
    if (!key.auto || !key.p || !prev?.p || !next?.auto || !next.p) return key;
    const f=(key.t-prev.t)/(next.t-prev.t);
    const mix=axis=>prev.p[axis]+f*(next.p[axis]-prev.p[axis]);
    const dx=mix('x')-key.p.x, dy=mix('y')-key.p.y;
    const spike=Math.hypot(dx,dy)>.05 && Math.hypot(prev.p.x-next.p.x,prev.p.y-next.p.y)<.05;
    const weight=spike ? 1 : .52;
    const p={...key.p,x:key.p.x+weight*dx,y:key.p.y+weight*dy};
    if (spike) p.estimated=true;
    return {...key,p};
  }).filter((key,i)=>!key.auto || key.p || (i ? path[i-1] : previous)?.p);
}

// Rebuild just the marked interval. Keep manual corrections and any work
// outside it. Commit only after the last frame, so cancellation is harmless.
export async function trackInterval(rows, seeds, start, end, sample, policy) {
  const paths = rows.map(()=>[]);
  const events = new Map();
  for (let i=0; start+i/10 < end-.002; i++) events.set(start+i/10,[]);
  events.set(end,[]);
  rows.forEach(({keys},index)=>{
    for (const key of keys) {
      if (key.auto || key.t < start-.002 || key.t > end+.002) continue;
      const nearest = start+Math.round((key.t-start)*10)/10;
      const time = Math.abs(key.t-end)<.002 ? end :
        Math.abs(key.t-nearest)<.002 ? nearest : key.t;
      if (!events.has(time)) events.set(time,[]);
      events.get(time).push({index,key});
    }
  });
  const follow = createFormation(seeds,start,policy);
  for (const time of [...events.keys()].sort((a,b)=>a-b)) {
    const edits = events.get(time);
    const found = follow(await sample(time),time,edits);
    found.forEach((p,i)=>{
      const edit = edits.find(edit=>edit.index===i);
      paths[i].push(edit ? edit.key : {t:time,p:time===start ? seeds[i] : p,auto:true});
    });
  }
  return paths.map((path,i)=>{
    const prior=rows[i].keys.filter(k=>k.t < start-.002);
    return prior.concat(refine(path,prior.at(-1)),rows[i].keys.filter(k=>k.t > end+.002));
  });
}
