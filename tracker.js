import {eligible,kitFits,appearanceDistance,onCourt} from './court.js';
import {createByteTrackTracker} from 'supervision-js-trackers';

const clamp = value => Math.max(0, Math.min(1,value));
const distance = (a,b) => Math.hypot(a.x-b.x,(a.y-b.y)*.72);

// Cancel timestamp round-off so a gap at 1:15:00 and one at 0:00
// take the same branch at a recovery threshold.
const elapsed=(now,then)=>Math.round((now-then)*1e6)/1e6;

function predict(track, t) {
  const dt = Math.min(.23,elapsed(t,track.time));
  return {x:clamp(track.x+track.vx*dt),y:clamp(track.y+track.vy*dt)};
}

// An airborne blocker or a detection cut off at the knees can appear to
// stand beyond the net. Use their torso for lateral motion only when a
// recently anchored track and the uniform support it. Never start new rings
// or assign the far court from these boxes.
function observationsFor(people,policy) {
  const candidates=[];
  for (const p of people) {
    if (eligible(p,policy)) {
      candidates.push({...p});
      continue;
    }
    if (!policy.court || !policy.team || !p.shirt || !p.appearance || p.confidence<.32 ||
        p.rect.height<24 || p.frameHeight>.55 || !(policy.shirt>=0)) continue;
    const m=policy.court.metres(p);
    if (m.y>=0 || m.y< -6 || m.x< -1.5 || m.x>10.5) continue;
    if (p.shirt[policy.shirt]<.43 || Math.max(p.appearance[policy.shirt],p.appearance[9+policy.shirt])<.45) continue;
    const left=policy.court.image(0,0), right=policy.court.image(9,0);
    const netY=left.y+(p.x-left.x)*(right.y-left.y)/(right.x-left.x);
    candidates.push({...p, y:netY+.001, clipped:true});
  }
  // Suppress an extra torso-only box with the same head as a full person.
  return candidates.filter(p=>!candidates.some(other=>other!==p &&
    other.rect.height > p.rect.height*1.16 && Math.abs(other.x-p.x)<.016 &&
    Math.abs(other.rect.y-p.rect.y)<other.rect.height*.14));
}

function groundPoint(track,person) {
  const partial=track.policy.court && track.height && person.appearance && person.rect.height / track.height < .82 &&
    person.y < track.y-.036 && Math.abs(person.x-track.x)<.053 &&
    Math.abs(person.rect.y-track.top)<track.height*.19;
  if (!person.clipped && !partial) return person;
  return {...person, y:Math.max(person.y, Math.min(track.y, person.y+(person.clipped ? .075 : .115))), clipped:true};
}

