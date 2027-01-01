import { createServer } from 'node:http'; import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises'; import { execSync } from 'node:child_process';
const { launchDirect } = await import(process.argv[2]+'/packages/bloodwright/direct.js'); const mb=+process.argv[3],pause=+process.argv[4],N=+process.argv[5];
const server=createServer((_,r)=>r.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html>hi')); await new Promise(r=>server.listen(0,'127.0.0.1',r)); const url='http://127.0.0.1:'+server.address().port;
let lost=0,unsaved=0;const ts=[];for(let i=0;i<N;i++){const p=await mkdtemp('/tmp/p-');const c=await launchDirect({profile:p,executablePath:"google-chrome",engine:'chromium'});const {targetId}=await c.send('Target.createTarget',{url});const {sessionId:s}=await c.send('Target.attachToTarget',{targetId,flatten:true});await new Promise(r=>setTimeout(r,300));
 await c.send('Runtime.evaluate',{expression:`globalThis.big=Array.from({length:${mb/50}},()=>new Uint8Array(50<<20).fill(1)); localStorage.setItem('bw','stored')`},s);
 const d=p+'/Default/Local Storage/leveldb/';const on=async()=>{let z='';for(const g of await readdir(d))z+=await readFile(d+g,'latin1');return z.includes('stored')};
 const pid=+execSync(`pgrep -g ${c.pid} -f storage.mojom`).toString().trim().split('\n')[0];if(pause){process.kill(pid,'SIGSTOP');setTimeout(()=>{try{process.kill(pid,'SIGCONT')}catch{}},pause);}
 const send=c.send.bind(c);c.send=async(m,...a)=>{if(m==='Browser.close'&&!await on())unsaved++;return send(m,...a)};
 const t=performance.now();await c.close();ts.push(Math.round(performance.now()-t));if(!await on())lost++;await rm(p,{recursive:true,force:true,maxRetries:5});}
console.log(process.argv[2].split('/').pop(),`${mb}MB pause ${pause}`,{unsavedWhenQuitting:unsaved,lost,of:N,ms:[Math.min(...ts),Math.max(...ts)]});server.close();
