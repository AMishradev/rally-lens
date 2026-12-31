import {eligible,kitFits,appearanceDistance,onCourt} from './court.js';
import {createByteTrackTracker} from 'supervision-js-trackers';

const clamp = value => Math.max(0, Math.min(1,value));
const distance = (a,b) => Math.hypot(a.x-b.x,(a.y-b.y)*.72);

function predict(track, t) {
  const dt = Math.min(.23, t-track.time);
  return {x:clamp(track.x+track.vx*dt),y:clamp(track.y+track.vy*dt)};
}

function matchCost(track, person, t) {
  if (track.player && !kitFits(person,track.player,track.policy)) return Infinity;
  const dt = t-track.time;
  const predicted = predict(track,t);
  const offset = Math.min(distance(predicted,person),distance(track,person)+.015);
  const limit = track.shirt ? Math.min(.15,.047+dt*.39) : .054;
  // A head/shoulder box during an overlap can put a ring halfway up a body.
  // Let the track coast until a box with credible feet returns.
  const ratio = track.height ? person.rect.height / track.height : 1;
  if (ratio < .72 && person.y < track.y-.045) return Infinity;
  if (!track.height && person.rect.height < 30) return Infinity;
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
  const sizeChange = track.height ? Math.min(.33,Math.abs(Math.log(ratio))*.45) : 0;
  const continuity = track.id !== undefined && track.id === person.id ? .14 : 0;
  const farCourt = Math.min(.5,Math.max(0,(track.floor-person.y)*6));
  const visual = appearanceDistance(track.player?.appearance || track.appearance,person.appearance);
  if (dt>.45 && visual>.72) return Infinity;
  return visual*.08 + farCourt + offset/limit + sizeChange + difference*.65 + (1-person.confidence)*.13 - continuity;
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
  // Use the shallowest of the marked players to penalize far-court detections.
  const anchors = points.filter(Boolean);
  const floor = anchors.length >= 4 ? Math.min(...anchors.map(p=>p.y)) - .045 : 0;
  const tracks = points.map((p,i) => p && {...p,time:start,vx:0,vy:0,floor:policy.court ? 0 : floor,policy,player:policy.players?.[i]});
  let frame = -1;
  return (people,time) => {
    people = people.filter(p=>eligible(p,policy));
    frame = Math.max(frame+1,Math.round((time-start)*12));
    const observations = people.map(({rect,confidence},detectionIndex) => ({rect,confidence,detectionIndex}));
    const result = tracker.update(observations,frame);
    for (const {detectionIndex,trackerId} of result.assignments) people[detectionIndex].id = trackerId;
    const matches = assign(tracks,people,time);
    return tracks.map((track,i) => {
      if (!track) return null;
      const dt = time - track.time;
      const person = matches[i];
      if (!person) {
        const estimate=predict(track,time);
        if (policy.court && !onCourt(policy.court,estimate)) return null;
        return dt <= .27 ? {...estimate,estimated:true} : null;
      }
      const {x,y,id,shirt} = person;
      if (track.shirt && dt > .01) {
        const blend = dt > .25 ? .15 : .55;
        track.vx = (1-blend)*track.vx + blend*(x-track.x)/dt;
        track.vy = (1-blend)*track.vy + blend*(y-track.y)/dt;
      }
      if (!track.appearance) track.appearance = person.appearance;
      if (!track.shirt) track.shirt = shirt;
      else if (person.confidence > .6) {
        track.shirt = track.shirt.map((value,i)=>.9*value + .1*shirt[i]);
      }
      track.height = track.height ? .8*track.height + .2*person.rect.height : person.rect.height;
      Object.assign(track,{x,y,time,id});
      if (track.player && dt>.55) track.suggested=true;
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
