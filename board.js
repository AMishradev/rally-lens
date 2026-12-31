import {zones} from './court.js';

// Both teams use camera-left x and positive depth from the net. An arrow
// can cross the net, so only its coordinates use negative depth on the far side.
const sides = ['far','near'];
const keys = sides.flatMap(side=>zones.map((_,i)=>side+(i+1)));
const nearKeys=keys.filter(key=>key.startsWith('near'));
const sideOf = key=>key.slice(0,-1);
const zoneOf = key=>Number(key.at(-1));
const sign = side=>side==='near' ? 1 : -1;
const clamp = (n,min,max)=>Math.max(min,Math.min(max,n));
const round = n=>Math.round(n*100)/100;
const boardX = x=>42+236*x/9;
const boardY = y=>210+19*y;
const signed = (key,[x,y])=>[x,sign(sideOf(key))*y];
const screen = ([x,y])=>[boardX(x),boardY(y)];
// Keep the surrounding service area visible. Clamping an off-screen
// projection to the nearest sideline would invent a location.
const isPoint = p=>Number.isFinite(p?.x) && Number.isFinite(p?.y) &&
  boardX(p.x)>=17 && boardX(p.x)<=303 && p.y>=0 && boardY(p.y)<=403;
const projectionState=p=>!p?'missing':p.estimated?'estimated':p.suggested?'suggested':'tracked';
const svgNS='http://www.w3.org/2000/svg';
const drawing = (name,attributes)=>{
  const node=document.createElementNS(svgNS,name);
  for (const [k,v] of Object.entries(attributes)) node.setAttribute(k,v);
  return node;
};
const icons = {
  expand:'M9 3H3v6M15 3h6v6M9 21H3v-6m12 6h6v-6',
  close:'M6 6l12 12M18 6 6 18',
  move:'M12 3v18M3 12h18M8.5 6.5 12 3l3.5 3.5M8.5 17.5 12 21l3.5-3.5M6.5 8.5 3 12l3.5 3.5M17.5 8.5 21 12l-3.5 3.5',
  draw:'M3 20C5 9 15 8 20 5m-8-2 9 2-3 9',
  undo:'M9 5 3 11l6 6M3 11h12a6 6 0 0 1 6 6v2',
  reset:'M3 4v6h6M3.5 10a9 9 0 1 1 2.3 8',
  frame:'M9 4H5a1 1 0 0 0-1 1v4m11-5h4a1 1 0 0 1 1 1v4M4 15v4a1 1 0 0 0 1 1h4m6 0h4a1 1 0 0 0 1-1v-4M10 8l6 4-6 4z',
  save:'M6 3h12v18l-6-4-6 4z',
  remove:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
};
const icon = name=>`<svg viewBox="0 0 24 24" class="tb-icon" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const control = (action,label,symbol,iconOnly=false)=>`<button type="button" data-tool="${action}" title="${label}" aria-label="${label}">${symbol?icon(symbol):''}${iconOnly?'':label}</button>`;

function startingLayout(serving) {
  const positions={};
  for (const key of keys) {
    const side=sideOf(key), zone=zoneOf(key);
    const [x,y]=zones[zone-1];
    positions[key]=[side==='near' ? x : round(9-x), zone===1 && side===serving ? 9.98 : y===2 ? 1.7 : y];
  }
  return {positions,routes:[]};
}

// Return only the adjacent positions in the row and the opposite-row partner.
// Left/right are always as drawn, including for the team facing the camera.
function neighbours(key,positions) {
  const side=sideOf(key),zone=zoneOf(key);
  const rows=side==='near' ? [[4,3,2],[5,6,1]] : [[2,3,4],[1,6,5]];
  const row=rows[0].includes(zone) ? 0 : 1;
  const col=rows[row].indexOf(zone);
  const [x,y]=positions[key];
  const result=[];
  function add(peer,limit,relation,crossed) {
    result.push({peer,limit,relation,crossed});
  }
  if (col>0) {
    const peer=side+rows[row][col-1];
    add(peer,'minX','right of',x<positions[peer][0]);
  }
  if (col<2) {
    const peer=side+rows[row][col+1];
    add(peer,'maxX','left of',x>positions[peer][0]);
  }
  const peer=side+rows[1-row][col];
  if (row) add(peer,'minY','deeper than',y<positions[peer][1]);
  else add(peer,'maxY','closer to the net than',y>positions[peer][1]);
  return result;
}

// Keep turns in a hand-drawn path and drop redundant samples. In particular,
// a straight route remains straight when the player moves to a new start.
function simplify(points) {
  if (points.length<3) return points;
  const [x,y]=points[0],[u,v]=points.at(-1),dx=u-x,dy=v-y;
  let best=.12,split=0;
  for (let i=1;i<points.length-1;i++) {
    const [px,py]=points[i];
    const t=clamp(((px-x)*dx+(py-y)*dy)/(dx*dx+dy*dy || 1),0,1);
    const distance=Math.hypot(px-x-dx*t,py-y-dy*t);
    if (distance>best) {best=distance;split=i;}
  }
  if (!split) return [points[0],points.at(-1)];
  return [...simplify(points.slice(0,split+1)).slice(0,-1),...simplify(points.slice(split))];
}

export function createBoard(container,{stamp,seek,status}) {
  const panel=document.createElement('section');
  panel.className='tactics-board';
  const modal=document.createElement('dialog');
  modal.className='tactics-modal';
  modal.setAttribute('aria-label','Expanded movement board');
  container.replaceChildren(panel,modal);
  const ball=`<svg class="tb-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 12Q10 7 14 2m-2 10q5 0 9 5m-9-5q-3 5-9 5M7 15Q3 8 9 3m3 4q7-1 10 6m-5 0q-2 7-9 8"/></svg>`;
  panel.innerHTML=`
    <div class="tb-tools" role="group" aria-label="Board tools">
      <div class="tb-modes">${control('move','Move','move')}${control('draw','Arrows','draw')}</div>
      ${control('undo','Undo','undo',true)}${control('reset','Reset','reset')}${control('expand','Expand board','expand',true)}
    </div>
    <div class="tb-floor">
      <svg class="tb-surface" viewBox="0 0 320 420" role="group" aria-label="Volleyball court, far team at top">
        <defs>
          <linearGradient id="tb-turf" x2="0" y2="1">
            <stop stop-color="#233e4a"/><stop offset=".5" stop-color="#20424b"/><stop offset="1" stop-color="#1a4245"/>
          </linearGradient>
          <pattern id="tb-dots" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r=".7" fill="#a4d2d7" opacity=".12"/></pattern>
          <marker id="tb-point" viewBox="0 0 12 12" markerWidth="5" markerHeight="5" refX="10" refY="6" orient="auto-start-reverse">
            <path d="M0 1 11 6 0 11 2.6 6Z" fill="context-stroke"/>
          </marker>
        </defs>
        <rect width="320" height="420" fill="url(#tb-dots)"/>
        <path d="M42 39h236v342H42z" fill="url(#tb-turf)"/>
        <path d="M42 153h236v114H42z" fill="#b4f1f6" opacity=".07"/>
        <g fill="none" stroke="#b5d2d6" stroke-width="1.5">
          <path d="M42 39h236v342H42zM42 153h236M42 267h236"/>
          <path d="M21 153h21m236 0h21M21 267h21m236 0h21" stroke-dasharray="4 3"/>
          <path d="M42 29v5M278 29v5M42 386v5M278 386v5"/>
        </g>
        <path d="M120.67 40v340m78.66-340v340" stroke="#aad4d8" stroke-opacity=".20" stroke-dasharray="2 5"/>
        <g class="tb-net">
          <path d="M27 210h266" stroke="#091a20" stroke-width="7"/>
          <path d="M27 210h266" stroke="#e6f6f7" stroke-width="2.5"/>
          <path d="M42 207v6m236-6v6" stroke="#ff856f" stroke-width="3"/>
          <circle cx="27" cy="210" r="4"/><circle cx="293" cy="210" r="4"/>
        </g>
        <g class="tb-court-text"><text x="21" y="146">3 m</text><text x="21" y="283">3 m</text>
          <text transform="translate(16 95) rotate(-90)">FAR</text><text transform="translate(16 324) rotate(-90)">NEAR</text>
          <text transform="translate(306 210) rotate(90)">NET</text>
        </g>
        <g class="tb-guides"></g><g class="tb-ghosts"></g><g class="tb-routes"></g><g class="tb-players"></g>
      </svg>
      ${sides.map(side=>`<div class="tb-team tb-${side}"><span></span><b>${ball} Serve</b></div>`).join('')}
    </div>
    <div class="tb-notes">
      <div class="tb-education">
        <div class="tb-live-summary" hidden></div>
        <div class="tb-explain" aria-live="polite"></div>
        <label class="tb-rules" hidden>Serve rules
          <select aria-label="Serve rules"><option value="new">FIVB 2025–28</option><option value="old">FIVB 2021–24</option></select>
        </label>
      </div>
      <div class="tb-commands">
        ${control('video','From video','frame')}
        <button type="button" data-tool="live" aria-pressed="false" title="Follow near-side markers on video">Live</button>
        ${control('save','Save play','save')}
      </div>
      <form class="tb-save" hidden>
        <input type="text" maxlength="50" aria-label="Play name" autocomplete="off" placeholder="Play name">
        <button type="submit">Save</button>${control('cancel','Cancel','close',true)}
      </form>
      <div class="tb-library" hidden>
        <div><select aria-label="Saved plays"></select>${control('remove','Delete play','remove',true)}</div>
        <div>${control('compare','Compare')}${control('recall','Recall')}${control('seek','Go to frame')}</div>
      </div>
      <div class="tb-message" role="status"></div>
      <div class="tb-index"></div>
    </div>`;
  const find=sel=>panel.querySelector(sel);
  const tool=action=>find('[data-tool="'+action+'"]');
  const surface=find('.tb-surface'),players=find('.tb-players'),routes=find('.tb-routes');
  const guides=find('.tb-guides'),ghosts=find('.tb-ghosts'),explain=find('.tb-explain');
  const videoTool=tool('video'),liveTool=tool('live'),summary=find('.tb-live-summary');
  const library=find('.tb-library'),picker=find('.tb-library select'),form=find('form'),name=find('input');
  const rules=find('.tb-rules'),ruleChoice=rules.querySelector('select'),index=find('.tb-index');
  const message=text=>find('.tb-message').textContent=text;
  let storageKey,data,teams,serving,time,points,layout,layoutKey,history,selected;
  let mode,drag,pending,compare,latest,displayKey,live;
  const tokens={},roster={},teamLabels=Object.fromEntries(sides.map(side=>[side,find('.tb-team.tb-'+side)]));
  const pointFor=key=>signed(key,layout.positions[key]);
  const position=key=>screen(pointFor(key));
  const savedPlay=()=>data.plays[picker.selectedIndex];
  function save(draft=layout,strict=false) {
    const drafts={...data.drafts,[layoutKey]:structuredClone(draft)};
    try {localStorage.setItem(storageKey,JSON.stringify({...data,drafts}));}
    catch {
      if (strict) throw Error('Could not save the board in this browser. No changes made.');
      status('Browser storage is full. Board changes are only in memory.');
    }
    data.drafts=drafts;
  }
  function load(key) {
    storageKey=key ? key+':board' : 'rally:practice-board';
    data=null;
    try {data=JSON.parse(localStorage.getItem(storageKey));} catch {}
    if (!data?.drafts || !Array.isArray(data.plays)) data={drafts:{},plays:[]};
    displayKey=layoutKey=teams=drag=latest=null;
    live=false;
    mode='move';
    form.hidden=true;
    compare=false;
    message('');
    refreshLibrary();
    update({});
  }

  function update({near=null,far=null,serving:server=null,time:t=0,points:projected=[]}) {
    time=t;
    points=projected || [];
    const disableImport=!points.some(p=>isPoint(p) && !p.estimated);
    const disableLive=storageKey==='rally:practice-board' && !live && !points.some(isPoint);
    if (liveTool.disabled!==disableLive) liveTool.disabled=disableLive;
    if (videoTool.disabled!==disableImport) {
      videoTool.disabled=disableImport;
      videoTool.title=!disableImport ? 'Copy projected near-side markers from this frame' : 'Mark the court and place near-side video rings first';
    }
    if (teams?.near===near && teams?.far===far && server===serving && !latest) {
      if (live) followVideo();
      return;
    }
    if (drag) {
      latest={near,far,serving:server,time:t,points};
      return;
    }
    teams={near,far};
    serving=server;
    const key=JSON.stringify([near?.period,near?.team,near?.rotation,far?.period,far?.team,far?.rotation,serving]);
    ruleChoice.value=data.rules || (near?.paris ? 'old' : 'new');
    const display=JSON.stringify([key,ruleChoice.value,...sides.map(side=>teams[side]?.players.map(p=>[p.zone,p.label,p.number,p.libero,p.pass]))]);
    if (displayKey===display) {
      if (live) followVideo();
      return;
    }
    displayKey=display;
    if (key!==layoutKey) {
      layoutKey=key;
      layout=structuredClone(data.drafts[key]) || startingLayout(serving);
      history=[];
      selected=pending=null;
      compare=false;
      message('');
    }
    for (const side of sides) {
      const team=teams[side];
      const el=teamLabels[side];
      el.querySelector('span').textContent=team ? team.team+' · R'+team.rotation : side==='near'?'Near side':'Far side';
      el.querySelector('b').hidden=side!==serving;
      el.classList.toggle('tb-serving',side===serving);
      el.classList.remove('tb-shift');
      el.style.maxWidth='';
      for (const zone of [1,2,3,4,5,6]) roster[side+zone]=team?.players.find(p=>p.zone===zone);
    }
    buildPlayers();
    paint();
  }

  function buildPlayers() {
    players.replaceChildren();
    index.replaceChildren();
    for (const side of sides) {
      const group=document.createElement('div');
      group.className='tb-'+side;
      const title=document.createElement('strong');
      title.textContent=teams[side]?.team || (side==='near'?'Near side':'Far side');
      group.append(title);
      for (const key of keys.filter(key=>sideOf(key)===side)) {
        const p=roster[key],button=document.createElement('button');
        button.type='button';
        button.dataset.pick=key;
        const zone=document.createElement('span');
        zone.textContent='Z'+zoneOf(key);
        const label=document.createElement('span');
        label.textContent=p ? (p.libero?'L · ':'')+p.label : 'Zone '+zoneOf(key);
        button.append(zone,label);
        button.title=label.textContent;
        button.onclick=()=>{
          mode='move';
          pending=null;
          selected=key;
          players.append(tokens[key]);
          tokens[key].focus({preventScroll:true});
          paint();
        };
        group.append(button);
      }
      index.append(group);
    }
    for (const key of keys) {
      const p=roster[key],side=sideOf(key),zone=zoneOf(key),isServer=side===serving && zone===1;
      const identity=p?.number || p?.label?.slice(0,3) || 'Z'+zone;
      const label=[teams[side]?.team || (side==='far'?'Far':'Near'),p?.label,'zone '+zone,
        p?.libero && 'libero',isServer && 'server'].filter(Boolean).join(', ');
      const piece=tokens[key]=drawing('g',{'data-player':key,tabindex:0,role:'button','aria-label':label,
        class:'tb-player tb-'+side+(p?.libero?' tb-libero':'')});
      const title=drawing('title',{});
      title.textContent=label+' · Drag or use arrow keys';
      piece.append(title,drawing('circle',{r:21,class:'tb-halo'}),drawing('circle',{r:17,class:'tb-disc'}));
      const number=drawing('text',{y:5,class:identity.length>2?'tb-long':'tb-number'});
      number.textContent=identity;
      piece.append(number);
      if (p) {
        const badge=drawing('g',{class:'tb-badge'});
        badge.append(drawing('rect',{x:-11,y:-7,width:22,height:14,rx:5}));
        const zoneText=drawing('text',{y:3.4});
        zoneText.textContent='Z'+zone;
        badge.append(zoneText);
        piece.append(badge);
        if (p.libero) {
          const tag=drawing('text',{x:-13,y:-9,class:'tb-l'});
          tag.textContent='L';
          piece.append(tag);
        }
      }
      players.append(piece);
    }
  }

  function guide() {
    rules.hidden=true;
    guides.replaceChildren();
    explain.replaceChildren();
    if (live) {
      explain.textContent='Far side is a sketch. From video copies visible rings except estimates. Move returns to your drawing.';
      return [];
    }
    if (mode==='draw') {
      explain.textContent=pending ? 'Tap an endpoint to finish the arrow. Escape cancels.' :
        'Drag from a player or empty space. Tap an arrow to erase it.';
      return [];
    }
    if (!selected) {
      explain.textContent=compare ? 'Dashed marks show the saved play. Lines connect matching zones.' :
        'Drag players to move them. Select one to check overlap at the serve.';
      return [];
    }
    const side=sideOf(selected),p=roster[selected],isServing=side===serving;
    const free=isServing && ruleChoice.value==='new';
    const server=isServing && zoneOf(selected)===1;
    const links=server ? [] : neighbours(selected,layout.positions).filter(l=>!isServing || free || zoneOf(l.peer)!==1);
    rules.hidden=!isServing || server;
    const bounds={minX:0,maxX:9,minY:0,maxY:9};
    const intro=document.createElement('strong');
    intro.textContent=[p?.label,'Z'+zoneOf(selected),p?.libero?'Libero':'',p?.pass?'Passer':''].filter(Boolean).join(' · ');
    explain.append(intro);
    const flags=links.filter(link=>link.crossed);
    const result=document.createElement('b');
    result.textContent=server?'Server':free?'Serving':flags.length?'Check feet':'In order';
    result.className=free || server?'':flags.length?'tb-check':'tb-ok';
    intro.append(result);
    for (const link of links) {
      const [x,y]=layout.positions[link.peer];
      bounds[link.limit]=link.limit.endsWith('X')?x:y;
      const [x1,y1]=position(selected),[x2,y2]=position(link.peer);
      guides.append(drawing('line',{x1,y1,x2,y2,stroke:link.crossed && !free?'#ff9583':'#e8f8fb','stroke-width':2,'stroke-dasharray':'4 4'}));
    }
    if (server) {
      explain.append('Serve from behind the end line. For a jump serve, check the take-off. The server is exempt from overlap.');
    } else if (free) {
      explain.append('These links show rotation neighbours. The serving team may line up freely. For older matches, switch rules below.');
    } else {
      if (bounds.minX<=bounds.maxX) {
        const y1=boardY(sign(side)*bounds.minY),y2=boardY(sign(side)*bounds.maxY);
        guides.prepend(drawing('rect',{x:boardX(bounds.minX),y:Math.min(y1,y2),
          width:boardX(bounds.maxX)-boardX(bounds.minX),height:Math.abs(y1-y2),class:'tb-window'}));
      }
      const text=links.map(({peer,relation,crossed})=>{
        const span=document.createElement('span');
        const num=roster[peer]?.number;
        const zone='Z'+zoneOf(peer);
        span.textContent=relation+' '+(num?'#'+num+' ('+zone+')':zone);
        if (crossed) span.className='tb-check';
        return span;
      });
      explain.append(serving?'At serve contact, stay ':'When receiving, stay ');
      text.forEach((span,i)=>explain.append(i===0?'':i===text.length-1?' and ':', ',span));
      explain.append('. Level is OK. Check feet on film.');
    }
    return links;
  }

  function drawRoute(route,index,reference=null) {
    const coords=route.points.map(screen);
    const at=key=>reference ? screen(signed(key,reference.positions[key])) : position(key);
    if (route.from) coords[0]=at(route.from);
    // Stop at the rim so a pass to another player has a visible arrowhead.
    for (const key of keys) {
      const [x,y]=at(key);
      const distance=([u,v])=>Math.hypot(u-x,v-y);
      if (distance(coords.at(-1))>19) continue;
      while (coords.length>2 && distance(coords.at(-2))<20) coords.pop();
      if (coords.length<2 || distance(coords.at(-2))<20) return;
      const [u,v]=coords.at(-2),scale=20/distance([u,v]);
      coords[coords.length-1]=[x+(u-x)*scale,y+(v-y)*scale];
      break;
    }
    if (coords.length<2) return;
    const d='M'+coords.join(' L');
    const color=route.from?(sideOf(route.from)==='near'?'#84ffe1':'#ffd281'):'#f8fdff';
    const path=drawing('path',{d,fill:'none','stroke-linecap':'round','stroke-linejoin':'round',
      stroke:reference?'#d4dcff':color,'stroke-width':reference?2:2.6,'marker-end':'url(#tb-point)'});
    if (reference) return ghosts.append(path);
    routes.append(path);
    if (index!==undefined) routes.append(drawing('path',{d,fill:'none',stroke:'transparent',
      'stroke-width':15,'data-route':index}));
  }

  function projection(key) {
    const zone=zoneOf(key);
    const slot=teams.near ? teams.near.players.findIndex(p=>p.zone===zone) : zone-1;
    const p=points[slot];
    return isPoint(p) ? p : null;
  }

  // This is the video-frame path. Leave the sketch, history and player nodes
  // intact, and only update transforms or tracking states that have changed.
  function followVideo() {
    let tracked=0,estimated=0,suggested=0;
    const missing=[];
    for (const key of nearKeys) {
      const piece=tokens[key],p=projection(key);
      const state=projectionState(p);
      if (piece.dataset.projection!==state) {
        piece.dataset.projection=state;
        piece.querySelector('title').textContent=piece.ariaLabel+' · '+state;
        if (!p) piece.removeAttribute('transform');
      }
      if (!p) {
        missing.push('Z'+zoneOf(key));
        continue;
      }
      if (p.estimated) estimated++;
      else if (p.suggested) suggested++;
      else tracked++;
      const [x,y]=screen([p.x,p.y]);
      const transform='translate('+round(x)+' '+round(y)+')';
      if (piece.getAttribute('transform')!==transform) {
        piece.setAttribute('transform',transform);
        const badge=piece.querySelector('.tb-badge'),offset='translate(13 '+(y>361?-13:13)+')';
        if (badge && badge.getAttribute('transform')!==offset) badge.setAttribute('transform',offset);
      }
    }
    const text=missing.length===6 ? 'No near-side markers here. Check court setup and video rings.' :
      ['Near · '+tracked+' tracked',estimated && estimated+' estimated (amber)',suggested && suggested+' suggested (purple)',
        missing.length && 'Missing '+missing.join(', ')].filter(Boolean).join(' · ');
    if (summary.textContent!==text) summary.textContent=text;
  }

  function paint() {
    liveTool.setAttribute('aria-pressed',live);
    panel.classList.toggle('tb-watching',live);
    summary.hidden=!live;
    tool('move').setAttribute('aria-pressed',!live && mode==='move');
    tool('draw').setAttribute('aria-pressed',!live && mode==='draw');
    tool('undo').disabled=live || (!history.length && !pending);
    for (const action of ['reset','save','compare','recall','remove']) tool(action).disabled=live;
    tool('compare').setAttribute('aria-pressed',compare);
    surface.classList.toggle('tb-drawing',mode==='draw');
    const links=guide();
    for (const button of index.querySelectorAll('button')) {
      button.disabled=live;
      button.setAttribute('aria-pressed',button.dataset.pick===selected);
    }
    if (serving) {
      const [x]=position(serving+1);
      const label=teamLabels[serving];
      label.classList.toggle('tb-shift',serving==='near'?x<160:x>160);
      label.style.maxWidth=Math.min(60,(Math.max(x,320-x)-51)/3.2)+'%';
    }
    for (const key of keys) {
      const piece=tokens[key], [x,y]=position(key);
      piece.setAttribute('tabindex',live?-1:0);
      piece.setAttribute('aria-disabled',live);
      delete piece.dataset.projection;
      piece.querySelector('title').textContent=piece.ariaLabel+(live?' · Board position':' · Drag or use arrow keys');
      piece.setAttribute('transform',`translate(${x} ${y})`);
      piece.setAttribute('aria-pressed',selected===key);
      piece.querySelector('.tb-badge')?.setAttribute('transform',`translate(13 ${y>361?-13:13})`);
      const link=links.find(l=>l.peer===key);
      piece.classList.toggle('tb-muted',!!selected && selected!==key && !link);
      piece.classList.toggle('tb-peer',!!link);
      piece.classList.toggle('tb-crossed',!!link?.crossed && (sideOf(key)!==serving || ruleChoice.value==='old'));
    }
    ghosts.replaceChildren();
    routes.replaceChildren();
    if (live) return followVideo();
    if (compare && savedPlay()) {
      const reference=savedPlay().layout;
      reference.routes.forEach(route=>drawRoute(route,undefined,reference));
      for (const key of keys) {
        const [x,y]=screen(signed(key,reference.positions[key]));
        const [x2,y2]=position(key);
        if (Math.hypot(x-x2,y-y2)<2) continue;
        ghosts.append(drawing('line',{x1:x,y1:y,x2,y2}),drawing('circle',{cx:x,cy:y,r:21}));
        const label=drawing('text',{x,y:y+4});
        label.textContent='Z'+zoneOf(key);
        ghosts.append(label);
      }
    }
    layout.routes.forEach((route,i)=>drawRoute(route,i));
    if (pending) {
      const [cx,cy]=screen(pending.points[0]);
      routes.append(drawing('circle',{cx,cy,r:5,fill:'#fff'}));
    }
    if (drag?.route && drag.moved) drawRoute(drag.route);
  }

  function change(before,strict=false) {
    if (JSON.stringify(before)!==JSON.stringify(layout)) {
      try {save(layout,strict);}
      catch (error) {
        layout=before;
        paint();
        throw error;
      }
      history.push(before);
      if (history.length>50) history.shift();
    }
    paint();
  }
  function edit(fn,strict=false) {
    const before=structuredClone(layout);
    pending=selected=null;
    message('');
    fn();
    change(before,strict);
  }

  // Button clicks and external commands share the same sketch and undo stack.
  // Validate before exiting Live or changing the user's current selection.
  function applyEdit(action,args,strict) {
    if (!['move','route','reset','undo','snapshot'].includes(action)) throw Error('Unknown board action.');
    const place=action==='move' || action==='route';
    const fields=place ? ['side','zone','x','y'] : [];
    if (!args || typeof args!=='object' || Array.isArray(args) || Object.keys(args).some(k=>!fields.includes(k))) {
      throw Error('Unexpected board arguments.');
    }
    if (drag || (strict && pending)) throw Error('Finish the current board gesture first.');
    const {side,zone,x,y}=args;
    let key,target;
    if (place) {
      if (!sides.includes(side) || !Number.isInteger(zone) || zone<1 || zone>6) {
        throw Error('Choose the near or far side and a whole-number zone from 1 to 6.');
      }
      if (![x,y].every(value=>Number.isFinite(value) && value>=0 && value<=9)) {
        throw Error('Both x and y must be numbers from 0 to 9 metres.');
      }
      key=side+zone;
      target=bound(key,x,y);
      if (action==='route' && target.every((v,i)=>v===layout.positions[key][i])) {
        throw Error('Choose a route endpoint different from the player’s current position.');
      }
    }
    if (action==='undo' && !pending && !history.length) throw Error('There is no board edit to undo.');
    if (action==='snapshot' && !points.slice(0,6).some(p=>isPoint(p) && !p.estimated)) {
      throw Error('No usable near-side projections. Mark the court and place rings on this frame first.');
    }
    live=false;
    if (action==='undo') {
      if (pending) pending=null;
      else {
        save(history.at(-1),strict);
        layout=history.pop();
        selected=null;
      }
      message('');
      paint();
      return;
    }
    mode='move';
    if (action==='reset') compare=false;
    let count=0,suggested=0;
    edit(()=>{
      if (action==='reset') layout=startingLayout(serving);
      else if (action==='move') {
        layout.positions[key]=target;
        selected=key;
      } else if (action==='route') {
        layout.routes.push({from:key,points:[pointFor(key),signed(key,target)]});
      } else {
        points.forEach((p,i)=>{
          if (!isPoint(p) || p.estimated || i>=6) return;
          const slot='near'+(teams.near?.players[i]?.zone || i+1);
          layout.positions[slot]=bound(slot,p.x,p.y);
          count++;
          if (p.suggested) suggested++;
        });
      }
    },strict);
    if (action==='snapshot') {
      message('Copied '+count+' of 6 near-side positions at '+stamp(time)+'.'+
        (suggested?' Verify '+suggested+' suggested '+(suggested===1?'identity.':'identities.'):'')+
        (count<6?' Other markers kept their board positions.':''));
    }
  }
  function editBoard(action,args={}) {
    applyEdit(action,args,true);
    return structuredClone(context());
  }

  function cursor(event) {
    const {x,y}=new DOMPoint(event.clientX,event.clientY).matrixTransform(surface.getScreenCTM().inverse());
    return [round(clamp((x-42)*9/236,0,9)),round(clamp((y-210)/19,-10,10))];
  }
  function bound(key,x,y) {
    const side=sideOf(key);
    const depth=side===serving && zoneOf(key)===1 ? 10 : 9;
    return [round(clamp(x,0,9)),round(clamp(y,0,depth))];
  }
  surface.onpointerdown=e=>{
    if (live || drag || e.button!==0) return;
    e.preventDefault();
    const piece=e.target.closest('[data-player]'),key=piece?.dataset.player;
    const line=e.target.closest('[data-route]');
    const start=cursor(e);
    message('');
    if (mode==='move') {
      selected=key || null;
      if (!key) return paint();
      players.append(piece);
      piece.focus({preventScroll:true});
    } else if (line && !pending) {
      return edit(()=>layout.routes.splice(Number(line.dataset.route),1));
    }
    surface.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,start,key,before:structuredClone(layout),moved:false,
      client:[e.clientX,e.clientY],route:mode==='draw'?pending || {from:key,points:[key?pointFor(key):start]}:null};
    paint();
  };
  surface.onpointermove=e=>{
    if (drag?.id!==e.pointerId) return;
    const {key,start,client,route,before}=drag;
    if (!drag.moved && Math.hypot(e.clientX-client[0],e.clientY-client[1])<3) return;
    drag.moved=true;
    const [x,y]=cursor(e);
    if (route) {
      const last=route.points.at(-1);
      if (Math.hypot(last[0]-x,last[1]-y)>.35) route.points.push([x,y]);
    } else {
      const [x0,y0]=before.positions[key];
      layout.positions[key]=bound(key,x0+x-start[0],y0+sign(sideOf(key))*(y-start[1]));
    }
    paint();
  };
  function finish(e,cancel=false) {
    if (drag?.id!==e.pointerId) return;
    const {route,moved,before}=drag;
    drag=null;
    if (cancel) {
      layout=before;
      pending=null;
    } else if (route) {
      if (!moved && !pending) pending=route;
      else {
        const end=cursor(e),last=route.points.at(-1);
        if (Math.hypot(last[0]-end[0],last[1]-end[1])>.02) route.points.push(end);
        if (route.points.length>1) {
          route.points=simplify(route.points);
          layout.routes.push(route);
        }
        pending=null;
      }
    }
    change(before);
    if (latest) {
      const next=latest;
      latest=null;
      update(next);
    }
  }
  surface.onpointerup=e=>finish(e);
  surface.onpointercancel=surface.onlostpointercapture=e=>finish(e,true);
  surface.onkeydown=e=>{
    const key=e.target.dataset.player;
    if (live || !key) return;
    const arrow={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowDown:[0,1],ArrowUp:[0,-1]}[e.key];
    if (!arrow && !['Enter',' '].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const before=structuredClone(layout);
    if (mode==='draw' && !arrow) {
      if (pending) {
        if (pending.from!==key) layout.routes.push({...pending,points:[pending.points[0],pointFor(key)]});
        pending=null;
      } else pending={from:key,points:[pointFor(key)]};
    } else {
      mode='move';
      pending=null;
      selected=key;
      if (arrow) {
        const [x,y]=layout.positions[key],step=e.shiftKey?1:.25;
        layout.positions[key]=bound(key,x+step*arrow[0],y+step*arrow[1]*sign(sideOf(key)));
      }
    }
    change(before);
  };
  panel.onkeydown=e=>{
    if (e.key==='Escape' && (selected || pending || !form.hidden || drag)) {
      e.preventDefault();
      if (drag) finish({pointerId:drag.id},true);
      selected=pending=null;
      form.hidden=true;
      paint();
    }
  };

  function refreshLibrary() {
    picker.replaceChildren(...data.plays.map((play,i)=>new Option(play.name,String(i))));
    library.hidden=!data.plays.length;
    tool('seek').hidden=storageKey==='rally:practice-board';
    if (savedPlay()) tool('seek').textContent=stamp(savedPlay().time);
  }
  ruleChoice.onchange=()=>{
    data.rules=ruleChoice.value;
    save();
    paint();
  };
  picker.onchange=()=>{
    tool('seek').textContent=stamp(savedPlay().time);
    message('');
    paint();
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const title=name.value.trim() || 'Play '+(data.plays.length+1);
    data.plays.unshift({name:title,time,layout:structuredClone(layout)});
    form.hidden=true;
    compare=false;
    save();
    refreshLibrary();
    paint();
    message('Saved '+title+(tool('seek').hidden?'':' at '+stamp(time))+'.');
  };
  modal.onclose=()=>{
    container.insertBefore(panel,modal);
    tool('expand').innerHTML=icon('expand');
    tool('expand').title=tool('expand').ariaLabel='Expand board';
    tool('expand').focus({preventScroll:true});
  };
  panel.onclick=e=>{
    const action=e.target.closest('[data-tool]')?.dataset.tool;
    if (!action || drag) return;
    message('');
    switch (action) {
      case 'expand':
        if (modal.open) return modal.close();
        modal.append(panel);
        tool('expand').innerHTML=icon('close');
        tool('expand').title=tool('expand').ariaLabel='Close expanded board';
        modal.showModal();
        break;
      case 'live':
        live=!live;
        mode='move';
        form.hidden=true;
        compare=false;
        pending=selected=null;
        break;
      case 'move': case 'draw':
        live=false;
        mode=action;
        pending=selected=null;
        break;
      case 'undo': case 'reset': case 'video':
        try {applyEdit(action==='video'?'snapshot':action,{},false);}
        catch (error) {message(error.message);}
        return;
      case 'save':
        form.hidden=false;
        name.value='Play '+(data.plays.length+1);
        name.select();
        return;
      case 'cancel':
        form.hidden=true;
        return;
      case 'remove':
        if (!confirm('Delete “'+savedPlay().name+'” from saved plays?')) return;
        data.plays.splice(picker.selectedIndex,1);
        compare=false;
        refreshLibrary();
        save();
        break;
      case 'compare':
        compare=!compare;
        pending=selected=null;
        mode='move';
        break;
      case 'recall':
        compare=false;
        mode='move';
        return edit(()=>{
          layout=structuredClone(savedPlay().layout);
          for (const key of keys) {
            if (layout.positions[key][1]>9 && sideOf(key)!==serving) layout.positions[key][1]=zones[zoneOf(key)-1][1];
          }
          message('Recalled '+savedPlay().name+' by zone for the current lineup.');
        });
      case 'seek':
        seek(savedPlay().time);
        return;
    }
    paint();
  };
  function context() {
    const source=live ? 'Near-side video projections. Far side is a tactical sketch.' : 'Editable tactical sketch';
    const result={source,live,time:live?time:undefined,serving,selected,rules:ruleChoice.selectedOptions[0].text,
      coordinates:'metres, x=0..9 from camera left, y=depth from net. For arrows only, far y is negative.',
      routes:live?[]:layout.routes.map(route=>({from:route.from,points:route.points.map((p,i)=>i===0 && route.from?pointFor(route.from):p)}))};
    for (const side of sides) result[side]={team:teams[side]?.team,rotation:teams[side]?.rotation,
      players:keys.filter(key=>sideOf(key)===side).map(key=>{
        const player={zone:zoneOf(key),label:roster[key]?.label};
        if (live && side==='near') {
          const p=projection(key);
          return p ? {...player,x:round(p.x),y:round(p.y),projection:projectionState(p),estimated:p.estimated || undefined,suggested:p.suggested || undefined} :
            {...player,x:null,y:null,projection:'missing'};
        }
        const [x,y]=layout.positions[key];
        return {...player,x,y};
      })};
    return result;
  }
  load(null);
  return {load,update,context,control:editBoard};
}
