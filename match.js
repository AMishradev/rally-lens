import {isBack,zones,calibrate} from './court.js';

export function numberOf(label) {
  return String(label).match(/(?:^|\s|#)(\d{1,2})(?=\s|$)/)?.[1] || '';
}

const sides=['near','far'];
const onSide=(state,side)=>side==='far' ? state?.far : state;

// The near lineup shares the top level with the match metadata for backwards
// compatibility. Only the team fields travel across the net on a change of ends.
function lineupOf({team,rotation,shirt,contrast,players,autoLibero}) {
  return {team,rotation,shirt,contrast,players,autoLibero};
}

function distinct(players) {
  const labels=new Set(), numbers=new Set();
  for (const p of players) {
    if (!p?.label?.trim() || labels.has(p.label) || (p.number && numbers.has(String(p.number)))) {
      throw Error('Use distinct names and jersey numbers for all players, including the libero.');
    }
    labels.add(p.label);
    if (p.number) numbers.add(String(p.number));
  }
}

function validate({players,autoLibero}) {
  if (players.length!==6 || new Set(players.map(p=>p.zone)).size!==6 ||
      players.some(p=>!Number.isInteger(p.zone) || p.zone<1 || p.zone>6)) {
    throw Error('Assign each zone exactly once.');
  }
  distinct(players);
  const liberos=players.filter(p=>p.libero);
  if (liberos.length>1 || liberos.some(p=>!isBack(p.zone))) {
    throw Error('Choose one back-row libero in zone 1, 5 or 6.');
  }
  if (!autoLibero) return;
  const {slots,player}=autoLibero;
  if (!Array.isArray(slots) || slots.length!==2 || !slots.every(i=>Number.isInteger(i) && players[i]) ||
      Math.abs(players[slots[0]].zone-players[slots[1]].zone)!==3) {
    throw Error('Choose two middle blockers opposite each other in the service order.');
  }
  // Check the regulars too, even when one is off the court for the libero.
  distinct([...players.map(p=>p.libero ? p.replaced : p),player]);
}

// Some earlier lineups only named the libero. Never invent a jersey number.
function backfill(players) {
  for (const p of players) {
    if (!p.libero || p.replaced?.label) continue;
    let label='Middle (unknown)';
    while (players.some(other=>other.label===label)) label+='?';
    p.replaced={label,number:'',pass:false};
  }
}

function restore(player) {
  return {...player.replaced,zone:player.zone};
}

function exchange(team,serving) {
  const {players,autoLibero}=team;
  const current=players.findIndex(p=>p.libero);
  if (current!==-1) {
    const p=players[current];
    // A manual replacement can stay on through the back row. In automatic
    // mode the regular must also be on court to serve from zone 1.
    if (isBack(p.zone) && !(autoLibero && serving && p.zone===1)) return;
    players[current]=restore(p);
  }
  if (!autoLibero) return;
  const slot=autoLibero.slots.find(i=>{
    const zone=players[i].zone;
    return isBack(zone) && !(serving && zone===1);
  });
  if (slot===undefined) return;
  const old=players[slot];
  players[slot]={...autoLibero.player,zone:old.zone,libero:true,replaced:old};
}

function editPlayer(team,event,serving) {
  const {players,autoLibero}=team;
  const {type,slot,player}=event;
  const old=players[slot];
  if (!old) throw Error('Choose a player in this lineup.');
  if (type==='pass') {
    old.pass=event.pass;
    if (old.libero && autoLibero) autoLibero.player.pass=event.pass;
  } else if (type==='return') {
    if (!old.libero) throw Error('Choose a libero to replace.');
    players[slot]=restore(old);
  } else {
    if (old.libero) throw Error('Return the original player before making this change.');
    const libero=type==='libero';
    if (libero && autoLibero) {
      if (serving && old.zone===1) throw Error('The libero cannot serve. Wait until the team loses service.');
      autoLibero.player={...player};
    }
    // Middle assignments belong to service-order slots. A regular substitute
    // in that slot will be the one restored on the next libero return.
    players[slot]={...player,zone:old.zone,libero,replaced:libero ? old : null};
    if (!libero && old.role && player.role===undefined) players[slot].role=old.role;
  }
}

function sameLineup(a,b) {
  return a && a.team===b.team && a.rotation===b.rotation && a.players.every((p,i)=>{
    const q=b.players[i];
    return p.zone===q.zone && p.label===q.label && p.number===q.number && !!p.libero===!!q.libero;
  });
}

export function advance(before,event) {
  const {type,side='near'}=event;
  const state=structuredClone(type==='start' ? event : before);
  if (!state) throw Error('Save a starting lineup first.');
  state.t=event.t;
  state.serving ??= 'far';
  const previousServe=state.serving;
  if (type==='team') {
    const edited=event.lineup && lineupOf(structuredClone(event.lineup));
    if (side==='far') state.far=edited;
    else if (edited) Object.assign(state,edited);
    else throw Error('Save a near lineup first.');
    state.serving=event.serving ?? state.serving;
  } else if (type==='ends') {
    if (!state.far) throw Error('Save both lineups before changing ends.');
    const near=lineupOf(state);
    Object.assign(state,lineupOf(state.far));
    state.far=near;
    state.serving=state.serving==='near' ? 'far' : 'near';
  }
  for (const name of sides) {
    const lineup=onSide(state,name);
    if (!lineup) continue;
    backfill(lineup.players);
    if (type==='start' || (type==='team' && name===side)) {
      validate(lineup);
      // Rebuild automatic assignments from the six regulars. The user may
      // have edited the middle slots or the libero while one was on court.
      if (lineup.autoLibero) lineup.players=lineup.players.map(p=>p.libero ? restore(p) : p);
    }
  }

  const target=onSide(state,side);
  if (type==='kit') {
    if (!target) throw Error('Save a lineup for this side first.');
    target.shirt=event.shirt;
    target.contrast=event.contrast;
  } else if (type==='point' || type==='sideout') {
    const winner=type==='point' ? event.winner : side;
    const gaining=onSide(state,winner);
    if (gaining && (type==='sideout' || winner!==state.serving)) {
      gaining.rotation=gaining.rotation%6+1;
      for (const p of gaining.players) p.zone=p.zone===1 ? 6 : p.zone-1;
    }
    state.serving=winner;
  } else if (['sub','libero','return','pass'].includes(type)) {
    if (!target) throw Error('Save a lineup for this side first.');
    editPlayer(target,event,state.serving===side);
  }
  if (!sides.includes(side) || !sides.includes(state.serving)) throw Error('Choose the near or far team.');
  for (const name of sides) {
    const team=onSide(state,name), previous=onSide(before,name);
    if (!team) continue;
    if (type==='start' || type==='sideout' || (type==='team' && name===side) ||
        (type!=='ends' && previousServe!==state.serving)) {
      exchange(team,state.serving===name);
    }
    validate(team);
    // Video paths follow actual personnel and zones, independently per team.
    if (type==='start' || type==='ends' || !sameLineup(previous,team)) {
      team.since=event.t;
      team.period=event.id;
    } else {
      team.since=previous.since;
      team.period=previous.period;
    }
  }
  return state;
}

export function describePoint(before,state) {
  const team=onSide(state,state.serving);
  const title=team?.team || (state.serving==='far' ? 'Far team' : 'Near team');
  const result=before?.serving===state.serving ? 'Point' : 'Side-out';
  const server=team?.players.find(p=>p.zone===1);
  const parts=[title,result];
  if (team) parts.push('R'+team.rotation,server.label+' serves');
  for (const side of sides) {
    const old=onSide(before,side), current=onSide(state,side);
    if (!old || !current) continue;
    current.players.forEach((p,i)=>{
      const was=old.players[i];
      if (p.libero && !was.libero) parts.push(current.team+' · L '+p.label+' in for '+was.label);
      if (!p.libero && was.libero) parts.push(current.team+' · '+p.label+' returns for L '+was.label);
    });
  }
  return parts.join(' · ');
}

// Recompute from recorded events, including when a reviewer inserts an earlier
// change. Validate the whole timeline before replacing a working one.
export function timeline(events) {
  let state=null;
  return events.slice().sort((a,b)=>a.t-b.t).map(event=>{
    state=advance(state,event);
    return {event,state};
  });
}

export function stateAt(history,t) {
  return history.findLast(item=>item.event.t<=t+.002)?.state || null;
}

// A scoring pass owns its events and receive samples. Keep the old pass
// outside the active timeline so a seek cannot replay either list into it.
export function scoreFrom(data,t,point=null) {
  const {logs=[],log=1,...current}=data;
  const events=current.events.filter(e=>e.t<=t+.002);
  if (point) events.push(point);
  return {...current,events,receives:current.receives.filter(r=>r.t<=t+.002),
    log:logs.length+2,logs:[...logs,{...current,log}]};
}

export function selectLog(data,number) {
  const {logs=[],...current}=data;
  const saved=logs.find(entry=>entry.log===number);
  if (!saved) throw Error('Choose a saved scoring log.');
  return {...saved,logs:[...logs.filter(entry=>entry!==saved),current]};
}

export function trackingPolicy(state, corners, examples) {
  const court=corners && calibrate(corners);
  if (!state) return {court};
  const players=state.players.map(p=>({...p,appearance:examples[JSON.stringify([state.team,p.label,p.number])]}));
  return {...state,players,court};
}

export function expectedLayout(policy,receives,time) {
  const previous=receives.findLast(r=>r.t<=time+.002 && r.team===policy.team && r.rotation===policy.rotation);
  return policy.players.map(player=>{
    const known=previous?.markers.find(m=>m.zone===player.zone)?.point;
    if (known && !known.estimated) return known;
    const [x,y]=zones[player.zone-1];
    return policy.court ? policy.court.image(x,y) : {x:.1+x*.8/9,y:.69+y*.255/9};
  });
}

// Readings are untrusted. Do not infer a number by elimination.
export function validReadings(raw,candidates,players) {
  const allowed=new Set(players.map(p=>p.number).filter(Boolean));
  if (!Array.isArray(raw)) throw Error('No jersey readings returned.');
  const valid=raw.filter(item=>item && Number.isInteger(item.index) && item.index>=0 &&
    item.index<candidates.length && allowed.has(String(item.number)));
  return candidates.map((p,index)=>{
    const found=valid.filter(item=>item.index===index);
    if (found.length!==1 || valid.filter(item=>String(item.number)===String(found[0].number)).length!==1) return p;
    return {...p,number:String(found[0].number)};
  });
}
