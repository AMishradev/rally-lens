import test from 'node:test';
import assert from 'node:assert/strict';
import {createFormation} from './tracker.js';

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
