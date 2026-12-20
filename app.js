
(function(){
'use strict';
var opened=null,remote=null;
var W=760,H=500;
var DRAFT_KEY='fireZoneSurveyDraftV50',QUEUE_KEY='fireZoneSubmissionsV50';
function $(id){return document.getElementById(id)}
function uid(){return 'fz_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,7)}
function clone(x){return JSON.parse(JSON.stringify(x))}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function snap(v){return Math.round(v/5)*5}
function wallLen(w){return Math.hypot(w.x2-w.x1,w.y2-w.y1)}
function safePointerCapture(el,id){try{if(el&&el.setPointerCapture)el.setPointerCapture(id)}catch(e){}}
function newFloor(name){return {id:uid(),name:name||'Ground Floor',status:'Not started',walls:[],doors:[],stairs:[],rooms:[],markers:[],notes:'',checks:{exits:false,panel:false,stairs:false},source:'',updatedAt:null,history:[],redo:[]}}
function newState(){return {id:uid(),customer:'',site:'',building:'',engineer:'',date:new Date().toISOString().slice(0,10),status:'Draft',activeFloor:0,floors:[newFloor('Ground Floor')]}}
function loadDraft(){try{var x=JSON.parse(localStorage.getItem(DRAFT_KEY));return x&&x.floors?x:newState()}catch(e){return newState()}}
function loadQueue(){if(opened)return [clone(opened)];try{return JSON.parse(localStorage.getItem(QUEUE_KEY))||[]}catch(e){return []}}
function saveQueue(q){if(opened){opened=clone(q[0]);return true}
  try{localStorage.setItem(QUEUE_KEY,JSON.stringify(q));return true}
  catch(e){$('verifyMessage').textContent='Office changes could not be saved. Check storage before continuing.';return false}
}
var lastDraft;
try{lastDraft=localStorage.getItem(DRAFT_KEY)}catch(e){}
var state=loadDraft(),queue=loadQueue(),tool='wall',drag=null,selected=null,pendingEngineerMarker=null,reviewId=null,reviewFloor=0,desktopTool='select',desktopDrag=null,desktopSelected=null;
var engineerView={zoom:1,cx:W/2,cy:H/2,pan:false},desktopView={zoom:1,cx:W/2,cy:H/2,pan:false};
function clamp(n,min,max){return Math.max(min,Math.min(max,n))}
function applyView(svg,v,labelId){
  var vw=W/v.zoom,vh=H/v.zoom;
  v.cx=vw>=W?W/2:clamp(v.cx,vw/2,W-vw/2);
  v.cy=vh>=H?H/2:clamp(v.cy,vh/2,H-vh/2);
  svg.setAttribute('viewBox',(v.cx-vw/2)+' '+(v.cy-vh/2)+' '+vw+' '+vh);
  if($(labelId))$(labelId).textContent=Math.round(v.zoom*100)+'%'
}
function changeZoom(svg,v,labelId,factor){
  v.zoom=clamp(v.zoom*factor,.5,5);applyView(svg,v,labelId)
}
function resetView(svg,v,labelId){v.zoom=1;v.cx=W/2;v.cy=H/2;v.pan=false;applyView(svg,v,labelId)}
function setPan(v,button,on){v.pan=on==null?!v.pan:!!on;if(button)button.setAttribute('aria-pressed',String(v.pan))}
function panMove(svg,v,d,e){
  var rect=svg.getBoundingClientRect(),vw=W/v.zoom,vh=H/v.zoom;
  v.cx=d.cx-(e.clientX-d.clientX)*(vw/rect.width);
  v.cy=d.cy-(e.clientY-d.clientY)*(vh/rect.height);
  applyView(svg,v,d.label)
}

var readyGeometry=new WeakMap();
function geometry(f){return JSON.stringify([f.walls,f.doors,f.stairs,f.rooms,f.markers,f.pending,f.labels])}
function floor(){return state.floors[state.activeFloor]}
function saveDraft(silent){
  state.siteRef=$('siteRef').value;state.customer=$('customer').value;state.site=$('site').value;state.building=$('building').value;state.engineer=$('engineer').value;
  var f=floor();f.notes=$('floorNotes').value;f.status=$('floorStatus').value;f.checks={exits:$('checkExits').checked,panel:$('checkPanel').checked,stairs:$('checkStairs').checked};f.updatedAt=new Date().toISOString();
  var fingerprint=geometry(f);
  if(readyGeometry.has(f)&&readyGeometry.get(f)!==fingerprint){
    $('floorStatus').value=f.status='In progress';state.status='Draft';
    $('surveyStatus').textContent='Draft';renderFloorTabs();updateReadiness()
  }
  if(f.status==='Ready')readyGeometry.set(f,fingerprint);else readyGeometry.delete(f);
  var raw=serialise(state);
  try{
    if(localStorage.getItem(DRAFT_KEY)!==lastDraft)throw Error('Draft changed in another tab. Export your copy before reloading.');
    localStorage.setItem(DRAFT_KEY,raw);lastDraft=raw;
    $('draftNote').textContent='Saved on this device · '+new Date().toLocaleTimeString();
    if(!silent)$('submitMessage').textContent=$('draftNote').textContent;
    $('draftNote').className='small';return true
  }catch(e){
    $('draftNote').className='notice warn';
    $('draftNote').textContent='Unsaved changes. '+(e.message.includes('another tab')?e.message:'Storage unavailable or full. Download a backup before closing.');
    $('submitMessage').textContent=$('draftNote').textContent;return false
  }
}
function serialise(value){return JSON.stringify(value,(k,v)=>k==='history'||k==='redo'?[]:v)}
function frame(f){
  return clone({walls:f.walls,doors:f.doors,stairs:f.stairs,rooms:f.rooms,markers:f.markers,pending:f.pending||null,labels:f.labels||null})
}
function snapshot(){
  var f=floor();f.history=f.history||[];f.history.push(frame(f));if(f.history.length>30)f.history.shift();f.redo=[]
}
function restoreStep(from,to){
  var f=floor();if(!f[from]?.length)return;
  f[to].push(frame(f));Object.assign(f,f[from].pop());selected=null;scanSelected=-1;
  showTextReview();renderEngineer();saveDraft(true);updateReadiness()
}
function undo(){restoreStep('history','redo')}
function redo(){restoreStep('redo','history')}

function setMode(mode){
  $('teamMode').classList.toggle('hidden',mode!=='team');$('modeTeam').classList.toggle('active',mode==='team');
  if(mode==='team'||mode==='engineer'){opened=null;remote=null;$('desktopWorkspace').classList.add('hidden')}
  $('officeShared').hidden=!remote;$('markVerified').hidden=!!remote;$('saveReview').hidden=!!remote;
  $('desktopMode').querySelector('.card').hidden=!!remote;
  for(const id of ['verifiedBy','preparedBy','revision'])$(id).readOnly=!!remote;

  $('engineerMode').classList.toggle('hidden',mode!=='engineer');$('desktopMode').classList.toggle('hidden',mode!=='desktop');$('finalMode').classList.toggle('hidden',mode!=='final');
  $('modeEngineer').classList.toggle('active',mode==='engineer');$('modeDesktop').classList.toggle('active',mode==='desktop');$('modeFinal').classList.toggle('active',mode==='final');
  if(mode==='desktop')renderQueue();if(mode==='final')populateFinal();
}
$('modeEngineer').onclick=function(){setMode('engineer')};$('modeDesktop').onclick=function(){if(remote){opened=remote=null;$('desktopWorkspace').classList.add('hidden')}setMode('desktop')};$('modeFinal').onclick=function(){setMode('final')};

function syncForm(){
  $('siteRef').value=state.siteRef||'';$('customer').value=state.customer||'';$('site').value=state.site||'';$('building').value=state.building||'';$('engineer').value=state.engineer||'';
  $('surveyStatus').textContent=state.status||'Draft';$('surveyStatus').className='pill '+(state.status==='Submitted'?'green':'orange');
  loadFloorForm();renderFloorTabs();renderEngineer();
}
function loadFloorForm(){
  selected=null;scanSelected=-1;scanDrag=null;drag=null;showTextReview();
  $('scanAddWall').setAttribute('aria-pressed','false');
  $('scanStatus').textContent=activeScan()?'Review saved walls below.':floor().source?'Photo attached. Review the drawing or scan again.':'Upload a sketch or draw below.';
  $('offers').replaceChildren();note('');if(activeScan()||floor().walls.length)setTool('select');
  var f=floor();$('submitTeam').textContent=state.returned?'Resubmit corrections':'Submit to shared office';if(f.status==='Ready')readyGeometry.set(f,geometry(f));$('floorNotes').value=f.notes||'';$('floorStatus').value=f.status||'Not started';$('checkExits').checked=!!f.checks.exits;$('checkPanel').checked=!!f.checks.panel;$('checkStairs').checked=!!f.checks.stairs;
  if(f.source){$('photoPreview').src=f.source;$('photoPreview').classList.remove('hidden');$('sourceBadge').textContent='Photo attached';$('sourceBadge').className='pill blue'}else{$('photoPreview').classList.add('hidden');$('sourceBadge').textContent='No source';$('sourceBadge').className='pill'}
}
function renderFloorTabs(){
  var h='';state.floors.forEach(function(f,i){h+='<button class="floorTab '+(i===state.activeFloor?'active':'')+'" data-fi="'+i+'"><b>'+esc(f.name)+'</b><span>'+esc(f.status)+'</span></button>'});$('floorTabs').innerHTML=h;
  Array.from($('floorTabs').querySelectorAll('[data-fi]')).forEach(function(b){b.onclick=function(){saveDraft(true);state.activeFloor=+b.dataset.fi;selected=null;loadFloorForm();renderFloorTabs();renderEngineer()}})
}
$('addFloor').onclick=function(){saveDraft(true);state.floors.push(newFloor('Floor '+state.floors.length));state.activeFloor=state.floors.length-1;selected=null;loadFloorForm();renderFloorTabs();renderEngineer()}
$('duplicateFloor').onclick=function(){saveDraft(true);var n=clone(floor());n.id=uid();n.name=floor().name+' Copy';n.status='In progress';n.history=[];n.redo=[];state.floors.push(n);state.activeFloor=state.floors.length-1;loadFloorForm();renderFloorTabs();renderEngineer()}
$('renameFloor').onclick=function(){var n=prompt('Floor name',floor().name);if(n&&n.trim()){floor().name=n.trim();renderFloorTabs();saveDraft(true)}}
$('deleteFloor').onclick=function(){if(state.floors.length===1){alert('At least one floor is required.');return}if(confirm('Delete '+floor().name+'?')){state.floors.splice(state.activeFloor,1);state.activeFloor=Math.max(0,state.activeFloor-1);selected=null;loadFloorForm();renderFloorTabs();renderEngineer();saveDraft(true)}}

function setTool(t){
  tool=t;selected=null;drag=null;Array.from(document.querySelectorAll('[data-tool]')).forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.tool===t))});
  var m={select:'Tap a wall to select it. Drag the orange end handles to change its length, or drag the wall itself to move it.',wall:'Drag to draw a horizontal or vertical wall. Existing walls stay fixed while you draw the next one.',angle:'Drag freely to draw an angled wall. Existing walls stay fixed.',arc:'Drag to create a curved wall. Existing walls stay fixed.',room:'Drag a rectangle to create a room outline.',door:'Tap close to a wall to place a single door.',doubleDoor:'Tap close to a wall to place a double door.',stairs:'Tap to place a staircase.',marker:'Tap the plan to place the selected fire-safety marker.'};
  $('toolHint').textContent=m[t]||'';renderEngineer()
}
Array.from(document.querySelectorAll('[data-tool]')).forEach(function(b){b.onclick=function(){pendingEngineerMarker=null;setTool(b.dataset.tool)}});
Array.from(document.querySelectorAll('[data-eng-marker]')).forEach(function(b){
  b.onclick=function(){
    pendingEngineerMarker=b.dataset.engMarker;
    tool='marker';selected=null;drag=null;
    Array.from(document.querySelectorAll('[data-tool]')).forEach(function(x){x.setAttribute('aria-pressed','false')});
    $('toolHint').textContent='Tap the plan to place '+pendingEngineerMarker+'. You can then use Select / move to drag, rotate or resize it.';
    renderEngineer()
  }
});

