import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('./public/',import.meta.url)).replace(/\/$/,'');
const worker=(process.env.MATTER_WORKER_URL||'https://common-matter-sync.rickyparmar2310.workers.dev').replace(/\/$/,'');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.woff':'font/woff','.txt':'text/plain; charset=utf-8'};
http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(/^\/api\/matter\/test\/(state|stroke|history)$/.test(url.pathname)){
   const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>16000){res.writeHead(413).end();return}chunks.push(chunk)}
   const headers={};if(req.headers.cookie)headers.cookie=req.headers.cookie;if(req.headers['content-type'])headers['content-type']=req.headers['content-type'];if(req.headers.origin)headers.origin=req.headers.origin;
   const r=await fetch(worker+url.pathname.replace('/api/matter','')+url.search,{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks)});
   const h={'content-type':r.headers.get('content-type')||'application/json','cache-control':'no-store'};const cookies=r.headers.getSetCookie();if(cookies.length)h['set-cookie']=cookies;
   res.writeHead(r.status,h).end(Buffer.from(await r.arrayBuffer()));return
  }
  if(url.pathname.startsWith('/api/')){res.writeHead(404).end('Test room only');return}
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return}
  const file=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
  if(!file.startsWith(root+sep)||!(await stat(file)).isFile()){res.writeHead(404).end();return}
  res.writeHead(200,{'content-type':mime[extname(file)]||'application/octet-stream','x-content-type-options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:await readFile(file))
 }catch{if(!res.headersSent)res.writeHead(404);res.end()}
}).listen(8768,'127.0.0.1',()=>console.log('matter: http://127.0.0.1:8768'));
