import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
test('HTTP: painel protegido, valida catálogo, enfileira e marca falta de alvo como BLOCKED',async()=>{
  const probe=createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const dir=mkdtempSync(join(tmpdir(),'q360-http-')),token='test-only-'+ 'x'.repeat(40),origin='http://127.0.0.1:'+port;
  const proc=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,PORT:String(port),QUALITY_DATA_DIR:dir,QUALITY_DASHBOARD_TOKEN:token,QUALITY_BROWSER_REMOTE:'true',QUALITY_BROWSER_WORKER_TOKEN:'worker-only-'+ 'y'.repeat(40),QUALITY_TARGET_ENABLED:'false',QUALITY_CONTROL_BOT_TOKEN:'',QUALITY_SCHEDULE:'false'},stdio:'ignore'});
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  try{
    let ready=false;for(let i=0;i<40;i++){try{ready=(await fetch(origin+'/health')).ok;if(ready)break;}catch{}await sleep(150);}
    assert(ready);
    assert.equal((await fetch(origin+'/api/catalog')).status,401);
    const workerHeaders={Authorization:'Bearer worker-only-'+ 'y'.repeat(40),'Content-Type':'application/json'};
    assert.equal((await fetch(origin+'/api/catalog',{headers:workerHeaders})).status,401);
    assert.equal((await fetch(origin+'/api/browser/claim',{method:'POST',headers,body:'{}'})).status,401);
    const claim=await fetch(origin+'/api/browser/claim',{method:'POST',headers:workerHeaders,body:'{}'});
    assert.equal(claim.status,200);assert.deepEqual(await claim.json(),{task:null});
    assert.equal((await fetch(origin+'/api/browser/complete',{method:'POST',headers:workerHeaders,body:'{}'})).status,409);
    assert.equal((await fetch(origin+'/api/runs',{method:'POST',headers,body:JSON.stringify({ids:['arbitrary']})})).status,400);
    const p=await fetch(origin+'/api/plan',{method:'POST',headers,body:JSON.stringify({text:'smoke'})}); assert.deepEqual((await p.json()).ids,['health','portal']);
    const enqueue=await fetch(origin+'/api/runs',{method:'POST',headers,body:JSON.stringify({ids:['health']})});assert.equal(enqueue.status,202);
    const {id}=await enqueue.json();let job;
    for(let i=0;i<40;i++){job=await(await fetch(origin+'/api/runs/'+id,{headers})).json();if(job.status==='BLOCKED')break;await sleep(150);}
    assert.equal(job.status,'BLOCKED');assert.equal(job.results[0].status,'BLOCKED');
    const csv=await fetch(origin+'/api/runs/'+id+'/export.csv',{headers});assert.equal(csv.status,200);assert((await csv.text()).includes('BLOCKED'));
    assert.equal((await fetch(origin+'/api/runs/'+id+'/export.csv')).status,401);
  }finally{proc.kill('SIGTERM');await new Promise(resolve=>proc.once('exit',resolve));rmSync(dir,{recursive:true,force:true});}
});