function svgPoint(svg,e){var p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;var q=p.matrixTransform(svg.getScreenCTM().inverse());return{x:Math.max(0,Math.min(W,snap(q.x))),y:Math.max(0,Math.min(H,snap(q.y)))}}
function lineWall(a,b,free){if(free)return{x1:a.x,y1:a.y,x2:b.x,y2:b.y,axis:'A'};if(Math.abs(b.x-a.x)>=Math.abs(b.y-a.y))return{x1:a.x,y1:a.y,x2:b.x,y2:a.y,axis:'H'};return{x1:a.x,y1:a.y,x2:a.x,y2:b.y,axis:'V'}}
function nearestWall(list,x,y){var best=null;list.forEach(function(w,i){if(w.type==='ARC')return;var dx=w.x2-w.x1,dy=w.y2-w.y1,L=dx*dx+dy*dy||1,t=Math.max(0,Math.min(1,((x-w.x1)*dx+(y-w.y1)*dy)/L)),qx=w.x1+t*dx,qy=w.y1+t*dy,d=Math.hypot(x-qx,y-qy);if(!best||d<best.d)best={i:i,x:qx,y:qy,d:d,angle:Math.atan2(dy,dx)*180/Math.PI}});return best}
function wallSvg(w,i,sel){
  var cls='wall '+(w.confidence==='review'?'review ':w.confidence==='medium'?'medium ':'')+(sel?'selected':'');
  var handles=sel?'<g class="wallHandles"><circle class="handle" data-kind="wallhandle" data-i="'+i+'" data-end="1" cx="'+w.x1+'" cy="'+w.y1+'" r="9"/><circle class="handle" data-kind="wallhandle" data-i="'+i+'" data-end="2" cx="'+w.x2+'" cy="'+w.y2+'" r="9"/></g>':'';
  if(w.type==='ARC')return '<g data-kind="wall" data-i="'+i+'"><path class="'+cls+'" fill="none" d="M'+w.x1+' '+w.y1+' Q'+w.cx+' '+w.cy+' '+w.x2+' '+w.y2+'"/><path class="wallHit" fill="none" d="M'+w.x1+' '+w.y1+' Q'+w.cx+' '+w.cy+' '+w.x2+' '+w.y2+'"/></g>'+handles;
  return '<g data-kind="wall" data-i="'+i+'"><line class="'+cls+'" x1="'+w.x1+'" y1="'+w.y1+'" x2="'+w.x2+'" y2="'+w.y2+'"/><line class="wallHit" x1="'+w.x1+'" y1="'+w.y1+'" x2="'+w.x2+'" y2="'+w.y2+'"/></g>'+handles;
}
function doorSvg(d,i,sel){
  var size=d.size||1,sw=d.swing===-1?-1:1,half=(d.type==='double'?28:22)*size;
  var depth=d.type==='double'?half:half*2,cls='door '+(sel?'selected':'');
  var out='<g data-kind="door" data-i="'+i+'" transform="translate('+d.x+' '+d.y+') rotate('+(d.angle||0)+')">';
  out+='<rect class="hitbox" x="'+(-half-5)+'" y="'+(Math.min(0,sw*depth)-5)+'" width="'+(2*half+10)+'" height="'+(depth+10)+'"/>';
  function leaf(h,c){var rad=Math.abs(c-h),y=sw*rad,flag=(c>h)===(sw>0)?1:0;
    return '<line class="'+cls+'" style="stroke-width:2.5" x1="'+h+'" y1="0" x2="'+h+'" y2="'+y+'"/><path class="door" style="stroke-width:1.3" d="M'+c+' 0 A'+rad+' '+rad+' 0 0 '+flag+' '+h+' '+y+'"/>';
  }
  if(d.type==='double')out+=leaf(-half,0)+leaf(half,0);
  else out+=d.hand===-1?leaf(half,-half):leaf(-half,half);
  if(sel)out+='<circle class="handle" data-kind="doorhandle" data-i="'+i+'" cx="'+(42*size)+'" cy="0" r="7"/>';
  return out+'</g>';
}
// Render actual openings in straight walls without deleting source geometry.
function wallsWithOpenings(f,w,i,sel){
  if(w.type==='ARC')return wallSvg(w,i,sel);
  var dx=w.x2-w.x1,dy=w.y2-w.y1,L=Math.hypot(dx,dy);if(!L)return wallSvg(w,i,sel);
  var ux=dx/L,uy=dy/L,gaps=[];
  (f.doors||[]).forEach(function(d){
    var q=nearestWall(f.walls,d.x,d.y);
    if(!q||q.i!==i||q.d>4)return;
    var a=(d.angle||0)*Math.PI/180;if(Math.abs(Math.sin(a-Math.atan2(dy,dx)))>.08)return;
    var t=(d.x-w.x1)*ux+(d.y-w.y1)*uy,h=(d.type==='double'?28:22)*(d.size||1);
    gaps.push([Math.max(0,t-h),Math.min(L,t+h)]);
  });
  if(!gaps.length)return wallSvg(w,i,sel);
  gaps.sort(function(a,b){return a[0]-b[0]});var pos=0,out='';
  function segment(a,b){if(b-a>.01)out+=wallSvg(Object.assign({},w,{x1:w.x1+a*ux,y1:w.y1+a*uy,x2:w.x1+b*ux,y2:w.y1+b*uy}),i,false)}
  gaps.forEach(function(g){segment(pos,g[0]);pos=Math.max(pos,g[1])});segment(pos,L);
  if(sel)out+='<circle class="handle" data-kind="wallhandle" data-i="'+i+'" data-end="1" cx="'+w.x1+'" cy="'+w.y1+'" r="9"/><circle class="handle" data-kind="wallhandle" data-i="'+i+'" data-end="2" cx="'+w.x2+'" cy="'+w.y2+'" r="9"/>';
  return out;
}
function stairSvg(s,i,sel,kind){
  var sc=s.size||1,z='',left=-22*sc,right=22*sc,top=-23*sc,step=9*sc;
  for(var n=0;n<6;n++)z+='<line x1="'+left+'" y1="'+(top+n*step)+'" x2="'+right+'" y2="'+(top+n*step)+'"/>';
  var handle=sel?'<circle class="handle" data-kind="stairhandle" data-i="'+i+'" cx="'+(30*sc)+'" cy="'+(34*sc)+'" r="9"/>':'';
  return '<g data-kind="'+(kind||'stairs')+'" data-i="'+i+'" transform="translate('+s.x+' '+s.y+') rotate('+(s.rot||0)+')"><rect class="hitbox" x="'+(-34*sc)+'" y="'+(-38*sc)+'" width="'+(68*sc)+'" height="'+(78*sc)+'"/><g class="stairs '+(sel?'selected':'')+'"><rect x="'+(-24*sc)+'" y="'+(-28*sc)+'" width="'+(48*sc)+'" height="'+(58*sc)+'"/>'+z+'<path d="M0 '+(22*sc)+'V'+(-18*sc)+'m0 0l'+(-6*sc)+' '+(8*sc)+'m'+(6*sc)+' '+(-8*sc)+'l'+(6*sc)+' '+(8*sc)+'" fill="none"/></g>'+handle+'</g>'
}
function markerSvg(m,i,sel){
  var label=esc(m.type),sc=m.size||1,w=Math.max(40,label.length*7+14)*sc,h=28*sc;
  var handle=sel?'<circle class="handle" data-kind="markerhandle" data-i="'+i+'" cx="'+(w/2+8)+'" cy="'+(h/2+8)+'" r="7"/>':'';
  if(m.scanText)return '<g data-kind="marker" data-i="'+i+'" transform="translate('+m.x+' '+m.y+') rotate('+(m.rot||0)+')"><rect class="hitbox" x="'+(-w/2)+'" y="'+(-h/2)+'" width="'+w+'" height="'+h+'"/><text x="0" y="0" text-anchor="middle" font-size="'+(13*sc)+'" font-weight="700" fill="#243541">'+label+'</text>'+handle+'</g>';
  return '<g data-kind="marker" data-i="'+i+'" transform="translate('+m.x+' '+m.y+') rotate('+(m.rot||0)+')"><rect class="hitbox" x="'+(-w/2-8)+'" y="'+(-h/2-8)+'" width="'+(w+16)+'" height="'+(h+16)+'"/><rect class="marker '+(sel?'selected':'')+'" x="'+(-w/2)+'" y="'+(-h/2)+'" rx="5" width="'+w+'" height="'+h+'"/><text x="0" y="'+(4*sc)+'" text-anchor="middle" font-size="'+(11*sc)+'" font-weight="700">'+label+'</text>'+handle+'</g>'
}
function roomSvg(r,i,sel){
  var cls='room zone'+(r.zone||0)+' '+(sel?'selected':''),
      lx=r.labelX!=null?r.labelX:r.x+r.w/2,ly=r.labelY!=null?r.labelY:r.y+r.h/2,
      label=esc(r.name||('Room '+(i+1)))+(r.zone?' · Z'+r.zone:''),
      lw=Math.max(54,String(r.name||('Room '+(i+1))).length*8+34);
  return '<g data-kind="room" data-i="'+i+'"><rect class="'+cls+'" x="'+r.x+'" y="'+r.y+'" width="'+r.w+'" height="'+r.h+'"/><rect class="hitbox" x="'+r.x+'" y="'+r.y+'" width="'+r.w+'" height="'+r.h+'"/><rect class="labelHit" data-kind="roomlabel" data-i="'+i+'" x="'+(lx-lw/2)+'" y="'+(ly-16)+'" width="'+lw+'" height="28"/><text class="roomLabel" x="'+lx+'" y="'+ly+'" text-anchor="middle">'+label+'</text></g>'
}

function renderEngineer(){
  var f=floor(),svg=$('engineerSvg'),s='<defs><pattern id="gridE" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0 L0 0 0 20" fill="none" stroke="#edf1f2" stroke-width="1"/></pattern></defs><rect width="760" height="500" fill="url(#gridE)"/>';
  if(f.source)s+='<image href="'+f.source+'" x="0" y="0" width="760" height="500" preserveAspectRatio="xMidYMid meet" opacity="'+(($('scanOpacity')?+$('scanOpacity').value:35)/100)+'"/>';
  f.rooms.forEach(function(r,i){s+=roomSvg(r,i,selected&&selected.kind==='room'&&selected.i===i)});
  f.walls.forEach(function(w,i){s+=wallsWithOpenings(f,w,i,selected&&selected.kind==='wall'&&selected.i===i)});
  f.doors.forEach(function(d,i){s+=doorSvg(d,i,selected&&selected.kind==='door'&&selected.i===i)});
  f.stairs.forEach(function(x,i){s+=stairSvg(x,i,selected&&selected.kind==='stairs'&&selected.i===i)});
  f.markers.forEach(function(x,i){s+=markerSvg(x,i,selected&&selected.kind==='marker'&&selected.i===i)});
  if(drag&&drag.type==='draw'){
    var w=lineWall(drag.start,drag.now,tool==='angle');
    if(tool==='arc'){var mx=(drag.start.x+drag.now.x)/2,my=(drag.start.y+drag.now.y)/2,dx=drag.now.x-drag.start.x,dy=drag.now.y-drag.start.y,L=Math.hypot(dx,dy)||1,cx=mx-dy/L*35,cy=my+dx/L*35;s+='<path class="guide" d="M'+drag.start.x+' '+drag.start.y+' Q'+cx+' '+cy+' '+drag.now.x+' '+drag.now.y+'"/>'}
    else if(tool==='room'){var x=Math.min(drag.start.x,drag.now.x),y=Math.min(drag.start.y,drag.now.y),rw=Math.abs(drag.now.x-drag.start.x),rh=Math.abs(drag.now.y-drag.start.y);s+='<rect class="guide" x="'+x+'" y="'+y+'" width="'+rw+'" height="'+rh+'"/>'}
    else s+='<line class="guide" x1="'+w.x1+'" y1="'+w.y1+'" x2="'+w.x2+'" y2="'+w.y2+'"/>'
  }
  var sp=activeScan();if(sp)sp.walls.forEach(function(w,i){
    var active=i===scanSelected,col=active?'#ed6a32':w.confidence==='review'?'#a12c76':'#1769aa';
    s+='<line x1="'+w.x1+'" y1="'+w.y1+'" x2="'+w.x2+'" y2="'+w.y2+'" stroke="'+col+'" stroke-width="'+(active?3:2)+'" stroke-dasharray="5 3" pointer-events="none"/>';
    s+='<line data-kind="scanwall" data-i="'+i+'" x1="'+w.x1+'" y1="'+w.y1+'" x2="'+w.x2+'" y2="'+w.y2+'" stroke="transparent" stroke-width="14" vector-effect="non-scaling-stroke" pointer-events="stroke"/>';
    if(active)[1,2].forEach(function(n){s+='<circle class="handle" data-kind="scanend" data-i="'+i+'" data-end="'+n+'" cx="'+w['x'+n]+'" cy="'+w['y'+n]+'" r="'+(8/engineerView.zoom)+'"/>'})
  });
  var tp=currentTextPreview();if(tp)tp.items.forEach(function(t){if(t.keep)s+='<text x="'+t.x+'" y="'+t.y+'" text-anchor="middle" font-size="13" fill="#1769aa" stroke="white" stroke-width="2" paint-order="stroke" pointer-events="none">'+esc(t.text)+'</text>'});
  svg.innerHTML=s;
  svg.querySelectorAll('[data-kind="wallhandle"],[data-kind="scanend"]').forEach(el=>svg.appendChild(el));
  reviewScanUI();applyView(svg,engineerView,'engZoomLabel');
  $('drawingStats').textContent=f.walls.length+' walls · '+f.rooms.length+' rooms · '+f.doors.length+' doors · '+f.stairs.length+' stairs';
  $('selectedInfo').textContent=selected?(selected.kind==='wall'?'Wall selected. Drag either orange end handle to change its length; drag the line itself to move the whole wall.':selected.kind+' selected. Drag it directly or use the controls below.'):'Nothing selected.';
  updateReadiness();syncEngineerSizeControls()
}
function syncEngineerSizeControls(){
  var box=$('engineerSizeControls'),o=getSelected(),supported=!!(o&&selected&&(selected.kind==='door'||selected.kind==='stairs'||selected.kind==='marker'));
  box.classList.toggle('hidden',!supported);
  if(supported){
    var pct=Math.round((o.size||1)*100);
    $('engineerSizeRange').value=pct;$('engineerSizeNumber').value=pct;$('engineerSizeText').textContent=pct+'%'
  }
}
function setEngineerExactSize(value){
  var o=getSelected();if(!o||!selected||!(selected.kind==='door'||selected.kind==='stairs'||selected.kind==='marker'))return;
  var pct=clamp(parseInt(value,10)||100,25,300);snapshot();o.size=pct/100;renderEngineer();saveDraft(true)
}
function getSelected(){
  if(!selected)return null;var f=floor();var a=selected.kind==='wall'?f.walls:selected.kind==='door'?f.doors:selected.kind==='stairs'?f.stairs:selected.kind==='room'?f.rooms:f.markers;return a[selected.i]
}
function alterSize(dir){
  var o=getSelected();if(!o)return;snapshot();
  if(selected.kind==='wall'){var resize={base:frame(floor()),orig:clone(o),end:2};var dx=o.x2-o.x1,dy=o.y2-o.y1,L=Math.hypot(dx,dy)||1,factor=dir>0?1.12:.88;o.x2=o.x1+dx/L*L*factor;o.y2=o.y1+dy/L*L*factor;if(o.type==='ARC'){o.cx=(o.x1+o.x2)/2;o.cy=(o.y1+o.y2)/2+30}linkWall(resize,o);checkDrag(resize)}
  else if(selected.kind==='room'){o.w=Math.max(20,o.w+(dir>0?10:-10));o.h=Math.max(20,o.h+(dir>0?10:-10))}
  else if(selected.kind==='door'||selected.kind==='stairs'||selected.kind==='marker'){o.size=Math.max(.55,Math.min(2.5,(o.size||1)+(dir>0?.12:-.12)))}
  renderEngineer();saveDraft(true)
}
$('shorter').onclick=function(){alterSize(-1)};$('longer').onclick=function(){alterSize(1)}
$('engineerSizeRange').oninput=function(){setEngineerExactSize(this.value)}
$('engineerSizeNumber').onchange=function(){setEngineerExactSize(this.value)}
$('flipDoor').onclick=function(){var o=getSelected();if(!o||selected.kind!=='door'){$('selectedInfo').textContent='Select a door first.';return}snapshot();o.swing=(o.swing===-1?1:-1);renderEngineer();saveDraft(true)}
$('handDoor').onclick=function(){var o=getSelected();if(!o||selected.kind!=='door'){$('selectedInfo').textContent='Select a door first.';return}snapshot();o.hand=(o.hand===-1?1:-1);renderEngineer();saveDraft(true)}
$('toggleDoorType').onclick=function(){var o=getSelected();if(!o||selected.kind!=='door'){$('selectedInfo').textContent='Select a door first.';return}snapshot();o.type=(o.type||'single')==='double'?'single':'double';renderEngineer();saveDraft(true)}
$('renameRoom').onclick=function(){var o=getSelected();if(!o||selected.kind!=='room'){$('selectedInfo').textContent='Select a room first.';return}var n=prompt('Room name',o.name||'Room');if(n&&n.trim()){snapshot();o.name=n.trim();renderEngineer();saveDraft(true)}}
$('rotateSelected').onclick=function(){var o=getSelected();if(!o)return;snapshot();if(selected.kind==='door')o.angle=(o.angle+90)%360;else if(selected.kind==='stairs'||selected.kind==='marker')o.rot=((o.rot||0)+90)%360;else if(selected.kind==='wall'){var mx=(o.x1+o.x2)/2,my=(o.y1+o.y2)/2,dx=(o.x2-o.x1)/2,dy=(o.y2-o.y1)/2;o.x1=mx+dy;o.y1=my-dx;o.x2=mx-dy;o.y2=my+dx;o.axis='A'}renderEngineer();saveDraft(true)}
$('duplicateSelected').onclick=function(){var o=getSelected();if(!o)return;snapshot();var f=floor(),a=selected.kind==='wall'?f.walls:selected.kind==='door'?f.doors:selected.kind==='stairs'?f.stairs:selected.kind==='room'?f.rooms:f.markers,n=clone(o);if('x' in n)n.x+=15;if('y' in n)n.y+=15;if('x1' in n){n.x1+=15;n.x2+=15;n.y1+=15;n.y2+=15}a.push(n);selected={kind:selected.kind,i:a.length-1};renderEngineer();saveDraft(true)}
$('deleteSelected').onclick=function(){if(!selected)return;snapshot();var f=floor(),a=selected.kind==='wall'?f.walls:selected.kind==='door'?f.doors:selected.kind==='stairs'?f.stairs:selected.kind==='room'?f.rooms:f.markers;a.splice(selected.i,1);selected=null;renderEngineer();saveDraft(true)}
$('clearDrawing').onclick=function(){if(confirm('Clear the current floor drawing?')){snapshot();var f=floor();f.walls=[];f.doors=[];f.stairs=[];f.rooms=[];f.markers=[];selected=null;renderEngineer();saveDraft(true)}}
$('undoBtn').onclick=undo;$('redoBtn').onclick=redo;
$('tidyBtn').onclick=function(){snapshot();var f=floor();f.walls.forEach(function(w){if(w.type==='ARC')return;var dx=Math.abs(w.x2-w.x1),dy=Math.abs(w.y2-w.y1);if(dx>dy*3){w.y2=w.y1;w.axis='H'}else if(dy>dx*3){w.x2=w.x1;w.axis='V'}w.x1=snap(w.x1);w.x2=snap(w.x2);w.y1=snap(w.y1);w.y2=snap(w.y2)});renderEngineer();saveDraft(true)}

