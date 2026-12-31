import {createFormation} from './tracker.js';

// Rebuild just the marked interval. Keep manual corrections and any work
// outside it. Commit only after the last frame, so cancellation is harmless.
export async function trackInterval(rows, seeds, start, end, sample, policy) {
  const paths = rows.map(row=>row.keys.filter(k=>k.t < start-.002));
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
  let points = seeds, follow;
  for (const time of [...events.keys()].sort((a,b)=>a-b)) {
    const edits = events.get(time);
    for (const {index,key} of edits) points[index] = key.p;
    if (!follow || edits.length) follow = createFormation(points,time,policy);
    const found = follow(await sample(time),time);
    points = found.map((p,i)=>{
      const edit = edits.find(edit=>edit.index===i);
      const point = edit ? edit.key.p : time === start ? points[i] : p;
      if (edit || point || paths[i].at(-1)?.p) {
        paths[i].push(edit ? edit.key : {t:time,p:point,auto:true});
      }
      return point;
    });
  }
  return paths.map((path,i)=>path.concat(rows[i].keys.filter(k=>k.t > end+.002)));
}
