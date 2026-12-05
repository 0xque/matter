import * as THREE from 'three';
import {createClay,decodeField,encodeField} from './clay-model.js';
const $=s=>document.querySelector(s),work=$('#work'),viewport=$('#viewport'),canvas=$('#art'),brush=$('#brush');
const N=108,K=N+1,COUNT=K*K,LIMIT=12,X=1.48,Z=.98;
// Each visitor can displace at most 2% of the starting clay volume.
const EPS=1e-9;
let materialBudget=0,spent=0;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),mix=(a,b,t)=>a+(b-a)*t;
const rand=i=>{const n=Math.sin(i*127.1+311.7)*43758.5453;return n-Math.floor(n)};
const icons={
 press:'<path d="M5 7c2-2 12-2 14 0M3 11c2 2 4 3 9 3s7-1 9-3M4 16c3 3 13 3 16 0"/><path d="M12 2v9m-3-3 3 3 3-3"/>',
 carve:'<path d="M4 19 16 7l3 3L7 22zM14 9l4 4M16 7l2-2a2.1 2.1 0 0 1 3 3l-2 2M4 19l3 3"/>',
 smooth:'<path d="M3 7c3 0 4-2 7-2s5 2 8 2h3M3 12h18M3 17h3c3 0 5 2 8 2s4-2 7-2"/>',
 add:'<path d="M3 18h18M5 13c3 0 4-4 7-4s4 4 7 4M12 2v6m-3-3h6"/>',
 turn:'<ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(-32 12 12)"/><circle cx="12" cy="12" r="3.4"/><path d="M20 4v4h-4"/>'
};
const names={press:'press',carve:'cut',smooth:'soften',add:'add',turn:'turn'};
let tool='press',view='whole',used=0,radius=.17,azimuth=315,yaw=.29,elevation=.79,zoom=1,section=0,drag=null,archiveOpen=false,historyIndex=-1,live=new Float32Array(COUNT),current=live,frames=[],renderer,scene,camera,key,fill,rim,relief,edge,topGeom,edgeGeom,shadow,guide,guideGeom;
let pendingGeometry=false,pendingFrame=false,raf=0,ready=false,noticeTimer=0,lightPointer=null,lastGeometry=0;
let lightOrigin={x:0,y:0,rx:1,ry:1},lightTarget=azimuth,lightAnimating=false,lightFade=0,lightLast=0;
const materialModel=createClay(),coords=materialModel.coords,samples=[],markTimes=[];
let lastStroke={dabs:0,length:0},proofDirty=true,lastProof=0,proofTimer=0;
function record(a,n){a.push(n);if(a.length>160)a.shift()}
function initialize(){live.set(materialModel.initial);materialBudget=materialModel.budget}
function remainingShare(){return Math.max(0,materialBudget-spent)}
function shareFraction(){return materialBudget>0?clamp(remainingShare()/materialBudget,0,1):1}
function dayKey(){return (historyIndex>=0&&archiveDay)||remoteDay||new Date().toISOString().slice(0,10)}
function deform(field,x,z,r,mode,strength=1,allowance=Infinity){const t=performance.now(),cost=materialModel.deform(field,x,z,r,mode,strength,allowance);record(markTimes,performance.now()-t);return cost}
// The browser predicts its own brush strokes. Only the durable room can
// authorize changes and spend a visitor's share. The queue is idempotent.
const channel=['matter.0xque.com','common-matter.vercel.app'].includes(location.hostname)?'live':'test';
const api='/api/matter/'+channel+'/';
const socketUrl='wss://common-matter-sync.rickyparmar2310.workers.dev/'+channel+'/socket';
let remoteDay=null,remoteVersion=-1,remoteField=null,remoteSpent=0,contributors=0,networkReady=false,syncing=false,syncTimer=0,syncDue=0,remoteHint=false,wire=null,retryDelay=1000;
let pendingDabs=[],activeBatch=null,archiveDay=null,archiveRequest=0,archiveTimer=0;
function syncStatus(text){
 const e=$('#sync-status');e.textContent=text;e.dataset.state=text==='live'?'live':'waiting';
 e.title=contributors+' contributors today';work.dataset.connection=text;
}
function scheduleSync(ms=0){
 const when=Date.now()+ms;if(syncTimer&&syncDue<=when)return;
 clearTimeout(syncTimer);syncDue=when;syncTimer=setTimeout(()=>{syncTimer=0;syncRoom()},ms)
}
function queueDab(d){pendingDabs.push(d);scheduleSync(pendingDabs.length>=48?0:140)}
function dateLabels(d){
 const date=new Date(d+'T12:00:00Z');
 $('#date').textContent=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(date);
 $('#photo-label').textContent=d.slice(8,10)+'.'+d.slice(5,7)+'.'+d.slice(2,4);
}
function rebase(){
 if(!remoteField)return;
 live.set(remoteField);spent=remoteSpent;
 for(const d of [...(activeBatch?.dabs||[]),...pendingDabs]){
  if(remainingShare()<=EPS)break;spent=Math.min(materialBudget,spent+materialModel.deform(live,...d,remainingShare()))
 }
 if(historyIndex<0){current=live;pendingGeometry=true;requestRender();queueProof()}else refreshBudget()
}
function openSocket(){
 if(wire||document.hidden||!networkReady)return;
 const ws=new WebSocket(socketUrl);wire=ws;
 ws.onopen=()=>{if(wire===ws)scheduleSync(0)};
 ws.onmessage=e=>{
  if(wire!==ws)return;
  try{const n=JSON.parse(e.data);if(n.connected||(n.day===remoteDay&&n.version>remoteVersion)){remoteHint=true;if(!document.hidden)scheduleSync(0)}}catch{}
 };
 ws.onerror=()=>{try{ws.close()}catch{}};
 ws.onclose=()=>{if(wire===ws){wire=null;if(!document.hidden)scheduleSync(2000)}}
}
function applyRemote(s){
 if(!s||!Number.isFinite(s.total)||!Number.isFinite(s.spent)||!Number.isSafeInteger(s.version)||!/^\d{4}-\d{2}-\d{2}$/.test(s.day))throw Error('Invalid room response');
 const changedDay=remoteDay!==null&&remoteDay!==s.day;
 const changed=s.version!==remoteVersion||remoteDay!==s.day;
 const changedSpend=s.spent!==remoteSpent;
 if(changedDay){
  pendingDabs=[];activeBatch=null;if(drag)drag.reference=null;historyIndex=-1;current=live;frames=[];
  if(wire){const w=wire;wire=null;w.close()}
  archiveDay=s.day;if(archiveOpen)loadArchive(s.day);
 }
 if(s.field)remoteField=decodeField(s.field);else if(!remoteField||changed)throw Error('Missing room snapshot');
 remoteDay=s.day;remoteVersion=s.version;materialBudget=s.total;remoteSpent=clamp(s.spent,0,s.total);contributors=s.contributors||0;networkReady=true;retryDelay=1000;
 syncStatus('live');if(historyIndex<0)dateLabels(remoteDay);
 if(!drag?.reference){if(changed||changedSpend||pendingDabs.length||activeBatch)rebase();else refreshBudget()}else{spent=Math.max(spent,remoteSpent);refreshBudget()}
 if(changed&&archiveOpen&&archiveDay===remoteDay&&historyIndex<0){clearTimeout(archiveTimer);archiveTimer=setTimeout(()=>loadArchive(remoteDay),400)}
 openSocket()
}
async function syncRoom(){
 if(syncing)return;
 if(document.hidden&&!activeBatch&&!pendingDabs.length)return;
 syncing=true;remoteHint=false;let failed=false;
 try{
  if(networkReady&&(activeBatch||pendingDabs.length)){
   if(!activeBatch)activeBatch={day:remoteDay,id:crypto.randomUUID(),dabs:pendingDabs.splice(0,48)};
   const response=await fetch(api+'stroke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(activeBatch),credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(12000)});
   if([400,401,409,429].includes(response.status)){
    // Do not silently start a new private piece or replay yesterday's marks.
    activeBatch=null;pendingDabs=[];if(drag)drag.reference=null;networkReady=false;remoteVersion=-1;syncStatus('reconnecting');show('Changes not accepted; reconnecting');rebase();return
   }
   if(!response.ok)throw Error('Room unavailable');
   const state=await response.json();activeBatch=null;applyRemote(state)
  }else{
   const response=await fetch(api+'state?day='+encodeURIComponent(remoteDay||'')+'&version='+remoteVersion,{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(12000)});
   if(!response.ok)throw Error('Room unavailable');
   applyRemote(await response.json())
  }
 }catch(e){failed=true;networkReady=false;syncStatus('reconnecting');retryDelay=Math.min(15000,retryDelay*1.7);console.warn('Clay sync:',e.message)}
 finally{
  syncing=false;
  if(failed)scheduleSync(retryDelay);
  else if(!networkReady||remoteHint||activeBatch||pendingDabs.length)scheduleSync(0);
  else if(!document.hidden)scheduleSync(wire?.readyState===WebSocket.OPEN?12000:2000)
 }
}
window.addEventListener('online',()=>scheduleSync(0));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)scheduleSync(0)});
window.addEventListener('pagehide',()=>{if(!activeBatch&&pendingDabs.length&&remoteDay){
 const b={day:remoteDay,id:crypto.randomUUID(),dabs:pendingDabs.slice(0,48)};
 fetch(api+'stroke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b),keepalive:true,credentials:'same-origin'}).catch(()=>{})
}});
function shiftDay(day,amount){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+amount);return d.toISOString().slice(0,10)}
async function loadArchive(day){
 if(!archiveOpen||!remoteDay||!day)return;
 const token=++archiveRequest;archiveDay=day;
 $('#archive-day').textContent=day.slice(8)+' / '+day.slice(5,7)+' / '+day.slice(0,4);
 $('#archive-prev').disabled=day<='2026-12-05';$('#archive-next').disabled=day>=remoteDay;
 $('#archive-note').textContent='loading';
 try{
  const res=await fetch(api+'history?day='+encodeURIComponent(day),{cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(token!==archiveRequest||!archiveOpen)return;
  if(res.status===404){frames=[];historyIndex=-1;current=live;$('#archive-note').textContent='no record';buildFilm();pendingGeometry=true;requestRender();return}
  if(!res.ok)throw Error('Archive unavailable');
  const data=await res.json();if(token!==archiveRequest||!archiveOpen)return;
  const older=day!==remoteDay;
  frames=data.frames.map(f=>({version:f.version,label:new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'UTC'}).format(new Date(f.time)),field:decodeField(f.field)}));
  if(older&&!frames.length)frames=[{version:data.version,label:'final',field:decodeField(data.field)}];
  $('#archive-note').textContent=older?'finished piece':'shared impressions';
  historyIndex=older?frames.length-1:-1;current=historyIndex<0?live:frames[historyIndex].field;
  dateLabels(older?day:remoteDay);buildFilm();pendingGeometry=true;requestRender();queueProof()
 }catch(e){if(token===archiveRequest&&archiveOpen)$('#archive-note').textContent='unavailable'}
}
function makeTexture(){
 const c=document.createElement('canvas');c.width=c.height=512;const ctx=c.getContext('2d'),img=ctx.createImageData(512,512);
 for(let j=0;j<512;j++)for(let i=0;i<512;i++){
  const k=j*512+i,a=rand(k),b=rand(Math.floor(j/3)*171+Math.floor(i/3)+4200);
  const n=clamp(128+(a-.5)*30+(b-.5)*13+2*Math.sin(i*.11+j*.06)*Math.sin(j*.17-i*.06),0,255);
  img.data[k*4]=img.data[k*4+1]=img.data[k*4+2]=n;img.data[k*4+3]=255;
 }
 ctx.putImageData(img,0,0);const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;return t
}
const topPos=new Float32Array(COUNT*3),topColor=new Float32Array(COUNT*3),topUV=new Float32Array(COUNT*2),topNormal=new Float32Array(COUNT*3),border=[];
function buildTop(){
 const indices=[];
 for(let j=0;j<K;j++)for(let i=0;i<K;i++){const k=j*K+i;topPos[k*3]=coords[k*2];topPos[k*3+2]=coords[k*2+1];topUV[k*2]=i/N;topUV[k*2+1]=j/N;if(i<N&&j<N){const a=k,b=k+1,c=k+K,d=c+1;indices.push(a,c,b,b,c,d)}}
 topGeom=new THREE.BufferGeometry();topGeom.setAttribute('position',new THREE.BufferAttribute(topPos,3).setUsage(THREE.DynamicDrawUsage));topGeom.setAttribute('normal',new THREE.BufferAttribute(topNormal,3).setUsage(THREE.DynamicDrawUsage));topGeom.setAttribute('color',new THREE.BufferAttribute(topColor,3).setUsage(THREE.DynamicDrawUsage));topGeom.setAttribute('uv',new THREE.BufferAttribute(topUV,2));topGeom.setIndex(indices);
 topGeom.boundingSphere=new THREE.Sphere(new THREE.Vector3(),2.2)
 // Four rings run around the slab, so there is actual thickness, beveling
 // and chipping, not a single floating plane.
 for(let i=0;i<=N;i++)border.push(i);
 for(let j=1;j<=N;j++)border.push(j*K+N);
 for(let i=N-1;i>=0;i--)border.push(N*K+i);
 for(let j=N-1;j>=1;j--)border.push(j*K);
 border.push(border[0]);
 const len=border.length,rings=5,pos=new Float32Array(len*rings*3),uv=new Float32Array(len*rings*2),col=new Float32Array(len*rings*3),ind=[];
 for(let r=0;r<rings;r++)for(let i=0;i<len;i++){const k=r*len+i;uv[k*2]=i/len*4;uv[k*2+1]=r/(rings-1);const shade=[.78,.67,.58,.51,.48][r]+(rand(i+19*r)-.5)*.055;col[k*3]=shade;col[k*3+1]=shade*.985;col[k*3+2]=shade*.94;if(i<len-1&&r<rings-1){const a=k,b=k+1,c=k+len,d=c+1;ind.push(a,b,c,b,d,c)}}
 edgeGeom=new THREE.BufferGeometry();edgeGeom.setAttribute('position',new THREE.BufferAttribute(pos,3).setUsage(THREE.DynamicDrawUsage));edgeGeom.setAttribute('uv',new THREE.BufferAttribute(uv,2));edgeGeom.setAttribute('color',new THREE.BufferAttribute(col,3));edgeGeom.setIndex(ind);edgeGeom.boundingSphere=new THREE.Sphere(new THREE.Vector3(),2.2)
}
function updateGeometry(){
 const start=performance.now();
 for(let j=0;j<K;j++)for(let i=0;i<K;i++){
  const k=j*K+i,h=current[k];topPos[k*3+1]=h;
  const l=j*K+Math.max(0,i-1),r=j*K+Math.min(N,i+1),b=Math.max(0,j-1)*K+i,t=Math.min(N,j+1)*K+i;
  const dx=coords[r*2]-coords[l*2],dz=coords[t*2+1]-coords[b*2+1],dyx=current[r]-current[l],dyz=current[t]-current[b];
  const nx=-dyx/Math.max(.001,dx),nz=-dyz/Math.max(.001,dz),len=Math.hypot(nx,1,nz);
  topNormal[k*3]=nx/len;topNormal[k*3+1]=1/len;topNormal[k*3+2]=nz/len;
  const crease=Math.max(0,(current[l]+current[r]+current[b]+current[t])*.25-h);
  const R=7,outer=(current[j*K+Math.max(0,i-R)]+current[j*K+Math.min(N,i+R)]+current[Math.max(0,j-R)*K+i]+current[Math.min(N,j+R)*K+i])*.25;
  const occlusion=Math.max(0,outer-h-.011),shade=clamp(.83+h*.27-crease*3.4-occlusion*2.9+(rand(k)-.5)*.025,.40,.96);
  topColor[k*3]=shade;topColor[k*3+1]=shade*.985;topColor[k*3+2]=shade*.94
 }
 topGeom.attributes.position.needsUpdate=true;topGeom.attributes.normal.needsUpdate=true;topGeom.attributes.color.needsUpdate=true;
 const pos=edgeGeom.attributes.position.array,len=border.length;
 for(let r=0;r<5;r++)for(let i=0;i<len;i++){
  const k=border[i],x=coords[k*2],z=coords[k*2+1],h=current[k],q=i===len-1?0:i,jitter=.008*Math.sin(q*1.7)+.006*Math.sin(q*.39);
  const y=[h,h-.043+jitter*.32,-.06+jitter,-.205+jitter,-.245][r],scale=[1,1.008,1.012+jitter*.9,1.002+jitter*.7,.975+jitter*.35][r],o=(r*len+i)*3;
  pos[o]=x*scale;pos[o+1]=y;pos[o+2]=z*scale;
 }
 edgeGeom.attributes.position.needsUpdate=true;edgeGeom.computeVertexNormals();
 // Smooth the duplicated vertices where the side UV loop joins.
 const normals=edgeGeom.attributes.normal;
 for(let r=0;r<5;r++){
  const a=r*len,b=a+len-1,v=new THREE.Vector3().fromBufferAttribute(normals,a).add(new THREE.Vector3().fromBufferAttribute(normals,b)).normalize();
  normals.setXYZ(a,v.x,v.y,v.z);normals.setXYZ(b,v.x,v.y,v.z)
 }
 normals.needsUpdate=true;
 if(view==='section')drawSection();
 lastGeometry=performance.now()-start;record(samples,lastGeometry);pendingGeometry=false;
}
function setup(){
 renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:false});
 renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.3));renderer.setClearColor(0x000000,0);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.0;renderer.shadowMap.enabled=false;
 scene=new THREE.Scene();camera=new THREE.OrthographicCamera(-1,1,1,-1,.05,50);
 buildTop();
 const loader=new THREE.TextureLoader();
 const texture=(url,color=false)=>{
  const t=loader.load('vendor/material/'+url,()=>{requestRender();queueProof()},undefined,()=>console.warn('Material texture unavailable',url));
  t.colorSpace=color?THREE.SRGBColorSpace:THREE.NoColorSpace;
  t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return t
 };
 const albedo=texture('clay-albedo.webp',true),normal=texture('clay-normal.webp'),rough=texture('clay-rough.webp');
 const mat=new THREE.MeshStandardMaterial({color:0xfff9f1,vertexColors:true,map:albedo,normalMap:normal,normalScale:new THREE.Vector2(1.25,1.25),roughnessMap:rough,roughness:1,metalness:0});
 const sideMat=new THREE.MeshStandardMaterial({color:0xf0e5d7,vertexColors:true,map:albedo,normalMap:normal,normalScale:new THREE.Vector2(.85,.85),roughnessMap:rough,roughness:1,side:THREE.DoubleSide});
 relief=new THREE.Mesh(topGeom,mat);edge=new THREE.Mesh(edgeGeom,sideMat);scene.add(relief,edge);
 const a=new THREE.HemisphereLight(0xeee5d7,0x50483f,.65);scene.add(a);
 key=new THREE.DirectionalLight(0xffe8cd,3.45);scene.add(key);
 fill=new THREE.DirectionalLight(0xd5dce1,.48);fill.position.set(1,4,3);scene.add(fill);
 rim=new THREE.DirectionalLight(0xdfe4dd,.64);rim.position.set(-1,.8,-4);scene.add(rim);
 const sc=document.createElement('canvas');sc.width=sc.height=256;const ctx=sc.getContext('2d'),g=ctx.createRadialGradient(128,128,0,128,128,127);g.addColorStop(0,'rgba(0,0,0,.66)');g.addColorStop(.50,'rgba(0,0,0,.34)');g.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=g;ctx.fillRect(0,0,256,256);
 shadow=new THREE.Mesh(new THREE.PlaneGeometry(4.15,3.1),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(sc),transparent:true,depthWrite:false,toneMapped:false}));shadow.rotation.x=-Math.PI/2;shadow.position.set(.05,-.25,.06);scene.add(shadow);
 guideGeom=new THREE.BufferGeometry();guideGeom.setAttribute('position',new THREE.BufferAttribute(new Float32Array(K*3),3).setUsage(THREE.DynamicDrawUsage));guide=new THREE.Line(guideGeom,new THREE.LineBasicMaterial({color:0xdce6ab,transparent:true,opacity:.95,depthTest:false}));guide.renderOrder=5;guide.visible=false;scene.add(guide);
 setLight(azimuth);updateGeometry();
}
function syncLightHandle(){
 const w=viewport.clientWidth,h=viewport.clientHeight;
 if(!w||!h)return;
 const mobile=innerWidth<=600,cx=w*.5,cy=h*.5;
 const rx=Math.max(32,w*.5-(mobile?28:30)),ry=Math.max(32,h*.5-(mobile?43:34));
 lightOrigin={x:cx,y:cy,rx,ry};
 const a=azimuth*Math.PI/180-yaw;
 const x=cx+Math.sin(a)*rx,y=cy+Math.cos(a)*ry;
 const handle=$('#light-dial'),ring=$('#orbit-ring');
 handle.style.left=x+'px';handle.style.top=y+'px';
 ring.style.setProperty('--orbit-x',cx+'px');ring.style.setProperty('--orbit-y',cy+'px');
 ring.style.setProperty('--orbit-w',rx*2+'px');ring.style.setProperty('--orbit-h',ry*2+'px')
}
function applyLight(deg){
 azimuth=(deg%360+360)%360;const a=azimuth*Math.PI/180;
 if(key)key.position.set(Math.sin(a)*4,1.42,Math.cos(a)*4);
 $('#light-dial').setAttribute('aria-valuenow',Math.round(azimuth));
 $('#light-dial').setAttribute('aria-valuetext',Math.round(azimuth)+' degrees');
 $('#degrees').textContent=Math.round(azimuth)+'°';syncLightHandle()
}
function setLight(deg,animate=false){
 lightTarget=(deg%360+360)%360;
 if(!animate||matchMedia('(prefers-reduced-motion: reduce)').matches){lightAnimating=false;applyLight(lightTarget)}
 else{lightAnimating=true;lightLast=performance.now()}
 requestRender()
}
function showLight(){
 clearTimeout(lightFade);work.classList.add('light-moving','light-touched')
}
function hideLight(){
 clearTimeout(lightFade);lightFade=setTimeout(()=>work.classList.remove('light-moving'),220)
}
function moveLight(e){
 const r=viewport.getBoundingClientRect(),x=(e.clientX-r.left-lightOrigin.x)/lightOrigin.rx,y=(e.clientY-r.top-lightOrigin.y)/lightOrigin.ry;
 if(Math.hypot(x,y)<.09)return;
 setLight(Math.atan2(x,y)*180/Math.PI+yaw*180/Math.PI,true)
}
function pose(){
 const a=Math.max(.2,viewport.clientWidth/Math.max(1,viewport.clientHeight));
 let span=view==='detail'?Math.max(1.13,1.35/a):Math.max(2.63,3.68/a);
 span/=zoom;
 if(view==='section')span*=1.11;
 const focus=new THREE.Vector3(view==='detail'?.25:0,view==='section'?.12:-.015,view==='detail'?-.02:0);
 const d=6;camera.position.set(Math.sin(yaw)*Math.cos(elevation)*d,Math.sin(elevation)*d,Math.cos(yaw)*Math.cos(elevation)*d).add(focus);
 camera.lookAt(focus);camera.left=-span*a/2;camera.right=span*a/2;camera.top=span/2;camera.bottom=-span/2;camera.updateProjectionMatrix();camera.updateMatrixWorld()
}
function requestRender(){if(pendingFrame||!renderer)return;pendingFrame=true;raf=requestAnimationFrame(render)}
function render(){
 pendingFrame=false;raf=0;if(!renderer)return;
 if(lightAnimating){
  const now=performance.now(),dt=Math.max(10,Math.min(48,now-lightLast));lightLast=now;
  const delta=((lightTarget-azimuth+540)%360)-180;
  if(Math.abs(delta)<.3){applyLight(lightTarget);lightAnimating=false}
  else applyLight(azimuth+delta*(1-Math.exp(-dt/42)))
 }
 if(pendingGeometry){updateGeometry();refreshBudget();if(!drag)queueProof()}pose();syncLightHandle();renderer.render(scene,camera);
 if(lightAnimating)requestRender()
}
function resize(){if(!renderer)return;renderer.setSize(Math.max(1,viewport.clientWidth),Math.max(1,viewport.clientHeight),false);requestRender()}
function show(text){const m=$('#message');m.textContent=text;m.classList.add('visible');clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>m.classList.remove('visible'),2100)}
function pulseAllowance(){
 const a=document.querySelector('.allowance');
 a.classList.remove('depleted');void a.offsetWidth;a.classList.add('depleted');
}
function refreshBudget(){
 const fraction=shareFraction(),percent=fraction>0?Math.ceil(fraction*100):0;
 $('#remaining').textContent=percent+'%';
 const marks=$('#marks');
 if(marks.children.length!==LIMIT)marks.innerHTML=Array.from({length:LIMIT},()=>'<i></i>').join('');
 for(let i=0;i<LIMIT;i++){const fill=clamp(fraction*LIMIT-i,0,1),el=marks.children[i];el.classList.toggle('free',fill>0);el.style.setProperty('--share',(fill*100).toFixed(1)+'%')}
 marks.setAttribute('title','Your share of today’s clay: '+percent+'% remaining');
 work.classList.toggle('share-empty',fraction<=0);
 $('#history-count').textContent=String(frames.length).padStart(2,'0')
}
function setTool(t){tool=t;work.dataset.tool=t;document.querySelectorAll('button[data-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool===t)));brush.hidden=true}
function setView(v){
 view=v;zoom=1;yaw=v==='detail'?.20:.29;elevation=v==='detail'?1.05:.79;
 document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===v)));
 $('#section-panel').hidden=v!=='section';guide.visible=v==='section';
 if(v==='section')drawSection();requestRender()
}
function drawSection(){
 const c=$('#section-art'),ctx=c.getContext('2d'),w=c.width,h=c.height;
 ctx.clearRect(0,0,w,h);const j=clamp(Math.round((section+1)*.5*N),0,N),base=105,sc=145;
 ctx.strokeStyle='#34372d';ctx.lineWidth=1;
 for(let y=12;y<h;y+=23){ctx.beginPath();ctx.moveTo(5,y);ctx.lineTo(w-5,y);ctx.stroke()}
 for(let x=20;x<w;x+=34){ctx.beginPath();ctx.moveTo(x,7);ctx.lineTo(x,h-17);ctx.stroke()}
 const points=[];const a=guideGeom?.attributes.position.array;
 for(let i=0;i<K;i++){const k=j*K+i,x=coords[k*2],y=current[k],z=coords[k*2+1];points.push([12+i/N*(w-24),base-(y+.245)*sc]);if(a){a[i*3]=x;a[i*3+1]=y+.012;a[i*3+2]=z}}
 if(a){guideGeom.attributes.position.needsUpdate=true;guideGeom.computeBoundingSphere()}
 ctx.beginPath();ctx.moveTo(points[0][0],base);for(const [x,y] of points)ctx.lineTo(x,y);ctx.lineTo(w-12,base);ctx.closePath();ctx.fillStyle='#a7ac8e1c';ctx.fill();ctx.strokeStyle='#bec6a2';ctx.stroke();
 ctx.fillStyle='#9ea38f';ctx.font='10px monospace';ctx.fillText('cut '+(section>=0?'+':'')+section.toFixed(2),13,12);ctx.fillText('−X',13,123);ctx.textAlign='right';ctx.fillText('+X',w-13,123);ctx.textAlign='left'
}
function fieldSample(x,z,field=current){
 const u=clamp((x/X+1)*N/2,0,N-.0001),v=clamp((z/Z+1)*N/2,0,N-.0001),i=Math.floor(u),j=Math.floor(v),k=j*K+i;
 return mix(mix(field[k],field[k+1],u-i),mix(field[k+K],field[k+K+1],u-i),v-j)
}
const raycaster=new THREE.Raycaster(),ndc=new THREE.Vector2(),pt=new THREE.Vector3();
function locate(e,field=current){
 const r=canvas.getBoundingClientRect();
 if(!r.width||!r.height)return null;
 ndc.set((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2);
 raycaster.setFromCamera(ndc,camera);
 const ray=raycaster.ray;
 // Intersect the actual height field, not an approximate fixed-point
 // iteration which can jump over deep grooves while a stroke changes them.
 let lo=0,hi=50;
 for(const [axis,min,max] of [['x',-X+.018,X-.018],['z',-Z+.018,Z-.018],['y',-.195,.465]]){
  const o=ray.origin[axis],d=ray.direction[axis];
  if(Math.abs(d)<1e-8){if(o<min||o>max)return null;continue}
  let a=(min-o)/d,b=(max-o)/d;if(a>b)[a,b]=[b,a];
  lo=Math.max(lo,a);hi=Math.min(hi,b);if(lo>hi)return null;
 }
 const delta=t=>{ray.at(t,pt);return pt.y-fieldSample(pt.x,pt.z,field)};
 let prev=delta(lo),last=lo;
 if(prev<-.002)return null;
 const steps=Math.max(8,Math.ceil((hi-lo)/.025));
 for(let i=1;i<=steps;i++){
  const t=mix(lo,hi,i/steps),v=delta(t);
  if(v<=0&&prev>=-.002){
   let a=last,b=t;
   for(let j=0;j<8;j++){const m=(a+b)*.5;if(delta(m)>0)a=m;else b=m}
   ray.at((a+b)*.5,pt);return {x:pt.x,z:pt.z}
  }
  prev=v;last=t;
 }
 return null
}
function updateBrush(e,p){
 if(!p||tool==='turn'||historyIndex!==-1){brush.hidden=true;canvas.dataset.hover='empty';return}
 const r=viewport.getBoundingClientRect(),s=radius*2*viewport.clientHeight/(camera.top-camera.bottom);
 brush.style.left=(e.clientX-r.left)+'px';brush.style.top=(e.clientY-r.top)+'px';brush.style.width=s+'px';brush.style.height=s+'px';brush.hidden=false;
 canvas.dataset.hover='clay'
}
// A gesture can contain many samples; material displacement is the limit. Samples are
// spaced in material coordinates, not in screen pixels or event time.
function beginStroke(p,e){
 if(!networkReady||!remoteDay){show('Connecting to the shared clay');return false}
 if(remainingShare()<=EPS){pulseAllowance();return false}
 drag.worked=false;
 drag.mode=tool;drag.radius=radius;drag.spacing=Math.max(.012,radius*.26);
 drag.lastPoint={x:p.x,z:p.z};drag.carry=0;drag.length=0;
 // Stable picking reference for this gesture: cutting into a steep slope
 // cannot cause the next sample to jump to a different point on the clay.
 drag.reference=live.slice();drag.screenX=e.clientX;drag.screenY=e.clientY;
 const pressure=e.pointerType==='pen'&&e.pressure>0?clamp(e.pressure*1.4,.25,1.4):1;
 dab(p,1.05*pressure);
 return true
}
function dab(p,strength){
 const left=remainingShare();
 if(!networkReady||left<=EPS||pendingDabs.length>=480)return false;
 const cost=deform(live,p.x,p.z,drag.radius,drag.mode,strength,left);
 if(cost<=0)return true;
 queueDab([p.x,p.z,drag.radius,drag.mode,strength]);
 if(!drag.worked){used++;drag.worked=true}
 spent=Math.min(materialBudget,spent+cost);
 if(remainingShare()<=EPS){spent=materialBudget;pulseAllowance()}
 drag.dabs++;pendingGeometry=true;requestRender();
 return remainingShare()>EPS
}
function strokeTo(e){
 if(!drag?.reference||!networkReady||remainingShare()<=EPS)return;
 if(e.clientX===drag.screenX&&e.clientY===drag.screenY)return;
 drag.screenX=e.clientX;drag.screenY=e.clientY;
 const p=locate(e,drag.reference);
 if(!p){drag.lastPoint=null;drag.carry=0;return}
 const pressure=e.pointerType==='pen'&&e.pressure>0?clamp(e.pressure*1.4,.25,1.4):1;
 if(!drag.lastPoint){drag.lastPoint=p;drag.carry=0;dab(p,.38*pressure);return}
 const from=drag.lastPoint,dx=p.x-from.x,dz=p.z-from.z,len=Math.hypot(dx,dz);
 if(len<1e-6)return;
 const spacing=drag.spacing;
 let t=spacing-drag.carry;
 // Interpolate even when the browser delivers only one large movement.
 // Geometry is uploaded at most once per animation frame.
 while(t<=len+1e-7){
  const f=clamp(t/len,0,1);
  if(!dab({x:from.x+dx*f,z:from.z+dz*f},.38*pressure))break;
  t+=spacing;
 }
 drag.carry=(drag.carry+len)%spacing;
 drag.length+=len;drag.lastPoint=p;
}
function end(e){
 if(!drag||e.pointerId!==drag.id)return;
 if(e.type==='pointerup'&&drag.worked){
  strokeTo(e);
  if(drag.lastPoint&&drag.carry>drag.spacing*.2)dab(drag.lastPoint,.38*drag.carry/drag.spacing)
 }
 const worked=drag.worked,wasLight=drag.light;
 if(worked)lastStroke={dabs:drag.dabs,length:drag.length,tool:drag.mode};
 drag=null;brush.hidden=true;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);if(wasLight)hideLight();
 if(worked){refreshBudget();queueProof();scheduleSync(0)}
 if(remoteField)rebase()

}
canvas.addEventListener('pointerdown',e=>{
 if(e.button!==0||!ready||drag)return;
 const p=locate(e),orbit=tool==='turn'||e.shiftKey,light=!orbit&&!p;
 if(historyIndex!==-1&&!orbit&&!light){show('Return to the current clay to sculpt');return}
 canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,orbit,light,worked:false,dabs:0};
 if(light){brush.hidden=true;showLight();moveLight(e)}
 else if(!orbit){if(!beginStroke(p,e)){drag=null;canvas.releasePointerCapture(e.pointerId);return}updateBrush(e,p)}
});
canvas.addEventListener('pointermove',e=>{
 if(!ready)return;
 if(drag&&e.pointerId===drag.id){
  if(drag.light){brush.hidden=true;moveLight(e)}
  else if(drag.orbit){yaw-=(e.clientX-drag.x)*.008;elevation=clamp(elevation+(e.clientY-drag.y)*.004,.31,1.42);drag.x=e.clientX;drag.y=e.clientY;brush.hidden=true;requestRender()}
  else{
   const events=e.getCoalescedEvents?.()||[];
   if(events.length)for(const sample of events)strokeTo(sample);
   // Some browser versions omit the final dispatch position from the
   // coalesced list; always process it too. Zero-length moves do nothing.
   strokeTo(e);updateBrush(e,locate(e,drag.reference))
  }
 }else if(!drag)updateBrush(e,locate(e))
});
canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);canvas.addEventListener('lostpointercapture',end);
canvas.addEventListener('pointerleave',()=>{if(!drag)brush.hidden=true});
canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(-e.deltaY*.0012),.75,2.1);requestRender()},{passive:false});
// The archive photograph is a real second view of the current 3D clay.
// It is captured independently of the visitor's camera and light settings.
let photoTarget=null,photoCamera=null,photoPending=0,printReady=false;
function capturePhoto(c){
 const w=c.width,h=c.height,aspect=w/h;
 if(!photoTarget)photoTarget=new THREE.WebGLRenderTarget(w,h,{type:THREE.UnsignedByteType,format:THREE.RGBAFormat,depthBuffer:true,stencilBuffer:false});
 photoTarget.setSize(w,h);photoTarget.texture.colorSpace=THREE.SRGBColorSpace;
 if(!photoCamera)photoCamera=new THREE.OrthographicCamera(-1,1,1,-1,.05,50);
 const span=Math.max(2.35,3.65/aspect);
 photoCamera.left=-span*aspect/2;photoCamera.right=span*aspect/2;photoCamera.top=span/2;photoCamera.bottom=-span/2;
 photoCamera.position.set(-.52,4.7,3.9);photoCamera.lookAt(0,-.04,0);photoCamera.updateProjectionMatrix();photoCamera.updateMatrixWorld();
 const originalTarget=renderer.getRenderTarget(),originalBg=scene.background,originalLight=key.position.clone(),originalIntensity=key.intensity,originalGuide=guide.visible;
 const originalClear=renderer.getClearColor(new THREE.Color()),originalAlpha=renderer.getClearAlpha();
 let pixels=new Uint8Array(w*h*4);
 try{
  scene.background=new THREE.Color(0x282620);key.position.set(-3.8,2.9,-2.7);key.intensity=3.2;guide.visible=false;
  renderer.setRenderTarget(photoTarget);renderer.clear();renderer.render(scene,photoCamera);renderer.readRenderTargetPixels(photoTarget,0,0,w,h,pixels)
 }finally{renderer.setRenderTarget(originalTarget);scene.background=originalBg;key.position.copy(originalLight);key.intensity=originalIntensity;guide.visible=originalGuide;renderer.setClearColor(originalClear,originalAlpha)}
 const ctx=c.getContext('2d'),im=ctx.createImageData(w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4,j=((h-1-y)*w+x)*4;
  const r=pixels[j],g=pixels[j+1],b=pixels[j+2],lum=.299*r+.587*g+.114*b;
  const dx=(x/w-.5)*2,dy=(y/h-.5)*2,vig=1-.20*Math.pow(Math.min(1.3,Math.hypot(dx,dy)),2);
  const grain=(rand(i+287)-.5)*15+(rand(((y>>1)*w+(x>>1))+462)-.5)*4;
  // A low-saturation silver-gelatin look with slightly faded highlights.
  let v=clamp((lum-25)*1.11+28,13,236)*vig+grain;
  im.data[i]=clamp(v*1.045+5,0,255);im.data[i+1]=clamp(v*.994+3,0,255);im.data[i+2]=clamp(v*.895+2,0,255);im.data[i+3]=255
 }
 ctx.putImageData(im,0,0)
 // Small, deterministic dust marks and scratches belong to the print,
 // not the interactive sculpture.
 ctx.save();ctx.globalAlpha=.14;ctx.fillStyle='#eee6d3';
 for(let i=0;i<Math.max(8,w*.09);i++){const x=rand(i+127)*w,y=rand(i+872)*h,r=.25+rand(i+466)*Math.max(.45,w/700);ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()}
 ctx.restore();
}
function refreshProof(){
 clearTimeout(proofTimer);proofTimer=0;
 if(!proofDirty||!renderer||!scene||!key)return;
 if(drag?.worked){proofTimer=setTimeout(refreshProof,180);return}
 proofDirty=false;lastProof=performance.now();
 try{capturePhoto($('#proof-art'))}catch(e){console.warn('Photo preview unavailable',e)}
}
function queueProof(){
 proofDirty=true;
 if(proofTimer)return;
 proofTimer=setTimeout(refreshProof,Math.max(0,240-(performance.now()-lastProof)))
}
function openPrint(){
 const d=$('#print-dialog');if(d.open)return;
 const c=$('#large-print'),ctx=c.getContext('2d'),preview=$('#proof-art');
 refreshProof();ctx.drawImage(preview,0,0,c.width,c.height);
 $('#print-date').textContent=$('#photo-label').textContent;
 $('#print-state').textContent=historyIndex<0?'':frames[historyIndex].label;
 printReady=false;$('#save-print').disabled=true;d.showModal();
 const request=++photoPending;
 setTimeout(()=>{
  if(!d.open||request!==photoPending)return;
  try{capturePhoto(c);printReady=true;$('#save-print').disabled=false}catch(e){console.warn('Full photo unavailable',e)}
 },100)
}
async function savePrint(){
 if(!printReady)return;
 const c=document.createElement('canvas');c.width=1400;c.height=1010;
 const ctx=c.getContext('2d'),paper=new Image();
 paper.src='vendor/material/field-paper.png';
 try{await paper.decode()}catch{return}
 ctx.drawImage(paper,0,0,c.width,c.height);
 const img=$('#large-print');ctx.drawImage(img,69,62,1262,820);
 ctx.strokeStyle='#5d513e70';ctx.lineWidth=1;ctx.strokeRect(68.5,61.5,1263,821);
 ctx.font='italic 28px Georgia, serif';ctx.fillStyle='#746047';ctx.textBaseline='middle';
 ctx.save();ctx.translate(87,947);ctx.rotate(-.022);ctx.fillText($('#print-date').textContent,0,0);ctx.restore();
 ctx.font='19px monospace';ctx.textAlign='right';ctx.fillText($('#print-state').textContent,1312,947);
 c.toBlob(blob=>{if(!blob)return;const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='common-matter-'+dayKey()+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)},'image/png')
}
function thumbnail(f,c){
 const ctx=c.getContext('2d'),w=c.width,h=c.height,im=ctx.createImageData(w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=(x-w/2)/(w*.43),v=(y-h/2)/(h*.39),k=(y*w+x)*4;
  if(Math.abs(u)>1||Math.abs(v)>1)continue;
  const i=clamp(Math.round((u+1)*N/2),1,N-1),j=clamp(Math.round((v+1)*N/2),1,N-1),p=j*K+i,d=f.field;
  const nx=(d[p-1]-d[p+1])*14,nz=(d[p-K]-d[p+K])*14,val=clamp(157+(nx*.55-nz*.42)*140+(d[p]-.1)*110,62,231);
  im.data[k]=val;im.data[k+1]=val*.98;im.data[k+2]=val*.93;im.data[k+3]=255
 }
 ctx.putImageData(im,0,0)
}
function buildFilm(){
 const film=$('#film');film.innerHTML=frames.map((f,i)=>'<button class="frame" data-frame="'+i+'" aria-label="View '+f.label+'" aria-pressed="false"><canvas width="144" height="82"></canvas><span>'+f.label+' '+'</span></button>').join('')+'<button class="frame" data-frame="-1" aria-label="Current clay" aria-pressed="true"><canvas width="144" height="82"></canvas><span>now</span></button>';
 film.querySelectorAll('canvas').forEach((c,i)=>thumbnail(i<frames.length?frames[i]:{field:live},c));$('#timeline').max=frames.length;syncArchive()
}
function syncArchive(){
 $('#timeline').value=historyIndex<0?frames.length:historyIndex;$('#archive-time').textContent=historyIndex<0?'now':frames[historyIndex].label;
 document.querySelectorAll('.frame').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.frame)===historyIndex)))
}
function chooseHistory(i){if(drag)return;if(i>=0&&!frames[i])return;historyIndex=i;current=i<0?live:frames[i].field;dateLabels(i<0?remoteDay||dayKey():archiveDay||dayKey());syncArchive();pendingGeometry=true;requestRender();queueProof();if(i<0&&archiveOpen&&archiveDay!==remoteDay)loadArchive(remoteDay)}
function archive(on){
 archiveOpen=on;$('#archive').hidden=!on;$('#history').setAttribute('aria-expanded',String(on));
 if(on){if(!remoteDay){$('#archive-note').textContent='connecting';return}loadArchive(remoteDay)}else{archiveRequest++;clearTimeout(archiveTimer);chooseHistory(-1)}
}
const dial=$('#light-dial');
dial.addEventListener('pointerdown',e=>{e.preventDefault();lightPointer=e.pointerId;dial.setPointerCapture(e.pointerId);showLight()});
dial.addEventListener('pointermove',e=>{if(e.pointerId===lightPointer)moveLight(e)});
function releaseLight(e){if(e.pointerId===lightPointer){lightPointer=null;hideLight()}}
dial.addEventListener('pointerup',releaseLight);dial.addEventListener('pointercancel',releaseLight);dial.addEventListener('lostpointercapture',releaseLight);
dial.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowDown','ArrowUp','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();showLight();setLight(e.key==='Home'?0:e.key==='End'?359:lightTarget+(['ArrowLeft','ArrowDown'].includes(e.key)?-10:10));hideLight()}});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||!ready)return;
 if(b.dataset.tool)setTool(b.dataset.tool);
 else if(b.dataset.view)setView(b.dataset.view);
 else if(b.dataset.frame!=null)chooseHistory(Number(b.dataset.frame));
 else if(b.id==='history')archive(!archiveOpen);
 else if(b.id==='return-live')archive(false);
 else if(b.id==='archive-prev'&&archiveDay&&!drag)loadArchive(shiftDay(archiveDay,-1));
 else if(b.id==='archive-next'&&archiveDay&&!drag)loadArchive(shiftDay(archiveDay,1));
 else if(b.id==='reset-camera')setView(view);
 else if(b.id==='proof')openPrint();
 else if(b.id==='close-print')$('#print-dialog').close();
 else if(b.id==='save-print')savePrint();
});
$('#size').addEventListener('input',e=>{radius=Number(e.target.value)/100;$('#size-value').value=e.target.value});
$('#section-range').addEventListener('input',e=>{section=Number(e.target.value)/100;drawSection();requestRender()});
$('#timeline').addEventListener('input',e=>{const i=Number(e.target.value);chooseHistory(i===frames.length?-1:i)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&archiveOpen)archive(false);if(e.target.matches('input,button'))return;const t={p:'press',c:'carve',s:'smooth',b:'add',a:'add',r:'turn'}[e.key.toLowerCase()];if(t)setTool(t)});
window.addEventListener('resize',resize);

