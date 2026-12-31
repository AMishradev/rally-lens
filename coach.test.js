import test from 'node:test';
import assert from 'node:assert/strict';
import {analysisRequest,models} from './coach.js';
import {advance} from './match.js';
import {parisReceive,openingMarkers,parisShape} from './paris.js';

test('Quick and jersey reads use Luna by default and Deep requires explicit selection',()=>{
  for (const mode of [undefined,'quick','unknown']) {
    const body=analysisRequest({mode,input:[]},{OPENAI_MODEL:'gpt-4.1-mini'});
    assert.equal(body.model,'gpt-6-luna');
    assert.equal(body.reasoning.effort,'medium');
    assert.equal(body.max_output_tokens,5500);
  }
  assert.equal(analysisRequest({kind:'jerseys',input:[]},{}).model,'gpt-6-luna');
  assert.equal(analysisRequest({input:[]},{OPENAI_QUICK_MODEL:'custom'}).model,'custom');
});

test('deep coaching overrides the old sample model and keeps tool turns stateless',()=>{
  const request={mode:'deep',input:[{role:'user',content:[]}],tools:[{type:'function',name:'nearby_frames'}]};
  const body=analysisRequest(request,{OPENAI_MODEL:'gpt-4.1-mini'});
  assert.equal(body.model,'gpt-6.1-terra');
  assert.equal(body.reasoning.effort,'high');
  assert.equal(body.store,false);
  assert.equal(body.tool_choice,'auto');
  assert.deepEqual(body.tools,request.tools);
  assert(body.max_output_tokens>=10000);
  assert.equal(analysisRequest({...request,finish:true},{}).tool_choice,'none');
  assert.equal(analysisRequest({...request,mode:'quick'},{}).reasoning.effort,'medium');
  assert.equal(analysisRequest(request,{OPENAI_COACH_MODEL:'gpt-4.1'}).reasoning,undefined);
  assert.equal(models({OPENAI_MODEL:'gpt-5.4'}).deep,'gpt-5.4');
});

test('jersey reads have their own model, bounded output and strict JSON without tools',()=>{
  const body=analysisRequest({kind:'jerseys',input:[]},{OPENAI_JERSEY_MODEL:'gpt-6.1-terra'});
  assert.equal(body.model,'gpt-6.1-terra');
  assert.equal(body.reasoning.effort,'low');
  assert.equal(body.text.format.strict,true);
  assert.equal(body.tools,undefined);
  assert.equal(body.store,false);
});

test('Paris recording starts at the first French receive, one Polish rotation into set 1',()=>{
  const s=advance(null,{...parisReceive(),paris:true,t:84,id:'a'});
  assert.equal(s.far.players.find(p=>p.zone===1).number,'99');
  assert.equal(s.players.find(p=>p.libero).replaced.number,'14');
  assert.equal(s.far.players.some(p=>p.libero),false);
  assert.equal(openingMarkers(s,'other match'),null);
  assert.equal(openingMarkers(s,'[1,488922127,3]').length,6);
  const next=advance(s,{type:'point',winner:'near',t:91,id:'b'});
  assert.equal(next.players.find(p=>p.zone===1).number,'1');
  assert.equal(next.players.some(p=>p.libero),false);
  assert.equal(next.far.players.find(p=>p.libero).replaced.number,'99');
  assert.equal(parisShape(next),null);
  const receive=advance(next,{type:'point',winner:'far',t:121,id:'c'});
  assert.equal(receive.players.find(p=>p.libero).replaced.number,'1');
  assert.equal(receive.far.rotation,3);
  assert.equal(receive.rotation,2);
  assert.equal(parisShape(receive)[2].x,157/640);
  assert.equal(openingMarkers(receive,'[1,488922127,3]'),null);
});
