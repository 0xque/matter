// The same material-coordinate geometry and displacement integral run in browser and server.
export const N=108,K=N+1,COUNT=K*K,X=1.48,Z=.98,SHARE=.02,EPS=1e-9;
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),mix=(a,b,t)=>a+(b-a)*t;
export function encodeField(field){const bytes=new Uint8Array(field.buffer,field.byteOffset,field.byteLength);let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
export function decodeField(s){const raw=atob(s);if(raw.length!==COUNT*4)throw Error('Invalid clay');const b=new Uint8Array(raw.length);for(let i=0;i<b.length;i++)b[i]=raw.charCodeAt(i);const f=new Float32Array(b.buffer);if(f.some(x=>!Number.isFinite(x)||x<-.21||x>.461))throw Error('Invalid clay height');return f}
function materialPoint(u,v){
 const c=Math.abs(u)**10*Math.abs(v)**10,wx=.019*Math.sin(v*5.2)+.009*Math.sin(v*13.2+.9),wz=.015*Math.sin(u*6.4+.8)+.007*Math.sin(u*12.7);
 return [X*u*(1-.085*c)+wx,Z*v*(1-.095*c)+wz]
}
function segmentDist(x,z,ax,az,bx,bz){const dx=bx-ax,dz=bz-az,t=clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz),0,1);return [Math.hypot(x-ax-t*dx,z-az-t*dz),t]}
function stroke(x,z,path,width,depth){let dist=100,t=0;for(let i=1;i<path.length;i++){const p=path[i-1],q=path[i],[d,f]=segmentDist(x,z,p[0],p[1],q[0],q[1]);if(d<dist){dist=d;t=(i-1+f)/(path.length-1)}}const fade=Math.sin(Math.PI*(.05+.90*t))**.54;return -depth*Math.exp(-((dist/(width*(.75+.25*fade)))**2))*fade}
const sweep=[[-1.12,.43],[-.89,.11],[-.62,-.15],[-.29,-.29],[.05,-.25],[.31,-.06],[.55,.27],[.84,.42],[1.16,.36]];
const crease=[[-1.0,-.62],[-.73,-.64],[-.49,-.55],[-.20,-.37],[.02,-.13],[.12,.17],[.08,.46],[-.03,.70]];
function initialSurface(x,z,u,v){
 let h=.184+.023*Math.sin(x*2.5+.5)*Math.cos(z*3.7)-.021*Math.cos(x*3.3-z*2.1);
 h+=.045*Math.exp(-((x-.65)**2/.40+(z+.33)**2/.22));
 h+=stroke(x,z,sweep,.145,.234);h+=stroke(x,z,crease,.078,.115);
 for(let i=0;i<4;i++)h+=stroke(x,z,[[-.58+i*.12,.78],[-.39+i*.13,.54],[-.28+i*.15,.31],[-.19+i*.17,.11]],.032+.003*i,.031+.003*i);
 h+=stroke(x,z,[[.44,-.72],[.65,-.63],[.84,-.48],[.92,-.28]],.082,.075);
 const q=Math.hypot((x+.89)/.25,(z+.27)/.19);
 h-=.098*Math.exp(-q*q*2.3);h+=.018*Math.exp(-(((q-.99)/.22)**2));
 h+=.0018*Math.sin(x*31+z*17)*Math.sin(z*22-x*5)+.0012*Math.sin(x*81+z*41)*Math.cos(z*74);
 const edgeFactor=clamp((1-Math.max(Math.abs(u),Math.abs(v)))*12,0,1);
 return mix(.137+.009*Math.sin(x*8+z*5),h,edgeFactor*.92+.08)
}
export function createClay(){
 const coords=new Float32Array(COUNT*2),weights=new Float64Array(COUNT),scratch=new Float32Array(COUNT),deltaField=new Float32Array(COUNT),initial=new Float32Array(COUNT);
 for(let j=0;j<K;j++)for(let i=0;i<K;i++){const u=i/N*2-1,v=j/N*2-1,k=j*K+i,[x,z]=materialPoint(u,v);coords[k*2]=x;coords[k*2+1]=z;initial[k]=initialSurface(x,z,u,v)}
 function weigh(a,b,c){const ax=coords[b*2]-coords[a*2],az=coords[b*2+1]-coords[a*2+1],bx=coords[c*2]-coords[a*2],bz=coords[c*2+1]-coords[a*2+1],w=Math.abs(ax*bz-az*bx)/6;weights[a]+=w;weights[b]+=w;weights[c]+=w}
 for(let j=0;j<N;j++)for(let i=0;i<N;i++){const k=j*K+i;weigh(k,k+K,k+1);weigh(k+1,k+K,k+1+K)}
 function deform(field,x,z,r,mode,strength=1,allowance=Infinity){
  const span=r*2.3,ix0=clamp(Math.floor((x-span+X)/(2*X)*N),1,N-1),ix1=clamp(Math.ceil((x+span+X)/(2*X)*N),1,N-1),iz0=clamp(Math.floor((z-span+Z)/(2*Z)*N),1,N-1),iz1=clamp(Math.ceil((z+span+Z)/(2*Z)*N),1,N-1);
  if(mode==='smooth')scratch.set(field);let cost=0;
  for(let j=iz0;j<=iz1;j++)for(let i=ix0;i<=ix1;i++){
   const k=j*K+i,dx=coords[k*2]-x,dz=coords[k*2+1]-z,d=Math.hypot(dx,dz)/r;deltaField[k]=0;if(d>1.6)continue;
   const fade=clamp(Math.min(i,j,N-i,N-j)/5,0,1),w=Math.exp(-d*d*3.2)*strength*fade;
   if(mode==='smooth'){const avg=(scratch[k-1]+scratch[k+1]+scratch[k-K]+scratch[k+K])/4;deltaField[k]=mix(scratch[k],avg,clamp(w*2.4,0,.94))-field[k]}
   else{const dlt=mode==='add'?.052*w:mode==='carve'?-.067*w:-.040*w+.008*Math.exp(-(((d-.81)/.22)**2))*strength*fade;deltaField[k]=clamp(field[k]+dlt,-.19,.46)-field[k]}
   cost+=Math.abs(deltaField[k])*weights[k]
  }
  const scale=cost>0?Math.min(1,Math.max(0,allowance)/cost):0;
  if(scale>0)for(let j=iz0;j<=iz1;j++)for(let i=ix0;i<=ix1;i++){const k=j*K+i;field[k]=clamp(field[k]+deltaField[k]*scale,-.19,.46)}
  return cost*scale
 }
 [[-.77,.14,'press'],[.55,-.42,'carve'],[-.18,.37,'smooth'],[.88,.37,'press'],[.2,-.55,'carve']].forEach(s=>deform(initial,s[0],s[1],.20,s[2],1.3));
 const budget=SHARE*initial.reduce((sum,h,i)=>sum+(h+.245)*weights[i],0);
 return {coords,weights,initial,budget,deform}
}
export function validDab(d){return Array.isArray(d)&&d.length===5&&Number.isFinite(d[0])&&Math.abs(d[0])<=X&&Number.isFinite(d[1])&&Math.abs(d[1])<=Z&&Number.isFinite(d[2])&&d[2]>=.05&&d[2]<=.32&&['press','carve','smooth','add'].includes(d[3])&&Number.isFinite(d[4])&&d[4]>0&&d[4]<=1.5}
