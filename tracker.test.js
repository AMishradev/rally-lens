import test from 'node:test';
import assert from 'node:assert/strict';
import {createFormation,suggestions,fitLineup} from './tracker.js';
import {trackInterval} from './rally.js';
import {calibrate,endLine} from './court.js';

function person(x, shirt, confidence=.9) {
  return {rect:{x:640*x-25,y:188,width:50,height:100}, x, y:.8, shirt, confidence};
}

test('a shared detection cannot pull two passers onto the same feet', () => {
  const blue = [1,0], red = [0,1];
  const track = createFormation([{x:.4,y:.8},{x:.5,y:.8}],0);
  track([person(.4,blue),person(.5,red)],0);
  track([person(.43,blue),person(.47,red)],.1);
  const overlap = track([person(.45,blue)],.2);
  assert.equal(overlap[1].estimated,true);
  const separated = track([person(.41,red,.24),person(.49,blue)],.3);
  assert.equal(separated[0].x,.49);
  assert.equal(separated[1].x,.41);
});

test('recover a briefly hidden player and stop guessing after a long absence', () => {
  const p = person(.5,[1,0]);
  const track = createFormation([{x:.5,y:.8},null],0);
  track([p],0);
  assert.equal(track([],.1)[0].estimated,true);
  assert.equal(track([],.4)[0],null);
  assert.deepEqual(track([p],.5),[{x:.5,y:.8},null]);
  assert.equal(track([p],2)[0],null);
});

test('reject a partial body and recover the same player after a one-second gap', () => {
  const track = createFormation([{x:.45,y:.8}],0);
  const original = person(.45,[1,0]);
  track([original],0);
  const partial = person(.45,[1,0]);
  partial.rect.height = 54;
  partial.y = .72;
  assert.equal(track([partial],.18)[0].estimated,true);
  assert.equal(track([],.48)[0],null);
  assert.deepEqual(track([original],1.15)[0],{x:.45,y:.8});
});

test('unlabelled suggestions ignore a labelled player, duplicates, sidelines and far court', () => {
  const people = [.02,.2,.4,.41,.6,.8].map(x=>person(x,[1,0]));
  people[4].y = .55;
  people[5].confidence = .19;
  assert.deepEqual(suggestions(people,[{x:.2,y:.8},null]).map(p=>p.x),[.4]);
});

test('preparing a rally preserves corrections and leaves other intervals alone',async()=>{
  const prior = {t:1,p:{x:.5,y:.8}};
  const first = {t:5,p:{x:.5,y:.8}};
  const correction = {t:5.25,p:{x:.8,y:.8}};
  const after = {t:8,p:null};
  const rows = [{keys:[prior,first,{t:5.1,p:null,auto:true},correction,after]}];
  const times = [];
  const [result] = await trackInterval(rows,[first.p],5,5.5,async t=>{
    times.push(t);
    return [person(t < 5.25 ? .5 : .8,[1,0])];
  });
  assert.deepEqual(times,[5,5.1,5.2,5.25,5.3,5.4,5.5]);
  assert.deepEqual(result.filter(k=>!k.auto),[prior,first,correction,after]);
  assert.equal(result.at(-2).p.x,.8);
  assert.equal(result[2].p.x,.5);
  assert.equal(rows[0].keys[2].p,null);
  await assert.rejects(trackInterval(rows,[first.p],5,5.5,async()=>{throw Error('cancel');}));
  assert.equal(rows[0].keys.length,5);
});

test('reuse six setup slots after a seek, independently of the order of detections',()=>{
  const layout = [.2,.5,.8,.3,.55,.7].map((x,i)=>({x,y:i < 3 ? .9 : .74}));
  const detections = layout.map(({x,y})=>({...person(x+.01,[1,0]),y})).reverse();
  const complete = fitLineup(layout,detections);
  assert.deepEqual(complete.map(p=>p.x),layout.map(p=>p.x+.01));
  assert(complete.every(p=>p.suggested && !p.estimated));
  const partial = fitLineup(layout,detections.slice(1));
  assert.equal(partial[5].estimated,true);
  assert.equal(partial[5].x,layout[5].x);
  assert.equal(fitLineup(layout,detections.slice(0,2)),null);
});