var esvg=$('engineerSvg');
$('engZoomIn').onclick=function(){changeZoom(esvg,engineerView,'engZoomLabel',1.25)}
$('engZoomOut').onclick=function(){changeZoom(esvg,engineerView,'engZoomLabel',.8)}
$('engZoomReset').onclick=function(){resetView(esvg,engineerView,'engZoomLabel');$('engPan').setAttribute('aria-pressed','false')}
$('engPan').onclick=function(){setPan(engineerView,this)}
esvg.addEventListener('wheel',function(e){if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();changeZoom(esvg,engineerView,'engZoomLabel',e.deltaY<0?1.12:.89)},{passive:false});
esvg.onpointerdown=function(e){
  e.preventDefault();
  if(engineerView.pan){drag={type:'pan',id:e.pointerId,clientX:e.clientX,clientY:e.clientY,cx:engineerView.cx,cy:engineerView.cy,label:'engZoomLabel'};safePointerCapture(esvg,e.pointerId);return}
  var p=svgPoint(esvg,e),hit=e.target.closest('[data-kind]');
  if(scanPointerDown(e,hit))return;
  var direct=hit&&/^(door|stairs|marker|doorhandle|stairhandle|markerhandle|roomlabel)$/.test(hit.dataset.kind);

  // Drawing tools always win over existing hitboxes. This lets a new wall start
  // directly beside or from the end of an existing wall without moving it.
  if(!direct&&(tool==='wall'||tool==='angle'||tool==='arc'||tool==='room')){
    drag={type:'draw',id:e.pointerId,start:p,now:p};safePointerCapture(esvg,e.pointerId);renderEngineer();return
  }
  if(!direct&&(tool==='door'||tool==='doubleDoor')){var q=nearestWall(floor().walls,p.x,p.y);if(q&&q.d<60){snapshot();floor().doors.push({x:q.x,y:q.y,angle:q.angle,size:1,type:tool==='doubleDoor'?'double':'single',swing:1,hand:1});selected={kind:'door',i:floor().doors.length-1};renderEngineer();saveDraft(true)}return}
  if(!direct&&tool==='stairs'){snapshot();floor().stairs.push({x:p.x,y:p.y,rot:0,size:1});selected={kind:'stairs',i:floor().stairs.length-1};renderEngineer();saveDraft(true);return}
  if(!direct&&tool==='marker'&&pendingEngineerMarker){snapshot();floor().markers.push({type:pendingEngineerMarker,x:p.x,y:p.y,rot:0,size:1});selected={kind:'marker',i:floor().markers.length-1};pendingEngineerMarker=null;var keep=selected;setTool('select');selected=keep;renderEngineer();saveDraft(true);return}

  // Existing geometry is editable only in Select / move mode.
  if(hit&&(tool==='select'||direct)){
    scanSelected=-1;
    var kind=hit.dataset.kind,i=+hit.dataset.i;
    if(kind==='wallhandle'){
      selected={kind:'wall',i:i};snapshot();
      drag={type:'wall-end',kind:'wall',i:i,end:+hit.dataset.end,id:e.pointerId,start:p,base:frame(floor()),orig:clone(floor().walls[i])};
      safePointerCapture(esvg,e.pointerId);renderEngineer();return
    }
    if(kind==='markerhandle'){selected={kind:'marker',i:i};snapshot();drag={type:'marker-size',kind:'marker',i:i,id:e.pointerId,start:p,orig:clone(floor().markers[i])};safePointerCapture(esvg,e.pointerId);renderEngineer();return}
    if(kind==='stairhandle'){
      selected={kind:'stairs',i:i};snapshot();
      drag={type:'stair-size',kind:'stairs',i:i,id:e.pointerId,start:p,orig:clone(floor().stairs[i])};
      safePointerCapture(esvg,e.pointerId);renderEngineer();return
    }
    if(kind==='doorhandle'){
      selected={kind:'door',i:i};snapshot();
      drag={type:'door-size',kind:'door',i:i,id:e.pointerId,start:p,orig:clone(floor().doors[i])};
      safePointerCapture(esvg,e.pointerId);renderEngineer();return
    }
    if(kind==='roomlabel'){
      selected={kind:'room',i:i};snapshot();
      drag={type:'room-label',kind:'room',i:i,id:e.pointerId,start:p,orig:clone(floor().rooms[i])};
      safePointerCapture(esvg,e.pointerId);renderEngineer();return
    }
    selected={kind:kind,i:i};var o=getSelected();snapshot();
    drag={type:'move',base:kind==='wall'?frame(floor()):null,kind:kind,i:i,id:e.pointerId,start:p,orig:clone(o)};
    safePointerCapture(esvg,e.pointerId);renderEngineer();return
  }
  if(tool==='select'){selected=null;renderEngineer()}
};
esvg.onpointermove=function(e){
  if(scanPointerMove(e))return;
  if(!drag||drag.id!==e.pointerId)return;e.preventDefault();
  if(drag.type==='pan'){panMove(esvg,engineerView,drag,e);return}
  var p=svgPoint(esvg,e);
  if(drag.type==='draw'){drag.now=p;renderEngineer();return}
  var o=getSelected();if(!o)return;

  if(drag.type==='wall-end'){
    var orig=drag.orig;
    if(orig.type==='ARC'){
      if(drag.end===1){o.x1=p.x;o.y1=p.y}else{o.x2=p.x;o.y2=p.y}
    }else if(orig.axis==='H'){
      if(drag.end===1){o.x1=p.x;o.y1=orig.y1}else{o.x2=p.x;o.y2=orig.y2}
    }else if(orig.axis==='V'){
      if(drag.end===1){o.x1=orig.x1;o.y1=p.y}else{o.x2=orig.x2;o.y2=p.y}
    }else{
      if(drag.end===1){o.x1=p.x;o.y1=p.y}else{o.x2=p.x;o.y2=p.y}
    }
    if(orig.type!=='ARC'){
      var n=drag.end,q=scanSnapPoint({x:o['x'+n],y:o['y'+n]},o,n,orig.axis);o['x'+n]=q.x;o['y'+n]=q.y
    }
    linkWall(drag,o);renderEngineer();return
  }
  if(drag.type==='stair-size'){
    var base=Math.hypot(30,34),dist=Math.hypot(p.x-drag.orig.x,p.y-drag.orig.y);
    o.size=clamp(dist/base,.25,3);renderEngineer();return
  }
  if(drag.type==='marker-size'){o.size=clamp((drag.orig.size||1)*Math.hypot(p.x-o.x,p.y-o.y)/Math.max(1,Math.hypot(drag.start.x-o.x,drag.start.y-o.y)),.25,3);renderEngineer();return}
  if(drag.type==='door-size'){
    var doorDist=Math.hypot(p.x-drag.orig.x,p.y-drag.orig.y);
    o.size=clamp(doorDist/42,.25,3);renderEngineer();return
  }
  if(drag.type==='room-label'){
    o.labelX=p.x;o.labelY=p.y;renderEngineer();return
  }

  var dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(drag.kind==='wall'){o.x1=drag.orig.x1+dx;o.x2=drag.orig.x2+dx;o.y1=drag.orig.y1+dy;o.y2=drag.orig.y2+dy;if(o.type==='ARC'){o.cx=drag.orig.cx+dx;o.cy=drag.orig.cy+dy}linkWall(drag,o)}
  else if(drag.kind==='room'){o.x=drag.orig.x+dx;o.y=drag.orig.y+dy;if(drag.orig.labelX!=null){o.labelX=drag.orig.labelX+dx;o.labelY=drag.orig.labelY+dy}}
  else if(drag.kind==='door'){var q=nearestWall(floor().walls,drag.orig.x+dx,drag.orig.y+dy);if(q&&q.d<60){o.x=q.x;o.y=q.y;o.angle=q.angle}else{o.x=drag.orig.x+dx;o.y=drag.orig.y+dy}}
  else{o.x=drag.orig.x+dx;o.y=drag.orig.y+dy}renderEngineer()
};
function finishEngineer(e){
  if(scanPointerFinish(e))return;
  if(!drag||drag.id!==e.pointerId)return;
  if(e.type==='pointercancel'){
    if(drag.base)Object.assign(floor(),drag.base);
    else if(drag.orig&&getSelected())Object.assign(getSelected(),drag.orig);
    drag=null;renderEngineer();return
  }
  if(drag.type==='draw'){snapshot();var a=drag.start,b=drag.now;
    if(tool==='room'){var x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),rw=Math.abs(b.x-a.x),rh=Math.abs(b.y-a.y);if(rw>=30&&rh>=30){floor().rooms.push({id:uid(),x:x,y:y,w:rw,h:rh,name:'Room '+(floor().rooms.length+1),zone:0,labelX:null,labelY:null});selected={kind:'room',i:floor().rooms.length-1}}}
    else if(tool==='arc'){if(Math.hypot(b.x-a.x,b.y-a.y)>=20){var mx=(a.x+b.x)/2,my=(a.y+b.y)/2,dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy)||1;floor().walls.push({type:'ARC',axis:'ARC',x1:a.x,y1:a.y,x2:b.x,y2:b.y,cx:mx-dy/L*35,cy:my+dx/L*35});selected={kind:'wall',i:floor().walls.length-1}}}
    else{var w=lineWall(a,b,tool==='angle');if(wallLen(w)>=15){floor().walls.push(w);selected={kind:'wall',i:floor().walls.length-1}}}
  }
  checkDrag(drag);drag=null;renderEngineer();saveDraft(true)
}
esvg.onpointerup=finishEngineer;esvg.onpointercancel=finishEngineer;

$('saveDraft').onclick=function(){saveDraft(false)};$('mobileSave').onclick=function(){saveDraft(false)};$('mobileFloors').onclick=function(){$('floorTabs').scrollIntoView({behavior:'smooth'})};
['customer','site','building','engineer','floorNotes','floorStatus','checkExits','checkPanel','checkStairs'].forEach(function(id){$(id).addEventListener('change',function(){saveDraft(true);renderFloorTabs();updateReadiness()})});

function openPhotoPicker(inputId){
  var input=$(inputId);
  if(!input)return;
  input.value='';
  input.click();
}
function resetSource(photo){delete floor().original;Object.assign(floor(),{source:photo,history:[],redo:[],pending:null,labels:null})}
function processPhotoFile(file,input){
  if(!file)return;
  var target=floor();
  if(target.source&&!confirm('Replace this photo and clear its pending walls and labels? Kept objects stay.'))return;
  if(!file.type||file.type.indexOf('image/')!==0){
    $('scanStatus').textContent='That file is not recognised as an image. Choose a JPG, PNG, HEIC or other image file supported by your browser.';
    if(input)input.value='';
    return;
  }
  $('scanStatus').textContent='Loading photo...';
  var img=new Image(),r=new FileReader(),done=false;
  function fail(msg){
    if(done)return;done=true;
    $('scanStatus').textContent=msg||'The photo could not be opened in this browser. Try JPG or PNG.';
    if(input)input.value='';
  }
  r.onerror=function(){fail('The selected file could not be read. Please choose the image again.')};
  r.onload=function(){
    img.onerror=function(){fail('The image format could not be decoded by this browser. If this is HEIC/HEIF, try sharing or saving it as JPG and upload again.')};
    img.onload=function(){
      if(done)return;
      try{
        var max=1400,scale=Math.min(1,max/Math.max(img.width,img.height)),c=document.createElement('canvas');
        c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));
        var ctx=c.getContext('2d');
        ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
        if(target!==floor())return fail('Floor changed. Please choose the photo again.');
        var photo=c.toDataURL('image/jpeg',.82);
        for(var quality=.72;photo.length>680000&&quality>.35;quality-=.1)photo=c.toDataURL('image/jpeg',quality);
        resetSource(photo);
        done=true;loadFloorForm();renderEngineer();saveDraft(true);
        $('scanStatus').textContent='Photo loaded successfully. You can now run the evidence scan or draw over it manually.';
      }catch(err){fail('The photo opened but could not be prepared for scanning. Try a JPG or PNG image.')}
      if(input)input.value='';
    };
    img.src=r.result;
  };
  r.readAsDataURL(file);
}
$('photoBtn').onclick=function(){openPhotoPicker('photoInput')};
$('cameraBtn').onclick=function(){openPhotoPicker('cameraInput')};
$('photoInput').onchange=function(e){processPhotoFile(e.target.files&&e.target.files[0],e.target)};
$('cameraInput').onchange=function(e){processPhotoFile(e.target.files&&e.target.files[0],e.target)};
$('clearPhoto').onclick=function(){if(!confirm('Remove photo and pending scan results?'))return;resetSource('');$('photoInput').value='';$('cameraInput').value='';loadFloorForm();renderEngineer();$('scanStatus').textContent='Photo cleared. Upload another photo or draw the plan manually.';saveDraft(true)}

