import test from 'node:test';
import assert from 'node:assert/strict';
import {advance,describePoint,stateAt,timeline} from './match.js';

const player=n=>({label:'#'+n,number:String(n),pass:false});
function lineup(team,offset=0) {
  return {team,rotation:1,shirt:4,contrast:0,
    players:[1,2,3,4,5,6].map(zone=>({...player(zone+offset),zone})),
    autoLibero:{slots:[0,3],player:{...player(7+offset),pass:true}}};
}
function start() {
  return {id:'s',t:0,type:'start',...lineup('Blue'),serving:'near',far:lineup('Gold',10)};
}
const point=(t,winner)=>({id:'p'+t,t,type:'point',winner});
const libero=team=>team.players.find(p=>p.libero);
const zone=(team,z)=>team.players.find(p=>p.zone===z);
const period=team=>[team.period,team.since];

test('a middle serves until service is lost and only the team gaining service rotates',()=>{
  const opening=advance(null,start());
  assert.equal(libero(opening),undefined);
  assert.equal(libero(opening.far).replaced.number,'11');
  const hold=advance(opening,point(1,'near'));
  assert.deepEqual(hold.players,opening.players);
  assert.deepEqual(hold.far,opening.far);
  assert.deepEqual(period(hold),['s',0]);
  const loss=advance(hold,point(2,'far'));
  assert.deepEqual([loss.serving,loss.rotation,loss.far.rotation],['far',1,2]);
  assert.deepEqual([libero(loss).zone,libero(loss).replaced.number],[1,'1']);
  assert.equal(libero(loss.far).zone,6);
  assert.deepEqual(period(loss),['p2',2]);
  assert.deepEqual(period(loss.far),['p2',2]);
  assert.match(describePoint(hold,loss),/Gold · Side-out · R2 · #12 serves · Blue · L #7 in for #1/);
  const regain=advance(loss,point(3,'near'));
  assert.equal(libero(regain).zone,6);
  assert.deepEqual(period(regain),['p3',3]);
  assert.deepEqual(regain.far,loss.far);
  const next=advance(regain,point(4,'far'));
  assert.deepEqual(period(next),['p3',3]);
  assert.deepEqual(period(next.far),['p4',4]);
  assert.equal(libero(next.far).zone,5);
});

test('two full rotation cycles preserve all six regulars on both sides',()=>{
  const initial=start(), original=structuredClone(initial);
  let state=advance(null,initial);
  for (let i=1;i<=24;i++) {
    const winner=i%2 ? 'far' : 'near';
    const before=state;
    state=advance(before,point(i,winner));
    for (const [name,team,turns,offset] of [
      ['near',state,Math.floor(i/2),0],['far',state.far,Math.ceil(i/2),10]
    ]) {
      assert.equal(team.rotation,turns%6+1);
      assert.deepEqual(team.players.map(p=>Number((p.libero ? p.replaced : p).number)-offset),[1,2,3,4,5,6]);
      const expected=[1,6,5][turns%3];
      if (winner===name && expected===1) {
        assert.equal(libero(team),undefined);
        assert.equal(zone(team,1).number,String((turns%6===0?1:4)+offset));
      } else {
        assert.equal(libero(team).zone,expected);
        assert.equal(libero(team).number,String(7+offset));
        assert.equal(team.players.filter(p=>p.libero).length,1);
      }
    }
    if (i===6) {
      assert.equal(zone(state,4).number,'1');
      assert.match(describePoint(before,state),/#1 returns for L #7/);
      assert.match(describePoint(before,state),/L #17 in for #14/);
    }
  }
  assert.deepEqual(initial,original);
  assert.deepEqual(state.players,original.players);
  assert.deepEqual(state.far.players,advance(null,original).far.players);
});

test('manual far substitutions and passer changes survive automatic exchanges',()=>{
  let state=advance(null,start());
  state=advance(state,{type:'return',side:'far',slot:0,id:'r',t:1});
  state=advance(state,{type:'sub',side:'far',slot:0,player:player(23),id:'sub',t:2});
  state=advance(state,{type:'libero',side:'far',slot:0,player:player(26),id:'l',t:3});
  const pass=advance(state,{type:'pass',side:'far',slot:0,pass:true,id:'pass',t:4});
  assert.deepEqual(period(pass.far),['l',3]);
  assert.deepEqual(period(pass),['s',0]);
  assert.equal(pass.far.autoLibero.player.number,'26');
  assert.equal(pass.far.autoLibero.player.pass,true);
  assert.equal(state.far.autoLibero.player.pass,false);
  state=pass;
  for (let i=0;i<3;i++) state=advance(state,{type:'sideout',side:'far',id:'out'+i,t:5+i});
  assert.equal(zone(state.far,4).number,'23');
  assert.equal(zone(state.far,1).number,'14');
  assert.equal(libero(state.far),undefined);
  assert.throws(()=>advance(state,{type:'libero',side:'far',slot:3,player:player(26)}),/cannot serve/);
  state=advance(state,point(8,'near'));
  assert.equal(libero(state.far).number,'26');
  assert.equal(libero(state.far).pass,true);
  assert.equal(libero(state.far).replaced.number,'14');
});

test('team edits preserve the other side and recognize a serving correction without rotating',()=>{
  const event=start();
  delete event.far;
  let state=advance(null,event);
  assert.throws(()=>advance(state,{type:'ends'}),/both lineups/);
  state=advance(state,{type:'team',side:'far',lineup:lineup('Gold',10),id:'f',t:1});
  assert.deepEqual(period(state),['s',0]);
  assert.deepEqual(period(state.far),['f',1]);
  assert.equal(libero(state.far).number,'17');
  const correction=advance(state,{type:'team',side:'far',lineup:lineup('Gold',10),serving:'far',id:'e',t:2});
  assert.equal(correction.rotation,1);
  assert.equal(correction.far.rotation,1);
  assert.equal(libero(correction.far),undefined);
  assert.equal(libero(correction).number,'7');
  assert.deepEqual(period(correction),['e',2]);
  const manual=lineup('Silver');
  delete manual.autoLibero;
  const changed=advance(correction,{type:'team',side:'near',lineup:manual,id:'n',t:3});
  assert.equal(changed.autoLibero,undefined);
  assert.deepEqual(changed.far,correction.far);
  assert.deepEqual(period(changed),['n',3]);
  assert.equal(changed.serving,'far');
});

test('change of ends keeps the same server, then both sides rotate from the new orientation',()=>{
  const current=advance(advance(null,start()),point(1,'far'));
  const swapped=advance(current,{type:'ends',id:'swap',t:2});
  assert.deepEqual([swapped.team,swapped.far.team,swapped.serving],['Gold','Blue','near']);
  assert.equal(swapped.rotation,current.far.rotation);
  assert.equal(swapped.far.rotation,current.rotation);
  assert.deepEqual(swapped.players,current.far.players);
  assert.deepEqual(swapped.far.players,current.players);
  assert.deepEqual(period(swapped),['swap',2]);
  assert.deepEqual(period(swapped.far),['swap',2]);
  assert.equal(swapped.far.far,undefined);
  const hold=advance(swapped,point(3,'near'));
  assert.deepEqual(hold.players,swapped.players);
  const next=advance(hold,point(4,'far'));
  assert.equal(next.far.rotation,2);
  assert.equal(libero(next.far).zone,6);
  assert.deepEqual(period(next),['swap',2]);
});

test('undo and out-of-order edits recompute service direction and retain earlier snapshots',()=>{
  const events=[start(),point(1,'far'),point(2,'near'),point(3,'far')];
  const history=timeline(events.toReversed());
  const last=stateAt(history,3);
  assert.deepEqual([last.rotation,last.far.rotation],[2,3]);
  const undone=timeline(events.filter(event=>event.id!=='p2'));
  const now=stateAt(undone,3);
  assert.deepEqual([now.rotation,now.far.rotation],[1,2]);
  assert.deepEqual(period(now),['p1',1]);
  assert.deepEqual(period(now.far),['p1',1]);
  assert.equal(libero(stateAt(history,.5)),undefined);
  assert.equal(libero(stateAt(history,1.5)).zone,1);
  assert.deepEqual(history,timeline([...undone.map(item=>item.event),events[2]]));
  assert.deepEqual(history,timeline(JSON.parse(JSON.stringify(events))));
});

test('legacy manual libero without a recorded regular rotates out without a made-up jersey',()=>{
  const event={...lineup('Blue'),type:'start',t:0,id:'legacy'};
  delete event.autoLibero;
  event.players[4].libero=true;
  const current=advance(null,event);
  assert.equal(current.serving,'far');
  assert.equal(current.players[4].replaced.number,'');
  const next=advance(current,{type:'sideout',t:1,id:'r'});
  assert.equal(next.players[4].zone,4);
  assert.equal(next.players[4].number,'');
  assert.match(next.players[4].label,/unknown/);
  assert.equal(next.serving,'near');
  assert.equal(libero(next),undefined);
  assert.equal(event.players[4].replaced,undefined);
  assert.deepEqual(period(advance(next,point(2,'far'))),['r',1]);
});

test('automatic setup supports an existing libero and rejects duplicate or non-opposite assignments',()=>{
  const event=start();
  const old=event.players[0];
  event.players[0]={...event.autoLibero.player,libero:true,replaced:old,zone:1};
  assert.deepEqual(advance(null,event).players[0],old);
  event.serving='far';
  assert.equal(libero(advance(null,event)).replaced.number,'1');
  const bad=start();
  bad.autoLibero.slots=[0,2];
  assert.throws(()=>advance(null,bad),/opposite/);
  bad.autoLibero.slots=[0,3];
  bad.autoLibero.player=player(1);
  assert.throws(()=>advance(null,bad),/distinct/);
  assert.throws(()=>advance(advance(null,start()),{type:'sub',slot:1,player:player(7)}),/distinct/);
});

test('regular substitutes inherit the setter role unless explicitly overridden',()=>{
  const event=start();
  event.players[1].role='S';
  const sub=advance(advance(null,event),{type:'sub',slot:1,player:player(9)});
  assert.equal(sub.players[1].role,'S');
  const replacement=advance(sub,{type:'sub',slot:1,player:{...player(10),role:''}});
  assert.equal(replacement.players[1].role,'');
});

test('editing the middle assignments rebuilds an active exchange from the six regulars',()=>{
  const state=advance(null,start());
  const edit=structuredClone(state.far);
  edit.autoLibero={player:player(24),slots:[1,4]};
  const next=advance(state,{type:'team',side:'far',id:'edit',t:1,lineup:edit});
  assert.equal(zone(next.far,1).number,'11');
  assert.equal(zone(next.far,5).number,'24');
  assert.equal(libero(next.far).replaced.number,'15');
  assert.equal(libero(state.far).number,'17');
  assert.deepEqual(period(next),['s',0]);
});

test('editing jersey colours does not restore an outdated rotation or service after inserting an earlier point',()=>{
  const original=start();
  const state=advance(null,original);
  const winner=state.serving==='near'?'far':'near';
  const after=advance(state,point(4,winner));
  const changed=advance(after,{type:'kit',side:'near',shirt:0,contrast:8,id:'c',t:5});
  assert.equal(changed.shirt,0);
  assert.equal(changed.contrast,8);
  assert.equal(changed.serving,winner);
  assert.deepEqual(changed.players,after.players);
  assert.equal(changed.period,after.period);
});
