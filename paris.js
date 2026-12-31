// Paris final, set one. At 1:24 in the end-line recording France has already
// lost its opening serve. The far team advanced once, so Huber serves.
import {numberOf} from './match.js';

const player=(label,pass=false,role)=>({label,number:numberOf(label),pass,role});
function side(team,rotation,shirt,names,libero,slots) {
  return {
    team,rotation,shirt,contrast:0,
    players:names.map((label,i)=>({...player(label,[0,3].includes(i),i===5?'S':undefined),
      zone:((i+7-rotation)%6)+1})),
    autoLibero:{player:player(libero,true),slots}
  };
}
export function parisReceive() {
  return {type:'start',serving:'far',
    ...side('France',1,4,['9 Ngapeth','1 Chinenyeze','4 Patry','17 Clévenot','14 Le Goff','11 Brizard'],'2 Grebennikov',[1,4]),
    far:side('Poland',2,8,['21 Fornal','99 Huber','6 Kurek','9 León','15 Kochanowski','19 Janusz'],'17 Zatorski',[1,4])
  };
}

// Six observed foot positions by SERVICE zone at the first two French receives.
// Use as search priors, except for the explicitly checked opening keyframe.
export function parisShape(state) {
  if (state?.team!=='France' || state.serving!=='far') return null;
  const setter=state.players.find(p=>p.role==='S');
  const layout={
    6:[[502,317],[523,283],[467,269],[154,323],[311,330],[385,283]],
    5:[[475,330],[536,286],[157,325],[110,283],[246,289],[313,325]]
  }[setter?.zone];
  return layout?.map(([x,y])=>({x:x/640,y:y/360})) || null;
}

// An explicit, hand-checked keyframe for the supplied recording. Other cuts
// may start at a different time or use a different camera.
export function openingMarkers(state,fileKey) {
  if (!state?.paris || state.period!==state.id || state.since!==84 || !fileKey.includes(',488922127,')) return null;
  const positions=parisShape(state);
  return positions && state.players.map(p=>positions[p.zone-1]);
}
