const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function handles({x,y,width,height}) {
  const right = x+width, bottom = y+height;
  const midX = x+width/2, midY = y+height/2;
  return [
    ['nw',x,y], ['n',midX,y], ['ne',right,y], ['e',right,midY],
    ['se',right,bottom], ['s',midX,bottom], ['sw',x,bottom], ['w',x,midY]
  ];
}

export function outline(ctx, area, editing) {
  const {width:w, height:h} = ctx.canvas;
  const x = area.x*w, y = area.y*h, width = area.width*w, height = area.height*h;
  ctx.save();
  if (editing) {
    ctx.fillStyle = 'rgba(3,12,18,.32)';
    ctx.beginPath();
    ctx.rect(0,0,w,h);
    ctx.rect(x,y,width,height);
    ctx.fill('evenodd');
  }
  ctx.strokeStyle = '#ffca57';
  ctx.lineWidth = 2;
  ctx.strokeRect(x,y,width,height);
  if (editing) {
    ctx.fillStyle = '#fff5d7';
    ctx.strokeStyle = '#73511c';
    ctx.lineWidth = 1;
    for (const [,hx,hy] of handles(area)) {
      ctx.fillRect(hx*w-4,hy*h-4,8,8);
      ctx.strokeRect(hx*w-4,hy*h-4,8,8);
    }
  }
  ctx.restore();
}

export function selectRegion(canvas, {enabled, get, preview, commit, pause}) {
  let drag;
  function coords(e) {
    const r = canvas.getBoundingClientRect();
    return {x:clamp((e.clientX-r.left)/r.width,0,1), y:clamp((e.clientY-r.top)/r.height,0,1)};
  }
  function hit(p, area) {
    if (!area) return 'new';
    for (const [handle,x,y] of handles(area)) {
      if (Math.abs(p.x-x)*canvas.width < 10 && Math.abs(p.y-y)*canvas.height < 10) return handle;
    }
    if (p.x >= area.x && p.x <= area.x+area.width && p.y >= area.y && p.y <= area.y+area.height) return 'move';
    return 'new';
  }
  canvas.onpointerdown = e => {
    if (!enabled() || !e.isPrimary || e.button !== 0) return;
    const start = coords(e), original = get();
    drag = {id:e.pointerId, start, original, mode:hit(start,original)};
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    const p = coords(e);
    if (!drag) {
      const mode = enabled() ? hit(p,get()) : 'new';
      canvas.style.cursor = mode === 'new' ? 'crosshair' : mode === 'move' ? 'move' : mode+'-resize';
      return;
    }
    if (e.pointerId !== drag.id) return;
    const {mode,original,start} = drag;
    const dx = p.x-start.x, dy = p.y-start.y;
    if (!drag.moved && Math.hypot(dx*canvas.width,dy*canvas.height) < 4) return;
    if (!drag.moved) pause();
    drag.moved = true;
    if (mode === 'new') {
      drag.area = {x:Math.min(p.x,start.x),y:Math.min(p.y,start.y),width:Math.abs(dx),height:Math.abs(dy)};
    } else if (mode === 'move') {
      drag.area = {...original,x:clamp(original.x+dx,0,1-original.width),y:clamp(original.y+dy,0,1-original.height)};
    } else {
      const {x,y,width,height} = original;
      const minX = 16/canvas.width, minY = 16/canvas.height;
      const left = mode.includes('w') ? clamp(x+dx,0,x+width-minX) : x;
      const top = mode.includes('n') ? clamp(y+dy,0,y+height-minY) : y;
      const right = mode.includes('e') ? clamp(x+width+dx,x+minX,1) : x+width;
      const bottom = mode.includes('s') ? clamp(y+height+dy,y+minY,1) : y+height;
      drag.area = {x:left,y:top,width:right-left,height:bottom-top};
    }
    preview(drag.area);
  };
  canvas.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const {area,original} = drag;
    drag = null;
    if (!area) return;
    if (area.width*canvas.width < 15 || area.height*canvas.height < 15) preview(original);
    else commit(area);
  };
  canvas.onlostpointercapture = e => {
    if (drag?.id === e.pointerId) {
      preview(drag.original);
      drag = null;
    }
  };
  canvas.ondblclick = e => {
    if (!enabled()) return;
    pause();
    const {x,y} = coords(e);
    commit({x:clamp(x-.2,0,.6),y:clamp(y-.2,0,.6),width:.4,height:.4});
  };
}

export function movablePanel(panel, handle, dock) {
  let drag;
  function move(x,y) {
    panel.classList.add('floating');
    dock.hidden = false;
    panel.style.left = clamp(x,6,window.innerWidth-panel.offsetWidth-6)+'px';
    panel.style.top = clamp(y,6,window.innerHeight-panel.offsetHeight-6)+'px';
  }
  handle.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary || e.target.closest('button')) return;
    const rect = panel.getBoundingClientRect();
    drag = {id:e.pointerId,x:e.clientX-rect.left,y:e.clientY-rect.top};
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = e => {
    if (drag?.id === e.pointerId) move(e.clientX-drag.x,e.clientY-drag.y);
  };
  handle.onlostpointercapture = () => { drag = null; };
  dock.onclick = () => {
    panel.classList.remove('floating');
    dock.hidden = true;
    panel.style.left = panel.style.top = '';
  };
  function constrain() {
    if (!panel.hidden && panel.classList.contains('floating')) move(panel.offsetLeft,panel.offsetTop);
  }
  window.addEventListener('resize',constrain);
  new ResizeObserver(constrain).observe(panel);
}
