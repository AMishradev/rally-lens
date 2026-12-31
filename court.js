// Corners run left to right at the net, then right to left on the baseline.
// Compute a homography between the near 9 m square and normalized video pixels.
export const endLine = [[.126,.697],[.866,.697],[.957,.956],[.037,.956]].map(([x,y])=>({x,y}));

export function calibrate(corners) {
  const [a,b,c,d] = corners;
  for (let i=0;i<4;i++) {
    const p=corners[i], q=corners[(i+1)%4], r=corners[(i+2)%4];
    if ((q.x-p.x)*(r.y-q.y)-(q.y-p.y)*(r.x-q.x)<.006) throw Error('Click the four corners in the order shown.');
  }
  if (a.x>=b.x || d.x>=c.x || a.y>=d.y || b.y>=c.y) throw Error('Start at the left end of the net on the floor.');
  const dx=b.x-c.x, dy=b.y-c.y, ex=d.x-c.x, ey=d.y-c.y;
  const sx=a.x-b.x+c.x-d.x, sy=a.y-b.y+c.y-d.y;
  const g=(sx*ey-sy*ex)/(dx*ey-dy*ex), h=(dx*sy-dy*sx)/(dx*ey-dy*ex);
  const A=b.x*(1+g)-a.x, B=d.x*(1+h)-a.x, D=b.y*(1+g)-a.y, E=d.y*(1+h)-a.y;
  return {
    image(x,y) {
      const z=g*x+h*y+9;
      return {x:(A*x+B*y+9*a.x)/z,y:(D*x+E*y+9*a.y)/z};
    },
    metres({x,y}) {
      const u=A-x*g, v=B-x*h, w=D-y*g, z=E-y*h, det=u*z-v*w;
      return {x:9*((x-a.x)*z-(y-a.y)*v)/det,y:9*(u*(y-a.y)-w*(x-a.x))/det};
    }
  };
}

export const colours = ['Red','Yellow','Green','Cyan','Blue','Magenta','Black','Grey','White'];
export const zones = [[7.4,6.8],[7.4,2],[4.5,2],[1.6,2],[1.6,6.8],[4.5,6.8]];
export const isBack = zone=>[1,5,6].includes(zone);
export function onCourt(court,p,margin=.65) {
  const {x,y}=court.metres(p);
  return x>=-margin && x<=9+margin && y>=0 && y<=9+margin;
}

// The shirt histogram is normalized. Ambiguous kit evidence cannot by itself
// give a player the libero's identity. Reject clearly different uniforms.
export function kitFits(person,player,policy) {
  if (!policy?.team) return true;
  if (person.number && person.number!==player.number) return false;
  const expected = player.libero ? policy.contrast : policy.shirt;
  if (expected<0 || !person.shirt) return true;
  const other = player.libero ? policy.shirt : policy.contrast;
  const shirt=person.shirt;
  const score=shirt[expected] || 0;
  const dominant=Math.max(...shirt);
  if (expected!==8 && dominant>.44 && dominant-score>.26) return false;
  if (other>=0 && other!==expected && shirt[other]>.43 && shirt[other]>score+.17) return false;
  return score>=.16 || (score>=.07 && dominant<.39);
}

export function eligible(p,policy) {
  if (policy?.court && (p.frameHeight>.55 || !onCourt(policy.court,p))) return false;
  if (policy?.team && !policy.players.some(player=>kitFits(p,player,policy))) return false;
  return true;
}

export function appearanceDistance(a,b) {
  if (!a || !b) return 0;
  return a.reduce((sum,x,i)=>sum+Math.abs(x-b[i]),0)/6;
}