function scanEvidence(g,w,h,sens){
  // Local mean threshold using summed-area table; no external service.
  var stride=w+1,I=new Float64Array(stride*(h+1)),ink=new Uint8Array(w*h),points=[];
  for(var y=1;y<=h;y++){var row=0;for(var x=1;x<=w;x++){row+=g[(y-1)*w+x-1];I[y*stride+x]=I[(y-1)*stride+x]+row}}
  var bias=28-(sens-50)*.42;
  for(var y=2;y<h-2;y++)for(var x=2;x<w-2;x++){
    var l=Math.max(0,x-18),r=Math.min(w,x+19),t=Math.max(0,y-18),b=Math.min(h,y+19);
    var mean=(I[b*stride+r]-I[t*stride+r]-I[b*stride+l]+I[t*stride+l])/((r-l)*(b-t));
    if(g[y*w+x]<mean-bias){ink[y*w+x]=1;if((x+y)%3===0)points.push([x,y])}
  }
  // Hough peaks, then recover separate pixel-supported runs along each axis.
  var D=Math.ceil(Math.hypot(w,h)),bins=2*D+1,angles=[],acc=new Uint32Array(180*bins);
  for(var a=0;a<180;a++){var rad=a*Math.PI/180;angles.push([Math.cos(rad),Math.sin(rad)])}
  var step=Math.max(1,Math.ceil(points.length/25000));
  for(var j=0;j<points.length;j+=step){var p=points[j];for(var a=0;a<180;a++){var n=angles[a],rho=Math.round(p[0]*n[0]+p[1]*n[1])+D;acc[a*bins+rho]++}}
  var peaks=[];for(var a=0;a<180;a++)for(var k=2;k<bins-2;k++){var v=acc[a*bins+k];if(v>=Math.max(5,10/step)&&v>=acc[a*bins+k-1]&&v>=acc[a*bins+k+1])peaks.push({a:a,r:k-D,v:v})}
  peaks.sort(function(a,b){return b.v-a.v});
  var chosen=[],out=[],minLen=Math.max(18,42-(sens-50)*.45);
  function nearPeak(p,q){var da=Math.abs(p.a-q.a);return da<4&&Math.abs(p.r-q.r)<5||da>176&&Math.abs(p.r+q.r)<5}
  function supported(x,y,nx,ny){for(var d=-2;d<=2;d++){var xx=Math.round(x+d*nx),yy=Math.round(y+d*ny);if(xx>=0&&xx<w&&yy>=0&&yy<h&&ink[yy*w+xx])return true}return false}
  for(var pi=0;pi<peaks.length&&chosen.length<180;pi++){
    var pk=peaks[pi];if(chosen.some(function(q){return nearPeak(pk,q)}))continue;chosen.push(pk);
    var n=angles[pk.a],ux=-n[1],uy=n[0],bx=pk.r*n[0],by=pk.r*n[1],start=null,last=0,hits=0;
    function emit(){if(start===null||last-start<minLen||hits/(last-start+1)<.78)return;
      var x1=bx+ux*start,y1=by+uy*start,x2=bx+ux*last,y2=by+uy*last;
      var L=Math.hypot(x2-x1,y2-y1);
      var dup=out.some(function(o){var vx=o.x2-o.x1,vy=o.y2-o.y1,ll=Math.hypot(vx,vy);if(Math.abs(vx*uy-vy*ux)/ll>.30)return false;
        var dist=Math.max(Math.abs((x1-o.x1)*vy-(y1-o.y1)*vx),Math.abs((x2-o.x1)*vy-(y2-o.y1)*vx))/ll;if(dist>8)return false;
        var t1=(x1-o.x1)*vx/ll+(y1-o.y1)*vy/ll,t2=(x2-o.x1)*vx/ll+(y2-o.y1)*vy/ll;
        return Math.min(ll,Math.max(t1,t2))-Math.max(0,Math.min(t1,t2))>.7*Math.min(L,ll)});
      if(!dup)out.push({x1:Math.round(x1),y1:Math.round(y1),x2:Math.round(x2),y2:Math.round(y2),axis:Math.abs(uy)<.01?'H':Math.abs(ux)<.01?'V':'A',confidence:L>100?'medium':'review'});
    }
    for(var t=-D;t<=D;t++){if(supported(bx+ux*t,by+uy*t,n[0],n[1])){if(start===null)start=t;last=t;hits++}else if(start!==null&&t-last>3){emit();start=null;hits=0}}
    emit();
  }
  return out;
}
function detectLinesFromImage(img,sens){
  var c=document.createElement('canvas');c.width=W;c.height=H;var ctx=c.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);
  var sc=Math.min(W/img.width,H/img.height),dw=img.width*sc,dh=img.height*sc;ctx.drawImage(img,(W-dw)/2,(H-dh)/2,dw,dh);
  var d=ctx.getImageData(0,0,W,H).data,g=new Uint8Array(W*H);
  for(var i=0,p=0;i<d.length;i+=4,p++)g[p]=.2126*d[i]+.7152*d[i+1]+.0722*d[i+2];
  lastGrey=g;var raw=scanEvidence(g,W,H,sens);return $('cleanInk').checked?filterInk(g,raw):raw
}
function squareScan(walls,margin,orthogonal){
  var out=[],m=margin/100;
  walls.forEach(function(w){
    var dx=w.x2-w.x1,dy=w.y2-w.y1,L=Math.hypot(dx,dy),mx=(w.x1+w.x2)/2,my=(w.y1+w.y2)/2;
    if(mx<W*m||mx>W*(1-m)||my<H*m||my>H*(1-m))return;
    if(orthogonal){
      if(Math.abs(dy)<=Math.abs(dx)*.19){w.y1=w.y2=Math.round(my);w.axis='H'}
      else if(Math.abs(dx)<=Math.abs(dy)*.19){w.x1=w.x2=Math.round(mx);w.axis='V'}
    }
    if(w.axis==='H'||w.axis==='V'){
      var horiz=w.axis==='H',co=horiz?w.y1:w.x1,lo=Math.min(horiz?w.x1:w.y1,horiz?w.x2:w.y2),hi=Math.max(horiz?w.x1:w.y1,horiz?w.x2:w.y2);
      var same=out.find(function(o){if(o.axis!==w.axis)return false;var c=horiz?o.y1:o.x1,a=Math.min(horiz?o.x1:o.y1,horiz?o.x2:o.y2),b=Math.max(horiz?o.x1:o.y1,horiz?o.x2:o.y2);return Math.abs(c-co)<=7&&Math.min(b,hi)-Math.max(a,lo)>.5*Math.min(b-a,hi-lo)});
      if(same)return;
    }
    out.push(w)
  });
  // Align nearby parallel fragments to a shared coordinate, without filling gaps.
  if(orthogonal) ['H','V'].forEach(function(axis){
    var horiz=axis==='H',groups=[];
    out.filter(function(w){return w.axis===axis}).sort(function(a,b){return wallLen(b)-wallLen(a)}).forEach(function(w){
      var c=horiz?w.y1:w.x1,g=groups.find(function(z){return Math.abs(z.c-c)<=8});
      if(g){if(horiz)w.y1=w.y2=g.c;else w.x1=w.x2=g.c}else groups.push({c:c})
    })
  });
  return out
}
function scanTextMarker(t,x,y){return {type:t,x:x,y:y,rot:0,size:1,scanText:true}}
// Always derive a drag from its initial geometry, so rounding cannot accumulate.
function linkWall(d,w){
  if(!d.base||d.orig.type==='ARC'||!$('linkWalls').checked)return;
  var f=floor(),all=f.walls.concat(f.pending?.walls||[]),before=d.base.walls.concat(d.base.pending?.walls||[]);
  var o=d.orig,h=o.axis==='H',v=o.axis==='V';
  all.forEach((other,i)=>{if(other!==w)Object.assign(other,before[i])});
  if(!d.end&&(h||v)){
    if(h){w.x1=o.x1;w.x2=o.x2}else{w.y1=o.y1;w.y2=o.y2}
  }
  all.forEach(function(other,i){
    if(other===w||!before[i])return;
    var old=before[i];
    for(var k of [1,2]){
      var x=old['x'+k],y=old['y'+k],q=nearestWall([o],x,y);
      if(!q||q.d>1.5)continue;
      var end=Math.hypot(x-o.x1,y-o.y1)<1.6?1:Math.hypot(x-o.x2,y-o.y2)<1.6?2:0;
      var nx=end?w['x'+end]:v?w.x1:x,ny=end?w['y'+end]:h?w.y1:y;
      if(old.axis==='V'&&nx!==x){other.x1=other.x2=nx}
      if(old.axis==='H'&&ny!==y){other.y1=other.y2=ny}
      other['x'+k]=nx;other['y'+k]=ny
    }
  });
  // Carry a shifted perpendicular wall's far corner along with it.
  before.forEach((old,i)=>{
    var next=all[i];if(next===w||!['H','V'].includes(old.axis))return;
    var a=old.axis==='H'?'y':'x';
    if(next[a+'1']===old[a+'1'])return;
    before.forEach((b,j)=>{
      if(i===j||all[j]===w||b.axis===old.axis)return;
      for(var k of [1,2]){
        var q=nearestWall([old],b['x'+k],b['y'+k]);
        if(q&&q.d<1.5)all[j][a+k]=next[a+'1']
      }
    })
  });
  d.base.doors.forEach(function(door,i){
    var q=nearestWall(d.base.walls,door.x,door.y);
    if(!q||q.d>4)return;
    var old=d.base.walls[q.i],next=f.walls[q.i],l=wallLen(old);
    if(!l||!wallLen(next))return;
    var t=Math.hypot(q.x-old.x1,q.y-old.y1)/l;
    Object.assign(f.doors[i],{x:next.x1+t*(next.x2-next.x1),y:next.y1+t*(next.y2-next.y1)})
  })
}
function validWalls(f){
  return f.walls.concat(f.pending?.walls||[]).every(w=>wallLen(w)>=5&&[w.x1,w.x2].every(x=>x>=0&&x<=W)&&[w.y1,w.y2].every(y=>y>=0&&y<=H))
}
function checkDrag(d){var f=floor();
  if(d.base&&!validWalls(f)&&validWalls(d.base)){
    Object.assign(f,d.base);selected=null;scanSelected=-1;
    $('scanStatus').textContent='Move cancelled. A wall was too short or outside the plan.'
  }
}
function changeSection(join){
  var w=getSelected(),f=floor();
  if(!selected||selected.kind!=='wall'||!w||!['H','V'].includes(w.axis))return;
  var axis=w.axis==='H'?'x':'y',cross=axis==='x'?'y':'x',start=axis+'1',end=axis+'2';
  var lo=Math.min(w[start],w[end]),hi=Math.max(w[start],w[end]),mid=(lo+hi)/2;
  if(join){
    var other=f.walls.find(o=>o!==w&&o.axis===w.axis&&Math.abs(o[cross+'1']-w[cross+'1'])<1&&
      Math.min(o[start],o[end])<=hi+2&&Math.max(o[start],o[end])>=lo-2);
    if(!other){$('selectedInfo').textContent='No touching wall on the same line. Drag an end to close the gap first.';return}
    snapshot();w[start]=Math.min(lo,other[start],other[end]);w[end]=Math.max(hi,other[start],other[end]);
    f.walls.splice(f.walls.indexOf(other),1);selected.i=f.walls.indexOf(w)
  }else{
    if(hi-lo<20||f.doors.some(d=>Math.abs(d[cross]-w[cross+'1'])<5&&Math.abs(d[axis]-mid)<=(d.type==='double'?28:22)*(d.size||1))){
      $('selectedInfo').textContent='The midpoint needs clear wall on both sides.';return
    }
    snapshot();var second=clone(w);w[end]=mid;second[start]=mid;f.walls.push(second)
  }
  renderEngineer();saveDraft(true)
}

var scanSelected=-1, scanDrag=null;
function activeScan(){return floor().pending||null}
function reviewScanUI(){
  var item=getSelected(),straight=selected?.kind==='wall'&&['H','V'].includes(item?.axis);
  $('wallOps').hidden=!straight;
  $('editLabel').hidden=!(selected?.kind==='marker'&&item?.scanText);
  var p=activeScan(),w=p&&p.walls[scanSelected],el=$('scanWallInfo');
  if(!el)return;
  el.textContent=p?p.walls.length+' pending walls'+(w?' · Selected '+(scanSelected+1)+' · '+Math.round(wallLen(w))+' drawing units':' · Blue indicates stronger lines. Check purple sections carefully.'):'No active scan preview';
  ['scanKeepWall','scanRejectWall','scanHorizontal','scanVertical'].forEach(function(id){$(id).disabled=!w});
  $('scanAddWall').disabled=!p;
  if(!p)$('scanAddWall').setAttribute('aria-pressed','false');
  $('reviewButtons').hidden=!p;
  $('acceptScan').disabled=!p;$('discardScan').disabled=!p;
}
function scanSnapPoint(p,w,end,axis){
  if(!$('scanSnap').checked)return p;
  var all=floor().walls.concat(activeScan()?.walls||[]),best=null,dist=9;
  var d=scanDrag||drag,base=d?.base,initial=base&&base.walls.concat(base.pending?.walls||[]);
  all.forEach(function(o,i){if(o===w||o.type==='ARC')return;
    if(initial&&$('linkWalls').checked&&nearestWall([initial[i]],d.orig['x'+end],d.orig['y'+end])?.d<1.6)return;
    var candidates=[{x:o.x1,y:o.y1},{x:o.x2,y:o.y2}];
    if(axis==='H'&&o.axis==='V'&&p.y>=Math.min(o.y1,o.y2)-9&&p.y<=Math.max(o.y1,o.y2)+9)candidates.push({x:o.x1,y:p.y});
    if(axis==='V'&&o.axis==='H'&&p.x>=Math.min(o.x1,o.x2)-9&&p.x<=Math.max(o.x1,o.x2)+9)candidates.push({x:p.x,y:o.y1});
    candidates.forEach(function(q){var v=axis==='H'?{x:q.x,y:p.y}:axis==='V'?{x:p.x,y:q.y}:q;
      var d=Math.hypot(q.x-p.x,q.y-p.y);if(d<dist){dist=d;best=v}})
  });return best||p
}
function scanPoint(e){var q=esvg.createSVGPoint();q.x=e.clientX;q.y=e.clientY;var p=q.matrixTransform(esvg.getScreenCTM().inverse());return {x:clamp(p.x,0,W),y:clamp(p.y,0,H)}}
function scanWallAction(action){
  var p=activeScan(),w=p&&p.walls[scanSelected];if(!w)return;
  snapshot();
  if(action==='keep'){floor().walls.push(clone(w));p.walls.splice(scanSelected,1);scanSelected=-1;saveDraft(true)}
  if(action==='reject'){p.walls.splice(scanSelected,1);scanSelected=-1}
  if(action==='H'||action==='V'){
    var x=(w.x1+w.x2)/2,y=(w.y1+w.y2)/2,h=wallLen(w)/2;
    if(action==='H'){w.x1=Math.max(0,x-h);w.x2=Math.min(W,x+h);w.y1=w.y2=y}
    else{w.y1=Math.max(0,y-h);w.y2=Math.min(H,y+h);w.x1=w.x2=x}
    w.axis=action
  }
  if(!p.walls.length)floor().pending=null;
  saveDraft(true);
  renderEngineer()
}
function scanPointerDown(e,hit){
  var p=activeScan();if(!p)return false;
  var kind=hit&&hit.dataset.kind,pt=scanPoint(e);
  if(kind==='scanend'||(kind==='scanwall'&&$('scanAddWall').getAttribute('aria-pressed')!=='true')){
    scanSelected=+hit.dataset.i;var w=p.walls[scanSelected];if(!w)return false;
    snapshot();selected=null;scanDrag={base:frame(floor()),id:e.pointerId,p:p,w:w,orig:clone(w),start:pt,end:kind==='scanend'?+hit.dataset.end:0};safePointerCapture(esvg,e.pointerId);renderEngineer();return true
  }
  if($('scanAddWall').getAttribute('aria-pressed')==='true'){
    var w={x1:pt.x,y1:pt.y,x2:pt.x,y2:pt.y,axis:'A',confidence:'review'};
    snapshot();p.walls.push(w);scanSelected=p.walls.length-1;scanDrag={id:e.pointerId,p:p,w:w,orig:clone(w),start:pt,end:2,adding:true};safePointerCapture(esvg,e.pointerId);renderEngineer();return true
  }return false
}
function scanPointerMove(e){
  var d=scanDrag;if(!d||d.id!==e.pointerId)return false;
  if(activeScan()!==d.p){scanDrag=null;return true}
  var p=scanPoint(e),w=d.w,o=d.orig,dx=p.x-d.start.x,dy=p.y-d.start.y;
  if(d.adding&&$('squareScan').checked)w.axis=Math.abs(dx)>=Math.abs(dy)?'H':'V';
  if(d.end){var n=d.end,axis=w.axis,q={x:o['x'+n]+dx,y:o['y'+n]+dy};
    if(axis==='H')q.y=w['y'+(3-n)];if(axis==='V')q.x=w['x'+(3-n)];
    q=scanSnapPoint(q,w,n,axis);w['x'+n]=q.x;w['y'+n]=q.y
  }else{dx=clamp(dx,-Math.min(o.x1,o.x2),W-Math.max(o.x1,o.x2));dy=clamp(dy,-Math.min(o.y1,o.y2),H-Math.max(o.y1,o.y2));w.x1=o.x1+dx;w.x2=o.x2+dx;w.y1=o.y1+dy;w.y2=o.y2+dy}
  linkWall(d,w);renderEngineer();return true
}
function scanPointerFinish(e){
  var d=scanDrag;if(!d||d.id!==e.pointerId)return false;
  if(e.type==='pointercancel'||wallLen(d.w)<5){if(d.adding){d.p.walls.splice(d.p.walls.indexOf(d.w),1);scanSelected=-1}else Object.assign(floor(),d.base)}
  checkDrag(d);scanDrag=null;saveDraft(true);$('scanAddWall').setAttribute('aria-pressed','false');renderEngineer();return true
}

