import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreFrom,selectLog,stateAt,timeline} from './match.js';
import {parisReceive} from './paris.js';

const point=(t,winner)=>({t,winner,type:'point',id:'point-'+t});
const start={...parisReceive(),t:84,id:'start',paris:true};
const old={events:[start,point(93,'near'),{type:'sideout',t:96,id:'manual'},point(110,'far')],
  receives:[{t:84},{t:118}],corners:[{x:.1,y:.7}]};
const at=(log,t)=>stateAt(timeline(log.events),t);
function summary(state) {
  const server=state.serving==='near'?state:state.far;
  return [state.rotation,state.far.rotation,server.players.find(p=>p.zone===1).number];
}

test('a fresh pass excludes later points, forced rotations and receives even after reload',()=>{
  const fresh=scoreFrom(old,84);
  assert.deepEqual(fresh.receives,[{t:84}]);
  assert.deepEqual(fresh.corners,old.corners);
  assert.deepEqual(summary(at(fresh,120)),[1,2,'99']);
  const replay=selectLog(JSON.parse(JSON.stringify(fresh)),1);
  assert.deepEqual(replay.events,JSON.parse(JSON.stringify(old.events)));
  assert.deepEqual(replay.receives,old.receives);
  assert.deepEqual(summary(at(replay,120)),[3,3,'6']);
  assert.deepEqual(summary(at(selectLog(replay,2),120)),[1,2,'99']);
});

test('both teams can run off several points without changing their server or rotating twice',()=>{
  const fresh=scoreFrom(old,90,point(90,'far'));
  fresh.events.push(point(94,'far'),point(98,'near'),point(103,'near'),point(108,'near'),point(112,'far'),point(116,'far'));
  assert.deepEqual(summary(at(fresh,97)),[1,2,'99']);
  assert.deepEqual(summary(at(fresh,98)),[2,2,'1']);
  assert.deepEqual(summary(at(fresh,111)),[2,2,'1']);
  assert.deepEqual(summary(at(fresh,120)),[2,3,'6']);
  const again=scoreFrom(fresh,103);
  assert.deepEqual(summary(at(again,120)),[2,2,'1']);
  assert.deepEqual(summary(at(selectLog(again,2),120)),[2,3,'6']);
  assert.deepEqual(summary(at(selectLog(again,1),120)),[3,3,'6']);
});
