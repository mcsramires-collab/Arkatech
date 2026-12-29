import {portfolioMiniAppPage} from '../routes/telegramPortfolioMiniAppPage';
import {createHmac} from 'crypto';
import {Script} from 'vm';
import {verifyTelegramInitData,miniAppUrl} from './telegramWebAppAuth';
import {listMiniAppCompanies,prepareMiniApp,confirmMiniApp,queryMiniApp,manualFiscalContent} from './telegramMiniApp';
import {miniAppPage} from '../routes/telegramMiniAppPage';
import {dbStore as db} from './dbStore';
import type {Tenant,Policy,Averbacao} from '../types';
const fixtureKey='35261211111111000111570019157960061407920489';
const form={key:fixtureKey,amount:'1500,00',date:'2026-12-28',time:'12:00'};
function signed(user:number,time:number,token:string,more:Record<string,string>={}){
  const p=new URLSearchParams({auth_date:String(Math.floor(time/1000)),query_id:'synthetic',user:JSON.stringify({id:user,first_name:'Ana'}),...more});
  const data=[...p].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(data).digest('hex'));
  return p.toString();
}
test('Mini App validates Telegram signature, freshness, private identity and HTML script',()=>{
  const token='123:synthetic-token',now=Date.now(),init=signed(123,now,token);
  expect(verifyTelegramInitData(init,token,now)).toBe(123);
  expect(verifyTelegramInitData(init.replace('Ana','Eva'),token,now)).toBeUndefined();
  expect(verifyTelegramInitData(init,'wrong',now)).toBeUndefined();
  expect(verifyTelegramInitData(init,token,now+601000)).toBeUndefined();
  expect(verifyTelegramInitData(init+'&auth_date=1234567890',token,now)).toBeUndefined();
  expect(verifyTelegramInitData(signed(123,now,token,{chat_type:'group'}),token,now)).toBeUndefined();
  const js=miniAppPage('fake').match(/<script nonce="fake">([\s\S]*?)<\/script>/)?.[1];
  expect(js).toBeTruthy();expect(()=>new Script(js!)).not.toThrow();
});
test('Ficha valida campos e limita a operação ao vínculo vivo e ao ticket de uso único',async()=>{
  await db.runTestLabEphemeral(()=>{
    const chat=18825;
    db.tenants=[
      {id:'A',role:'TRANSPORTADOR',cnpj:'11111111000111',razao_social:'A',ambiente:'teste',status:'ATIVO',conta_ativada:true},
      {id:'B',role:'TRANSPORTADOR',cnpj:'11111111000111',razao_social:'B',ambiente:'teste',status:'ATIVO',conta_ativada:true}
    ] as Tenant[];
    db.policies=db.tenants.map(t=>({id:'p'+t.id,tenant_id:t.id,ramo:'RCTRC',numero_apolice:'T',status:'ATIVA',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',insurer_id:'i',broker_id:'b'} as Policy));
    db.botContacts=[{id:'linkA',tenant:'A',chat,phone:'5511999998888',name:'Ana',status:'ATIVO',updated:''}];
    db.channelBlocks=[];db.fiscalDocuments=[];db.averbacoes=[];db.documentRules=[];db.policyRules=[];db.insurerCoverages=[];db.policyBusinessSettings=[];db.policyTitularityRules=[];
    expect(listMiniAppCompanies(chat).map(x=>x.id)).toEqual(['A']);expect(listMiniAppCompanies(chat+1)).toHaveLength(0);
    expect(()=>manualFiscalContent({...form,date:'2026-02-31'})).toThrow();
    expect(()=>prepareMiniApp(chat+1,form)).toThrow();
    let p=prepareMiniApp(chat,form);
    expect(p.destinations.map(d=>d.id)).toEqual(['A']);expect(db.fiscalDocuments).toHaveLength(0);
    expect(()=>confirmMiniApp(chat+1,p.ticket,['A'])).toThrow();
    expect(()=>confirmMiniApp(chat,p.ticket,['B'])).toThrow();expect(db.fiscalDocuments).toHaveLength(0);
    db.botContacts[0].status='REVOGADO';expect(()=>confirmMiniApp(chat,p.ticket,['A'])).toThrow();
    db.botContacts[0].status='ATIVO';p=prepareMiniApp(chat,form);
    const result=confirmMiniApp(chat,p.ticket,['A']);expect(result).toContain('Retorno do envio');expect(db.fiscalDocuments.map(d=>d.tenant_id)).toEqual(['A']);
    expect(()=>confirmMiniApp(chat,p.ticket,['A'])).toThrow();expect(db.fiscalDocuments).toHaveLength(1);
    const row={id:'r',tenant_id:'B',policy_id:'pB',ambiente:'teste',numero_documento:'segredo',timestamp:'2026-12-28T12:00:00Z',status:'SUCESSO'} as Averbacao;
    db.averbacoes.push(row);
    expect(queryMiniApp(chat,{kind:'document',value:'segredo'}).count).toBe(0);
    expect(()=>queryMiniApp(chat,{company:'B',kind:'document',value:'segredo'})).toThrow();
  });
});

import express from 'express';
import { AddressInfo } from 'net';
import {telegramMiniAppRouter} from '../routes/telegramMiniApp';
test('HTTP Mini App delivers CSP and rejects unsigned or unlinked access before ingestion',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const saved={...process.env};
    process.env.PUBLIC_API_URL='https://hml.example';process.env.TELEGRAM_BOT_TOKEN='123:fake-local-test';process.env.TELEGRAM_ENV='teste';process.env.TELEGRAM_MINI_APP_ENABLED='true';
    db.botContacts=[];db.fiscalDocuments=[];
    const app=express().use('/telegram/app',telegramMiniAppRouter),server=app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/telegram/app';
    try{
      const page=await fetch(url);expect(page.status).toBe(200);expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");expect(await page.text()).toContain('Ficha de averbação');
      const post=(action:string,body:unknown)=>fetch(url+'/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      expect((await post('preview',{initData:'invalid',form})).status).toBe(401);
      const initData=signed(18840,Date.now(),process.env.TELEGRAM_BOT_TOKEN!);
      const access=await post('access',{initData});expect(access.status).toBe(200);expect(await access.json()).toEqual({companies:[]});
      expect((await post('preview',{initData,form})).status).toBe(400);
      expect(db.fiscalDocuments).toHaveLength(0);
    }finally{server.closeAllConnections();server.close();process.env=saved}
  });
});


test('distinct Mini App links and portfolio script syntax',()=>{
 const saved={...process.env};try{
 process.env.PUBLIC_API_URL='https://hml.example';process.env.TELEGRAM_MINI_APP_ENABLED='true';
 expect(miniAppUrl('manual')).toBe('https://hml.example/telegram/app?view=manual');
 expect(miniAppUrl('query')).toBe('https://hml.example/telegram/app?view=query');
 expect(miniAppUrl('portfolio',{draft:'d',link:'l'})).toBe('https://hml.example/telegram/app?view=portfolio&draft=d&link=l');
 const js=portfolioMiniAppPage('fake').match(/<script nonce="fake">([\s\S]*?)<\/script>/)?.[1];
 expect(js).toBeTruthy();expect(()=>new Script(js!)).not.toThrow();
 }finally{process.env=saved}
});

import {batchMiniAppPage} from '../routes/telegramBatchMiniAppPage';
import {openBatchApp,addBatchApp,confirmBatchApp,resetBatchApp,handle,buttonsFor} from './botFlow';
import {MockGeneratorService} from './mockGenerator';
test('Mini App de lote reutiliza a ficha do chat, distingue destinos, exige revisão OCR e consome uma única vez',async()=>{
 await db.runTestLabEphemeral(()=>{
  const saved={...process.env};process.env.PUBLIC_API_URL='https://hml.example';process.env.TELEGRAM_ENV='teste';process.env.TELEGRAM_MINI_APP_ENABLED='true';
  try{
   const chat=19731,base={chat,name:'Ana',ref:'mini-batch'};
   db.tenants=[{id:'B',cnpj:'11111111000111',razao_social:'B',ambiente:'teste',role:'TRANSPORTADOR',status:'ATIVO',conta_ativada:true} as Tenant];
   db.policies=[{id:'pB',tenant_id:'B',ramo:'RCTRC',numero_apolice:'T',status:'ATIVA',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',insurer_id:'i',broker_id:'b'} as Policy];
   db.botContacts=[{tenant:'B',id:'mini-batch-link',name:'Ana',phone:'5511999998888',status:'ATIVO',chat,updated:''}];
   db.channelBlocks=[];db.fiscalDocuments=[];db.averbacoes=[];db.documentRules=[];db.policyRules=[];db.insurerCoverages=[];db.policyBusinessSettings=[];db.policyTitularityRules=[];
   const mk=(n:number,tipoDoc:'CTE'|'NFE',reviewRequired=false)=>({filename:n+'.xml',ref:String(n),reviewRequired,content:MockGeneratorService.generateMockXML({tenantId:'B',tipoDoc,documentNumber:n,tpAmbSefaz:2,incluirProtocoloSefaz:true,cStatSefaz:'100',emissionDate:'2026-12-28T12:00:00Z'})});
   handle({...base,phone:'11999998888'});
   expect(buttonsFor(chat)?.inline_keyboard.flat().some(x=>'web_app' in x&&x.web_app?.url.includes('view=batch'))).toBe(true);
   handle({...base,text:'/lote'});
   handle({...base,documents:{items:[mk(901,'CTE'),mk(902,'NFE')],issues:['invalido.pdf: dados insuficientes']}});
   const a=openBatchApp(chat);if(a.phase!=='preview')throw Error('expected preview');
   expect(a.items).toHaveLength(2);expect(a.items[0].destinations).toHaveLength(1);
   // For this transport branch, NFE may or may not resolve depending on the configured rules;
   // the explicit selection below must not send the second document.
   expect(()=>openBatchApp(chat+1)).toThrow();
   const b=addBatchApp(chat,a.revision,{items:[mk(903,'CTE',true)],issues:[]});if(b.phase!=='preview')throw Error('expected preview');
   expect(b.items).toHaveLength(3);expect(b.issues).toHaveLength(1);expect(db.fiscalDocuments).toHaveLength(0);
   expect(()=>confirmBatchApp(chat,a.revision,[{index:0,destinations:['B']}])).toThrow();
   expect(()=>confirmBatchApp(chat,b.revision,[{index:0,destinations:['foreign']}])).toThrow();
   expect(()=>confirmBatchApp(chat,b.revision,[{index:2,destinations:['B']}])).toThrow('OCR');
   expect(db.fiscalDocuments).toHaveLength(0);
   const result=confirmBatchApp(chat,b.revision,[{index:0,destinations:['B']},{index:2,destinations:['B'],reviewed:true}]);
   expect(result.result.items.map(i=>i.status)).toEqual(['AVERBADO','NAO_ENVIADO','AVERBADO']);
   expect(result.result.items[0].destinations[0].attempts[0].protocol).toBeTruthy();
   expect(db.fiscalDocuments).toHaveLength(2);expect(()=>confirmBatchApp(chat,b.revision,[{index:0,destinations:['B']}])).toThrow();
   expect(openBatchApp(chat)).toMatchObject({phase:'result',result:{id:result.result.id}});
   const next=resetBatchApp(chat,result.result.id);expect(next).toMatchObject({phase:'preview',items:[]});
   db.botContacts[0].status='REVOGADO';expect(()=>openBatchApp(chat)).toThrow();
  }finally{process.env=saved}
 })
});
test('página de lote possui script válido, sem consulta ou dados do chat no HTML',()=>{
 const html=batchMiniAppPage('fake');
 const js=html.match(/<script nonce="fake">([\s\S]*?)<\/script>/)?.[1];
 expect(js).toBeTruthy();expect(()=>new Script(js!)).not.toThrow();
 expect(html).toContain('Selecionar arquivos fiscais');expect(html).toContain('Não enviados');
});
test('HTTP de upload do lote exige assinatura antes de ler o arquivo e usa a revisão compartilhada',async()=>{
 await db.runTestLabEphemeral(async()=>{
  const saved={...process.env};process.env.PUBLIC_API_URL='https://hml.example';process.env.TELEGRAM_BOT_TOKEN='123:fake-local-test';process.env.TELEGRAM_ENV='teste';process.env.TELEGRAM_MINI_APP_ENABLED='true';
  const chat=19732;
  db.tenants=[{id:'B',cnpj:'11111111000111',razao_social:'B',ambiente:'teste',role:'TRANSPORTADOR',status:'ATIVO',conta_ativada:true} as Tenant];
  db.policies=[{id:'pB',tenant_id:'B',ramo:'RCTRC',numero_apolice:'T',status:'ATIVA',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',insurer_id:'i',broker_id:'b'} as Policy];
  db.botContacts=[{tenant:'B',id:'mini-upload-link',name:'Ana',phone:'5511999998888',status:'ATIVO',chat,updated:''}];db.channelBlocks=[];db.fiscalDocuments=[];db.averbacoes=[];
  const server=express().use('/telegram/app',telegramMiniAppRouter).listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/telegram/app';
  try{
   const p=openBatchApp(chat);if(p.phase!=='preview')throw Error('expected preview');
   const initData=signed(chat,Date.now(),process.env.TELEGRAM_BOT_TOKEN!);
   const xml=MockGeneratorService.generateMockXML({tenantId:'B',tipoDoc:'CTE',documentNumber:904,tpAmbSefaz:2,incluirProtocoloSefaz:true,cStatSefaz:'100',emissionDate:'2026-12-28T12:00:00Z'});
   const upload=(signedData:string,revision:string)=>fetch(url+'/batch-upload',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Telegram-Init-Data':signedData,'X-Batch-Revision':revision,'X-Filename':'teste.xml'},body:xml});
   expect((await upload('invalid',p.revision)).status).toBe(401);
   const result=await upload(initData,p.revision);expect(result.status).toBe(200);expect((await result.json() as {items:unknown[]}).items).toHaveLength(1);
   expect((await upload(initData,p.revision)).status).toBe(400);expect(db.fiscalDocuments).toHaveLength(0);
  }finally{server.closeAllConnections();server.close();process.env=saved}
 })
});

import ExcelJS from '@protobi/exceljs';
import {buildQueryReport} from './telegramQueryReport';
function queryFixtures(chat:number){
  db.tenants=[
    {id:'QA',role:'TRANSPORTADOR',cnpj:'01111111000111',razao_social:'=Empresa teste',ambiente:'teste',status:'ATIVO',conta_ativada:true},
    {id:'QB',role:'TRANSPORTADOR',cnpj:'22222222000122',razao_social:'Empresa privada',ambiente:'teste',status:'ATIVO',conta_ativada:true}
  ] as Tenant[];
  db.policies=[{id:'p54',tenant_id:'QA',ramo:'RCTRC',numero_apolice:'00054'},{id:'p55',tenant_id:'QA',ramo:'RCDC',numero_apolice:'00055'},{id:'pQB',tenant_id:'QB',ramo:'RCTRC',numero_apolice:'segredo'}] as Policy[];
  db.botContacts=[{id:'queryA',tenant:'QA',chat,phone:'5511999998888',name:'Ana',status:'ATIVO',updated:''}];db.channelBlocks=[];
  const mk=(i:number,patch:Partial<Averbacao>={})=>({id:'q'+String(i).padStart(2,'0'),tenant_id:'QA',policy_id:'p54',ambiente:'teste',tipo_documento:'CTE',numero_documento:'0000123',serie_documento:'01',chave_documento:fixtureKey,protocolo_interno_averbacao:'P'+i,numero_averbacao:'000'+i,status:'SUCESSO',timestamp:'2026-12-29T13:00:00Z',valor_carga:1500.12,valor_considerado_averbacao:1600.34,tp_amb_sefaz:2,codigo_resposta:'SUC-2000',...patch} as Averbacao);
  db.averbacoes=Array.from({length:15},(_,i)=>mk(i,i===1?{policy_id:'p55',status:'ERRO',numero_averbacao:undefined,mensagem_resposta:'@motivo; com "aspas"'}:{}));
  db.averbacoes.push(mk(17,{tenant_id:'QB',policy_id:'pQB',numero_documento:'SEGREDO'}),mk(18,{ambiente:'producao',numero_documento:'SEGREDO2'}),mk(19,{timestamp:'2026-12-30T14:00:00Z'}));
}
test('Consulta estruturada: paginação sem limite de cinco, mesmo documento por ramo, filtros e isolamento',async()=>{
 await db.runTestLabEphemeral(()=>{
  const saved=process.env.TELEGRAM_ENV;process.env.TELEGRAM_ENV='teste';
  try{
   const chat=19781;queryFixtures(chat);const f={kind:'date',value:'2026-12-29T10:00'};
   const first=queryMiniApp(chat,f),second=queryMiniApp(chat,f,1);
   expect(first).toMatchObject({count:15,page:0,pageSize:12});expect(first.items).toHaveLength(12);expect(second.items).toHaveLength(3);
   expect(first.items[0]).toMatchObject({company:'=Empresa teste',number:'0000123',ramo:'RCTRC',status:'SUCESSO',simulated:true,cargoValue:1500.12,insuredValue:1600.34});
   expect(first.items[1]).toMatchObject({ramo:'RCDC',status:'ERRO',reason:'@motivo; com "aspas"'});
   expect(queryMiniApp(chat,{kind:'document',value:'123'}).count).toBe(16);
   expect(queryMiniApp(chat,{kind:'document',value:'SEGREDO'}).count).toBe(0);
   expect(queryMiniApp(chat,{kind:'averbacao',value:'undefined'}).count).toBe(0);
   expect(()=>queryMiniApp(chat,{...f,company:'QB'})).toThrow('Empresa indisponível');
   expect(()=>queryMiniApp(chat,f,-1)).toThrow('Filtro inválido');expect(()=>queryMiniApp(chat,{kind:'date',value:'2026-02-31'})).toThrow();
   expect(queryMiniApp(chat,f,50).page).toBe(1);
   db.botContacts[0].status='REVOGADO';expect(()=>queryMiniApp(chat,f)).toThrow('Empresa indisponível');
  }finally{if(saved===undefined)delete process.env.TELEGRAM_ENV;else process.env.TELEGRAM_ENV=saved}
 })
});
test('Relatório CSV e Excel exportam todos os registros da consulta com valores, texto fiscal e proteção de fórmulas',async()=>{
 await db.runTestLabEphemeral(async()=>{
  const saved=process.env.TELEGRAM_ENV;process.env.TELEGRAM_ENV='teste';
  try{
   const chat=19782;queryFixtures(chat);const f={kind:'date',value:'2026-12-29'};
   const csv=await buildQueryReport(chat,f,'csv');const contents=csv.buffer.toString('utf8');
   expect(csv.count).toBe(15);expect(csv.simulated).toBe(true);expect(contents.startsWith('\uFEFF')).toBe(true);expect(contents.split('\r\n')).toHaveLength(16);
   expect(contents).toContain('"\'=Empresa teste"');expect(contents).toContain('"\'@motivo; com ""aspas"""');expect(contents).toContain('"1500,12"');expect(contents).not.toContain('SEGREDO');
   const excel=await buildQueryReport(chat,f,'xlsx');expect(excel.filename.endsWith('.xlsx')).toBe(true);expect(excel.count).toBe(15);
   const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(new Uint8Array(excel.buffer).buffer);const sheet=workbook.getWorksheet('Averbações')!;
   expect(sheet.rowCount).toBe(16);expect(sheet.getCell('C2').value).toBe('=Empresa teste');expect(sheet.getCell('D2').value).toBe('01111111000111');
   expect(sheet.getCell('G2').value).toBe('0000123');expect(sheet.getCell('I2').value).toBe(fixtureKey);expect(sheet.getCell('L2').value).toBe(1500.12);expect(sheet.getCell('M2').value).toBe(1600.34);expect(sheet.getCell('J3').value).toBe('RCDC');
   expect(sheet.getCell('S3').value).toBe('@motivo; com "aspas"');expect(await buildQueryReport(chat,{...f,company:'QA'},'csv')).toMatchObject({count:15});
   await expect(buildQueryReport(chat,{...f,company:'QB'},'xlsx')).rejects.toThrow('Empresa indisponível');
   await expect(buildQueryReport(chat,f,'exe')).rejects.toThrow('Formato de exportação');
   await expect(buildQueryReport(chat,{kind:'document',value:'not-found'},'csv')).rejects.toThrow('Nenhuma averbação');
   db.botContacts[0].status='REVOGADO';await expect(buildQueryReport(chat,f,'csv')).rejects.toThrow('Empresa indisponível');
  }finally{if(saved===undefined)delete process.env.TELEGRAM_ENV;else process.env.TELEGRAM_ENV=saved}
 })
});
test('Exportação HTTP autentica, entrega arquivo ao chat assinado e não confirma falha do Telegram',async()=>{
 await db.runTestLabEphemeral(async()=>{
  const saved={...process.env};process.env.PUBLIC_API_URL='https://hml.example';process.env.TELEGRAM_BOT_TOKEN='123:fake-local-test';process.env.TELEGRAM_ENV='teste';process.env.TELEGRAM_MINI_APP_ENABLED='true';
  const chat=19783;queryFixtures(chat);const server=express().use('/telegram/app',telegramMiniAppRouter).listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/telegram/app/query-export';
  const realFetch=global.fetch;let deliveries=0,fail=false;
  const spy=jest.spyOn(global,'fetch').mockImplementation(async(input,init)=>{
   if(String(input).startsWith('https://api.telegram.org/bot')){
    deliveries++;expect(String(input)).toContain('/sendDocument');expect(init?.body).toBeInstanceOf(FormData);const form=init!.body as FormData;
    expect(form.get('chat_id')).toBe(String(chat));expect(String(form.get('caption'))).toContain('15 registro(s)');
    const file=form.get('document') as Blob;expect(file.size).toBeGreaterThan(100);expect(file.type).toContain('csv');
    return new Response(JSON.stringify({ok:!fail}),{status:fail?403:200});
   }
   return realFetch(input,init);
  });
  const filter={kind:'date',value:'2026-12-29'},initData=signed(chat,Date.now(),process.env.TELEGRAM_BOT_TOKEN!);
  const post=(body:object)=>realFetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try{
   expect((await post({initData:'bad',filter,format:'csv'})).status).toBe(401);
   expect((await post({initData,filter:{...filter,company:'QB'},format:'csv'})).status).toBe(400);expect(deliveries).toBe(0);
   const ok=await post({initData,filter,format:'csv',chat:999});expect(ok.status).toBe(200);expect(await ok.json()).toMatchObject({sent:true,count:15});expect(deliveries).toBe(1);
   fail=true;const bad=await post({initData,filter,format:'csv'});expect(bad.status).toBe(400);expect(await bad.json()).toMatchObject({message:'Não foi possível entregar o arquivo no Telegram. Tente novamente.'});expect(deliveries).toBe(2);
   db.channelBlocks=[{tenant:'QA',owner:'i',channel:'TELEGRAM',by:'admin'}];expect((await post({initData,filter,format:'csv'})).status).toBe(400);expect(deliveries).toBe(2);
  }finally{spy.mockRestore();server.closeAllConnections();server.close();process.env=saved}
 })
});

test('Script da ficha navega cartões, atravessa páginas e exporta exatamente os filtros consultados',async()=>{
 // Small DOM harness exercises controller events without relying on a real Telegram session/browser.
 class Element {
  children:Element[]=[];textContent='';value='';selectedIndex=0;hidden=false;disabled=false;offsetLeft=0;scrollLeft=0;className='';max=1;
  onclick?:()=>unknown;onsubmit?:(e:{preventDefault:()=>void})=>unknown;oninput?:()=>void;onchange?:()=>void;
  listeners:Record<string,((e?:any)=>void)[]>={};classList={toggle:()=>{}};
  get options(){return this.children}
  append(...nodes:Element[]){for(const n of nodes){n.offsetLeft=this.children.length*300;this.children.push(n)}}
  replaceChildren(){this.children=[]}
  setAttribute(){}scrollIntoView(){}reset(){}
  scrollTo(x:{left:number}){this.scrollLeft=x.left;for(const f of this.listeners.scroll||[])f()}
  addEventListener(k:string,f:(e?:any)=>void){(this.listeners[k]??=[]).push(f)}
 }
 const map=new Map<string,Element>(),get=(id:string)=>{if(!map.has(id))map.set(id,new Element());return map.get(id)!};
 const opt=(value:string,textContent:string)=>Object.assign(new Element(),{value,textContent});
 get('company').append(opt('','Todas autorizadas'));get('kind').append(opt('date','Data e hora'));get('kind').value='date';get('queryDate').value='2026-12-29';
 const requests:{action:string;body:any}[]=[];const record={company:'QA',status:'SUCESSO',type:'CTE',number:'0000123',ramo:'RCTRC',simulated:true,cargoValue:100,insuredValue:110};
 const fetcher=async(url:string,options:{body:string})=>{const action=url.split('/').pop()!,body=JSON.parse(options.body);requests.push({action,body});const data=action==='access'?{companies:[{id:'QA',name:'QA',cnpj:'11111111000111',environment:'teste'}]}:action==='query'?{count:13,page:body.page,pageSize:12,items:Array.from({length:body.page?1:12},(_,i)=>({...record,number:String(i)}))}:{sent:true,count:13};return {ok:true,json:async()=>data}};
 const js=miniAppPage('fake').match(/<script nonce="fake">([\s\S]*?)<\/script>/)![1];
 new Script(js).runInNewContext({window:{Telegram:{WebApp:{initData:'synthetic',ready(){},expand(){}}}},document:{getElementById:get,createElement:()=>new Element(),querySelectorAll:()=>[...map.values()]},location:{search:'?view=query'},URLSearchParams,Intl,fetch:fetcher});
 await new Promise<void>(resolve=>setImmediate(resolve));expect(get('app').hidden).toBe(false);await get('queryForm').onsubmit!({preventDefault(){}});
 expect(get('queryTitle').textContent).toBe('13 registro(s) encontrado(s)');expect(get('queryCards').children).toHaveLength(12);expect(get('recordPosition').textContent).toBe('Registro 1 de 13');
 get('queryCards').scrollTo({left:3300});expect(get('recordPosition').textContent).toBe('Registro 12 de 13');await get('nextRecord').onclick!();expect(get('recordPosition').textContent).toBe('Registro 13 de 13');expect(get('nextRecord').disabled).toBe(true);
 await get('exportExcel').onclick!();expect(requests.at(-1)).toMatchObject({action:'query-export',body:{filter:{kind:'date',value:'2026-12-29'},format:'xlsx'}});expect(get('exportNote').textContent).toContain('13 registro(s)');
 await get('prevRecord').onclick!();expect(get('recordPosition').textContent).toBe('Registro 12 de 13');await get('exportCsv').onclick!();expect(requests.at(-1)?.body.format).toBe('csv');
 for(const f of get('queryForm').listeners.change)f();expect(get('queryResults').hidden).toBe(true);expect(get('exportCsv').disabled).toBe(true);
});