function currentTextPreview(){return floor().labels||null}
function showTextReview(){
  var p=currentTextPreview(),el=$('scanTextReview');el.innerHTML='';
  if(!p)return;
  p.items.forEach(function(t,i){var row=document.createElement('div');row.className='toolbar';row.style.margin='4px 0';
    var check=document.createElement('input');check.type='checkbox';check.checked=t.keep;check.onchange=function(){t.keep=check.checked;saveDraft(true);renderEngineer()};
    var input=document.createElement('input');input.value=t.text;input.setAttribute('aria-label','Recognised label '+(i+1));input.oninput=function(){t.text=input.value;saveDraft(true);renderEngineer()};
    row.append(check,input);el.append(row)
  })
}
async function recogniseScanText(){
  var f=floor(),source=f.source;if(!source){$('scanStatus').textContent='Upload a photo first.';return}
  if(f.labels?.items.length&&!confirm('Replace existing label suggestions?'))return;
  var btn=$('recogniseText');btn.disabled=true;var worker;
  try{
    $('scanStatus').textContent='Loading text recognition…';
    var img=new Image();img.src=source;await img.decode();
    var items=[],sc=Math.min(W/img.width,H/img.height),ox=(W-img.width*sc)/2,oy=(H-img.height*sc)/2;
    if(typeof window.TextDetector==='function'){
      try{var results=await new TextDetector().detect(img);items=results.map(function(t){var b=t.boundingBox;return {text:t.rawValue,x:ox+(b.x+b.width/2)*sc,y:oy+(b.y+b.height/2)*sc,keep:true}})}catch(e){}
    }
    if(!items.length){
      if(!confirm('Load the browser OCR library and language model from public CDNs? Recognition runs in the browser. Use only approved test drawings.'))return;
      if(!window.Tesseract)await new Promise(function(resolve,reject){var script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js';script.onload=resolve;script.onerror=function(){reject(Error('OCR library unavailable'))};document.head.appendChild(script)});
      worker=await window.Tesseract.createWorker('eng',1,{logger:function(m){if(m.status==='recognizing text')$('scanStatus').textContent='Recognising text '+Math.round(m.progress*100)+'%'}});
      await worker.setParameters({tessedit_pageseg_mode:'11'});
      var result=await worker.recognize(img,{}, {blocks:true});
      (result.data.blocks||[]).forEach(function(b){(b.paragraphs||[]).forEach(function(p){(p.lines||[]).forEach(function(l){var q=l.bbox,t=(l.text||'').trim();if(t&&q&&/[a-zA-Z]/.test(t))items.push({text:t,x:ox+(q.x0+q.x1)/2*sc,y:oy+(q.y0+q.y1)/2*sc,keep:(l.confidence||0)>=45})})})})
    }
    if(floor()!==f||f.source!==source)return;
    snapshot();f.labels={items:items};saveDraft(true);showTextReview();renderEngineer();
    $('scanStatus').textContent=items.length+' text candidates. Correct spelling and tick the labels to add. Handwriting may be missed.';
  }catch(e){$('scanStatus').textContent='Text recognition failed: '+e.message}
  finally{if(worker)try{await worker.terminate()}catch(e){}btn.disabled=false}
}

$('scanBtn').onclick=function(){
  var f=floor();if(!f.source){$('scanStatus').textContent='Choose/take a photo first.';return}
  if(f.pending?.walls.length&&!confirm('Replace the pending walls on this floor? Kept walls will stay.'))return;
  var source=f.source,img=new Image();$('scanStatus').textContent='Scanning wall evidence...';
  img.onerror=function(){$('scanStatus').textContent='Image could not be decoded.'};
  img.onload=function(){try{var found=squareScan(detectLinesFromImage(img,+$('sensitivity').value),+$('scanMargin').value,$('squareScan').checked);if(floor()!==f||f.source!==source)return;
    if(!found.length&&f.pending?.walls.length){$('scanStatus').textContent='No new walls found. Existing preview retained.';return}
    snapshot();f.pending=found.length?{walls:found}:null;setTool("select");saveDraft(true);scanSelected=-1;renderEngineer();
    $('scanStatus').textContent=found.length+' candidate sections. Tap a dashed wall to move or resize it; keep or reject individually. Check all geometry against source.';
  }catch(e){$('scanStatus').textContent='Scan failed: '+e.message}};img.src=source
};
var scanControls=document.createElement('div');scanControls.className='toolbar';scanControls.style.marginTop='8px';
scanControls.innerHTML='<label><input id="squareScan" type="checkbox" checked> Straighten near-horizontal/vertical walls</label><label>Ignore edge margin % <input id="scanMargin" type="number" min="0" max="15" value="5" style="width:65px"></label><button id="acceptScan">Accept candidates</button><button id="discardScan">Discard preview</button><label>Photo overlay <input id="scanOpacity" type="range" min="0" max="100" value="35"></label><button id="recogniseText">Recognise text</button><button id="acceptText">Add checked labels</button><div id="scanTextReview" style="width:100%"></div>';
$('scanStatus').after(scanControls);
var reviewBar=document.createElement('div');reviewBar.className='panel';reviewBar.style.margin='8px 0';
reviewBar.innerHTML='<label><input type="checkbox" checked id="linkWalls"> Keep walls connected</label> <label><input id="scanSnap" type="checkbox" checked> Snap junctions</label><div id="reviewButtons"><b>Scan wall review</b><div id="scanWallInfo" class="small" style="margin:6px 0"></div><div class="toolbar"><button id="scanKeepWall">Keep selected</button><button id="scanRejectWall">Reject selected</button><button id="scanHorizontal">Make horizontal</button><button id="scanVertical">Make vertical</button><button id="scanAddWall" aria-pressed="false">Draw missing wall</button></div></div>';
$('engineerSvg').parentElement.before(reviewBar);
$('scanKeepWall').onclick=function(){scanWallAction('keep')};
$('scanRejectWall').onclick=function(){scanWallAction('reject')};
$('scanHorizontal').onclick=function(){scanWallAction('H')};
$('scanVertical').onclick=function(){scanWallAction('V')};
$('scanAddWall').onclick=function(){this.setAttribute('aria-pressed',String(this.getAttribute('aria-pressed')!=='true'))};
$('recogniseText').onclick=recogniseScanText;
$('acceptText').onclick=function(){var p=currentTextPreview();if(!p)return;var labels=p.items.filter(function(t){return t.keep&&t.text.trim()});if(!labels.length&&!confirm('Discard all suggested labels?'))return;snapshot();labels.forEach(function(t){floor().markers.push(scanTextMarker(t.text.trim(),t.x,t.y))});floor().labels=null;showTextReview();renderEngineer();saveDraft(true);$('scanStatus').textContent=labels.length+' editable text labels added.'};
$('scanOpacity').oninput=function(){renderEngineer()};
$('discardScan').onclick=function(){if(!activeScan()||!confirm('Discard the remaining unconfirmed walls?'))return;snapshot();floor().pending=null;scanSelected=-1;renderEngineer();saveDraft(true);$('scanStatus').textContent='Preview discarded. Existing drawing unchanged.'};
$('acceptScan').onclick=function(){var f=floor();if(!f.pending?.walls.length){$('scanStatus').textContent='No candidates for this source.';return}
  if(f.pending.walls.some(w=>w.confidence==='review')&&!confirm('Have you checked the purple sections against the source?'))return;
  if(f.walls.length&&!confirm('Append candidate walls to existing drawing? Check for duplicates afterwards.'))return;
  snapshot();f.walls=f.walls.concat(f.pending.walls);f.pending=null;scanSelected=-1;setTool('select');renderEngineer();saveDraft(true);$('scanStatus').textContent='Candidates added. Review and correct before submission.'};

function surveyReadiness(){
  var hard=[],warnings=[];
  if(!String(state.customer||$('customer').value||'').trim())warnings.push('Customer not entered');
  if(!String(state.site||$('site').value||'').trim())warnings.push('Site not entered');
  state.floors.forEach(function(f){
    if(f.pending?.walls.length)hard.push(f.name+': unresolved scan candidates');
    if(f.labels?.items.some(t=>t.keep))hard.push(f.name+': add checked labels or uncheck unwanted suggestions');
    if(!f.walls||!f.walls.length)hard.push(f.name+': no wall geometry');
    if(f.status!=='Ready')hard.push(f.name+': not marked Ready');
    if(!f.checks.exits)warnings.push(f.name+': exits not confirmed');
    if(!f.checks.panel)warnings.push(f.name+': panel not confirmed');
    if(f.stairs&&f.stairs.length&&!f.checks.stairs)warnings.push(f.name+': stairs not confirmed');
  });
  return {hard:hard,warnings:warnings}
}
function updateReadiness(){
  if(!$('readinessSummary'))return;var r=surveyReadiness();
  if(!r.hard.length){
    $('readinessSummary').className='notice';
    $('readinessSummary').innerHTML='<b>Ready to submit to office.</b>'+(r.warnings.length?'<br><span class="small">Review notes: '+esc(r.warnings.join(' · '))+'</span>':'')
  }else{
    $('readinessSummary').className='notice warn';
    $('readinessSummary').innerHTML='<b>Before submission:</b> '+esc(r.hard.join(' · '))+(r.warnings.length?'<br><span class="small">Checks to review: '+esc(r.warnings.join(' · '))+'</span>':'')
  }
}
$('markFloorReady').onclick=function(){
  saveDraft(true);var f=floor();
  if(f.labels?.items.some(t=>t.keep)){$('submitMessage').textContent='Add checked labels or uncheck unwanted suggestions first.';return}
  if(f.pending?.walls.length){$('submitMessage').textContent='Review pending walls first.';return}
  if(!f.walls.length){$('submitMessage').textContent='Add or scan the floor walls before marking this floor Ready.';updateReadiness();return}
  f.status='Ready';$('floorStatus').value='Ready';renderFloorTabs();saveDraft(true);updateReadiness();$('submitMessage').textContent=f.name+' marked Ready.'
}
$('submitSurvey').onclick=function(){
  saveDraft(true);var ready=surveyReadiness();
  if(ready.hard.length){$('submitMessage').textContent='Cannot submit yet: '+ready.hard.join(' · ');updateReadiness();return}
  var sub=clone(state);sub.id=uid();sub.status='Awaiting Review';sub.submittedAt=new Date().toISOString();sub.preparedBy='';sub.verifiedBy='';sub.revision='A';sub.verifiedAt='';
  sub.floors.forEach(function(f){
    f.history=[];f.redo=[];
    delete f.pending;delete f.labels
  });
  queue=loadQueue();queue.unshift(sub);
  if(!saveQueue(queue)){queue.shift();$('submitMessage').textContent='The office queue could not be saved because browser storage is full. Clear old test submissions or use a smaller source photo.';return}
  state.status='Submitted';$('surveyStatus').textContent='Submitted';$('surveyStatus').className='pill green';saveDraft(true);updateReadiness();
  $('submitMessage').textContent='Submitted successfully. Opening the Office Review queue…';
  renderQueue();setMode('desktop')
};

function renderQueue(){
  queue=loadQueue();var h='';if(!queue.length)h='<div class="notice">No submitted surveys are in this browser yet. Submit an Engineer Survey first.</div>';
  queue.forEach(function(s){h+='<div class="queueItem"><div><h4>'+esc(s.customer||'Customer')+' — '+esc(s.site||'Site')+'</h4><p>'+esc(s.building||'Building')+' · '+s.floors.length+' floor(s) · Submitted '+new Date(s.submittedAt).toLocaleString()+'</p><div style="margin-top:6px"><span class="pill '+(s.status==='Verified'?'green':'blue')+'">'+esc(s.status)+'</span></div></div><button data-open="'+s.id+'" class="primary">Open review</button></div>'});
  $('queue').innerHTML=h;Array.from($('queue').querySelectorAll('[data-open]')).forEach(function(b){b.onclick=function(){openReview(b.dataset.open)}})
}
$('refreshQueue').onclick=renderQueue;
function reviewSub(){return queue.find(function(x){return x.id===reviewId})}
function reviewCurrentFloor(){var s=reviewSub();return s?s.floors[reviewFloor]:null}
function openReview(id){
  queue=loadQueue();reviewId=id;reviewFloor=0;var s=reviewSub();if(!s)return;s.status=s.status==='Verified'?'Verified':'In Review';saveQueue(queue);$('desktopWorkspace').classList.remove('hidden');desktopSelected=null;desktopTool='select';loadReviewMeta();renderReviewFloorTabs();renderDesktop()
}
function loadReviewMeta(){
  var s=reviewSub();if(!s)return;$('reviewTitle').textContent=(s.customer||'Customer')+' — '+(s.site||'Site');$('reviewMeta').textContent=(s.building||'Building')+' · Surveyed by '+(s.engineer||'Engineer');$('reviewStatus').textContent=s.status;$('preparedBy').value=s.preparedBy||'';$('verifiedBy').value=s.verifiedBy||'';$('revision').value=s.revision||'A'
}
function renderReviewFloorTabs(){var s=reviewSub(),h='';if(!s)return;s.floors.forEach(function(f,i){h+='<button data-rf="'+i+'" class="'+(i===reviewFloor?'active':'')+'">'+esc(f.name)+'</button>'});$('reviewFloorTabs').innerHTML=h;Array.from($('reviewFloorTabs').querySelectorAll('[data-rf]')).forEach(function(b){b.onclick=function(){reviewFloor=+b.dataset.rf;desktopSelected=null;renderReviewFloorTabs();renderDesktop()}})}

$('deskOverlay').oninput=renderDesktop;
function renderDesktop(){
  var f=reviewCurrentFloor();if(!f)return;f.rooms=f.rooms||[];f.markers=f.markers||[];var s='<rect width="760" height="500" fill="white"/>';
  f.rooms.forEach(function(r,i){s+=roomSvg(r,i,desktopSelected&&desktopSelected.kind==='room'&&desktopSelected.i===i)});
  f.walls.forEach(function(w,i){s+=wallsWithOpenings(f,w,i,false)});
  f.doors.forEach(function(d,i){s+=doorSvg(d,i,desktopSelected&&desktopSelected.kind==='door'&&desktopSelected.i===i)});
  f.stairs.forEach(function(x,i){s+=stairSvg(x,i,desktopSelected&&desktopSelected.kind==='stairs'&&desktopSelected.i===i)});
  f.markers.forEach(function(x,i){s+=markerSvg(x,i,desktopSelected&&desktopSelected.kind==='marker'&&desktopSelected.i===i)});
  if(desktopDrag&&desktopDrag.type==='room'){var x=Math.min(desktopDrag.start.x,desktopDrag.now.x),y=Math.min(desktopDrag.start.y,desktopDrag.now.y),rw=Math.abs(desktopDrag.now.x-desktopDrag.start.x),rh=Math.abs(desktopDrag.now.y-desktopDrag.start.y);s+='<rect class="guide" x="'+x+'" y="'+y+'" width="'+rw+'" height="'+rh+'"/>'}
  $('deskOverlay').disabled=!f.source;
  $('deskNotes').textContent=(f.source?'Use the slider to compare the drawing with the photo.':'No source photo attached.')+(f.notes?'\nEngineer notes · '+f.notes:'');
  if(f.source&&+$('deskOverlay').value)s+='<image href="'+esc(f.source)+'" width="760" height="500" opacity="'+(+$('deskOverlay').value/100)+'" pointer-events="none"/>';
  $('desktopSvg').innerHTML=s;applyView($('desktopSvg'),desktopView,'deskZoomLabel');
  syncDesktopSizeControls();
  if($('desktopSelectedInfo'))$('desktopSelectedInfo').textContent=desktopSelected?(desktopSelected.kind==='door'?'Door selected — edit type, swing, handing, size or rotation.':desktopSelected.kind==='stairs'?'Staircase selected — drag the orange handle or use size/rotate controls.':desktopSelected.kind==='room'?'Room selected — drag its label independently or assign a zone.':desktopSelected.kind+' selected.'):'Nothing selected.';
  renderRoomList()
}
function renderRoomList(){
  var f=reviewCurrentFloor(),h='';if(!f)return;if(!f.rooms.length)h='<div class="small">No rooms yet. Generate rooms or add them manually.</div>';
  f.rooms.forEach(function(r,i){h+='<div class="listItem"><div><input data-rname="'+i+'" value="'+esc(r.name||('Room '+(i+1)))+'" style="width:100%;border:0;background:transparent;font-weight:700"><div class="small">'+(r.zone?'Zone '+r.zone:'No zone assigned')+'</div></div><button data-rsel="'+i+'">Select</button></div>'});
  $('roomList').innerHTML=h;Array.from($('roomList').querySelectorAll('[data-rsel]')).forEach(function(b){b.onclick=function(){desktopSelected={kind:'room',i:+b.dataset.rsel};renderDesktop()}});Array.from($('roomList').querySelectorAll('[data-rname]')).forEach(function(inp){inp.onchange=function(){f.rooms[+inp.dataset.rname].name=inp.value;saveReviewData();renderDesktop()}})
}
function saveReviewData(){
  var s=reviewSub();if(!s)return false;
  var stored=loadQueue().find(x=>x.id===s.id);
  s.preparedBy=$('preparedBy').value;s.verifiedBy=$('verifiedBy').value;s.revision=$('revision').value||'A';
  if(s.status==='Verified'&&JSON.stringify(stored)!==JSON.stringify(s)){
    s.status='In Review';s.verifiedAt='';s.verifiedBy='';$('verifiedBy').value='';
    $('reviewStatus').textContent=s.status;$('reviewStatus').className='pill blue';
    $('verifyMessage').textContent='Plan changed. Review and verify again before printing.'
  }
  return saveQueue(queue)
}
for(var field of ['preparedBy','verifiedBy','revision'])$(field).onchange=saveReviewData;
function lineCoversH(w,y,x1,x2){return w.type!=='ARC'&&Math.abs(w.y1-y)<=8&&Math.abs(w.y2-y)<=8&&Math.min(w.x1,w.x2)<=x1+10&&Math.max(w.x1,w.x2)>=x2-10}
function lineCoversV(w,x,y1,y2){return w.type!=='ARC'&&Math.abs(w.x1-x)<=8&&Math.abs(w.x2-x)<=8&&Math.min(w.y1,w.y2)<=y1+10&&Math.max(w.y1,w.y2)>=y2-10}
$('autoRooms').onclick=function(){
  var f=reviewCurrentFloor();if(!f)return;var rooms=closedRooms(f);
  if(rooms.length){if(f.rooms.length&&!confirm('Replace current rooms and zone assignments?'))return;f.rooms=rooms;}else $('verifyMessage').textContent='No complete rectangular rooms could be generated automatically. Use Add room manually for this plan.';desktopSelected=null;saveReviewData();renderDesktop()
};
$('addRoom').onclick=function(){desktopTool='room';desktopSelected=null;$('verifyMessage').textContent='Drag a rectangle on the plan to add a room manually.'}
$('addReviewDoor').onclick=function(){desktopTool='door';desktopSelected=null;$('verifyMessage').textContent='Tap close to a wall to add a single door.'}
$('addReviewDoubleDoor').onclick=function(){desktopTool='doubleDoor';desktopSelected=null;$('verifyMessage').textContent='Tap close to a wall to add a double door.'}
Array.from(document.querySelectorAll('[data-marker]')).forEach(function(b){b.onclick=function(){desktopTool='marker';desktopSelected=null;b.dataset.pending='1';Array.from(document.querySelectorAll('[data-marker]')).forEach(function(x){if(x!==b)delete x.dataset.pending});$('verifyMessage').textContent='Tap the plan to place '+b.dataset.marker+'.'}})
var zoneH='';for(var z=1;z<=9;z++)zoneH+='<button data-zone="'+z+'">Zone '+z+'</button>';$('zoneButtons').innerHTML=zoneH;
Array.from($('zoneButtons').querySelectorAll('[data-zone]')).forEach(function(b){b.onclick=function(){var f=reviewCurrentFloor();if(!desktopSelected||desktopSelected.kind!=='room'){ $('verifyMessage').textContent='Select a room first.';return}f.rooms[desktopSelected.i].zone=+b.dataset.zone;saveReviewData();renderDesktop()}})
$('clearZones').onclick=function(){var f=reviewCurrentFloor();if(!f)return;f.rooms.forEach(function(r){r.zone=0});saveReviewData();renderDesktop()}
$('deleteDesktopItem').onclick=function(){var f=reviewCurrentFloor();if(!f||!desktopSelected)return;var a=desktopSelected.kind==='room'?f.rooms:desktopSelected.kind==='door'?f.doors:desktopSelected.kind==='marker'?f.markers:f.stairs;a.splice(desktopSelected.i,1);desktopSelected=null;saveReviewData();renderDesktop()}
function getDesktopSelected(){
  var f=reviewCurrentFloor();if(!f||!desktopSelected)return null;
  var a=desktopSelected.kind==='room'?f.rooms:desktopSelected.kind==='door'?f.doors:desktopSelected.kind==='marker'?f.markers:f.stairs;
  return a[desktopSelected.i]
}
function desktopResize(dir){
  var o=getDesktopSelected();if(!o)return;
  if(desktopSelected.kind==='room'){o.w=Math.max(20,o.w+(dir>0?10:-10));o.h=Math.max(20,o.h+(dir>0?10:-10))}
  else if(desktopSelected.kind==='door'||desktopSelected.kind==='stairs'||desktopSelected.kind==='marker'){o.size=clamp((o.size||1)+(dir>0?.12:-.12),.25,3)}
  saveReviewData();renderDesktop()
}
function syncDesktopSizeControls(){
  var box=$('desktopSizeControls'),o=getDesktopSelected(),supported=!!(o&&desktopSelected&&(desktopSelected.kind==='door'||desktopSelected.kind==='stairs'||desktopSelected.kind==='marker'));
  box.classList.toggle('hidden',!supported);
  if(supported){
    var pct=Math.round((o.size||1)*100);
    $('desktopSizeRange').value=pct;$('desktopSizeNumber').value=pct;$('desktopSizeText').textContent=pct+'%'
  }
}
function setDesktopExactSize(value){
  var o=getDesktopSelected();if(!o||!desktopSelected||!(desktopSelected.kind==='door'||desktopSelected.kind==='stairs'||desktopSelected.kind==='marker'))return;
  var pct=clamp(parseInt(value,10)||100,25,300);o.size=pct/100;saveReviewData();renderDesktop()
}
$('desktopSmaller').onclick=function(){desktopResize(-1)}
$('desktopLarger').onclick=function(){desktopResize(1)}
$('desktopSizeRange').oninput=function(){setDesktopExactSize(this.value)}
$('desktopSizeNumber').onchange=function(){setDesktopExactSize(this.value)}
$('desktopRotate').onclick=function(){var o=getDesktopSelected();if(!o)return;if(desktopSelected.kind==='door')o.angle=((o.angle||0)+90)%360;else if(desktopSelected.kind==='stairs'||desktopSelected.kind==='marker')o.rot=((o.rot||0)+90)%360;saveReviewData();renderDesktop()}
$('desktopFlipDoor').onclick=function(){var o=getDesktopSelected();if(!o||desktopSelected.kind!=='door'){$('verifyMessage').textContent='Select a door first.';return}o.swing=(o.swing===-1?1:-1);saveReviewData();renderDesktop()}
$('desktopHandDoor').onclick=function(){var o=getDesktopSelected();if(!o||desktopSelected.kind!=='door'){$('verifyMessage').textContent='Select a door first.';return}o.hand=(o.hand===-1?1:-1);saveReviewData();renderDesktop()}
$('desktopToggleDoor').onclick=function(){var o=getDesktopSelected();if(!o||desktopSelected.kind!=='door'){$('verifyMessage').textContent='Select a door first.';return}o.type=(o.type||'single')==='double'?'single':'double';saveReviewData();renderDesktop()}

var dsvg=$('desktopSvg');
$('deskZoomIn').onclick=function(){changeZoom(dsvg,desktopView,'deskZoomLabel',1.25)}
$('deskZoomOut').onclick=function(){changeZoom(dsvg,desktopView,'deskZoomLabel',.8)}
$('deskZoomReset').onclick=function(){resetView(dsvg,desktopView,'deskZoomLabel');$('deskPan').setAttribute('aria-pressed','false')}
$('deskPan').onclick=function(){setPan(desktopView,this)}
dsvg.addEventListener('wheel',function(e){if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();changeZoom(dsvg,desktopView,'deskZoomLabel',e.deltaY<0?1.12:.89)},{passive:false});
dsvg.onpointerdown=function(e){
  e.preventDefault();var f=reviewCurrentFloor();if(!f)return;
  if(desktopView.pan){desktopDrag={type:'pan',id:e.pointerId,clientX:e.clientX,clientY:e.clientY,cx:desktopView.cx,cy:desktopView.cy,label:'deskZoomLabel'};safePointerCapture(dsvg,e.pointerId);return}
  var p=svgPoint(dsvg,e),hit=e.target.closest('[data-kind]');
  if(hit&&(/^(door|stairs|marker|doorhandle|stairhandle|markerhandle|roomlabel)$/.test(hit.dataset.kind)||desktopTool==='select')){
    var k=hit.dataset.kind,i=+hit.dataset.i;
    if(k==='wall')return;
    if(k==='markerhandle'){desktopSelected={kind:'marker',i:i};desktopDrag={type:'marker-size',kind:'marker',i:i,id:e.pointerId,start:p,orig:clone(f.markers[i])};safePointerCapture(dsvg,e.pointerId);renderDesktop();return}
    if(k==='stairhandle'){desktopSelected={kind:'stairs',i:i};desktopDrag={type:'stair-size',kind:'stairs',i:i,id:e.pointerId,start:p,orig:clone(f.stairs[i])};safePointerCapture(dsvg,e.pointerId);renderDesktop();return}
    if(k==='doorhandle'){desktopSelected={kind:'door',i:i};desktopDrag={type:'door-size',kind:'door',i:i,id:e.pointerId,start:p,orig:clone(f.doors[i])};safePointerCapture(dsvg,e.pointerId);renderDesktop();return}
    if(k==='roomlabel'){desktopSelected={kind:'room',i:i};desktopDrag={type:'room-label',kind:'room',i:i,id:e.pointerId,start:p,orig:clone(f.rooms[i])};safePointerCapture(dsvg,e.pointerId);renderDesktop();return}
    desktopSelected={kind:k,i:i};var a=k==='room'?f.rooms:k==='door'?f.doors:k==='marker'?f.markers:f.stairs,oo=a[desktopSelected.i];desktopDrag={type:'move',kind:k,i:desktopSelected.i,id:e.pointerId,start:p,orig:clone(oo)};safePointerCapture(dsvg,e.pointerId);renderDesktop();return
  }
  if(desktopTool==='room'){desktopDrag={type:'room',id:e.pointerId,start:p,now:p};safePointerCapture(dsvg,e.pointerId);renderDesktop();return}
  if(desktopTool==='door'||desktopTool==='doubleDoor'){var q=nearestWall(f.walls,p.x,p.y);if(q&&q.d<60){f.doors.push({x:q.x,y:q.y,angle:q.angle,size:1,type:desktopTool==='doubleDoor'?'double':'single',swing:1,hand:1});desktopSelected={kind:'door',i:f.doors.length-1};desktopTool='select';saveReviewData();renderDesktop()}return}
  if(desktopTool==='marker'){var b=document.querySelector('[data-marker][data-pending="1"]'),type=b?b.dataset.marker:'Marker';f.markers.push({type:type,x:p.x,y:p.y,rot:0,size:1});desktopSelected={kind:'marker',i:f.markers.length-1};if(b)delete b.dataset.pending;desktopTool='select';saveReviewData();renderDesktop()}
};
dsvg.onpointermove=function(e){
  if(!desktopDrag||desktopDrag.id!==e.pointerId)return;e.preventDefault();
  if(desktopDrag.type==='pan'){panMove(dsvg,desktopView,desktopDrag,e);return}
  var p=svgPoint(dsvg,e),f=reviewCurrentFloor();
  if(desktopDrag.type==='room'){desktopDrag.now=p;renderDesktop();return}
  var a=desktopDrag.kind==='room'?f.rooms:desktopDrag.kind==='door'?f.doors:desktopDrag.kind==='marker'?f.markers:f.stairs,o=a[desktopDrag.i];
  if(desktopDrag.type==='stair-size'){var base=Math.hypot(30,34),dist=Math.hypot(p.x-desktopDrag.orig.x,p.y-desktopDrag.orig.y);o.size=clamp(dist/base,.25,3);renderDesktop();return}
  if(desktopDrag.type==='marker-size'){o.size=clamp((desktopDrag.orig.size||1)*Math.hypot(p.x-o.x,p.y-o.y)/Math.max(1,Math.hypot(desktopDrag.start.x-o.x,desktopDrag.start.y-o.y)),.25,3);renderDesktop();return}
  if(desktopDrag.type==='door-size'){var doorDist=Math.hypot(p.x-desktopDrag.orig.x,p.y-desktopDrag.orig.y);o.size=clamp(doorDist/42,.25,3);renderDesktop();return}
  if(desktopDrag.type==='room-label'){o.labelX=p.x;o.labelY=p.y;renderDesktop();return}
  var dx=p.x-desktopDrag.start.x,dy=p.y-desktopDrag.start.y;
  if(desktopDrag.kind==='room'){o.x=desktopDrag.orig.x+dx;o.y=desktopDrag.orig.y+dy;if(desktopDrag.orig.labelX!=null){o.labelX=desktopDrag.orig.labelX+dx;o.labelY=desktopDrag.orig.labelY+dy}}
  else if(desktopDrag.kind==='door'){var q=nearestWall(f.walls,desktopDrag.orig.x+dx,desktopDrag.orig.y+dy);if(q&&q.d<60){o.x=q.x;o.y=q.y;o.angle=q.angle}else{o.x=desktopDrag.orig.x+dx;o.y=desktopDrag.orig.y+dy}}
  else{o.x=desktopDrag.orig.x+dx;o.y=desktopDrag.orig.y+dy}
  renderDesktop()
};
function finishDesktop(e){if(!desktopDrag||desktopDrag.id!==e.pointerId)return;var f=reviewCurrentFloor();if(desktopDrag.type==='room'){var a=desktopDrag.start,b=desktopDrag.now,x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),rw=Math.abs(b.x-a.x),rh=Math.abs(b.y-a.y);if(rw>30&&rh>30){f.rooms.push({id:uid(),x:x,y:y,w:rw,h:rh,name:'Room '+(f.rooms.length+1),zone:0,labelX:null,labelY:null});desktopSelected={kind:'room',i:f.rooms.length-1}}desktopTool='select'}desktopDrag=null;saveReviewData();renderDesktop()}
dsvg.onpointerup=finishDesktop;dsvg.onpointercancel=finishDesktop;

$('saveReview').onclick=function(){if(saveReviewData())$('verifyMessage').textContent='Review saved locally. Current status · '+reviewSub().status}
$('markVerified').onclick=function(){
  var s=reviewSub();if(!s||!saveReviewData())return;var issues=[];
  s.floors.forEach(function(f){if(!f.rooms||!f.rooms.length)issues.push(f.name+' has no rooms');else if(f.rooms.some(function(r){return !r.zone}))issues.push(f.name+' has unzoned rooms')});if(!$('preparedBy').value.trim())issues.push('Prepared by is required');if(!$('verifiedBy').value.trim())issues.push('Verified by is required');
  if(issues.length){$('verifyMessage').textContent='Cannot verify: '+issues.join(' · ');return}s.status='Verified';s.verifiedAt=new Date().toISOString();if(!saveQueue(queue)){s.status='In Review';s.verifiedAt='';return}$('reviewStatus').textContent='Verified';$('reviewStatus').className='pill green';$('verifyMessage').textContent='Plan verified and available in Final Plan mode.'
};

function canIssue(){
  var s=finalSub(),saved=s&&loadQueue().find(x=>x.id===s.id);
  return !!(s&&s.status==='Verified'&&s.verifiedAt&&JSON.stringify(s)===JSON.stringify(saved)&&!$('finalMode').classList.contains('hidden'))
}
function printGate(){
  var ok=canIssue();$('printFinal').disabled=!ok;
  $('finalSheet').classList.toggle('hidden',!ok);
  $('printNote').textContent=ok?'Verified for print':'Select a verified survey to print. Unverified plans remain in Desktop Review.';
  return ok
}
window.addEventListener('beforeprint',printGate);
function populateFinal(){
  queue=loadQueue();var sel=$('finalSubmission'),h='';queue.forEach(function(s){h+='<option value="'+s.id+'">'+esc(s.customer||'Customer')+' — '+esc(s.site||'Site')+' ['+esc(s.status)+']</option>'});sel.innerHTML=h;if(queue.length){renderFinalFloorOptions();renderFinal()}else printGate()
}
$('finalSubmission').onchange=function(){renderFinalFloorOptions();renderFinal()};$('finalFloor').onchange=renderFinal;$('renderFinal').onclick=renderFinal;$('printFinal').onclick=function(){checkPrint()}
function finalSub(){return queue.find(function(s){return s.id===$('finalSubmission').value})}
function renderFinalFloorOptions(){var s=finalSub(),h='';if(!s)return;s.floors.forEach(function(f,i){h+='<option value="'+i+'">'+esc(f.name)+'</option>'});$('finalFloor').innerHTML=h}
function finalPlanSvg(f){
  var s='<rect width="760" height="500" fill="white"/>';f.rooms.forEach(function(r,i){s+=roomSvg(r,i,false)});f.walls.forEach(function(w,i){s+=wallsWithOpenings(f,w,i,false)});f.doors.forEach(function(d,i){s+=doorSvg(d,i,false)});f.stairs.forEach(function(x,i){s+=stairSvg(x,i,false)});(f.markers||[]).forEach(function(m,i){s+=markerSvg(m,i,false)});return s
}
function renderFinal(){
  if(!printGate())return;var s=finalSub();if(!s)return;var f=s.floors[+$('finalFloor').value||0];if(!f)return;$('finalSvg').innerHTML=finalPlanSvg(f);$('finalSite').textContent=(s.customer||'')+' · '+(s.site||'')+' · '+(s.building||'')+' · '+f.name;$('finalRev').textContent='Revision '+(s.revision||'A')+' · '+(s.status||'');
  var zones=Array.from(new Set((f.rooms||[]).map(function(r){return r.zone}).filter(Boolean))).sort();$('finalLegend').innerHTML=zones.map(function(z){return '<span class="zone'+z+'">Zone '+z+'</span>'}).join('');
  $('issueBox').innerHTML='<b>Controlled issue</b><br>Surveyed by: '+esc(s.engineer||'')+' &nbsp; | &nbsp; Prepared by: '+esc(s.preparedBy||'')+' &nbsp; | &nbsp; Verified by: '+esc(s.verifiedBy||'')+' &nbsp; | &nbsp; Issue date: '+(s.verifiedAt?new Date(s.verifiedAt).toLocaleDateString():'Not verified')+'<br><span class="small">Zone colours are visual aids. The zone number is the controlling identification.</span>';
  $('proof').textContent=remote?'':'· LOCAL PROOF';
  var paper=$('paper').value;
  $('pageRules').textContent='@page{size:'+paper.toLowerCase()+';margin:10mm}';
  $('finalSheet').style.setProperty('--height',({'A4 Landscape':186,'A4 Portrait':273,'A3 Landscape':273,'A3 Portrait':396})[paper]+'mm');$('finalSheet').style.maxWidth=paper.indexOf('A3')===0?'1180px':'900px';$('finalSvg').style.minHeight=paper.indexOf('Portrait')>0?'720px':'500px'
}
$('paper').onchange=renderFinal;

setInterval(function(){if(!drag&&!scanDrag&&!$('engineerMode').classList.contains('hidden'))saveDraft(true)},6000);
window.addEventListener('beforeunload',function(){try{saveDraft(true)}catch(e){}});
$('newSurvey').onclick=function(){
  if(!confirm('Start a new survey? This will replace the current draft. Download a backup first if you need it. Office reviews stay on this device.'))return;
  if(!saveDraft(true))return;
  var old=state;state=newState();syncForm();
  if(!saveDraft(true)){state=old;syncForm();return}
  setTool('wall');setPan(engineerView,$('engPan'),false);resetView(esvg,engineerView,'engZoomLabel')
};
function downloadSurvey(office){
  saveDraft(true);
  var issues=surveyReadiness().hard;
  if(office&&issues.length){$('submitMessage').textContent=issues.join(' · ');return}
  var pack={format:'FZP/6',purpose:office?'office':'backup',data:JSON.parse(serialise(state))};
  var url=URL.createObjectURL(new Blob([JSON.stringify(pack)],{type:'application/json'}));
  var a=document.createElement('a');a.href=url;a.download='FirePlan-'+pack.purpose+'-'+(state.site||'survey').replace(/[^a-z0-9_-]/gi,'_')+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  $('submitMessage').textContent=office?'Transfer this file through your approved channel. Choose Import survey in Desktop Review.':'Keep this backup somewhere secure. It includes photos and site details.'
}
// Rebuild imported records using only known fields. Never import an approval.
function parseSurvey(raw,office){
  function requireValue(ok){if(!ok)throw Error('Invalid or incomplete survey file.')}
  function string(v){requireValue(typeof v==='string'&&v.length<=4000);return v}
  function list(a,fn){requireValue(Array.isArray(a)&&a.length<=2000);return a.map(fn)}
  function num(v){requireValue(Number.isFinite(v)&&Math.abs(v)<=10000);return v}
  function pos(o){return {x:num(o.x),y:num(o.y)}}
  function symbol(o){return {...pos(o),rot:num(o.rot??0),size:clamp(num(o.size??1),.25,3)}}
  function wall(o){
    var w={x1:num(o.x1),x2:num(o.x2),y1:num(o.y1),y2:num(o.y2),axis:['H','V','ARC'].includes(o.axis)?o.axis:'A'};
    if(o.type==='ARC')Object.assign(w,{type:'ARC',cx:num(o.cx),cy:num(o.cy)});
    requireValue(wallLen(w)>0);return w
  }
  var pack=JSON.parse(raw),s=pack.data;
  requireValue(pack.format==='FZP/6'&&s.floors.length>0&&s.floors.length<=100);
  if(office&&pack.purpose!=='office')throw Error('Use a file created with Export for office.');
  var result=newState();
  for(var key of ['customer','site','building','engineer'])result[key]=string(s[key]);
  result.siteRef=string(s.siteRef||"");
  result.floors=s.floors.map(o=>{
    var f=newFloor(string(o.name));f.notes=string(o.notes);f.status=o.status==='Ready'?'Ready':'In progress';
    requireValue(typeof o.source==='string'&&(!o.source||/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(o.source)));
    f.source=o.source;
    if(!office&&typeof o.original==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(o.original))f.original=o.original;
    for(var k of ['exits','panel','stairs'])f.checks[k]=o.checks[k]===true;
    f.walls=list(o.walls,wall);
    f.doors=list(o.doors,d=>({...symbol(d),type:d.type==='double'?'double':'single',swing:d.swing===-1?-1:1,hand:d.hand===-1?-1:1,angle:num(d.angle??0)}));
    f.stairs=list(o.stairs,symbol);
    f.markers=list(o.markers,m=>({...symbol(m),type:string(m.type),scanText:!!m.scanText}));
    f.rooms=list(o.rooms,r=>({...pos(r),id:uid(),name:string(r.name),w:num(r.w),h:num(r.h),zone:0,labelX:r.labelX==null?null:num(r.labelX),labelY:r.labelY==null?null:num(r.labelY)}));
    if(o.pending?.walls.length)f.pending={walls:list(o.pending.walls,wall)};
    if(o.labels&&!office)f.labels={items:list(o.labels.items,t=>({...pos(t),text:string(t.text),keep:!!t.keep}))};
    if(office)requireValue(!f.pending&&f.walls.length&&f.status==='Ready');
    return f
  });
  if(!office&&typeof s.returned?.plan==='string'&&Number.isInteger(s.returned.version))result.returned={plan:s.returned.plan,version:s.returned.version};
  result.activeFloor=clamp(Math.floor(num(s.activeFloor)),0,result.floors.length-1);
  return result
}
async function importSurvey(input,office){
  var file=input.files[0],msg=$(office?'importNote':'submitMessage');if(!file)return;
  input.value='';
  try{
    if(file.size>30000000)throw Error('File exceeds 30 MB.');
    var s=parseSurvey(await file.text(),office);
    if(office){
      Object.assign(s,{status:'Awaiting Review',submittedAt:new Date().toISOString(),preparedBy:'',verifiedBy:'',revision:'A',verifiedAt:''});
      var q=loadQueue();q.unshift(s);
      if(!saveQueue(q))throw Error('Office storage full. Keep the original transfer file.');
      renderQueue();openReview(s.id);msg.textContent='Imported for review on this device.'
    }else{
      if(!confirm('Replace this device’s current draft with the imported survey?'))return;
      var raw=serialise(s);
      if(localStorage.getItem(DRAFT_KEY)!==lastDraft)throw Error('Draft changed. Reload before importing.');
      localStorage.setItem(DRAFT_KEY,raw);lastDraft=raw;state=s;syncForm();saveDraft(false)
    }
  }catch(e){msg.textContent='Import failed. '+e.message}
}
$('exportOffice').onclick=()=>downloadSurvey(true);
$('backup').onclick=()=>downloadSurvey(false);
$('restore').onclick=()=>$('restoreFile').click();
$('restoreFile').onchange=function(){importSurvey(this,false)};
$('importOffice').onclick=()=>$('officeFile').click();
$('officeFile').onchange=function(){importSurvey(this,true)};
$('splitWall').onclick=()=>changeSection(false);
$('joinWall').onclick=()=>changeSection(true);
$('editLabel').onclick=function(){
  var m=getSelected();if(!m?.scanText)return;
  var text=prompt('Correct label',m.type);if(text?.trim()){snapshot();m.type=text.trim();renderEngineer();saveDraft(true)}
};
window.addEventListener('pagehide',()=>saveDraft(true));
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveDraft(true)});

