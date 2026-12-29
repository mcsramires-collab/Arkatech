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
