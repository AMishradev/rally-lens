import {isBack,zones,calibrate} from './court.js';

export function numberOf(label) {
  return String(label).match(/(?:^|\s|#)(\d{1,2})(?=\s|$)/)?.[1] || '';
}

function validate(players) {
  const labels=new Set(), numbers=new Set();
  let liberos=0;
  for (const p of players) {
    if (!p.label || labels.has(p.label) || (p.number && numbers.has(p.number))) {
      throw Error('Use six distinct names and jersey numbers.');
    }
    labels.add(p.label);
    if (p.number) numbers.add(p.number);
    if (p.libero && (++liberos>1 || !isBack(p.zone))) throw Error('Choose one back-row libero in zone 1, 5 or 6.');
  }
}

export function advance(before,event) {
  const state = event.type==='start' ? structuredClone(event) : structuredClone(before);
  if (!state) throw Error('Save a starting lineup first.');
  state.t=event.t;
  if (event.type!=='pass') {
    state.since=event.t;
    state.period=event.id;
  }
  if (event.type==='sideout') {
    state.rotation=state.rotation%6+1;
    state.players=state.players.map(player=>{
      const zone=player.zone===1 ? 6 : player.zone-1;
      if (player.libero && !isBack(zone)) {
        if (!player.replaced) throw Error('Enter the player returning for the libero before rotating.');
        return {...player.replaced,zone};
      }
      return {...player,zone};
    });
  } else if (event.type==='sub' || event.type==='libero' || event.type==='return') {
    const old=state.players[event.slot];
    if (event.type==='return') {
      if (!old.libero || !old.replaced) throw Error('Choose a libero with a recorded replacement.');
      state.players[event.slot]={...old.replaced,zone:old.zone};
    } else {
      if (old.libero) throw Error('Return the original player before making this change.');
      state.players[event.slot]={...event.player,zone:old.zone,libero:event.type==='libero',
        replaced:event.type==='libero' ? old : null};
    }
  } else if (event.type==='pass') state.players[event.slot].pass=event.pass;
  validate(state.players);
  return state;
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