let account=null,pendingWrite=false;
const teamNote=t=>$('teamNote').textContent=t;
async function api(op,fields={}){
 const res=await fetch('/records',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op,...fields})});
 if(!res.headers.get('content-type')?.includes('application/json'))throw Error('Sign in to the private workspace to use the shared queue.');
 const data=await res.json();if(!res.ok)throw Error(data.error);return data
}
function button(label,fn,parent){
 let b=document.createElement('button');b.textContent=label;b.onclick=fn;parent.append(b);return b
}
async function refreshTeam(){
 try{
 let a=account=await api('list');
 $('setupTeam').hidden=!a.initial;$('memberBox').hidden=a.role!=='Owner';
 $('teamUser').textContent=a.email+' · '+(a.role||'Setup required');
 $('submitTeam').disabled=!['Owner','Engineer'].includes(a.role);
 $('memberList').textContent=a.members?.map(m=>m.email+' · '+m.role).join(' / ')||'';
 let list=$('teamList');list.replaceChildren();
 if(a.initial)return teamNote('Only the site owner should initialise this workspace. Complete setup before sharing access.');
 teamNote(a.plans.length?'Choose a survey to view its history.':'No shared surveys yet. Submit a ready floor plan from Engineer Survey.');
 for(let p of a.plans){
   let row=document.createElement('div');row.className='queueItem';
   let info=document.createElement('div');info.textContent=p.site+' · R'+p.version+' · '+p.stage+' · '+p.actor+(p.note?' · '+p.note:'');
   row.append(info);button('Open',()=>openShared(p),row);list.append(row)
 }
 }catch(e){teamNote(e.message)}
}
async function openShared(p,at){
 try{
 const item=await api('open',{plan:p.plan,at}),s=item.survey;
 const history=$('history');history.replaceChildren();
 for(const entry of item.entries){
   button('R'+entry.version+' · '+entry.stage+' · '+entry.actor+' · '+new Date(entry.stamp).toLocaleString()+(entry.note?' · '+entry.note:''),()=>openShared(p,entry.version),history)
 }
 $('teamDetail').hidden=false;
 $('sharedTitle').textContent=s.site+' · R'+item.version+' · '+item.stage;
 let floorPick=$('sharedFloor');floorPick.replaceChildren(...s.floors.map((f,i)=>new Option(f.name,i)));
 function draw(){let f=s.floors[+floorPick.value];$('sharedSvg').innerHTML=finalPlanSvg(f);$('sharedNotes').textContent=f.notes||''}
 floorPick.onchange=draw;draw();
 let ops=$('sharedOps');ops.replaceChildren();
 if(item.version!==p.version)return teamNote('Historical copy for reference only.');
 if(p.mine&&p.stage==='Returned')button('Correct survey',()=>{
    if(!confirm('Open this returned survey in place of your draft? Save your current backup first.'))return;
    state=parseSurvey(JSON.stringify({format:'FZP/6',data:{...s,activeFloor:0}}),false);
    state.returned={plan:p.plan,version:p.version};state.floors.forEach(f=>f.status='In progress');
    syncForm();saveDraft(false);setMode('engineer');$('submitTeam').textContent='Resubmit corrections'
 },ops);
 if(['Office','Owner'].includes(account.role)&&p.stage!=='Returned')button('Prepare revision',()=>{
    remote={plan:p.plan,version:p.version};opened=clone(s);opened.status='In Review';opened.verifiedBy='';opened.verifiedAt='';opened.preparedBy=account.email;
    setMode('desktop');openReview(p.plan);$('officeShared').hidden=false;$('markVerified').hidden=true;$('reviewTitle').scrollIntoView()
 },ops);
 if(['Office','Verifier','Owner'].includes(account.role)&&p.stage!=='Returned')button('Return for correction',()=>{
    let note=prompt('What needs correcting?');if(note?.trim())writeShared('return',{plan:p.plan,version:p.version,note},teamNote)
 },ops);
 if(['Owner','Verifier'].includes(account.role)&&p.stage==='Prepared'&&p.actor!==account.email)button('Approve saved revision',()=>{
   if(confirm('Confirm you have checked every floor, zone and marker for this revision.'))writeShared('approve',{plan:p.plan,version:p.version},teamNote)
 },ops);
 if(p.stage==='Verified')button('View verified sheet',async()=>{
    try{const latest=await api('open',{plan:p.plan});if(latest.version!==p.version)throw Error('Refresh to view the current revision.');
    remote={plan:p.plan,version:p.version};opened=latest.survey;setMode('final')}catch(e){teamNote(e.message)}
 },ops);
 teamNote(p.note||'Review all floors before taking action.')
 }catch(e){teamNote(e.message)}
}
async function writeShared(op,fields,notify){
 if(pendingWrite)return;pendingWrite=true;
 try{
  notify('Saving to the shared workspace…');
  let r=await api(op,fields);
  if(op==='submit'){state.sent=r.plan;delete state.returned;saveDraft(true);$('submitTeam').textContent='Submit to shared office'}
  $('teamDetail').hidden=true;setMode('team');await refreshTeam();
  let p=account?.plans?.find(t=>t.plan===r.plan);if(p)await openShared(p);
  teamNote('Saved · '+r.stage+' · R'+r.version)
 }catch(e){notify(e.message)}finally{pendingWrite=false}
}
$('setupTeam').onclick=async()=>{try{await api('setup');await refreshTeam()}catch(e){teamNote(e.message)}};
$('addMember').onclick=async()=>{try{await api('member',{email:$('memberEmail').value.trim(),role:$('memberRole').value});await refreshTeam()}catch(e){teamNote(e.message)}};
$('submitTeam').onclick=function(){
 saveDraft(true);let issues=surveyReadiness().hard;if(issues.length){$('submitMessage').textContent=issues.join(' · ');return}
 if(state.sent&&!state.returned&&!confirm('Already submitted. Send as a separate survey?'))return;
 writeShared('submit',{version:0,...state.returned,survey:JSON.parse(serialise(state))},m=>$('submitMessage').textContent=m)
};
for(let action of ['save','prepare'])$('team'+action).onclick=()=>{
 if(!remote||!opened)return;saveReviewData();
 writeShared(action,{...remote,survey:opened},m=>$('verifyMessage').textContent=m)
};
$('modeTeam').onclick=()=>{setMode('team');refreshTeam()};
$('teamRefresh').onclick=()=>{$('teamDetail').hidden=true;refreshTeam()};
$('jlExport').onclick=()=>{
 const q=v=>'"'+String(v??'').replace(/^[\s]*[=+@-]/,"'$&").replace(/"/g,'""')+'"';
 saveDraft(true);const rows=[['Customer','Site','Site reference','Building','Floor','Engineer','Status','Zone','Room']];
 for(let f of state.floors)for(let r of f.rooms.length?f.rooms:[{}])rows.push([state.customer,state.site,state.siteRef,state.building,f.name,state.engineer,f.status,r.zone||'',r.name]);
 let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([rows.map(row=>row.map(q).join(',')).join('\r\n')],{type:'text/csv'}));a.download='survey-register.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
};
refreshTeam();

