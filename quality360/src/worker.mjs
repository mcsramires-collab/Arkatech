import {mkdirSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {guard,Blocked,Failure} from './config.mjs';
import {suite} from './scenarios.mjs';
import {catalog} from './catalog.mjs';
import {resultStatus} from './store.mjs';
export async function execute(c,store,run,{makeSuite=suite,attest=guard}={}) {
  const dir=join(c.dir,run.id);mkdirSync(dir,{recursive:true,mode:0o700});
  const results=[];let steps=[];
  const step=s=>{if(steps.length<40)steps.push(String(s).slice(0,250));};
  const {handlers,accounts}=makeSuite(c,run.id,dir,step);
  for(const id of run.ids){
    steps=[];
    const started=Date.now(),before=new Set(readdirSync(dir));
    let status='PASS',message='Resultado esperado confirmado';
    if(store.get(run.id)?.cancel){status='CANCELLED';message='Execução interrompida a pedido do operador';}
    else try{await attest(c);await handlers[id]();}
    catch(e){status=e instanceof Blocked?'BLOCKED':'FAIL';message=e instanceof Blocked||e instanceof Failure?e.message:'Falha externa ou inesperada; consulte configuração do executor (detalhe sensível omitido)';}
    results.push({id,title:catalog.find(x=>x.id===id)?.title,expected:catalog.find(x=>x.id===id)?.expected,status,message,steps:[...steps],ms:Date.now()-started,evidence:readdirSync(dir).filter(x=>!before.has(x)&&/^[a-z0-9-]+\.png$/.test(x))});
    store.results(run.id,results);
  }
  // Evita expurgo amplo: IDs sintéticos (sem senhas, e-mails ou tokens) para revisão e limpeza manual.
  if(accounts.length)results.push({id:'fixtures',title:'Rastreabilidade dos dados sintéticos',status:'INFO',message:'Cadastros preservados para auditoria em homologação',steps:accounts.map(a=>a.id)});
  const overall=resultStatus(results.filter(r=>r.status!=='INFO'));
  store.finish(run.id,overall,results);
  return store.get(run.id);
}
export function scheduleSlot(now=new Date(),includeUi=false){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
  if(parts.hour!=='03')return null;
  const date=parts.year+'-'+parts.month+'-'+parts.day;
  const eligible=catalog.filter(x=>includeUi||! /^(insurer|cargo)-/.test(x.id));
  return {key:date,ids:parts.weekday==='Sun'?eligible.map(x=>x.id):eligible.filter(x=>x.priority==='P0'&&x.id!=='isolation'&&x.id!=='telegram').map(x=>x.id)};
}