$('#tools').innerHTML=Object.keys(names).map(t=>'<button class="tool" data-tool="'+t+'" aria-label="'+names[t]+'" title="'+names[t]+'" aria-pressed="'+(tool===t)+'"><svg viewBox="0 0 24 24" aria-hidden="true">'+icons[t]+'</svg><span>'+names[t]+'</span></button>').join('');
$('#date').textContent=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric'}).format(new Date());
try{
 $('#photo-label').textContent=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'2-digit'}).format(new Date()).replaceAll('/','.');
 initialize();setup();refreshBudget();resize();refreshProof();ready=true;$('#loading').classList.add('done');syncStatus('connecting');scheduleSync(0);
 window.__relief={get ready(){return ready},get sharedReady(){return networkReady},get shared(){return {day:remoteDay,version:remoteVersion,contributors,queued:pendingDabs.length+(activeBatch?.dabs.length||0),connected:networkReady,channel}},get fieldHash(){return encodeField(live)},get used(){return used},get budget(){return {total:materialBudget,spent,remaining:remainingShare(),fraction:shareFraction()}},get view(){return view},get historyIndex(){return historyIndex},get light(){return azimuth},get stats(){return {vertices:COUNT,triangles:N*N*2,geometryMs:lastGeometry,geometrySamples:samples.slice(),markSamples:markTimes.slice(),lastStroke:{...lastStroke},activeDabs:drag?.dabs??0}},heightAt(x,z){return fieldSample(x,z)},setView,setTool,openHistory:archive}
}catch(e){console.error(e);$('#loading').textContent='WebGL could not load: '+e.message}
