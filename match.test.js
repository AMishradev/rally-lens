import test from 'node:test';
import assert from 'node:assert/strict';
import {advance, expectedLayout, numberOf, stateAt, timeline, trackingPolicy, validReadings} from './match.js';
import {calibrate, endLine, onCourt} from './court.js';
import {createFormation, fitLineup, suggestions} from './tracker.js';

const start={type:'start',id:'a',t:10,team:'Blue',rotation:1,shirt:4,contrast:0,
  players:[9,1,4,11,17,2].map((n,i)=>({
    label:String(n),number:String(n),zone:i+1,pass:[9,17,2].includes(n),libero:n===2,
    replaced:n===2?{label:'14',number:'14',pass:false}:null
  }))};
function person(x,y,colour,number) {
  return {x,y,number,confidence:.9,rect:{x:416*x-20,y:234*y-65,width:40,height:65},
    shirt:Array.from({length:9},(_,i)=>Number(i===colour))};
}
const policy=trackingPolicy(start,endLine,{});

test('a skewed court maps all four corners, interior and net correctly',()=>{
  const corners=[{x:.16,y:.62},{x:.75,y:.59},{x:.99,y:.99},{x:.03,y:.92}];
  const court=calibrate(corners);
  [[0,0],[9,0],[9,9],[0,9],[3,6]].forEach(([x,y],i)=>{
    const point=court.image(x,y);
    if (i<4) assert(Math.hypot(point.x-corners[i].x,point.y-corners[i].y)<1e-8);
    const m=court.metres(point);
    assert(Math.hypot(m.x-x,m.y-y)<1e-8);
  });
  assert(!onCourt(court,court.image(4,-.1)));
  assert.throws(()=>calibrate([...corners].reverse()));
});

test('six side-outs restore service order and return the middle for a front-row libero',()=>{
  const events=Array.from({length:6},(_,i)=>({type:'sideout',id:'rot'+i,t:11+i}));
  const history=timeline([...events.reverse(),start]);
  assert.equal(stateAt(history,8),null);
  assert.deepEqual(stateAt(history,11).players.map(p=>p.zone),[6,1,2,3,4,5]);
  assert.equal(stateAt(history,12).players[5].number,'14');
  assert.equal(stateAt(history,16).rotation,1);
  assert.deepEqual(stateAt(history,16).players.map(p=>p.zone),[1,2,3,4,5,6]);
  assert.equal(stateAt(history,10).players[5].number,'2');
  assert.equal(stateAt(history,10).period,'a');
  assert.equal(stateAt(history,11).period,'rot0');
});

test('substitutions inherit zones, libero return restores the actual replacement, invalid edits fail',()=>{
  const current=stateAt(timeline([start]),10);
  const sub=advance(current,{type:'sub',slot:0,player:{label:'12',number:'12',pass:true}});
  const replaced=advance(sub,{type:'return',slot:5});
  const lib=advance(replaced,{type:'libero',slot:0,player:{label:'2',number:'2',pass:true}});
  assert.deepEqual(advance(lib,{type:'return',slot:0}).players[0],sub.players[0]);
  assert.equal(sub.players[0].zone,1);
  assert.throws(()=>advance(replaced,{type:'libero',slot:2,player:{label:'2'}}));
  assert.throws(()=>advance(sub,{type:'sub',slot:1,player:{label:'12'}}));
  assert.equal(current.players[0].label,'9');
});

test('a matching shirt behind the net and a conflicting shirt in front cannot take a ring',()=>{
  const p=person(.51,.721,4);
  const near=person(.52,.723,8), far=person(.51,.694,4);
  const track=createFormation([{x:p.x,y:p.y}],0,policy);
  track([p],0);
  assert.equal(track([near,far],.1)[0].estimated,true);
  assert.equal(track([near,far],.4)[0],null);
  const whiteWithBlueBackground={...near,x:.65,shirt:[0,0,0,0,.19,0,.02,.2,.59]};
  assert.deepEqual(suggestions([p,near,far,whiteWithBlueBackground,{...p,x:.2,frameHeight:.82}],[],policy),[p]);
  assert.equal(track([p],.6)[0].x,p.x);
});

test('reading wins over spatial order and the red libero follows a different lane',()=>{
  const people=[person(.26,.91,4),person(.5,.9,4),person(.79,.91,0)];
  const read=validReadings([{index:0,number:'9'},{index:1,number:'17'}],people,start.players);
  const result=fitLineup(expectedLayout(policy,[],10),read,policy);
  assert.equal(result[0].x,.26);
  assert.equal(result[4].x,.5);
  assert.equal(result[5].x,.79);
  assert.equal(result.filter(Boolean).length,3);
  assert.equal(numberOf('#17 Player'),'17');
  const ambiguous=validReadings([{index:0,number:'9'},{index:1,number:'9'},{index:2,number:'96'}],people,start.players);
  assert.deepEqual(ambiguous,people);
});

test('a distinctive libero can be recovered after an extended occlusion',()=>{
  const points=[null,null,null,null,null,{x:.5,y:.89}];
  const track=createFormation(points,0,policy);
  track([person(.5,.89,0)],0);
  assert.equal(track([person(.51,.89,4)],1.8)[5],null);
  assert.equal(track([person(.65,.9,0)],2.1)[5].x,.65);
  assert.equal(track([person(.7,.9,0)],6)[5],null);
});

test('appearance reference disambiguates same-shirt players at similar locations',()=>{
  const a=Array(27).fill(0), b=Array(27).fill(0);
  for (const i of [0,9,18]) {a[i]=1;b[i+1]=1;}
  const matching=trackingPolicy(start,endLine,{'["Blue","9","9"]':a,'["Blue","1","1"]':b});
  const people=[{...person(.47,.9,4),appearance:b},{...person(.53,.9,4),appearance:a}];
  const layout=expectedLayout(matching,[],10);
  layout[0]={x:.46,y:.9};layout[1]={x:.54,y:.9};
  const result=fitLineup(layout,people,matching);
  assert.equal(result[0].x,.53);
  assert.equal(result[1].x,.47);
});
