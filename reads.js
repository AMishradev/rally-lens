import {isBack} from './court.js';

const tag=p=>p.number ? '#'+p.number : p.label;

// A horizontal gap is a replay cue. It says nothing about who is responsible
// for a serve or how much floor a player can actually cover.
export function seam(markers) {
  const passers=markers.filter(m=>m.passer);
  if (passers.length<2 || passers.some(m=>m.point?.estimated ||
    !Number.isFinite(m.metres?.x) || !Number.isFinite(m.metres?.y) ||
    m.metres.x<-.5 || m.metres.x>9.5 || m.metres.y<0 || m.metres.y>10)) return null;
  passers.sort((a,b)=>a.metres.x-b.metres.x);
  let best=null;
  for(let i=1;i<passers.length;i++) {
    const a=passers[i-1],b=passers[i];
    const width=b.metres.x-a.metres.x;
    if(!best || width>best.width) best={a,b,width};
  }
  return best;
}

export function receiveRead(markers,previous) {
  const gap=seam(markers);
  if(!gap) return '';
  const {a,b,width}=gap;
  const old=previous && seam(previous.markers);
  const delta=old && width-old.width;
  const change=old && Math.abs(delta)>=.25 ?
    ' The widest gap is about '+Math.abs(delta).toFixed(1)+' m '+(delta>0?'wider':'narrower')+' than last time.' : '';
  return tag(a)+' and '+tag(b)+' have the widest horizontal gap (~'+width.toFixed(1)+' m).'+change+' Watch who takes the seam.';
}

// The front-row list is taken from the rotation, independent of where someone
// stands to pass. A setter can also attack, so don’t label these the only hitters.
export function rotationRead(state) {
  if (!state) return '';
  const receiving=state.serving==='near' ? state.far : state;
  if (!receiving) return 'Watch the far-side setter. Where do they start, and who is available for the quick attack?';
  const setter=receiving.players.find(p=>p.role==='S');
  const front=receiving.players.filter(p=>!isBack(p.zone) && p!==setter).sort((a,b)=>b.zone-a.zone).map(tag);
  if(!setter) return receiving.team+' receive with '+front.join(', ')+' in the front row. Who drops back to pass?';
  const intro=receiving.team+' setter '+tag(setter)+' starts in Z'+setter.zone+'. ';
  return intro+(isBack(setter.zone) ?
    'Can they get to the net in time to use all three front-row hitters ('+front.join(', ')+')?' :
    'Watch for a setter attack, a set to '+front.join(' or ')+', or a back-row option.');
}
