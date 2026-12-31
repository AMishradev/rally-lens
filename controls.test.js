import test from 'node:test';
import assert from 'node:assert/strict';
import {validateControl} from './controls.js';

test('tools expose a closed vocabulary without arbitrary file, script or API requests',()=>{
  for (const name of ['__proto__','eval','click','ask_openai','read_file','read_jerseys']) {
    assert.throws(()=>validateControl(name,{}),/Unknown/);
  }
  for (const name of ['../game.mp4','C:\\game.mp4','/home/game.mp4','https://example.com/file.mp4','movie\0.mp4'])
    assert.throws(()=>validateControl('open_match',{name}));
  assert.throws(()=>validateControl('rally_status',{key:'private'}));
  assert.deepEqual(validateControl('open_match',{name:'États-Unis v France.mp4'}),{name:'États-Unis v France.mp4'});
});

test('playback and capture are bounded and use explicit units',()=>{
  for (const args of [{time:-1},{rate:3},{playing:'false'},{time:Infinity},{}]) assert.throws(()=>validateControl('playback',args));
  for (const args of [{start:4},{end:5},{start:2,end:1},{enabled:true},{}]) assert.throws(()=>validateControl('set_loop',args));
  assert.deepEqual(validateControl('set_loop',{enabled:false}),{enabled:false});
  const crop={x:.25,y:.25,width:.5,height:.5};
  for (const args of [{crop:{...crop,width:0}},{crop:{...crop,y:.6}},{offsets:[]},{offsets:[7]},{offsets:[1,2,3,4,5]},
    {time:-1},{annotated:true,crop},{annotated:true,time:0}]) assert.throws(()=>validateControl('capture_frames',args));
  const args={time:84,offsets:[-6,0,6],crop};
  assert.deepEqual(validateControl('capture_frames',args),args);
});

test('only complete, unambiguous edits are sent to the film room',()=>{
  const move={action:'move',side:'near',zone:6,x:0,y:9};
  assert.deepEqual(validateControl('board_action',move),move);
  for (const args of [{...move,action:'reset'},{...move,y:10},{...move,zone:1.5},{action:'route'}])
    assert.throws(()=>validateControl('board_action',args));
  for (const args of [{action:'point'},{action:'undo_point',side:'near'},{action:'substitute',side:'far',zone:1,label:'12'}])
    assert.throws(()=>validateControl('match_action',args));
  assert.throws(()=>validateControl('save_note',{title:' ',note:'Review'}));
  assert.throws(()=>validateControl('place_ring',{slot:7,label:'11',x:0,y:1}));
  const near={team:'France',players:['9','1','4','17','14','11'],passers:[1,4],setter:6,shirt:'Blue',libero:{label:'2',middle:2}};
  assert.deepEqual(validateControl('setup_match',{near,serving:'far'}).near,near);
  assert.throws(()=>validateControl('setup_match',{near:{...near,players:['1','2']},serving:'far'}));
});
