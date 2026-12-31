import {createByteTrackTracker} from 'supervision-js-trackers';

const clamp = value => Math.max(0, Math.min(1,value));
const distance = (a,b) => Math.hypot(a.x-b.x,(a.y-b.y)*.72);

function predict(track, t) {
  const dt = Math.min(.32, t-track.time);
  return {x:clamp(track.x+track.vx*dt),y:clamp(track.y+track.vy*dt)};
}

function matchCost(track, person, t) {
  const dt = t-track.time;
  const offset = distance(predict(track,t),person);
  const limit = track.shirt ? Math.min(.16,.047+dt*.39) : .075;
  if (offset > limit || dt > .95) return Infinity;
  // A head/shoulder box during an overlap can put a ring halfway up a body.
  // Let the track coast until a box with credible feet returns.
  const ratio = person.rect.height / track.height;
  if (track.height && ratio < .66 && person.y < track.y-.045) return Infinity;
  let difference = 0;
  if (track.shirt) {
    for (let i=0; i<person.shirt.length; i++) {
      difference += Math.abs(track.shirt[i]-person.shirt[i])/2;
    }
    if (difference > .68) return Infinity;
  }
  const sizeChange = track.height ? Math.min(.33,Math.abs(Math.log(ratio))*.45) : 0;
  const continuity = track.id !== undefined && track.id === person.id ? .16 : 0;
  return offset/limit + sizeChange + difference*.72 + (1-person.confidence)*.13 - continuity;
}

// At most six named players. Each bit marks a player already assigned, so two
// markers can never claim the same person, even when they cross.
function assign(tracks, people, time) {
  const states = Array(1 << tracks.length);
  states[0] = {gain:0, matches:[]};
  for (const person of people) {
    const costs = tracks.map(track => track ? matchCost(track,person,time) : Infinity);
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

export function createFormation(points, start) {
  const tracker = createByteTrackTracker({
    minimumConsecutiveFrames:1, assignIdOnSpawn:true, frameRate:12,
    trackActivationThreshold:.36, highConfidenceDetectionThreshold:.36,
    minimumIouThreshold:.1, lostTrackBuffer:24
  });
  const tracks = points.map(p => p && {...p,time:start,vx:0,vy:0});
  let frame = -1;
  return (people,time) => {
    frame = Math.max(frame+1,Math.round((time-start)*12));
    const observations = people.map(({rect,confidence},detectionIndex) => ({rect,confidence,detectionIndex}));
    const result = tracker.update(observations,frame);
    for (const {detectionIndex,trackerId} of result.assignments) people[detectionIndex].id = trackerId;
    const matches = assign(tracks,people,time);
    return tracks.map((track,i) => {
      if (!track) return null;
      const dt = time - track.time;
      const person = matches[i];
      if (!person) return dt <= .27 ? {...predict(track,time),estimated:true} : null;
      const {x,y,id,shirt} = person;
      if (track.shirt && dt > .01) {
        const blend = dt > .25 ? .15 : .55;
        track.vx = (1-blend)*track.vx + blend*(x-track.x)/dt;
        track.vy = (1-blend)*track.vy + blend*(y-track.y)/dt;
      }
      if (!track.shirt) track.shirt = shirt;
      track.height = track.height ? .8*track.height + .2*person.rect.height : person.rect.height;
      Object.assign(track,{x,y,time,id});
      return {x,y};
    });
  };
}