function matchCost(track, person, t) {
  if (track.player && !kitFits(person,track.player,track.policy)) return Infinity;
  const dt = elapsed(t,track.time);
  person=groundPoint(track,person);
  const predicted = predict(track,t);
  const offset = Math.min(distance(predicted,person),distance(track,person)+.035);
  if (person.clipped && (!track.player || track.player.libero || track.y-person.y>.028 ||
      elapsed(t,track.grounded)>1.2 || dt>.65 || offset>.065)) return Infinity;
  const limit = track.shirt ? Math.min(.17,.052+dt*.39) : Math.min(.125,.054+dt*.19);
  // A head/shoulder box during an overlap can put a ring halfway up a body.
  // Let the track coast until a box with credible feet returns.
  const ratio = track.height ? person.rect.height / track.height : 1;
  if (!person.clipped && ratio < .72 && person.y < track.y-.045) return Infinity;
  if (!track.height && !person.clipped && person.rect.height < 30) return Infinity;
  // Allow a longer recovery only for distinctive kit or an unambiguous
  // stored visual reference. Never revive a player by proximity alone.
  if (dt>1.45 || offset>limit) {
    if (!track.player || !track.policy.court || dt<.3 || dt>3 || offset>.32 || person.confidence<.6) return Infinity;
    const uniqueLibero=track.player.libero && track.policy.contrast>=0 &&
      track.policy.contrast!==track.policy.shirt && person.shirt[track.policy.contrast]>.5;
    const reference=track.player.appearance;
    const distinct=reference && person.appearance && appearanceDistance(reference,person.appearance)<.18 &&
      track.policy.players.every(p=>p===track.player || !kitFits(person,p,track.policy) ||
        (p.appearance && appearanceDistance(p.appearance,person.appearance)>.29));
    return uniqueLibero || distinct ? .6+offset : Infinity;
  }
  let difference = 0;
  if (track.shirt) {
    for (let i=0; i<person.shirt.length; i++) {
      difference += Math.abs(track.shirt[i]-person.shirt[i])/2;
    }
    if (difference > .75 || (dt > .5 && difference > .5)) return Infinity;
  }
  const sizeChange = track.height && !person.clipped ? Math.min(.33,Math.abs(Math.log(ratio))*.45) : 0;
  const continuity = track.id !== undefined && track.id === person.id ? .07 : 0;
  const visual = appearanceDistance(track.player?.appearance || track.appearance,person.appearance);
  if (dt>.45 && visual>.72) return Infinity;
  const torso = track.height && dt<.4 ? Math.min(.20, Math.abs(person.rect.y-track.top)/track.height*.4) : 0;
  // Depth changes much more slowly than box height in an end-line shot.
  // A second, stable depth reference helps keep a crossing passer from
  // taking the identity of the player approaching the net.
  const depth = track.policy.court && track.height ? Math.min(.27,Math.abs(person.y-track.depth)*2.5) : 0;
  return offset/limit + depth + torso + sizeChange + (person.clipped ? .11 : 0) +
    visual*.14 + difference*.5 + (1-person.confidence)*.11 - continuity;
}

// At most six named players. Each bit marks a player already assigned, so two
// markers can never claim the same person, even when they cross.
function assign(tracks, people, time, cost = matchCost) {
  const states = Array(1 << tracks.length);
  states[0] = {gain:0, matches:[]};
  for (const person of people) {
    const costs = tracks.map(track => track ? cost(track,person,time) : Infinity);
    for (let mask=states.length-1; mask>=0; mask--) {
      const state = states[mask];
      if (!state) continue;
      for (let i=0; i<tracks.length; i++) {
        const bit = 1 << i;
        if ((mask & bit) || costs[i] >= 1) continue;
        const gain = state.gain + 1 - costs[i];
        if (gain <= (states[mask|bit]?.gain ?? 0)) continue;
        const matches = state.matches.slice();
        matches[i] = person;
        states[mask|bit] = {gain,matches};
      }
    }
  }
  return states.reduce((best,state) => state.gain > best.gain ? state : best).matches;
}

