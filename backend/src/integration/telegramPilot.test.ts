import {readFileSync} from 'fs';
import {join} from 'path';
import {randomBytes} from 'crypto';
import {AddressInfo} from 'net';
import jwt from 'jsonwebtoken';
import app from '../server';
import {dbStore as db} from '../services/dbStore';
import {pollOnce} from '../services/telegram';
import type {Tenant, TenantUser, Policy} from '../types';

test('Telegram simulado → ADM via HTTP → XML → consulta → revogação',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const saved={...process.env};
    const key=randomBytes(32).toString('hex');
    process.env.JWT_SECRET=key;
    process.env.TELEGRAM_ENV='teste';
    process.env.TELEGRAM_BOT_TOKEN='offline';
    db.telegramOffset=0;
    db.botContacts=[]; db.channelBlocks=[]; db.fiscalDocuments=[]; db.averbacoes=[];
    db.tenants=[{id:'pilot',cnpj:'11111111000111',status:'ATIVO',ambiente:'teste',role:'TRANSPORTADOR',
      conta_ativada:true,razao_social:'Expressa HML'} as Tenant];
    db.tenantUsers=['adm','operator'].map(id=>({id,tenant_id:'pilot',status:'ATIVO',is_admin_da_conta:id==='adm'} as TenantUser));
    db.policies=[{id:'tg-policy',tenant_id:'pilot',ramo:'RCTRC',numero_apolice:'TESTE',status:'ATIVA',
      insurer_id:'ins',broker_id:'br',vigencia_inicio:'2026-01-01',vigencia_fim:'2026-12-31T23:59:59Z'} as Policy];
    db.policyRules=[];db.documentRules=[];db.insurerCoverages=[];db.policyBusinessSettings=[];
    const xml=readFileSync(join(__dirname,'fixtures/CTe-Telegram-261226.xml'),'utf8');
    const http=global.fetch;
    const server=app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const portal=(user:string, action:string,id?:string)=>http(origin+'/api/v1/tenant/bot-contacts',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({
        tenant_id:'pilot',tenant_user_id:user,role:'TRANSPORTADOR',ambiente:'teste'
      },key,{expiresIn:600})},body:JSON.stringify({action,id})});
    let updates:unknown[]=[];
    let reads=0;
    const sent:string[]=[];
    const mock=jest.spyOn(global,'fetch').mockImplementation(async(url,opts)=>{
      const endpoint=String(url);
      if(endpoint.endsWith('/getUpdates'))return Response.json({ok:true,result:updates});
      if(endpoint.endsWith('/getFile'))return Response.json({ok:true,result:{file_path:'documents/file_1.xml'}});
      if(endpoint.endsWith('/file_1.xml')){reads++;return new Response(xml)}
      if(endpoint.endsWith('/sendMessage')){
        sent.push(JSON.parse(String(opts?.body)).text);
        return Response.json({ok:true,result:true});
      }
      throw Error('Unexpected network call');
    });
    let seq=0;
    const next=async(message?:object)=>{
      updates=message?[{update_id:++seq,message:{chat:{type:'private',id:987},from:{id:987,first_name:'Ana'},...message}}]:[];
      await pollOnce();
      return sent[sent.length-1];
    };
    try{
      const document={file_name:'CTe.xml',file_id:'one',file_size:Buffer.byteLength(xml)};
      expect(await next({text:'/start'})).toContain('contato');
      expect(await next({contact:{user_id:987,phone_number:'5511999998888'}})).toContain('CNPJ');
      expect(await next({text:'11.111.111/0001-11'})).toContain('Expressa HML');
      expect(await next({text:'Sim'})).toContain('pendente');
      await next({document});
      expect(reads).toBe(0);
      const id=db.botContacts[0].id;
      expect((await portal('operator','approve',id)).status).toBe(403);
      expect((await portal('adm','approve',id)).status).toBe(200);
      expect(await next()).toContain('ATIVO');
      await next({document:{...document,file_size:6000000}});
      expect(reads).toBe(0);
      const result=await next({document});
      expect(result).toContain('SIMULAÇÃO');
      expect(result).toContain('SUCESSO');
      expect(result).toContain('Ana');
      expect(await next({text:'/consultar'})).toContain('261226');
      expect(await next({text:db.averbacoes[0].protocolo_interno_averbacao})).toContain('SUCESSO');
      expect(await next({document})).toContain('duplicado');
      expect(db.averbacoes).toHaveLength(1);
      expect((await portal('adm','revoke',id)).status).toBe(200);
      expect(await next()).toContain('REVOGADO');
      await next({document});
      expect(reads).toBe(2);
      expect(await next({text:'/consultar'})).not.toContain('261226');
    }finally{
      mock.mockRestore();
      server.closeAllConnections();
      server.close();
      process.env=saved;
    }
  });
},15000);
