import {AddressInfo} from 'net';
import {randomBytes} from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import app from '../server';
import {dbStore as db} from '../services/dbStore';
import {auditService} from '../services/auditService';
import {PortalIdentityService} from '../services/portalIdentityService';
import type {Tenant,InternalUser} from '../types';

test('gestão interna de usuários por empresa: criação inicial, edição, isolamento e invalidação de sessões',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const saved={...process.env};const secret=randomBytes(32).toString('hex');
    process.env.JWT_SECRET=secret;process.env.INTERNAL_API_KEY=secret;process.env.TELEGRAM_ENV='teste';
    const audit=jest.spyOn(auditService,'record').mockImplementation((e)=>({...e,id:'audit',created_at:new Date().toISOString()}));
    const invalidate=jest.spyOn(PortalIdentityService,'invalidateUserAccessTokens').mockImplementation(()=>{});
    const company=(id:string,role:Tenant['role'],ambiente:Tenant['ambiente']='teste')=>({
      id,cnpj:id,razao_social:'Empresa '+id,role,ambiente,status:'ATIVO',conta_ativada:true,client_id:'secret-client',client_secret_hash:'hidden-hash',token_duration_hours:8
    } as Tenant);
    db.tenants=[company('b','CORRETORA'),company('i','SEGURADORA'),company('t','TRANSPORTADOR'),company('p','CORRETORA','producao'),company('sys','ADMIN')];
    db.brokers=[{id:'owner-b',tenant_id:'b'},{id:'owner-p',tenant_id:'p'}] as any;
    db.insurers=[{id:'owner-i',tenant_id:'i'}] as any;
    db.tenantUsers=[];db.rbacProfiles=[];db.portfolioLinks=[];db.portfolioDrafts=[];db.portfolioFavorites=[];db.policies=[];db.channelBlocks=[];db.activationTokens=[];
    db.internalUsers=[{id:'adm',role:'ADM',status:'ATIVO',nome:'ADM',email:'adm@example.test'},{id:'agent',role:'AGENTE',status:'ATIVO',email:'agent@example.test'}] as InternalUser[];
    const bearer=(role:'ADM'|'AGENTE')=>jwt.sign({actor_type:'INTERNAL_USER',user_id:role==='ADM'?'adm':'agent',role,nome:role},secret,{expiresIn:600});
    const token=bearer('ADM');
    const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/';
    const api=async(path:string,method='GET',body?:object,auth:string|null=token)=>{
      const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json','x-internal-api-key':secret,...(auth?{Authorization:'Bearer '+auth}:{})},...(body?{body:JSON.stringify(body)}:{})});
      return {status:r.status,body:await r.json() as any};
    };
    const list=()=>api('admin/account-users');
    const detail=(tenant:string)=>api('admin/account-users/'+tenant);
    const create=(tenant:string,body:object)=>api('admin/account-users/'+tenant,'POST',body);
    const edit=(tenant:string,id:string,body:object)=>api('admin/account-users/'+tenant+'/'+id,'PUT',body);
    const baseFields=(email:string,extra:object={})=>({nome:email.split('@')[0],email,papel:'OPERACIONAL',ambiente:'teste',...extra});
    const login=(email:string,senha:string,portal=false)=>api(portal?'auth/portal-login':'auth/backoffice-login','POST',{email,senha},null);
    try{
      expect((await api('admin/account-users','GET',undefined,null)).status).toBe(401);
      expect((await api('admin/tenant-users','GET',undefined,null)).status).toBe(403);
      expect((await api('admin/rbac-profiles','POST',{owner_type:'CORRETORA',owner_id:'owner-b',nome_perfil:'Não permitido',permissions:{}},null)).status).toBe(403);
      expect((await api('admin/tenant-users','GET',undefined,token)).status).toBe(200);
      expect((await api('admin/account-users','GET',undefined,bearer('AGENTE'))).status).toBe(403);
      const all=await list();expect(all.status).toBe(200);expect(all.body.companies.map((c:any)=>c.id)).toEqual(['b','i','t','p']);
      expect(JSON.stringify(all.body)).not.toContain('hidden-hash');
      expect((await create('p',baseFields('prod@example.test',{ambiente:'producao'}))).status).toBe(400);
      expect((await create('p',baseFields('prod@example.test'))).status).toBe(409);
      const production=await create('p',baseFields('prod@example.test',{ambiente:'producao',confirmacao_producao:true}));expect(production.status).toBe(201);expect(production.body.user.is_admin_da_conta).toBe(true);
      const first=await create('b',baseFields('first@example.test',{primeiro_cadastro:true}));
      expect(first.status).toBe(201);expect(first.body.user).toMatchObject({is_admin_da_conta:true,can_manage_users:true,nome_perfil:'Administrador da Corretora'});
      expect(first.body.user).not.toHaveProperty('password_hash');
      expect(await bcrypt.compare(first.body.senha_inicial,db.tenantUsers.find(u=>u.id===first.body.user.id)!.password_hash)).toBe(true);
      expect((await create('b',baseFields('collision@example.test',{primeiro_cadastro:true}))).status).toBe(409);
      const insurer=await create('i',baseFields('first@example.test'));expect(insurer.status).toBe(201);expect(insurer.body.user.is_admin_da_conta).toBe(true);
      const transporter=await create('t',baseFields('driver@example.test'));expect(transporter.status).toBe(201);expect(transporter.body.user.is_admin_da_conta).toBe(true);
      expect((await create('b',baseFields(' FIRST@example.test '))).status).toBe(409);
      expect((await create('b',baseFields('wrong@example.test',{rbac_profile_id:insurer.body.user.rbac_profile_id}))).status).toBe(400);
      expect((await create('b',baseFields('wrong@example.test',{rbac_profile_id:first.body.user.rbac_profile_id}))).status).toBe(400);
      const second=await create('b',baseFields('second@example.test'));expect(second.status).toBe(201);expect(second.body.user).toMatchObject({is_admin_da_conta:false,can_manage_users:false,nome_perfil:'Operacional — consulta'});
      const user=second.body.user;const oldLogin=await login(user.email,second.body.senha_inicial);expect(oldLogin.status).toBe(200);
      const old=oldLogin.body.access_token;
      expect((await api('admin/account-users','GET',undefined,old)).status).toBe(403);
      expect((await api('portfolio/overview','GET',undefined,old)).body.canManage).toBe(false);
      expect((await edit('i',user.id,{...baseFields(user.email),status:'ATIVO',expected_revision:user.access_revision})).status).toBe(404);
      const promoted=await edit('b',user.id,{...baseFields(user.email,{papel:'ADMIN'}),status:'ATIVO',expected_revision:user.access_revision});
      expect(promoted.status).toBe(200);expect(promoted.body.user.can_manage_users).toBe(true);expect(promoted.body).not.toHaveProperty('senha_inicial');
      expect((await api('portfolio/overview','GET',undefined,old)).status).toBe(401);
      expect((await edit('b',user.id,{...baseFields(user.email),status:'ATIVO',expected_revision:user.access_revision})).status).toBe(409);
      const current=await login(user.email,second.body.senha_inicial);expect(current.status).toBe(200);
      db.portfolioLinks=[{id:'pending',userId:user.id,tenantId:'b',env:'teste',status:'PENDENTE',chat:12,phone:'5511999998888',created:new Date().toISOString(),updated:new Date().toISOString()}];
      const approved=await api('portfolio/links/pending','POST',{action:'approve'},current.body.access_token);expect(approved.status).toBe(200);expect(db.portfolioLinks[0].status).toBe('ATIVO');
      const renamed=await edit('b',user.id,{...baseFields('new@example.test',{papel:'ADMIN'}),nome:'Novo nome',status:'ATIVO',expected_revision:promoted.body.user.access_revision});
      expect(renamed.status).toBe(200);expect(renamed.body.senha_inicial).toBeTruthy();expect(invalidate).toHaveBeenCalledWith(user.id);
      expect((await login(user.email,second.body.senha_inicial)).status).toBe(401);
      expect((await login('new@example.test',second.body.senha_inicial)).status).toBe(401);
      const newLogin=await login('new@example.test',renamed.body.senha_inicial);expect(newLogin.status).toBe(200);
      const inactive=await edit('b',user.id,{...baseFields('new@example.test',{papel:'ADMIN'}),status:'INATIVO',expected_revision:renamed.body.user.access_revision});
      expect(inactive.status).toBe(200);expect((await api('portfolio/overview','GET',undefined,newLogin.body.access_token)).status).toBe(401);
      expect((await edit('b',first.body.user.id,{...baseFields(first.body.user.email),status:'INATIVO',expected_revision:first.body.user.access_revision})).status).toBe(409);
      const reactivated=await edit('b',user.id,{...baseFields('new@example.test',{papel:'ADMIN'}),status:'ATIVO',expected_revision:inactive.body.user.access_revision});
      expect(reactivated.status).toBe(200);expect((await api('portfolio/overview','GET',undefined,newLogin.body.access_token)).status).toBe(401);
      expect((await detail('b')).body.users).toHaveLength(2);
      expect((await detail('i')).body.users[0].id).toBe(insurer.body.user.id);
      expect(audit).toHaveBeenCalled();
      expect(JSON.stringify(audit.mock.calls)).not.toContain(first.body.senha_inicial);
      expect(JSON.stringify(audit.mock.calls)).not.toContain('password_hash');
    }finally{
      audit.mockRestore();invalidate.mockRestore();server.closeAllConnections();
      await new Promise<void>(resolve=>server.close(()=>resolve()));process.env=saved;
    }
  });
},30000);
