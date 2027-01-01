import {calibrate, endLine, colours, isBack} from './court.js';
import {rotationRead,receiveRead} from './reads.js';
import {parisReceive,parisShape} from './paris.js';
import {describePoint, numberOf, timeline, stateAt, expectedLayout, trackingPolicy, validReadings, scoreFrom, selectLog} from './match.js';
import {suggestions,fitLineup} from './tracker.js';
import {eventOnce,readJerseys} from './analysis.js';

const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if (text!==undefined) node.textContent=text;
  if (cls) node.className=cls;
  return node;
};
function button(text,action) {
  const b=el('button',text);
  b.onclick=action;
  return b;
}
const player=(text,pass)=>({label:text.trim(),number:numberOf(text),pass});
const sameTime=(a,b)=>Math.abs(a-b)<.002;
const instructions=['Left sideline at the net, on the floor','Right sideline at the net, on the floor','Right baseline corner','Left baseline corner'];
function miniature(receive) {
  const canvas=el('canvas');
  canvas.width=500;
  canvas.height=250;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#102327';
  ctx.fillRect(0,0,500,250);
  ctx.strokeStyle='#58757b';
  ctx.strokeRect(22,20,456,210);
  ctx.strokeRect(22,20,456,70);
  ctx.fillStyle='#94d8cb';
  ctx.fillRect(22,18,456,4);
  ctx.textAlign='center';
  ctx.font='bold 17px system-ui';
  for (const m of receive.markers) {
    if (!m.point) continue;
    const x=22+456*(m.metres ? m.metres.x/9 : m.point.x);
    const y=20+210*(m.metres ? m.metres.y/9 : (m.point.y-.68)/.32);
    ctx.fillStyle=m.passer?'#80ebd8':'#d8d0ff';
    ctx.beginPath();
    ctx.arc(Math.min(479,Math.max(21,x)),Math.min(228,Math.max(22,y)),20,0,Math.PI*2);
    ctx.fill();
    ctx.fillStyle='#102327';
    ctx.fillText(m.number || m.label.slice(0,3),Math.min(479,Math.max(21,x)),Math.min(228,Math.max(22,y))+6);
  }
  return canvas;
}

