import test from 'node:test';
import assert from 'node:assert/strict';
import {createFormation,suggestions,fitLineup} from './tracker.js';
import {trackInterval} from './rally.js';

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
