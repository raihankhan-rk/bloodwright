// root pause N closer(direct|raw) args1 args2
import { createServer } from 'node:http'; import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises'; import { execSync } from 'node:child_process';
const [,,root,pause,N,a1='',a2=a1]=process.argv; const { launchDirect } = await import(root+'/packages/bloodwright/direct.js');
const server=createServer((_,r)=>r.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html>hi')); await new Promise(r=>server.listen(0,'127.0.0.1',r)); const url='http://127.0.0.1:'+server.address().port;
const exe=process.env.EXE||'google-chrome'; let lost=0; const kinds={};
const open=async(p,a)=>{const c=await launchDirect({profile:p,executablePath:exe,engine:'chromium',args:a?a.split(' '):[]});const {targetId}=await c.send('Target.createTarget',{url});const {sessionId:s}=await c.send('Target.attachToTarget',{targetId,flatten:true});await new Promise(r=>setTimeout(r,300));return {c,ev:async e=>(await c.send('Runtime.evaluate',{expression:e},s)).result.value};};
for(let i=0;i<+N;i++){const p=await mkdtemp((process.env.TMPP||'/tmp')+'/p-');let {c,ev}=await open(p,a1);await ev(`localStorage.setItem('bw','stored')`);
 const pid=+execSync(`pgrep -g ${c.pid} -f storage.mojom`).toString().trim().split('\n')[0];if(+pause){process.kill(pid,'SIGSTOP');setTimeout(()=>{try{process.kill(pid,'SIGCONT')}catch{}},+pause);}
 await c.close();const ls=async()=>(await Promise.all((await readdir(p+'/Default',{recursive:true})).filter(f=>/^Local ?Storage/i.test(f)&&!/LOCK|CURRENT|MANIFEST|LOG/.test(f)).sort().map(async f=>f+((await readFile(p+'/Default/'+f,'latin1').catch(()=>'')).includes('stored')?'*':'')))).join(',').replace(/\d{6}/g,'N');const f1=await ls();
 ({c,ev}=await open(p,a2));const v=await ev(`localStorage.getItem('bw')`);const f2=await ls();await c.close();
 const k=`${v==='stored'?'kept':'LOST'} | ${f1} -> ${f2}`;kinds[k]=(kinds[k]||0)+1;if(v!=='stored')lost++;
 await rm(p,{recursive:true,force:true,maxRetries:5});}
console.log(root.split('/').pop(),'pause',pause,`[${a1}] [${a2}]`.replace(/--enable-features=DomStorageSqliteNewDatabases:DomStorageSqliteNewDatabasesStage\//g,''),{lost,of:+N});console.log(kinds);server.close();
