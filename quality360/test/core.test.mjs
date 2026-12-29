import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {plan,catalog,selection} from '../src/catalog.mjs';
import {Store,resultStatus} from '../src/store.mjs';
import {execute,scheduleSlot} from '../src/worker.mjs';
import {guard,config,Blocked,Failure} from '../src/config.mjs';
import {cte,identity,cancelXml} from '../src/fixtures.mjs';
import {activationLink} from '../src/mail-browser.mjs';
test('planner somente admite identificadores catalogados',()=>{
  assert.deepEqual(plan('smoke rápido'),['health','portal']);
  assert.equal(plan('testar tudo').length,catalog.length);
  assert(plan('testar Telegram e LMI, recusa por CNPJ errado').includes('telegram'));
  assert(plan('testar Telegram e LMI, recusa por CNPJ errado').includes('lmi'));
  assert(plan('testar Telegram e LMI, recusa por CNPJ errado').includes('cnpj'));
  assert.deepEqual(plan('whatsapp'),[]);
  assert.throws(()=>selection(['https://example.com']));
  assert.deepEqual(selection(['health','health']),['health']);
});
test('guard falha fechado, inclusive em respostas online não atestadas',async()=>{
  const c={api:'https://hml.example',targetEnabled:true,targetKey:'a'.repeat(32)};
  let called=0;
  await assert.rejects(guard({...c,targetEnabled:false},()=>{called++;}),Blocked);assert.equal(called,0);
  await assert.rejects(guard(c,async()=>Response.json({status:'ONLINE'})),Blocked);
  await assert.rejects(guard(c,async()=>Response.json({protocol:1,environment:'producao',isolated:true})),Blocked);
  await assert.rejects(guard(c,async()=>Response.json({protocol:1,isolated:false,code:'NON_TEST_TRANSPORTERS'},{status:409})),/transportador fora de teste/);
  await assert.rejects(guard(c,async()=>new Response('',{status:404})),/chave divergente/);
  await guard(c,async(url,opts)=>{assert.equal(url,c.api+'/quality360-target');assert.equal(opts.redirect,'error');assert.equal(opts.headers['x-quality360-target-key'],c.targetKey);return Response.json({protocol:1,environment:'teste',isolated:true});});
  assert.throws(()=>config({QUALITY_API_URL:'https://a.example/path'}));
});
test('documento sintético não é produção e usa chave fiscal exclusiva',()=>{
  const acc=identity({emailTemplate:'quality+{id}@example.test'},'12345-6789');
  assert.match(acc.cnpj,/^000000\d{8}$/);assert.match(acc.email,/^quality\+123456789-/);
  const doc=cte(acc.cnpj),next=cte(acc.cnpj);
  assert.match(doc.key,/^\d{44}$/);assert.notEqual(next.key,doc.key);
  assert(doc.xml.includes('<tpAmb>2</tpAmb>'));assert(doc.xml.includes(acc.cnpj));assert(cancelXml(doc.key).includes(doc.key));
});
test('IMAP só aceita remetente, destinatário e URL exatos, sem fallback para API',()=>{
  const email='q@example.test',sender='convite@example.test',origin='https://portal.example',link=origin+'/ativacao/act_12345678-1234-1234-1234-123456789abc';
  const m={to:{value:[{address:email}]},from:{value:[{address:sender}]},html:'<a href="'+link+'">ativar</a>'};
  assert.equal(activationLink(m,origin,email,sender),link);
  assert.equal(activationLink(m,'https://evil.example',email,sender),null);
  assert.equal(activationLink(m,origin,'other@example.test',sender),null);
  assert.equal(activationLink(m,origin,email,'other@example.test'),null);
});
test('fila persistente, deduplicação de agenda, interrupção e retomada segura',()=>{
  const dir=mkdtempSync(join(tmpdir(),'q360-'));
  try{
    let s=new Store(dir);const id=s.enqueue(['health'],'schedule','2027-01-01');
    assert.equal(s.enqueue(['health'],'schedule','2027-01-01'),null);
    const second=s.enqueue(['health']);assert.equal(s.claim().id,id);assert.equal(s.claim(),null);
    assert(s.cancel(second));assert.equal(s.get(second).status,'CANCELLED');
    s.close();s=new Store(dir);assert.equal(s.get(id).status,'INTERRUPTED');s.close();
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('executor separa PASS, FAIL e BLOCKED e não roda sem atestado',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'q360-'));const store=new Store(dir);
 try{
   const id=store.enqueue(['health','portal','activation']);const run=store.claim();
   const final=await execute({dir},store,run,{attest:async()=>{},makeSuite:(_c,_r,_d,step)=>({accounts:[],handlers:{health:async()=>step('ok'),portal:async()=>{throw new Failure('UI falhou')},activation:async()=>{throw new Blocked('sem IMAP')}}})});
   assert.equal(final.status,'FAIL');assert.deepEqual(final.results.map(r=>r.status),['PASS','FAIL','BLOCKED']);
   const other=store.enqueue(['health']);let called=0;const blocked=await execute({dir},store,store.claim(),{attest:async()=>{throw new Blocked('sem atestado')},makeSuite:()=>({accounts:[],handlers:{health:async()=>{called++}}})});assert.equal(blocked.id,other);assert.equal(called,0);assert.equal(blocked.status,'BLOCKED');
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
test('agenda 03:00 de São Paulo e gate sem falso PASS',()=>{
  assert(scheduleSlot(new Date('2027-01-03T06:03:00Z')).ids.includes('telegram'));
  assert.equal(scheduleSlot(new Date('2027-01-03T07:03:00Z')),null);
  assert.equal(resultStatus([{status:'PASS'},{status:'BLOCKED'}]),'BLOCKED');
  assert.equal(resultStatus([]),'INTERRUPTED');
});



import {BrowserBridge} from '../src/browser-bridge.mjs';

test('bridge preserva evidência de falha da ativação sem converter em sucesso',async()=>{
 const bridge=new BrowserBridge(1000);
 const pending=bridge.submit({kind:'activation'}),task=bridge.claim();
 const png=Buffer.from([137,80,78,71,13,10,26,10,1]);
 assert.equal(bridge.complete({id:task.id,status:'error',code:'activation_rejected',png:png.toString('base64')}),true);
 await assert.rejects(pending,e=>e instanceof Failure&&e.png.equals(png)&&e.message.includes('erro'));
});
