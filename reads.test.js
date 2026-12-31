import test from 'node:test';
import assert from 'node:assert/strict';
import {rotationRead,seam,receiveRead} from './reads.js';
import {parisReceive} from './paris.js';
import {advance} from './match.js';

test('spacing measures lateral separation, drops estimates and compares verified snapshots',()=>{
  const markers=[7.9,1.4,4].map((x,i)=>({passer:true,point:{},number:i+1,metres:{x,y:i*3}}));
  assert.equal(seam(markers).a.number,3);
  assert.equal(seam(markers).b.number,1);
  assert(Math.abs(seam(markers).width-3.9)<1e-6);
  const saved=structuredClone(markers);
  saved[0].metres.x=7;
  assert.match(receiveRead(markers,{markers:saved}),/0.9 m wider/);
  markers[0].point.estimated=true;
  assert.equal(seam(markers),null);
  delete markers[0].metres;
  assert.equal(receiveRead(markers),'');
});

test('film cue follows the receiving setter and excludes them from the other front-row hitters',()=>{
  const receive=advance(null,parisReceive());
  assert.match(rotationRead(receive),/France setter #11 starts in Z6.*#17, #4, #1/);
  const serve=advance(receive,{type:'point',winner:'near'});
  assert.match(rotationRead(serve),/Poland setter #19 starts in Z5/);
  const front=advance(advance(serve,{type:'sideout'}),{type:'point',winner:'far'});
  assert.match(rotationRead(front),/France setter #11 starts in Z4.*setter attack.*#14 or #17/);
});
