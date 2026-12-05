import {DurableObject} from 'cloudflare:workers';
import {createClay,encodeField,validDab,EPS} from './clay-model.js';
const nowDay=()=>new Date().toISOString().slice(0,10);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const cookieName='__Host-matter';
const headers={'Cache-Control':'no-store, private','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff'};
const json=(value,status=200,more={})=>new Response(JSON.stringify(value),{status,headers:{...headers,...more}});
const fail=(status,error)=>json({error},status);
let model;
const clay=()=>model??=createClay();
function allowedOrigin(o){if(!o)return true;return /^https:\/\/(matter\.0xque\.com|common-matter\.vercel\.app|common-matter-[a-z0-9-]+-rickyparmar2310-8107s-projects\.vercel\.app)$/.test(o)||/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(o)}
function cookie(req){const s=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);return uuid.test(s||'')?s:null}
async function readSmall(req){const r=req.body?.getReader();if(!r)throw Error('Empty body');const chunks=[];let size=0;while(true){const {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>16000){await r.cancel();throw Error('Too large')}chunks.push(value)}const a=new Uint8Array(size);let off=0;for(const b of chunks){a.set(b,off);off+=b.length}return JSON.parse(new TextDecoder().decode(a))}
export class ClayRoom extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.sql=ctx.storage.sql;this.sql.exec(`CREATE TABLE IF NOT EXISTS piece (id INTEGER PRIMARY KEY, version INTEGER NOT NULL, field BLOB NOT NULL, budget REAL NOT NULL);
 CREATE TABLE IF NOT EXISTS visitor (id TEXT PRIMARY KEY, spent REAL NOT NULL, seen INTEGER NOT NULL, batches INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS receipt (visitor TEXT NOT NULL, batch TEXT NOT NULL, PRIMARY KEY(visitor,batch));
 CREATE TABLE IF NOT EXISTS archive (version INTEGER PRIMARY KEY, time INTEGER NOT NULL, field BLOB NOT NULL)`)}
 piece(create=true){let r=this.sql.exec('SELECT version, field, budget FROM piece WHERE id=1').toArray()[0];if(!r&&create){const m=clay();this.sql.exec('INSERT INTO piece VALUES (1,0,?,?)',m.initial.buffer,m.budget);r={version:0,field:m.initial.buffer,budget:m.budget}}return r}
 visitor(id){return id?this.sql.exec('SELECT spent,seen,batches FROM visitor WHERE id=?',id).toArray()[0]:null}
 result(day,id,rev){const p=this.piece(),v=this.visitor(id);return {day,version:p.version,total:p.budget,spent:v?.spent||0,field:rev===p.version?null:encodeField(new Float32Array(p.field)),contributors:this.sql.exec('SELECT COUNT(*) n FROM visitor WHERE spent>0').one().n}}
 state(day,id,rev){const now=Date.now();let v=this.visitor(id);let issued=false;if(!v){id=crypto.randomUUID();this.sql.exec('INSERT INTO visitor VALUES (?,0,?,0)',id,now);issued=true}else if(now-v.seen>30000)this.sql.exec('UPDATE visitor SET seen=? WHERE id=?',now,id);return {data:this.result(day,id,rev),session:issued?id:null}}
 commit(day,id,batch,dabs){
  if(!this.visitor(id))return {status:401,error:'Session expired'};
  if(!uuid.test(batch)||!Array.isArray(dabs)||!dabs.length||dabs.length>48||!dabs.every(validDab))return {status:400,error:'Invalid stroke'};
  let changed=false;
  const result=this.ctx.storage.transactionSync(()=>{
   const v=this.visitor(id),p=this.piece();
   if(this.sql.exec('SELECT 1 FROM receipt WHERE visitor=? AND batch=?',id,batch).toArray().length)return {status:200,data:this.result(day,id,-1)};
   if(v.batches>=1500)return {status:429,error:'Daily stroke limit'};
   const f=new Float32Array(p.field.slice(0));let spent=v.spent;
   for(const d of dabs){const left=Math.max(0,p.budget-spent);if(left<=EPS)break;spent=Math.min(p.budget,spent+clay().deform(f,...d,left))}
   if(p.budget-spent<=EPS)spent=p.budget;
   if(spent>v.spent){
    changed=true;const version=p.version+1;
    this.sql.exec('UPDATE piece SET field=?,version=? WHERE id=1',f.buffer,version);
    this.sql.exec('INSERT INTO archive VALUES (?,?,?)',version,Date.now(),f.buffer);
    this.sql.exec('DELETE FROM archive WHERE version<=?',version-24);
   }
   this.sql.exec('UPDATE visitor SET spent=?,seen=?,batches=batches+1 WHERE id=?',spent,Date.now(),id);
   this.sql.exec('INSERT INTO receipt VALUES (?,?)',id,batch);
   return {status:200,data:this.result(day,id,-1)}
  });
  if(changed){const note=JSON.stringify({day,version:result.data.version});for(const s of this.ctx.getWebSockets()){try{s.send(note)}catch{}}}
  return result
 }
 history(day){const p=this.piece(false);if(!p)return null;return {day,version:p.version,field:encodeField(new Float32Array(p.field)),frames:this.sql.exec('SELECT version,time,field FROM archive ORDER BY version').toArray().map(r=>({version:r.version,time:r.time,field:encodeField(new Float32Array(r.field))}))}}
 async fetch(req){if(req.headers.get('Upgrade')?.toLowerCase()!=='websocket')return fail(426,'WebSocket required');const pair=new WebSocketPair();this.ctx.acceptWebSocket(pair[1]);pair[1].send(JSON.stringify({connected:true}));return new Response(null,{status:101,webSocket:pair[0]})}
 webSocketMessage(ws,msg){if(msg==='ping')ws.send('pong')}
 webSocketClose(ws,code,reason){try{ws.close(code,reason)}catch{}}
}
export default {async fetch(req,env){
 try{
  const u=new URL(req.url),parts=u.pathname.split('/').filter(Boolean);
  if(parts.length!==2||!['live','test'].includes(parts[0]))return fail(404,'Not found');
  const [room,action]=parts,day=nowDay(),id=cookie(req),origin=req.headers.get('Origin');
  if(!allowedOrigin(origin))return fail(403,'Origin not allowed');
  if(room==='live'&&origin?.startsWith('http://'))return fail(403,'Origin not allowed');
  const stub=env.CLAY.getByName(room+':'+day);
  if(action==='socket'&&req.method==='GET'&&req.headers.get('Upgrade')?.toLowerCase()==='websocket')return stub.fetch(req);
  if(action==='state'&&req.method==='GET'){
   const raw=u.searchParams.get('version'),rev=raw!==null&&u.searchParams.get('day')===day?Number(raw):-1;
   const r=await stub.state(day,id,Number.isSafeInteger(rev)?rev:-1);
   return json(r.data,200,r.session?{'Set-Cookie':cookieName+'='+r.session+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=86400'}:{})
  }
  if(action==='stroke'&&req.method==='POST'){
   if(req.headers.get('Sec-Fetch-Site')==='cross-site'||!req.headers.get('Content-Type')?.startsWith('application/json'))return fail(403,'Invalid request');
   if(!id)return fail(401,'Session required');
   let b;try{b=await readSmall(req)}catch{return fail(400,'Invalid body')}
   if(b.day!==day)return fail(409,'A new day has begun');
   const r=await stub.commit(day,id,b.id,b.dabs);return r.status===200?json(r.data):fail(r.status,r.error)
  }
  if(action==='history'&&req.method==='GET'){
   const d=u.searchParams.get('day')||day;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||d>day||d<'2026-12-05')return fail(404,'No record');
   const record=await env.CLAY.getByName(room+':'+d).history(d);return record?json(record):fail(404,'No record')
  }
  return fail(404,'Not found')
 }catch(e){console.error('matter API',e.message);return fail(503,'Clay temporarily unavailable')}
}};
