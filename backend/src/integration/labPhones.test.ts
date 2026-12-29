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

test('corretora legada recupera administrador no login e pode aprovar vínculo no próprio portal; ADM interno tem contingência isolada',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const saved={...process.env};
    const key=randomBytes(32).toString('hex');
    process.env.JWT_SECRET=key;process.env.INTERNAL_API_KEY=key;process.env.TELEGRAM_ENV='teste';
    const bcrypt=(await import('bcryptjs')).default;
    const password='Q360-test-'+randomBytes(10).toString('hex');
    const hash=await bcrypt.hash(password,4);
    const company=(id:string,ambiente='teste')=>({id,cnpj:id,razao_social:id,role:'CORRETORA',ambiente,status:'ATIVO',conta_ativada:true} as Tenant);
    db.tenants=[company('broker'),company('prod','producao'),company('new')];
    db.brokers=db.tenants.map(t=>({id:'owner-'+t.id,tenant_id:t.id,nome:t.id} as any));
    const permissions={apolices:'ver',clientes:'ver',coberturas:'ver',relatorios:'ver',usuarios:'sem_acesso',delegacao_corretora:'sem_acesso'};
    db.rbacProfiles=db.tenants.map(t=>({id:'analyst-'+t.id,owner_type:'CORRETORA',owner_id:'owner-'+t.id,permissions:{...permissions}} as any));
    db.tenantUsers=[{id:'first',tenant_id:'broker',nome:'Primeiro',email:'first@example.test',status:'ATIVO',password_hash:hash,rbac_profile_id:'analyst-broker',is_admin_da_conta:false,created_at:'2026-01-01'},
      {id:'second',tenant_id:'broker',nome:'Segundo',email:'second@example.test',status:'ATIVO',password_hash:hash,rbac_profile_id:'analyst-broker',is_admin_da_conta:false,created_at:'2026-02-01'},
      {id:'prod',tenant_id:'prod',nome:'Produção',email:'prod@example.test',status:'ATIVO',password_hash:hash,rbac_profile_id:'analyst-prod',is_admin_da_conta:false,created_at:'2026-01-01'}];
    db.portfolioLinks=[{id:'first-link',userId:'first',tenantId:'broker',env:'teste',status:'PENDENTE',chat:111,phone:'5511999998888',created:'2026-01-01',updated:'2026-01-01'},
      {id:'second-link',userId:'second',tenantId:'broker',env:'teste',status:'PENDENTE',chat:112,phone:'5511999997777',created:'2026-01-01',updated:'2026-01-01'},
      {id:'prod-link',userId:'prod',tenantId:'prod',env:'producao',status:'PENDENTE',chat:113,phone:'5511999996666',created:'2026-01-01',updated:'2026-01-01'}];
    db.channelBlocks=[];db.policies=[];db.portfolioDrafts=[];db.portfolioFavorites=[];
    db.internalUsers=[{id:'operator',role:'ADM',status:'ATIVO',email:'operator@example.test'}] as InternalUser[];
    db.activationTokens=[{id:'initial',tenant_id:'new',token:'initial',convite_email:'new@example.test',convite_nome:'Novo',aceite:false,expira_em:new Date(Date.now()+3600000).toISOString(),created_at:new Date().toISOString(),termo_versao:'1'},
      {id:'later',tenant_id:'new',token:'later',convite_email:'later@example.test',aceite:false,expira_em:new Date(Date.now()+3600000).toISOString(),created_at:new Date().toISOString(),termo_versao:'1'}];
    const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
    const root='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/';
    const call=async(path:string,body?:object,token?:string)=>{
      const r=await fetch(root+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','x-internal-api-key':key,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
      return {status:r.status,body:await r.json() as any};
    };
    const login=(email:string)=>call('auth/backoffice-login',{email,senha:password});
    try{
      const second=await login('second@example.test');expect(second.status).toBe(200);
      expect((await call('portfolio/overview',undefined,second.body.access_token)).body.canManage).toBe(false);
      expect((await call('portfolio/links/second-link',{action:'approve'},second.body.access_token)).status).toBe(403);
      const first=await login('first@example.test');expect(first.status).toBe(200);
      const overview=await call('portfolio/overview',undefined,first.body.access_token);
      expect(overview.body).toMatchObject({canManage:true,linkAdminCount:1});
      expect((await call('portfolio/links/first-link',{action:'approve'},first.body.access_token)).body.link_status).toBe('ATIVO');
      expect(db.portfolioLinks[0]).toMatchObject({status:'ATIVO',by:'first',notify:true});
      expect(db.tenantUsers[1].is_admin_da_conta).toBe(false);
      expect(db.rbacProfiles.find(p=>p.id==='analyst-broker')?.permissions.usuarios).toBe('sem_acesso');
      const internal=jwt.sign({actor_type:'INTERNAL_USER',role:'ADM',user_id:'operator'},key,{expiresIn:600});
      const list=await call('admin/test-lab/bot-contacts',{action:'list'},internal);
      expect(list.body.contacts).toEqual(expect.arrayContaining([expect.objectContaining({id:'second-link',kind:'management',role:'CORRETORA'})]));
      expect(list.body.contacts.some((x:any)=>x.id==='prod-link')).toBe(false);
      expect((await call('admin/test-lab/bot-contacts',{action:'approve',kind:'management',id:'second-link',tenant:'broker',cnpj:'broker'},internal)).status).toBe(200);
      expect(db.portfolioLinks[1]).toMatchObject({status:'ATIVO',by:'operator'});
      expect(db.tenantUsers[1].is_admin_da_conta).toBe(false);
      expect((await call('auth/backoffice-activation/initial/definir-senha',{senha:password})).status).toBe(200);
      expect(db.tenantUsers.find(u=>u.tenant_id==='new')).toMatchObject({is_admin_da_conta:true});
      expect((await call('auth/backoffice-activation/later/definir-senha',{senha:password})).status).toBe(409);
    }finally{
      server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));process.env=saved;
    }
  });
});