export function createFormation(points, start, policy={}) {
  const tracker = createByteTrackTracker({
    minimumConsecutiveFrames:1, assignIdOnSpawn:true, frameRate:12,
    trackActivationThreshold:.36, highConfidenceDetectionThreshold:.36,
    minimumIouThreshold:.1, lostTrackBuffer:24
  });
  const anchors = points.filter(Boolean);
  const ys=anchors.map(p=>p.y), xs=anchors.map(p=>p.x);
  const wide=!policy.court && anchors.length>=4 && Math.min(...ys)>.55 && Math.max(...xs)-Math.min(...xs)>.34;
  // In a wide end-line view the marked front row is an upper bound on
  // the net. Leave room for approach steps when nobody is at the net yet.
  const floor=wide ? Math.min(Math.min(...ys)-.006, Math.max(...ys)-.20) : 0;
  const seed = (p,i,time) => p && {
    ...p,time,grounded:time,depth:p.y,vx:0,vy:0,policy,player:policy.players?.[i]
  };
  const tracks = points.map((p,i)=>seed(p,i,start));
  let frame = -1;
  return (people,time,edits=[]) => {
    // A correction for one jersey must not discard the motion and appearance
    // history of the other five, especially when one is momentarily hidden.
    for (const {index,key} of edits) tracks[index]=seed(key.p,index,time);
    people = observationsFor(people,policy).filter(p=>p.y>=floor);
    frame = Math.max(frame+1,Math.round((time-start)*12));
    const observations = people.map(({rect,confidence},detectionIndex) => ({rect,confidence,detectionIndex}));
    const result = tracker.update(observations,frame);
    for (const {detectionIndex,trackerId} of result.assignments) people[detectionIndex].id = trackerId;
    const matches = assign(tracks,people,time);
    return tracks.map((track,i) => {
      if (!track) return null;
      const dt = elapsed(time,track.time);
      const person = matches[i] && groundPoint(track,matches[i]);
      if (!person) {
        const estimate=predict(track,time);
        if (estimate.y<floor || (policy.court && !onCourt(policy.court,estimate))) return null;
        return dt <= .27 ? {...estimate,estimated:true} : null;
      }
      const {x,y,id,shirt} = person;
      if (track.shirt && dt > .01) {
        // At low live frame rates, react to real motion sooner. After a
        // longer loss, the first reacquired point is a weak velocity cue.
        const blend = dt > .55 ? .15 : dt > .15 ? .72 : .48;
        track.vx = (1-blend)*track.vx + blend*(x-track.x)/dt;
        track.vy = Math.max(-.34, Math.min(.34,(1-blend)*track.vy + blend*(y-track.y)/dt));
      }
      if (!track.appearance) track.appearance = person.appearance;
      if (!track.shirt) track.shirt = shirt;
      else if (person.confidence > .6) {
        track.shirt = track.shirt.map((value,i)=>.9*value + .1*shirt[i]);
      }
      if (!person.clipped) {
        track.height=track.height ? .8*track.height + .2*person.rect.height : person.rect.height;
        track.grounded=time;
      }
      track.depth += (dt>.15 ? .45 : .2)*(y-track.depth);
      Object.assign(track,{x,y,time,id,top:person.rect.y});
      if (track.player && dt>.55) track.suggested=true;
      if (person.clipped) return {x,y,estimated:true};
      return track.suggested ? {x,y,suggested:true} : {x,y};
    });
  };
}

// Unlabelled suggestions for an end-line wide shot. Never give a detection a
// jersey or connect it to the passing line without the user's placement.
export function suggestions(people, points, policy={}) {
  const occupied = points.filter(Boolean);
  const candidates = people.filter(p => eligible(p,policy) && p.confidence >= .40 && p.rect.height >= 30 &&
    (policy.court ? onCourt(policy.court,p,.25) : p.y >= .71 && p.x > .045 && p.x < .955));
  candidates.sort((a,b) => b.y-a.y || b.confidence-a.confidence);
  const hints = [];
  for (const person of candidates) {
    if (occupied.length + hints.length >= 6) break;
    if ([...occupied,...hints].some(p=>distance(p,person)<.045)) continue;
    hints.push(person);
  }
  return hints;
}

// Reuse the spatial arrangement, not motion history, across rallies. Minimize
// total displacement with a stronger depth weight to keep the two rows apart.
export function fitLineup(layout, people, policy={}) {
  const candidates = suggestions(people,[],policy);
  if (policy.team) {
    const slots=layout.map((point,i)=>({...point,player:policy.players[i]}));
    const matches=assign(slots,candidates,0,(slot,p)=>{
      if (!kitFits(p,slot.player,policy)) return Infinity;
      if (p.number) return 0;
      const distance=Math.hypot(slot.x-p.x,1.6*(slot.y-p.y));
      const visual=appearanceDistance(slot.player.appearance,p.appearance);
      return .12 + Math.min(.60,distance*.85) + visual*.47;
    });
    if (!matches.some(Boolean)) return null;
    return slots.map((_,i)=>{
      const person=matches[i];
      if (!person) return null;
      return {x:person.x,y:person.y,suggested:true,...(person.number ? {read:person.number} : {})};
    });
  }
  if (candidates.length < 3) return null;
  const matches = assign(layout,candidates,0,(slot,person)=>
    Math.min(.95,Math.hypot(slot.x-person.x,1.45*(slot.y-person.y))));
  return layout.map((slot,i)=>{
    const person = matches[i];
    if (person) return {x:person.x,y:person.y,suggested:true};
    // Keep the old slot as an explicit estimate, never as a new detection.
    if (candidates.some(p=>distance(slot,p)<.045)) return null;
    return {x:slot.x,y:slot.y,estimated:true,suggested:true};
  });
}