export function createScout({switchPaths,video,rows,stamp,seek,status,reset,view,detectFrame,markers,accept,show,stopEditing}) {
  let key, data, history=[], active, current={}, corners=null, reading=null;
  let parisRecording=false,logging=false,shownReceive;
  const time=()=>video.currentTime;
  function save(next=data,strict=false) {
    try { localStorage.setItem(key,JSON.stringify(next)); }
    catch {
      if (strict) throw Error('Could not save match tracking in this browser. No changes made.');
      status('Browser storage full. Changes to match tracking are only in memory.');
    }
    data=next;
  }
  function load(id) {
    key=id+':scouting';
    data=null;
    try { data=JSON.parse(localStorage.getItem(key)); } catch {}
    data ??= {events:[],receives:[],corners:null};
    history=timeline(data.events);
    parisRecording=id.includes(',488922127,') || /(france.*poland|poland.*france|fra.*pol[._ -])/i.test(id);
    $('preset').hidden=!parisRecording;
    active=undefined;
    corners=null;
    cancelScan();
    $('grid').checked=false;
    sync(0,true);
  }
  function sync(t,force=false) {
    const state=stateAt(history,t);
    if (!force && active===state) {
      if (shownReceive!==data.receives.findLast(r=>r.t<=t+.002)) renderReceives(t);
      return;
    }
    active=state;
    switchPaths(state);
    const examples={};
    for (const r of data.receives) {
      if (r.t>t+.002) break;
      for (const m of r.markers) if (m.signature) examples[JSON.stringify([r.team,m.label,m.number])]=m.signature;
    }
    current=trackingPolicy(active,data.corners,examples);
    $('liveTeam').hidden=$('read').hidden=$('points').hidden=!active;
    $('setupBar').hidden=Boolean(active);
    $('watch').hidden=!active;
    $('watch').textContent=rotationRead(active);
    $('teamName').textContent=active ? active.team+' · R'+active.rotation : 'Match tracking';
    $('editTeam').textContent=active?'Edit near team':'Set up';
    $('placementHelp').hidden=Boolean(active);
    $('courtInfo').textContent=data.corners?'Near court calibrated · 9 × 9 m':'Mark the near court for this camera angle.';
    if (active) $('courtInfo').textContent+=' · '+(colours[active.shirt] || 'Any shirt')+
      (active.players.some(p=>p.libero)?' / '+(colours[active.contrast] || 'Any libero'):'');
    $('grid').disabled=!data.corners;
    for (const [side,lineup] of [['near',active],['far',active?.far]]) {
      const tiles=$(side==='near'?'zones':'farZones');
      tiles.replaceChildren();
      if (!lineup) continue;
      for (const zone of side==='near'?[4,3,2,5,6,1]:[1,6,5,2,3,4]) {
        const p=lineup.players.find(p=>p.zone===zone);
        const tile=el('span');
        tile.title=p.label+(p.libero?' · in for '+p.replaced.label:'')+(p.pass?' · passer':'');
        tile.append(el('small','Z'+zone),p.libero?'L ':'',p.label);
        tiles.append(tile);
      }
      const setter=lineup.players.find(p=>p.role==='S');
      const libero=lineup.players.find(p=>p.libero);
      const label=setter ? 'Setter '+(setter.number?'#'+setter.number:setter.label)+' · '+(isBack(setter.zone)?'back':'front')+' row' : '';
      const exchange=libero ? 'L '+libero.label+' for '+libero.replaced.label :
        lineup.autoLibero ? 'L '+lineup.autoLibero.player.label+' off' : '';
      $(side+'Hint').textContent=[label,exchange].filter(Boolean).join('  /  ');
    }
    if (active) {
      const far=active.far;
      $('farName').textContent=far ? far.team+' · R'+far.rotation : 'Far side';
      $('editFar').textContent=far?'Lineup':'Add lineup';
      $('ends').disabled=!far;
      if (!far) $('farHint').textContent='Add the other team to track both rotations.';
      $('serveLabel').classList.toggle('near',active.serving==='near');
      $('wonNear').textContent='+ '+active.team;
      $('wonFar').textContent='+ '+(far?.team || 'Far side');
      $('wonNear').title='Point to '+active.team;
      $('wonFar').title='Point to '+(far?.team || 'the far team');
      const serving=active.serving==='near'?active:far;
      const server=serving?.players.find(p=>p.zone===1);
      $('serveLabel').textContent=(serving ? serving.team+' · '+server.label : 'Far side')+' serving';
      $('undoPoint').disabled=!lastPoint();
    }
    renderHistory(t);
    reset();
    view();
  }
  function update(events,strict=false,court=data.corners) {
    const next=timeline(events);
    save({...data,events:next.map(item=>item.event),corners:court},strict);
    history=next;
    sync(time(),true);
  }
  function record(event,strict=false) {
    video.pause();
    stopEditing();
    update([...data.events,{...event,t:time(),id:crypto.randomUUID()}],strict);
  }
  function eventTitle(item) {
    const {event,state}=item;
    if(event.type==='point') return describePoint(history[history.indexOf(item)-1]?.state,state);
    if(event.type==='ends') return 'Changed ends · '+state.team+' now near';
    const team=event.side==='far'?state.far:state;
    const p=team.players[event.slot];
    const label={start:'Lineup',team:'Lineup',kit:'Jersey colours',sideout:'Side-out',sub:'Sub in',libero:'Libero in',return:'Return',pass:'Passer edit'}[event.type];
    return [team.team,'R'+team.rotation,label,p?.label].filter(Boolean).join(' · ');
  }
  function lastPoint() {
    return history.findLast(({event})=>event.t<=time()+.002 && event.type==='point');
  }
  function upcoming(t) {
    return history.find(({event})=>event.t>t+.002 && !['kit','pass'].includes(event.type));
  }
  function activateLog(next) {
    const rebuilt=timeline(next.events);
    save(next,true);
    history=rebuilt;
    stopEditing();
    sync(time(),true);
  }
  $('scoreLogs').onchange=()=>{
    try {
      if (video.seeking || logging || reading || corners) throw Error('Finish the current edit or seek before switching logs.');
      video.pause();
      activateLog(selectLog(data,Number($('scoreLogs').value)));
      status('Using scoring log '+data.log+'.');
    } catch(error) {
      $('scoreLogs').value=String(data.log);
      status(error.message);
    }
  };
  function chooseScoring(winner) {
    if (video.seeking || logging || reading || corners || !video.videoWidth) {
      return status('Finish the current edit or seek before scoring.');
    }
    video.pause();
    const t=time(),original=data,dialog=$('scoreDialog');
    const team=winner==='near'?active?.team:active?.far?.team || 'Far side';
    $('scoreHeading').textContent=winner?'Point for '+team+' at '+stamp(t)+'?':'Score from '+stamp(t)+'?';
    $('scoreExplanation').textContent=winner?
      'There are saved changes ahead. Insert this point only if it was missing from the existing log.' :
      active ? $('serveLabel').textContent+'. Start a new log to score the rest yourself.' :
        'The first lineup is still ahead. Start here for a blank log, or jump to the lineup first to keep it.';
    $('insertScore').hidden=!winner;
    $('newScore').textContent=winner?'New log + point':'Start new log';
    $('cancelScore').onclick=()=>dialog.close();
    function apply(fresh) {
      dialog.close();
      try {
        if (original!==data || video.seeking || !sameTime(time(),t)) throw Error('The match changed. Check the current frame before scoring.');
        const before=active;
        const point=winner?{type:'point',winner,t,id:crypto.randomUUID()}:null;
        if (fresh) activateLog(scoreFrom(data,t,point));
        else record(point,true);
        status((fresh?'New scoring log. ':'')+(point?describePoint(before,active):'Earlier log saved in Match history.'));
      } catch(error) {status(error.message);}
    }
    $('newScore').onclick=()=>apply(true);
    $('insertScore').onclick=()=>apply(false);
    dialog.showModal();
  }
  $('rescore').onclick=()=>chooseScoring();
  // Both the UI and external controllers use the same timeline validation.
  // Only the local UI can confirm edits over existing work.
  async function perform(action,args,strict,signal) {
    signal?.throwIfAborted();
    if (!['point','undo_point','log_receive','paris_preset','substitute'].includes(action)) throw Error('Unknown match action.');
    const fields=action==='substitute' ? ['side','zone','label','passer'] : action==='point' ? ['side'] : [];
    if (!args || typeof args!=='object' || Array.isArray(args) ||
        Object.keys(args).some(k=>!fields.includes(k))) throw Error('Unexpected match arguments.');
    if (fields.includes('side') && !['near','far'].includes(args.side)) throw Error('Choose the near or far side.');
    if (action==='substitute') {
      if (!Number.isInteger(args.zone) || args.zone<1 || args.zone>6) throw Error('Choose a whole-number zone from 1 to 6.');
      if (typeof args.label!=='string' || !args.label.trim() || args.label.trim().length>24) {
        throw Error('Use an incoming jersey or name of 1 to 24 characters.');
      }
      if (args.passer!==undefined && typeof args.passer!=='boolean') throw Error('Passer must be true or false.');
    }
    if (!data || !video.videoWidth) throw Error('Open a recording first.');
    if (video.seeking) throw Error('Wait for the current seek to finish.');
    if (logging) throw Error('Wait for the receive to finish saving.');
    if (reading) throw Error('Wait for the jersey check to finish.');
    if (strict && corners) throw Error('Finish marking the court first.');
    if (action==='paris_preset') return preset(strict,signal);
    video.pause();
    const t=time();
    sync(t);
    if (!active) throw Error('Save a starting lineup at or before this frame first.');
    if (action==='log_receive') return logReceive(strict,signal);
    if (action==='substitute') {
      const {side,zone,label,passer=false}=args;
      const team=side==='near'?active:active.far;
      if (!team) throw Error('Save a lineup for this side first.');
      const slot=team.players.findIndex(p=>p.zone===zone);
      const outgoing=team.players[slot],incoming=player(label,passer);
      if (!outgoing || outgoing.libero) throw Error('Return the original player before replacing a libero.');
      const regular=team.players.find(p=>p.libero)?.replaced;
      if ([outgoing,regular,team.autoLibero?.player].some(p=>p && (p.label===incoming.label ||
          (incoming.number && incoming.number===p.number)))) {
        throw Error('Choose a different player who is outside the current lineup and libero exchange.');
      }
      record({type:'sub',side,slot,player:incoming},strict);
      status(incoming.label+' replaced '+outgoing.label+' in Z'+zone+' at '+stamp(t)+'.');
      return {action,time:t,side,zone,outgoing:outgoing.label,incoming:incoming.label,passer};
    }
    if (action==='undo_point') {
      const point=lastPoint();
      if (!point) throw Error('There is no point to undo at or before this frame.');
      update(data.events.filter(e=>e!==point.event),strict);
      status('Removed the point at '+stamp(point.event.t)+'.');
      return {action,time:point.event.t,side:point.event.winner};
    }
    if (history.some(({event})=>sameTime(event.t,t) && ['point','sideout'].includes(event.type))) {
      throw Error('Point already logged here. Undo it or advance to the next rally.');
    }
    if (upcoming(t)) {
      if (strict) throw Error('Saved match changes are ahead. Choose Score from here in Rally Lens or insert the point in the existing log using the + button.');
      return chooseScoring(args.side);
    }
    const previous=active;
    record({type:'point',winner:args.side},strict);
    const description=describePoint(previous,active);
    status(description);
    return {action,time:t,side:args.side,description};
  }
  const control=(action,args={},signal)=>perform(action,args,true,signal);
  const handle=(action,args={})=>()=>perform(action,args,false).catch(error=>status(error.message));
  $('wonNear').onclick=handle('point',{side:'near'});
  $('wonFar').onclick=handle('point',{side:'far'});
  $('undoPoint').onclick=handle('undo_point');
  $('ends').onclick=()=>{
    try {
      record({type:'ends'});
      status(active.team+' is now near. Check the lineups and starting server for the new set.');
    } catch(error) {status(error.message);}
  };
  function hasSetup() {
    return data.events.length || data.receives.length || data.corners || rows.some((row,i)=>
      row.keys?.length || (row.label!=null && row.label!==String(i+1)) || (row.pass!=null && row.pass!==(i>=3)));
  }
  function startMatch({near,far,serving,corners:floor}={}) {
    if (!data || !video.videoWidth || !video.paused || video.seeking || video.readyState<2) {
      throw Error('Open a recording and pause on a decoded frame first.');
    }
    if (logging || reading || corners) throw Error('Finish the current tracking edit first.');
    if (hasSetup()) throw Error('This recording already has setup or tracking. Edit it in Rally Lens instead.');
    if (!['near','far'].includes(serving)) throw Error('Choose which side serves first.');
    const zone=n=>Number.isInteger(n) && n>=1 && n<=6;
    const text=(s,max)=>typeof s==='string' && s.trim().length>0 && s.trim().length<=max;
    function lineup(spec) {
      if (!text(spec?.team,40)) throw Error('Enter a team name of 1 to 40 characters.');
      const {players,passers,rotation=1,setter,shirt,contrast,libero}=spec;
      if (!Array.isArray(players) || players.length!==6 || !players.every(name=>text(name,24))) {
        throw Error('Enter six regular players in zone order, each with a jersey or name of 1 to 24 characters.');
      }
      if (!zone(rotation) || (setter!==undefined && !zone(setter))) throw Error('Rotation and setter zone must be from 1 to 6.');
      if (!Array.isArray(passers) || !passers.every(zone) || new Set(passers).size!==passers.length) {
        throw Error('Enter distinct passing zones from 1 to 6.');
      }
      if ([shirt,contrast].some(c=>c!==undefined && !colours.includes(c))) throw Error('Choose a supported jersey colour.');
      const result={team:spec.team.trim(),rotation,shirt:colours.indexOf(shirt),contrast:colours.indexOf(contrast),
        players:players.map((name,i)=>({...player(name,passers.includes(i+1)),zone:i+1,role:setter===i+1?'S':undefined}))};
      if (libero!==undefined) {
        if (!zone(libero?.middle) || !text(libero.label,24)) throw Error('Enter a libero and a middle blocker’s zone from 1 to 6.');
        const middle=libero.middle-1,slots=[middle,(middle+3)%6];
        if (slots.includes(setter-1)) throw Error('The setter cannot also be an automatic middle blocker.');
        result.autoLibero={slots,player:player(libero.label,true)};
      }
      return result;
    }
    if (floor!==undefined) {
      if (!Array.isArray(floor) || floor.length!==4 || !floor.every(p=>[p?.x,p?.y].every(n=>Number.isFinite(n) && n>=0 && n<=1))) {
        throw Error('Use four court corners with x and y between 0 and 1.');
      }
      calibrate(floor);
    }
    const event={type:'start',id:crypto.randomUUID(),t:time(),serving,...lineup(near)};
    if (far!==undefined) event.far=lineup(far);
    // update validates both lineups and computes automatic exchanges before
    // storing the event and calibration together.
    update([event],true,floor ? floor.map(({x,y})=>({x,y})) : null);
    stopEditing();
    status('Saved the starting lineup at '+stamp(event.t)+'.');
    return {action:'start_match',time:event.t,near:event.team,far:event.far?.team,serving,calibrated:Boolean(floor)};
  }
  async function preset(strict,signal) {
    if (!parisRecording || !Number.isFinite(video.duration) || video.duration<=84) {
      throw Error('This preset needs the full France–Poland end-line recording.');
    }
    const existing=data.events.some(e=>e.paris);
    if (!existing && hasSetup()) {
      if (strict) throw Error('This recording has existing setup or tracking. Use the preset button in Rally Lens to review the change.');
      if (!confirm('Add both teams at 1:24 and use the end-line court for this recording? Your other timestamped edits will stay in place.')) return;
    }
    const original=data;
    go(84);
    if (video.seeking) await eventOnce(video,'seeked',()=>{});
    signal?.throwIfAborted();
    if (data!==original || !sameTime(time(),84) || (strict && !existing && hasSetup())) {
      throw Error('The recording or setup changed before the preset could be applied.');
    }
    if (!existing) {
      const event={...parisReceive(),id:crypto.randomUUID(),t:84,paris:true};
      update([...data.events,event],strict,endLine);
      $('preset').textContent='Go to 1:24';
      status('Poland #99 serves. Watch #11 release from Z6, then tap + France when they win the point.');
    }
    return {action:'paris_preset',time:84,installed:!existing};
  }
  $('preset').onclick=handle('paris_preset');
  function renderHistory(t) {
    const next=upcoming(t);
    $('savedScore').hidden=!next;
    $('upcoming').textContent=next?'Saved '+(next.event.type==='point'?'point':'lineup change')+' will replay at '+stamp(next.event.t)+'.':'';
    $('preset').textContent=data.events.some(e=>e.paris) ? 'Go to 1:24' : 'France–Poland · 1:24';
    $('notebook').hidden=!history.length && !data.receives.length && !data.logs?.length;
    const picker=$('scoreLogs');
    picker.hidden=!data.logs?.length;
    if (!picker.hidden) {
      const logs=[...data.logs,data].sort((a,b)=>a.log-b.log);
      picker.replaceChildren(...logs.map(item=>new Option('Log '+item.log+' · '+item.events.filter(e=>e.type==='point').length+' pts',item.log)));
      picker.value=String(data.log);
    }
    $('changes').replaceChildren();
    for (const item of history.slice().reverse()) {
      const row=el('div',undefined,'controls');
      row.append(button(stamp(item.event.t),()=>go(item.event.t)),(item.event.t>t+.002?'Upcoming · ':'')+eventTitle(item),button('Undo',()=>{
        try {
          if (!confirm('Remove this lineup change and recompute the following rotations?')) return;
          update(data.events.filter(e=>e!==item.event));
          if(item.event.paris) $('preset').textContent='France–Poland · 1:24';
        } catch (error) {status(error.message);}
      }));
      $('changes').append(row);
    }
    renderReceives(t);
  }
  function renderReceives(t) {
    shownReceive=data.receives.findLast(r=>r.t<=t+.002);
    $('receives').replaceChildren();
    const items=data.receives.filter(r=>r.t<=t+.002 && (!$('same').checked || !active ||
      (r.team===active.team && r.rotation===active.rotation)));
    $('recap').textContent=items.length ?
      'Net at top · Mint rings are passers. Click a time to review the original frame.' :
      'No matching receives through this frame. Log receive saves a formation without changing service.';
    for (const r of items.slice().reverse()) {
      const card=el('article'), bar=el('div',undefined,'controls');
      const before=data.receives.findLast(p=>p.t<r.t && p.rotation===r.rotation && p.team===r.team);
      bar.append(button(stamp(r.t),()=>go(r.t)),r.team+' · R'+r.rotation,
        button('Remove',()=>{
          if (!confirm('Remove this serve receive from history?')) return;
          data.receives=data.receives.filter(item=>item!==r);
          save();
          sync(time(),true);
        }));
      card.append(bar,miniature(r),el('p','Passers · '+r.markers.filter(m=>m.passer).map(m=>m.label).join(', ')));
      const cue=receiveRead(r.markers,before);
      if (cue) card.append(el('p',cue,'comparison'));
      $('receives').append(card);
    }
  }
  function go(t) {
    video.pause();
    stopEditing();
    seek(t);
    $('stage').scrollIntoView({block:'nearest'});
  }
  $('same').onchange=()=>renderReceives(time());
  for (const id of ['shirt','contrast']) {
    $(id).add(new Option('Any colour','-1'));
    colours.forEach((colour,i)=>$(id).add(new Option(colour,i)));
  }
  for (let i=1;i<=6;i++) $('rotation').add(new Option('R'+i,i));
  for (const b of document.querySelectorAll('[data-close]')) b.onclick=()=>b.closest('dialog').close();
  function pause() {
    if (!video.videoWidth) {status('Open a recording first.');return false;}
    video.pause();
    return true;
  }
  let editing='near';
  function lineupFields() {
    const lines=Array.from($('starters').children);
    const libero=lines.find(line=>line.children[3].checked);
    const automatic=$('autoLibero').checked;
    $('returnField').hidden=!libero;
    $('liberoFields').hidden=!automatic;
    $('benchField').hidden=$('middleField').hidden=Boolean(libero);
    $('regular').required=automatic && Boolean(libero);
    $('bench').required=automatic && !libero;
    const zone=Number(libero?.children[0].value || $('middles').value);
    $('exchangeNote').textContent='The libero covers the middles in Z'+zone+' and Z'+((zone+2)%6+1)+'. The regular returns before moving up front and stays on to serve.';
    const setter=$('setter').value;
    $('setter').replaceChildren(new Option('Unspecified',''),...lines.map((line,i)=>
      new Option('Z'+line.children[0].value+' · '+line.children[1].value,i)));
    $('setter').value=setter;
  }
  for(let i=1;i<=3;i++) $('middles').add(new Option('Z'+i+' and Z'+(i+3),i));
  $('autoLibero').onchange=$('middles').onchange=lineupFields;
  function editTeam(side) {
    if (!pause()) return;
    editing=side;
    const near=side==='near', team=near?active:active?.far;
    $('lineupTitle').textContent=near?'Near-side lineup':'Far-side lineup';
    $('team').value=team?.team || '';
    $('rotation').value=team?.rotation || 1;
    $('shirt').value=team?.shirt ?? -1;
    $('contrast').value=team?.contrast ?? -1;
    $('serving').value=active?.serving || 'far';
    $('effective').textContent='Starts at '+stamp(time())+'. Use jersey numbers or include a name, like 17 Clévenot.';
    $('usePreset').checked=false;
    $('courtPreset').hidden=!near;
    const libero=team?.players.find(p=>p.libero);
    $('regular').value=libero?.replaced?.label || '';
    $('bench').value=team?.autoLibero?.player.label || '';
    $('autoLibero').checked=Boolean(team?.autoLibero);
    $('middles').value=team?.autoLibero ? Math.min(...team.autoLibero.slots.map(i=>team.players[i].zone)) : 2;
    $('teamError').textContent='';
    $('starters').replaceChildren();
    rows.forEach((row,i)=>{
      const p=team?.players[i] || (near?row:{label:String(i+1),pass:i>=3});
      const line=el('div',undefined,'starter'), zone=el('select'), label=el('input'), pass=el('input'), libero=el('input');
      for (let z=1;z<=6;z++) zone.add(new Option('Z'+z,z));
      zone.value=p.zone || i+1;
      label.value=p.label;
      label.maxLength=24;
      label.required=true;
      pass.type='checkbox'; pass.checked=p.pass;
      libero.type='radio'; libero.name='libero'; libero.checked=Boolean(p.libero);
      libero.onclick=()=>{pass.checked=true;$('autoLibero').checked=true;lineupFields();};
      zone.onchange=label.oninput=lineupFields;
      [zone,label,pass,libero].forEach((node,j)=>node.ariaLabel=['Zone','Jersey or name','Passer','Libero'][j]+' for row '+(i+1));
      line.append(zone,label,pass,libero);
      $('starters').append(line);
    });
    lineupFields();
    const setter=team?.players.findIndex(p=>p.role==='S');
    $('setter').value=setter>=0?setter:'';
    $('teamDialog').showModal();
  }
  $('editTeam').onclick=$('editNear').onclick=()=>editTeam('near');
  $('editFar').onclick=()=>editTeam('far');
  $('noLibero').onclick=()=>{
    const radio=$('starters').querySelector('[type=radio]:checked');
    if (radio) {
      radio.checked=false;
      const [,label,pass]=radio.parentElement.children;
      $('bench').value=label.value;
      label.value=$('regular').value;
      pass.checked=false;
      $('middles').value=(Number(radio.parentElement.firstChild.value)-1)%3+1;
    }
    $('autoLibero').checked=false;
    lineupFields();
  };
  $('teamForm').onsubmit=e=>{
    e.preventDefault();
    try {
      const old=editing==='near'?active:active?.far;
      const regular=old?.players.find(p=>p.libero)?.replaced;
      const returning=$('regular').value.trim();
      const players=Array.from($('starters').children,(line,i)=>{
        const [zone,label,pass,libero]=line.children;
        return {...player(label.value,pass.checked),zone:Number(zone.value),libero:libero.checked,
          role:$('setter').value===String(i)?'S':undefined,
          replaced:libero.checked && returning ?
            (regular?.label===returning ? regular : player(returning,false)) : null};
      });
      if (new Set(players.map(p=>p.zone)).size!==6) throw Error('Assign each zone exactly once.');
      if (!$('team').value.trim()) throw Error('Enter a team name.');
      const lineup={team:$('team').value.trim(),rotation:Number($('rotation').value),
        shirt:Number($('shirt').value),contrast:Number($('contrast').value),players};
      if ($('autoLibero').checked) {
        const libero=players.find(p=>p.libero);
        const zone=libero?.zone || Number($('middles').value);
        const slots=players.flatMap((p,i)=>(p.zone-zone)%3===0?[i]:[]);
        if(slots.some(i=>players[i].role==='S')) throw Error('The setter cannot also be an automatic middle blocker.');
        const previous=old?.autoLibero?.player;
        const label=libero?.label || $('bench').value.trim();
        lineup.autoLibero={slots,player:player(label,libero?.pass ?? (previous?.label===label ? previous.pass : true))};
      }
      const serving=$('serving').value;
      // Changing only the shirt colour should never freeze a future rotation
      // or reset the server if an earlier rally is subsequently corrected.
      const unchanged=old && serving===active.serving && old.team===lineup.team &&
        old.rotation===lineup.rotation && players.every((p,i)=>{
          const q=old.players[i];
          return p.label===q.label && p.zone===q.zone && p.pass===q.pass && !!p.libero===!!q.libero &&
            p.replaced?.label===q.replaced?.label && p.role===q.role;
        }) && lineup.autoLibero?.player.label===old.autoLibero?.player.label &&
        lineup.autoLibero?.slots.every(i=>old.autoLibero?.slots.includes(i))!==false;
      const event=unchanged ? {type:'kit',side:editing,shirt:lineup.shirt,contrast:lineup.contrast} :
        active ? {type:'team',side:editing,lineup,serving:serving===active.serving?undefined:serving} :
        {type:'start',...lineup,serving};
      timeline([...data.events,{...event,t:time()}]);
      if ($('usePreset').checked) { data.corners=endLine; $('grid').checked=true; }
      record(event);
      $('teamDialog').close();
      status(lineup.team+' saved. Use + for the team that wins each rally.');
    } catch(error) {$('teamError').textContent=error.message;}
  };
  $('rotate').onclick=()=>{
    try {
      if (history.some(({event})=>sameTime(event.t,time()) && ['sideout','point'].includes(event.type))) throw Error('Side-out already recorded here.');
      record({type:'sideout'});
      status('Advanced to R'+active.rotation+' at '+stamp(time())+'.');
    } catch(error) {status(error.message);}
  };
  $('sub').onclick=()=>{
    if (!pause()) return;
    $('subTeam').replaceChildren(new Option(active.team,'near'));
    if(active.far) $('subTeam').add(new Option(active.far.team,'far'));
    $('subTeam').onchange();
    $('incoming').value='';
    $('subError').textContent='';
    $('outgoing').onchange();
    $('subDialog').showModal();
  };
  const changingTeam=()=>$('subTeam').value==='far'?active.far:active;
  $('subTeam').onchange=()=>{
    $('outgoing').replaceChildren(...changingTeam().players.map((p,i)=>new Option('Z'+p.zone+' · '+p.label,i)));
    $('outgoing').onchange();
  };
  $('outgoing').onchange=()=>{
    const old=changingTeam().players[$('outgoing').value];
    $('changeType').value=old.libero?'return':'sub';
    $('newPass').checked=old.pass;
    $('changeType').onchange();
  };
  $('changeType').onchange=()=>{
    $('incomingFields').hidden=$('changeType').value==='return';
    if ($('changeType').value==='libero') $('newPass').checked=true;
  };
  $('subForm').onsubmit=e=>{
    e.preventDefault();
    try {
      const type=$('changeType').value,slot=Number($('outgoing').value);
      if (type==='libero' && !isBack(changingTeam().players[slot].zone)) throw Error('Choose a back-row player.');
      record({type,side:$('subTeam').value,slot,player:player($('incoming').value,$('newPass').checked)});
      $('subDialog').close();
      status('Lineup change recorded at '+stamp(time())+'.');
    } catch(error) {$('subError').textContent=error.message;}
  };
  function finishCourt() {
    corners=null;
    $('courtStep').hidden=true;
    $('calibrate').textContent='Mark court';
  }
  $('calibrate').onclick=()=>{
    if (corners) return finishCourt();
    if (!pause()) return;
    stopEditing();
    corners=[];
    $('courtStep').hidden=false;
    $('calibrate').textContent='Cancel';
    $('courtStep').textContent='1 / 4 · '+instructions[0];
  };
  function mark(p) {
    corners.push(p);
    if (corners.length<4) {
      $('courtStep').textContent=(corners.length+1)+' / 4 · '+instructions[corners.length];
      return;
    }
    try { calibrate(corners); }
    catch(error) { corners=[]; $('courtStep').textContent=error.message+' '+instructions[0]; return; }
    data.corners=corners;
    $('grid').checked=true;
    finishCourt();
    save();
    sync(time(),true);
  }
  function drawCourt(ctx,w,h) {
    if (!corners && (!$('grid').checked || !current.court)) return;
    ctx.save();
    ctx.strokeStyle='#ffd67d';ctx.lineWidth=2;ctx.fillStyle=ctx.strokeStyle;
    const points=corners || data.corners;
    ctx.beginPath();
    for (const p of points) {ctx.lineTo(w*p.x,h*p.y);ctx.fillRect(w*p.x-3,h*p.y-3,6,6);}
    if (!corners) {
      ctx.closePath();
      const left=current.court.image(0,3),right=current.court.image(9,3);
      ctx.moveTo(left.x*w,left.y*h);ctx.lineTo(right.x*w,right.y*h);
    }
    ctx.stroke();
    ctx.restore();
  }
  function cancelScan() {
    reading?.abort();
    reading=null;
    $('read').disabled=false;
    $('readResult').textContent='';
  }
  $('read').onclick=async()=>{
    if (!pause() || reading) return;
    const token=reading=new AbortController();
    $('read').disabled=true;
    const message=text=>{ if (token===reading) $('readResult').textContent=text; };
    try {
      message('Finding near-side players…');
      const people=suggestions(await detectFrame(),[],current);
      if (token!==reading) return;
      if (!people.length) throw Error('No near-side detections. Try another frame.');
      if (!active.players.some(p=>p.number)) throw Error('Add jersey numbers to the lineup first.');
      message('Reading jerseys with OpenAI…');
      const raw=await readJerseys(video,people,token.signal);
      if (token!==reading) return;
      const identified=validReadings(raw,people,active.players);
      const points=fitLineup(searchLayout(),identified,current);
      const found=points?.filter(p=>p?.read).map(p=>'#'+p.read) || [];
      if (found.length) show(points);
      message(found.length?'Read '+found.join(', ')+'. Verify before accepting. Other labels are estimates.':
        'No unambiguous roster numbers. Try a clearer frame.');
    } catch (error) {message(error.message);}
    finally {if (token===reading) {reading=null;$('read').disabled=false;}}
  };
  async function logReceive(strict,signal) {
    const t=time(),team=active;
    if (strict && data.receives.some(r=>sameTime(r.t,t))) throw Error('A receive is already saved at this frame.');
    const lineup=markers();
    if (!lineup.some(m=>m.point)) throw Error('Wait for detections or place a ring first.');
    logging=true;
    $('log').disabled=true;
    try {
      // Detection only adds appearance samples. Placed rings work without it.
      const people=await detectFrame().catch(()=>[]);
      signal?.throwIfAborted();
      if (video.seeking || !sameTime(t,time()) || team!==active) throw Error('The frame or lineup changed before the receive could be saved.');
      const saved=lineup.map((m,i)=>{
        const p=m.point;
        const nearby=p && people.filter(person=>Math.hypot(person.x-p.x,person.y-p.y)<.043);
        const signature=nearby?.length===1 && !p.estimated ? nearby[0].appearance : null;
        return {...m,number:team.players[i].number,zone:team.players[i].zone,signature,
          metres:p && current.court?.metres(p)};
      });
      const receives=data.receives.filter(r=>!sameTime(r.t,t));
      receives.push({t,team:team.team,rotation:team.rotation,markers:saved});
      receives.sort((a,b)=>a.t-b.t);
      save({...data,receives},strict);
      accept();
      sync(t,true);
      const previous=receives.findLast(r=>r.t<t && r.team===team.team && r.rotation===team.rotation);
      status('Saved '+team.team+' R'+team.rotation+' at '+stamp(t)+'. '+receiveRead(saved,previous));
      return {action:'log_receive',time:t,team:team.team,rotation:team.rotation,count:saved.filter(m=>m.point).length};
    } finally {
      logging=false;
      $('log').disabled=false;
    }
  }
  $('log').onclick=handle('log_receive');
  function context(t) {
    if (!active) return {previous:[]};
    const {team,rotation,players}=active;
    const previous=data.receives.filter(r=>r.t<t-.002 && r.team===team && r.rotation===rotation).slice(-3);
    const far=active.far;
    const changes=history.filter(item=>item.event.t<=t+.002).slice(-5).map(item=>({seconds:item.event.t,event:eventTitle(item)}));
    return {team,rotation,players,serving:active.serving,changes,far:far && {team:far.team,rotation:far.rotation,players:far.players},previous:previous.map(r=>({...r,markers:r.markers.map(({signature,...m})=>m)}))};
  }
  function searchLayout() {
    const layout=expectedLayout(current,data.receives,time());
    if (!active.paris || data.receives.some(r=>r.t<=time() && r.team===active.team && r.rotation===active.rotation)) return layout;
    const template=parisShape(active);
    return template ? active.players.map(p=>template[p.zone-1]) : layout;
  }
  return {load,sync,mark,drawCourt,cancelScan,finishCourt,context,control,startMatch,
    get marking(){return Boolean(corners);},
    get policy(){return current;},
    get state(){return active;},
    get layout(){return active ? searchLayout() : null;},
    nextChange:a=>history.find(({event,state})=>event.t>a+.002 && state.period!==active?.period)?.event.t,
    changesDuring:(a,b)=>history.some(({event,state})=>event.t>a+.002 && event.t<=b+.002 && state.period!==stateAt(history,a)?.period),
    passer:(slot,pass)=>record({type:'pass',slot,pass}),
    refresh:()=>sync(time(),true)
  };
}