test('a paused rally correction keeps a hidden teammate’s identity and the original seeds',async()=>{
  const seeds=[{x:.21,y:.8},{x:.66,y:.8}];
  const edit={t:.4,p:{x:.31,y:.8}};
  const rows=[{keys:[edit]},{keys:[]}];
  const paths=await trackInterval(rows,seeds,0,.9,async time=>{
    const detections=[person(time<.4 ? .21 : .31,[1,0])];
    if (time===0 || time>=.7) detections.push(person(.66,[0,1]));
    return detections;
  });
  assert.deepEqual(seeds,[{x:.21,y:.8},{x:.66,y:.8}]);
  assert.equal(paths[0].find(k=>k.t===.4),edit);
  assert.equal(paths[1].find(k=>k.t===.4).p.estimated,true);
  assert.equal(paths[1].at(-1).p.x,.66);
  assert(!paths[1].at(-1).p.estimated);
});

test('prepared playback smooths jitter and honors a manual removal',async()=>{
  const start={x:.5,y:.8}, remove={t:.4,p:null}, restore={t:.6,p:{x:.54,y:.8}};
  const [path]=await trackInterval([{keys:[remove,restore]}],[start],0,.9,async t=>
    [person(t===.1 ? .53 : t<.6 ? .5 : .54,[1,0])]);
  assert(path[1].p.x>.5 && path[1].p.x<.52);
  assert.equal(path.find(k=>k.t===.4),remove);
  assert(!path.some(k=>k.t>.4 && k.t<.6 && k.p));
  assert.equal(path.find(k=>k.t===.6),restore);
});

test('an uncalibrated wide end-line view rejects distant opponents and leaves detector data untouched',()=>{
  const points=[.15,.36,.51,.72,.8,.9].map((x,i)=>({x,y:i<3 ? .73 : .91}));
  const follow=createFormation(points,0);
  const players=points.map(p=>Object.freeze({...person(p.x,[1,0]),y:p.y}));
  follow(players,0);
  const far=players.map(p=>({...p,y:.65}));
  assert(follow(far,.1).every(p=>p.estimated && p.y>=.73));
  assert(follow(far,.4).every(p=>p===null));
});

test('a briefly cropped blocker can move laterally without projecting a ring beyond the net',()=>{
  const policy={court:calibrate(endLine),team:'Blue',shirt:4,contrast:0,players:[{}]};
  const blue=[0,0,0,0,1,0,0,0,0];
  const box=(x,y)=>({...person(x,blue),y,appearance:[...blue,...blue,...blue]});
  const follow=createFormation([{x:.45,y:.72}],0,policy);
  follow([box(.45,.72)],0);
  const [p]=follow([box(.46,.66)],.1);
  assert.equal(p.x,.46);
  assert(p.estimated);
  assert(policy.court.metres(p).y>=0);
  let last;
  for (let i=2;i<=17;i++) [last]=follow([box(.46,.66)],i/10);
  assert.equal(last,null);
});

test('an unseeded interval does not inherit the previous rally’s last placement',async()=>{
  const prior={t:.95,p:{x:.51,y:.76}};
  const [path]=await trackInterval([{keys:[prior]}],[null],1,1.3,async()=>[]);
  assert.deepEqual(path,[prior,{t:1,p:null,auto:true}]);
});

test('two same-kit players crossing in a sparse feed retain their lanes through a missing detection',()=>{
  const blue=[0,0,0,0,1,0,0,0,0];
  const box=(x,y)=>({x,y,confidence:.9,shirt:blue,appearance:[...blue,...blue,...blue],
    rect:{x:x*416-16,y:y*234-64,width:32,height:64}});
  const policy={team:'Blue',court:calibrate(endLine),shirt:4,contrast:0,players:[{},{}]};
  for (const start of [0,4610]) {
    const follow=createFormation([{x:.37,y:.75},{x:.62,y:.83}],start,policy);
    follow([box(.37,.75),box(.62,.83)],start);
    follow([box(.43,.75),box(.56,.83)],start+.3);
    const hidden=follow([box(.49,.83)],start+.6);
    assert.equal(hidden[0],null);
    assert.equal(hidden[1].x,.49);
    const result=follow([box(.43,.83),box(.56,.75)],start+.9);
    assert.equal(result[0].x,.56);
    assert(result[0].suggested);
    assert.equal(result[1].x,.43);
  }
});