async function checkPrint(){
 if(!printGate())return;
 if(remote){
  try{let r=await api('open',{plan:remote.plan});
   if(r.version!==remote.version||r.stage!=='Verified')throw Error('This revision has changed. Reopen the shared survey.');
  }catch(e){$('printNote').textContent=e.message;return}
 }
 if(printGate())window.print()
}
function quickTools(){
 const area=$('quick');if(drag||scanDrag)return;area.replaceChildren();
 if(!selected)return;
 const add=(title,id)=>button(title,()=>$(id).click(),area);
 if(selected.kind==='wall'){
   for(let end of [1,2])for(let extend of [false,true])button((extend?'Extend ':'Trim ')+(end===1?'A':'B'),()=>edgeEdit(end,extend),area);
   add('Split','splitWall');add('Join','joinWall')
 }else if(selected.kind==='door'){add('Swing','flipDoor');add('Single / double','toggleDoorType')}
 else if(selected.kind==='room')add('Rename','renameRoom');
 else if(selected.kind==='marker'&&getSelected()?.scanText)add('Edit text','editLabel');
 else add('Rotate','rotateSelected');
 add('Delete','deleteSelected');add('Undo','undoBtn')
}
function edgeEdit(end,extend){
 let w=getSelected();if(!w||!['H','V'].includes(w.axis))return note('Choose a square wall.');
 let a=w.axis==='H'?'x':'y',b=a==='x'?'y':'x',p=w[a+end],far=w[a+(3-end)],dir=Math.sign(p-far);
 let opts=floor().walls.filter(o=>o!==w&&o.axis===(a==='x'?'V':'H')&&w[b+end]>=Math.min(o[b+1],o[b+2])-1&&w[b+end]<=Math.max(o[b+1],o[b+2])+1)
 .map(o=>o[a+1]).filter(x=>(x-far)*dir>=5&&(x-p)*dir*(extend?1:-1)>1).sort((x,y)=>Math.abs(x-p)-Math.abs(y-p));
 if(!opts.length)return note('No crossing wall in that direction.');
 snapshot();w[a+end]=opts[0];renderEngineer();saveDraft(true);note('Check the opening and adjacent wall ends.')
}
function note(t){$('cadNote').textContent=t}
function ends(f){
 let loose=[];
 f.walls.forEach(w=>{
  for(let k of [1,2]){
   let x=w['x'+k],y=w['y'+k],q=nearestWall(f.walls.filter(o=>o!==w),x,y);
   if(!q||q.d>1.5)loose.push({w,k,x,y,q})
  }
 });return loose
}
$('checkGaps').onclick=()=>{
 renderEngineer();let loose=ends(floor());
 for(let p of loose)esvg.insertAdjacentHTML('beforeend','<circle cx="'+p.x+'" cy="'+p.y+'" r="8" stroke="#bc3623" stroke-width="2" pointer-events="none" fill="none"/>');
 note(loose.length+' open ends. Check red circles against door openings. Select an item to dismiss.')
};
$('align').onclick=()=>{
 let f=floor(),n=0;snapshot();
 for(let p of ends(f)){
  let {q,w,k}=p;if(!q||q.d>8||!['H','V'].includes(w.axis))continue;
  let a=w.axis==='H'?'x':'y',b=a==='x'?'y':'x';
  if(Math.abs(q[b]-p[b])<1.5&&Math.abs(q[a]-w[a+(3-k)])>=10){w[a+k]=q[a];n++}
 }
 renderEngineer();saveDraft(true);note(n+' ends aligned within 8 drawing units. Undo if an opening has closed.')
};
$('expand').onclick=()=>{
 let active=$('workbench').classList.toggle('expanded');
 for(let id of ['toolsA','toolsB']){
   let row=$(id);if(active)$('inTools').append(row);else $('outTools').append(row)
 }
 $('expand').textContent=active?'Exit full screen':'Full screen';document.body.style.overflow=active?'hidden':''
};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('workbench').classList.contains('expanded'))$('expand').click()});
function gestures(svg,view,label,engineer){
 let fingers=new Map(),pinch=null;
 function span(){
  let [a,b]=[...fingers.values()];return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,len:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
 }
 for(let ev of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])svg.addEventListener(ev,e=>{
  if(e.pointerType!=='touch')return;
  if(ev==='pointerdown'){fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});safePointerCapture(svg,e.pointerId)}
  if(!fingers.has(e.pointerId))return;
  if(fingers.size>=2&&!pinch){
    if(engineer){
     if(scanDrag)scanPointerFinish({pointerId:scanDrag.id,type:'pointercancel'});
     if(drag)finishEngineer({pointerId:drag.id,type:'pointercancel'})
    }else{if(desktopDrag?.orig)Object.assign(getDesktopSelected(),desktopDrag.orig);desktopDrag=null;renderDesktop()}
    pinch={...span(),...view}
  }
  if(pinch){e.preventDefault();e.stopImmediatePropagation()}
  if(ev==='pointermove'&&pinch&&fingers.size>=2){
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});let now=span(),r=svg.getBoundingClientRect(),s=Math.min(r.width/W,r.height/H);
    view.zoom=clamp(pinch.zoom*now.len/pinch.len,1,5);
    for(let axis of ['x','y']){
     let centre=axis==='x'?r.left+r.width/2:r.top+r.height/2;
     view['c'+axis]=pinch['c'+axis]+(pinch[axis]-centre)/(s*pinch.zoom)-(now[axis]-centre)/(s*view.zoom)
    }
    applyView(svg,view,label)
  }
  if(!['pointermove','pointerdown'].includes(ev)){fingers.delete(e.pointerId);if(!fingers.size)pinch=null}
 },{capture:true,passive:false})
}
gestures(esvg,engineerView,'engZoomLabel',true);gestures(dsvg,desktopView,'deskZoomLabel',false);

