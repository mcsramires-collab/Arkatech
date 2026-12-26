import {randomBytes} from 'crypto';
import {AddressInfo} from 'net';
import jwt from 'jsonwebtoken';
import app from '../server';
import {dbStore as db} from '../services/dbStore';
import type {Tenant,InternalUser} from '../types';

test('Laboratório aprova somente o vínculo pendente escolhido em teste, com ADM identificado',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const saved={...process.env};
    const key=randomBytes(32).toString('hex');
    process.env.JWT_SECRET=key;
    process.env.INTERNAL_API_KEY=key;
    process.env.TELEGRAM_ENV='teste';
    db.internalUsers=[{id:'operator',role:'ADM',status:'ATIVO'},{id:'support',role:'AGENTE',status:'ATIVO'}] as InternalUser[];
    db.tenants=['a','b','prod','block'].map(id=>({id,cnpj:id,razao_social:'Empresa '+id,role:'TRANSPORTADOR',
      ambiente:id==='prod'?'producao':'teste',status:'ATIVO',conta_ativada:true} as Tenant));
    db.botContacts=db.tenants.map(t=>({tenant:t.id,id:'c'+t.id,name:'Ana',phone:'5511999998888',
      chat:123,status:'PENDENTE',updated:new Date().toISOString()}));
    db.channelBlocks=[{tenant:'block',channel:'TELEGRAM',owner:'insurer:test',by:'tester'}];
    const server=app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/admin/test-lab/bot-contacts';
    const call=(id?:string,role='ADM',tenant=id)=>fetch(url,{
      method:'POST',headers:{'Content-Type':'application/json','x-internal-api-key':key,
        ...(role?{Authorization:'Bearer '+jwt.sign({actor_type:'INTERNAL_USER',role,user_id:role==='AGENTE'?'support':'operator'},key,{expiresIn:600})}:{})},
      body:JSON.stringify(id?{action:'approve',id:'c'+id,tenant,cnpj:tenant}:{action:'list'})
    });
    try{
      expect((await call(undefined,'')).status).toBe(401);
      expect((await call(undefined,'AGENTE')).status).toBe(403);
      const list=await (await call()).json() as {contacts:{tenant:string}[]};
      expect(list.contacts.map(c=>c.tenant).sort()).toEqual(['a','b','block']);
      expect(list.contacts[0]).not.toHaveProperty('chat');
      expect((await call('prod')).status).toBe(409);
      expect((await call('block')).status).toBe(409);
      expect((await call('a','ADM','b')).status).toBe(409);
      expect((await call('a')).status).toBe(200);
      expect(db.botContacts[0]).toMatchObject({status:'ATIVO',notify:true,by:'operator'});
      expect(db.botContacts.slice(1).every(c=>c.status==='PENDENTE')).toBe(true);
      expect((await call('a')).status).toBe(409);
      process.env.TELEGRAM_ENV='producao';
      expect((await call('b')).status).toBe(403);
    }finally{
      server.closeAllConnections();
      await new Promise<void>(resolve=>server.close(()=>resolve()));
      process.env=saved;
    }
  });
});
