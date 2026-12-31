// Follow a patch just above each foot anchor in a reduced grayscale frame.
const W=384, R=6, D=10;
const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
export function sample(video){
  const h=Math.max(1,Math.round(W*video.videoHeight/video.videoWidth));canvas.width=W;canvas.height=h;
  ctx.drawImage(video,0,0,W,h);
  const rgba=ctx.getImageData(0,0,W,h).data,gray=new Uint8Array(W*h);
  for(let i=0;i<gray.length;i++)gray[i]=(rgba[i*4]+2*rgba[i*4+1]+rgba[i*4+2])/4;
  return {gray,h};
}
export function follow(point,prev,next){
  const lift=Math.round(next.h*.045), x=Math.round(point.x*W),y=Math.round(point.y*next.h)-lift;
  if(x<R||x>=W-R||y<R||y>=next.h-R)return null;
  let best=Infinity,shift;
  for(let dy=-D;dy<=D;dy++)for(let dx=-D;dx<=D;dx++){
    if(x+dx<R||x+dx>=W-R||y+dy<R||y+dy>=next.h-R)continue;
    let diff=0;
    for(let j=-R;j<=R;j+=2)for(let i=-R;i<=R;i+=2){
      const k=(y+j)*W+x+i;diff+=Math.abs(prev.gray[k]-next.gray[k+dy*W+dx]);
    }
    const score=diff/49+.12*(Math.abs(dx)+Math.abs(dy));
    if(score<best){best=score;shift={x:point.x+dx/W,y:Math.min(1,Math.max(0,point.y+dy/next.h))}}
  }
  return best<25?shift:null;
}