// Compare the line centre with parallel tracks. Letter strokes vary across the band.
function filterInk(g,walls){
 function grey(x,y){return g[clamp(Math.round(y),0,H-1)*W+clamp(Math.round(x),0,W-1)]}
 return walls.filter(w=>{
  let L=wallLen(w),dx=(w.x2-w.x1)/L,dy=(w.y2-w.y1)/L,solid=0,busy=0;
  for(let t=0;t<L;t++){
   let at=k=>grey(w.x1+t*dx-k*dy,w.y1+t*dy+k*dx);
   let centre=Math.min(at(-1),at(0),at(1)),ref=Math.max(at(7),at(-7),at(9),at(-9));
   if(ref-centre>24)solid++;
   if([4,-4,5,-5,6,-6].some(k=>ref-at(k)>32))busy++;
  }
  w.confidence=solid/L>.84&&busy/L<.25?'strong':'review';
  return L>=105||solid/L>.74&&busy/L<.38
 })
}
function closedRooms(f){
 let walls=f.walls.filter(w=>['H','V'].includes(w.axis)),xs=[],ys=[];
 for(let w of walls)(w.axis==='H'?ys:xs).push(w.axis==='H'?w.y1:w.x1);
 function unique(a){return [...new Set(a.map(snap))].sort((x,y)=>x-y)}
 xs=unique(xs);ys=unique(ys);
 if(xs.length>48||ys.length>48){$('verifyMessage').textContent='Simplify the wall layout first.';return []}
 function covers(axis,c,a,b){
  let h=axis==='H',u=h?'x':'y',v=h?'y':'x',pos=a;
  let spans=walls.filter(w=>w.axis===axis&&Math.abs(w[v+1]-c)<=6).map(w=>[Math.min(w[u+1],w[u+2]),Math.max(w[u+1],w[u+2])]).sort((l,r)=>l[0]-r[0]);
  for(let [start,end] of spans){if(start>pos+8)return false;pos=Math.max(pos,end);if(pos>=b-8)return true}return false
 }
 let rooms=[];
 for(let i=0;i<ys.length-1;i++)for(let j=i+1;j<ys.length;j++){
  let t=ys[i],b=ys[j];if(b-t<30)continue;
  let dividers=xs.filter(x=>covers('V',x,t,b));
  for(let n=1;n<dividers.length;n++){
   let l=dividers[n-1],r=dividers[n];
   if(r-l<30||!covers('H',t,l,r)||!covers('H',b,l,r))continue;
   if(ys.some(y=>y>t+7&&y<b-7&&covers('H',y,l,r)))continue;
   if(walls.some(w=>w.axis==='V'?w.x1>l+7&&w.x1<r-7&&Math.max(w.y1,w.y2)>t+8&&Math.min(w.y1,w.y2)<b-8:w.y1>t+7&&w.y1<b-7&&Math.max(w.x1,w.x2)>l+8&&Math.min(w.x1,w.x2)<r-8))continue;
   let tag=f.markers.find(m=>m.scanText&&m.x>l&&m.x<r&&m.y>t&&m.y<b);
   let corridor=Math.max(r-l,b-t)>3*Math.min(r-l,b-t);
   rooms.push({id:uid(),x:l+3,y:t+3,w:r-l-6,h:b-t-6,name:tag?.type||(corridor?'Corridor ':'Room ')+(rooms.length+1),zone:0})
  }
 }
 return rooms
}
function openings(f){
 let offers=[];
 for(const axis of ['H','V']){
  let u=axis==='H'?'x':'y',v=u==='x'?'y':'x';
  let list=f.walls.filter(w=>w.axis===axis).map(w=>({w,c:w[v+1],lo:Math.min(w[u+1],w[u+2]),hi:Math.max(w[u+1],w[u+2])})).sort((a,b)=>a.lo-b.lo);
  for(let a of list){
   let b=list.find(b=>b.lo>a.hi&&Math.abs(a.c-b.c)<4);if(!b)continue;
   let width=b.lo-a.hi;if(width<14||width>72)continue;
   let centre=(a.hi+b.lo)/2;
   if(f.walls.some(o=>o.axis!==axis&&o[u+1]>a.hi&&o[u+1]<b.lo&&Math.min(o[v+1],o[v+2])<=a.c+4&&Math.max(o[v+1],o[v+2])>=a.c-4))continue;
   if(f.doors.some(d=>Math.abs(d[u]-centre)<width/2&&Math.abs(d[v]-a.c)<6))continue;
   let bridge={axis,[u+1]:a.hi-1,[u+2]:b.lo+1,[v+1]:a.c,[v+2]:a.c};
   offers.push({x:axis==='H'?centre:a.c,y:axis==='H'?a.c:centre,width,bridge,angle:axis==='H'?0:90})
  }
 }
 return offers
}
function stairsFromInk(g){
 let runs=[];
 for(let y=1;y<H-1;y++){
  let start=-1;
  for(let x=1;x<W;x++){
   let i=y*W+x,ink=g[i]+35<Math.max(g[i-760],g[i+760],g[i-1520]||0,g[i+1520]||0);
   if(ink&&start<0)start=x;
   if(!ink&&start>=0){
    if(x-start>=17&&x-start<=100)runs.push({x:(x+start)/2,y,w:x-start});
    start=-1
   }
  }
 }
 let stairs=[];
 for(let r of runs.slice(0,1200)){
  let set=[r];
  for(let q of runs){let dy=q.y-set.at(-1).y;if(dy>20)break;if(dy>=4&&Math.abs(r.x-q.x)<7&&Math.abs(r.w-q.w)<9)set.push(q)}
  if(set.length>=4&&!stairs.some(s=>Math.abs(s.x-r.x)<25&&Math.abs(s.y-r.y)<55))stairs.push({x:r.x,y:(r.y+set.at(-1).y)/2,size:clamp(r.w/48,.4,2),rot:0})
 }return stairs.slice(0,8)
}
$('suggest').onclick=async function(){
 let f=floor();if(f.pending?.walls.length)return note('Finish the wall review first.');
 let opts=openings(f),panel=$('offers');panel.replaceChildren();
 if(f.source){
  let img=new Image();img.src=f.source;
  try{await img.decode();if(floor()!==f)return;detectLinesFromImage(img,58);opts.push(...stairsFromInk(lastGrey).filter(s=>!f.stairs.some(t=>Math.hypot(t.x-s.x,t.y-s.y)<30)))}catch{}
 }
 function next(){
  renderEngineer();panel.replaceChildren();if(floor()!==f)return;
  let o=opts.shift();if(!o)return note('No more suggestions. Check remaining gaps manually.');
  note('Check the orange circle · '+(opts.length+1)+' suggestions remaining.');
  esvg.insertAdjacentHTML('beforeend','<circle cx="'+o.x+'" cy="'+o.y+'" r="24" fill="#e9702822" stroke="#d05c16" stroke-width="3" pointer-events="none"/>');
  function accept(type){
   if(floor()!==f)return;
   snapshot();if(type==='stairs')f.stairs.push(o);
   else{f.walls.push(o.bridge);f.doors.push({x:o.x,y:o.y,angle:o.angle,type,size:o.width/(type==='double'?56:44),hand:1,swing:1})}
   saveDraft(true);next()
  }
  if(o.bridge){button('Single door',()=>accept('single'),panel);button('Double door',()=>accept('double'),panel)}
  else button('Add stairs',()=>accept('stairs'),panel);
  button('Skip',next,panel);button('Finish',()=>{opts=[];next()},panel)
 }next()
};
let lastGrey;
// Locate bright sheet boundaries against a darker background. Reject ambiguous borders.
function sheetCorners(g,w,h){
 let corners=[null,null,null,null],best=[Infinity,Infinity,Infinity,Infinity],border=[],middle=[];
 for(let y=0;y<h;y+=3)for(let x=0;x<w;x+=3){
  let edge=Math.min(x,w-x,y,h-y);
  if(edge<5)border.push(g[y*w+x]);if(edge>Math.min(w,h)/4)middle.push(g[y*w+x])
 }
 function median(a){return a.sort((a,b)=>a-b)[a.length>>1]}
 let dark=median(border),light=median(middle);if(light-dark<38)return null;
 for(let y=2;y<h-2;y+=2)for(let x=2;x<w-2;x+=2){
  let i=y*w+x;if((g[i]+g[i+1]+g[i+w]+g[i+w+1])/4<(dark+light)/2)continue;
  [x+y,w-x+y,w-x+h-y,x+h-y].forEach((d,k)=>{if(d<best[k]){best[k]=d;corners[k]={x,y}}})
 }
 if(corners.some(p=>!p))return null;
 let area=corners.reduce((a,p,i)=>{let q=corners[(i+1)%4];return a+p.x*q.y-p.y*q.x},0)/2;
 return area>w*h*.4&&area<w*h*.97?corners:null
}
function rectifyImage(input,points){
 let [a,b,c,d]=points,w=input.width,h=input.height;
 let dx=b.x-c.x,ex=d.x-c.x,dy=b.y-c.y,ey=d.y-c.y,rx=a.x-b.x+c.x-d.x,ry=a.y-b.y+c.y-d.y,det=dx*ey-ex*dy;
 if(Math.abs(det)<w*h*.1)throw Error('Choose four distinct corners in clockwise order.');
 let g=(rx*ey-ex*ry)/det,k=(dx*ry-rx*dy)/det;
 let canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 let ctx=canvas.getContext('2d'),out=ctx.createImageData(w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   let u=x/(w-1),v=y/(h-1),z=1+g*u+k*v;
   if(z<.1)throw Error('Check corner order.');
   let value=key=>Math.round((a[key]+(b[key]*(1+g)-a[key])*u+(d[key]*(1+k)-a[key])*v)/z);
   let i=(clamp(value('y'),0,h-1)*w+clamp(value('x'),0,w-1))*4;
   out.data.set(input.data.subarray(i,i+4),4*(y*w+x))
 }
 ctx.putImageData(out,0,0);return canvas.toDataURL('image/jpeg',.86)
}
$('rectify').onclick=async()=>{
 let f=floor(),photo=f.source;if(!photo)return notePhoto('Upload your photo first.');
 if(f.walls.length||f.rooms.length||f.doors.length||f.markers.length||f.stairs.length)return notePhoto('Correct perspective before adding geometry. Use a blank floor to preserve this drawing.');
 let img=new Image();img.src=photo;await img.decode();
 let canvas=document.createElement('canvas'),ctx=canvas.getContext('2d'),w=canvas.width=img.width,h=canvas.height=img.height;
 ctx.drawImage(img,0,0);let data=ctx.getImageData(0,0,w,h);
 let pts=sheetCorners(Uint8Array.from({length:w*h},(_,i)=>data.data[4*i+1]),w,h)||[];
 let box=document.createElement('dialog');document.body.append(box);
 box.innerHTML='<p>Confirm the four paper corners or tap them clockwise from top left. Applying clears pending scans.</p>';
 canvas.style.cssText='width:100%;max-width:780px;max-height:65vh;display:block;touch-action:none';
 box.append(canvas);
 function draw(){
  ctx.drawImage(img,0,0);ctx.strokeStyle='#ff6723';ctx.lineWidth=w/240;ctx.beginPath();
  for(let p of pts)ctx.lineTo(p.x,p.y);
  if(pts.length===4)ctx.closePath();ctx.stroke();ctx.fillStyle='#fb6627';
  for(let p of pts)ctx.fillRect(p.x-w/110,p.y-w/110,w/55,w/55)
 }
 canvas.onclick=e=>{if(pts.length===4)pts=[];let r=canvas.getBoundingClientRect();pts.push({x:(e.clientX-r.left)*w/r.width,y:(e.clientY-r.top)*h/r.height});draw()};
 button('Apply correction',()=>{
  if(pts.length!==4||floor()!==f)return;
  try{let result=rectifyImage(data,pts),original=f.original||photo;resetSource(result);f.original=original;loadFloorForm();renderEngineer();saveDraft(true);box.close();notePhoto('Corrected. Run a new scan.')}catch(e){box.querySelector('p').textContent=e.message}
 },box);
 button('Reset corners',()=>{pts=[];draw()},box);button('Cancel',()=>box.close(),box);box.onclose=()=>box.remove();box.showModal();draw()
};
function notePhoto(t){$('scanStatus').textContent=t}
$('revert').onclick=()=>{
 let f=floor();if(!f.original)return notePhoto('No earlier image available.');
 if(f.walls.length||f.markers.length||f.rooms.length||f.doors.length||f.stairs.length)return notePhoto('Remove geometry before restoring the photo.');
 if(confirm('Restore the original and clear pending scan results?')){resetSource(f.original);loadFloorForm();renderEngineer();saveDraft(true)}
};

// The site register stays in memory. Only the selected site enters a survey.
function rowsFromCSV(text){
 const header=text.split(/\r?\n/)[0],sep=[',',';','\t'].sort((a,b)=>header.split(b).length-header.split(a).length)[0];
 let rows=[],row=[],v='',quoted=false;
 for(let i=0;i<=text.length;i++){
   let c=i===text.length?'\n':text[i];
   if(c==='"'){
     if(quoted&&text[i+1]==='"'){v+='"';i++}else quoted=!quoted
   }else if(!quoted&&(c===sep||c==='\n'||c==='\r')){
     row.push(v.trim());v='';
     if(c!==sep){if(row.some(Boolean))rows.push(row);row=[]}
   }else v+=c
 }
 if(quoted||rows.length<2||rows[0].length<2)throw Error('Choose a CSV with headers and at least one site.');
 return rows
}
let register=[];
$('jlFile').onchange=async function(){
 let input=this.files[0];if(!input)return;this.value='';
 try{
  if(input.size>20000000)throw Error('Choose a register under 20 MB.');
  let rows=rowsFromCSV((await input.text()).replace(/^\uFEFF/,'')),headers=rows.shift();
  for(let [id,match] of [['jlClient',/^(customer|client)(name)?$/],['jlSite',/^site(name|description)?$/],['jlRef',/^site(id|ref|reference|number|code|no)$/]]){
    let el=$(id);el.replaceChildren(new Option('Choose column',''),...headers.map((h,i)=>new Option(h,String(i))));
    let at=headers.findIndex(h=>match.test(h.toLowerCase().replace(/[^a-z]/g,'')));el.value=at<0?'':String(at)
  }
  register=rows;$('jlMap').hidden=false;$('jlQuery').value='';listSites()
 }catch(e){$('jlNote').textContent=e.message}
};
function listSites(){
 let q=$('jlQuery').value.trim().toLowerCase(),matches=[],i=0;
 for(let row of register){
  let label=['jlSite','jlClient','jlRef'].map(id=>row[$(id).value]).filter(Boolean).join(' · ');
  if(label&&label.toLowerCase().includes(q))matches.push(new Option(label,String(i)));
  if(matches.length===100)break;i++
 }
 $('jlResults').replaceChildren(...matches);
 $('jlNote').textContent=register.length+' rows loaded locally. Check column mapping. Up to 100 matches shown.'
}
for(let id of ['jlSite','jlClient','jlRef','jlQuery'])$(id).oninput=listSites;
$('useSite').onclick=()=>{
 let row=register[$('jlResults').value];if(!row||!row[$('jlSite').value]){$('jlNote').textContent='Select a site name column and a site.';return}
 if(($('customer').value||$('site').value)&&!confirm('Update the customer and site for this survey?'))return;
 $('customer').value=row[$('jlClient').value]||'';$('site').value=row[$('jlSite').value];
 $('siteRef').value=row[$('jlRef').value]||'';saveDraft(false);$('jlNote').textContent='Site applied to this survey.'
};
$('siteRef').onchange=()=>saveDraft(true);

syncForm();renderQueue();updateReadiness();
})();

