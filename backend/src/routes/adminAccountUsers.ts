import {Router,Response} from 'express';
import {randomBytes,randomUUID} from 'crypto';
import bcrypt from 'bcryptjs';
import {dbStore as db} from '../services/dbStore';
import {backofficeAuthMiddleware,BackofficeAuthenticatedRequest} from '../middleware/authMiddleware';
import {emailOf,validEmail} from '../services/internalAccess';
import {ensureDefaultBackofficeProfile,initializeFirstAccountAdmin,isFirstAccountUser,validBackofficeProfile} from '../services/backofficeProfileService';
import {PortalIdentityService} from '../services/portalIdentityService';
import {auditService} from '../services/auditService';
import type {Tenant,TenantUser,RbacProfile} from '../types';

export const adminAccountUsersRouter=Router();
class AccountError extends Error {constructor(public status:number,message:string){super(message)}}
const invalid=(message:string)=>{throw new AccountError(400,message)};
const conflict=(message:string)=>{throw new AccountError(409,message)};
const roles=['TRANSPORTADOR','SEGURADORA','CORRETORA'];
function personalAdm(req:BackofficeAuthenticatedRequest){
  const a=req.backoffice;
  return a?.actor_type==='INTERNAL_USER'&&a.role==='ADM'&&db.internalUsers.some(u=>u.id===a.user_id&&u.status==='ATIVO'&&u.role==='ADM'&&!u.temporary_until);
}
adminAccountUsersRouter.use(backofficeAuthMiddleware,(req:BackofficeAuthenticatedRequest,res,next)=>{
  res.set('Cache-Control','no-store');
  if(!personalAdm(req))return res.status(403).json({status:'erro',mensagem:'Acesso exclusivo do ADM interno da Arckatech.'});
  next();
});
function route(fn:(req:BackofficeAuthenticatedRequest,res:Response)=>unknown){
  return async(req:BackofficeAuthenticatedRequest,res:Response)=>{
    try{return await fn(req,res)}catch(e){
      if(!(e instanceof AccountError))console.error('[account-users] Falha na gestão de usuário.');
      return res.status(e instanceof AccountError?e.status:500).json({status:'erro',mensagem:e instanceof AccountError?e.message:'Não foi possível concluir a operação.'});
    }
  };
}
function company(id:string):Tenant {
  const t=db.tenants.find(t=>t.id===id&&roles.includes(t.role));
  if(!t)throw new AccountError(404,'Empresa não encontrada.');
  return t;
}
const ownerProfiles=(t:Tenant)=>db.rbacProfiles.filter(p=>!!validBackofficeProfile(t,p.id));
const companyUsers=(t:Tenant)=>db.tenantUsers.filter(u=>u.tenant_id===t.id);
const managed=(t:Tenant,u:TenantUser)=>{
  if(t.role==='TRANSPORTADOR')return u.is_admin_da_conta===true;
  const p=validBackofficeProfile(t,u.rbac_profile_id);
  return !!p&&(u.is_admin_da_conta===true||p.permissions.usuarios==='editar');
};
function companyView(t:Tenant){
  const users=companyUsers(t),partner=t.role==='CORRETORA'?db.brokers.find(b=>b.tenant_id===t.id)?.partner_type:undefined;
  return {id:t.id,cnpj:t.cnpj,razao_social:t.razao_social,role:t.role,partner_type:partner,ambiente:t.ambiente,status:t.status,
    conta_ativada:!!t.conta_ativada,total_usuarios:users.length,administradores_ativos:users.filter(u=>u.status==='ATIVO'&&managed(t,u)).length,
    primeiro_cadastro:isFirstAccountUser(t)};
}
function userView(t:Tenant,u:TenantUser){
  const p=validBackofficeProfile(t,u.rbac_profile_id);
  return {id:u.id,tenant_id:u.tenant_id,nome:u.nome,email:u.email,status:u.status,created_at:u.created_at,
    is_admin_da_conta:u.is_admin_da_conta===true,can_manage_users:managed(t,u),
    rbac_profile_id:p?.id,nome_perfil:p?.nome_perfil,permissao_usuarios:p?.permissions.usuarios,
    access_revision:u.access_revision??null,perfil_valido:t.role==='TRANSPORTADOR'||!!p};
}
function writeScope(req:BackofficeAuthenticatedRequest,t:Tenant){
  if(!personalAdm(req))throw new AccountError(403,'Sessão administrativa inválida.');
  if(req.body?.ambiente!==t.ambiente)conflict('Ambiente da empresa alterado. Atualize o cadastro.');
  if(t.ambiente==='producao'&&req.body?.confirmacao_producao!==true)invalid('Confirme explicitamente a alteração em produção.');
}
function fields(body:any,t:Tenant,existing?:TenantUser){
  const nome=typeof body?.nome==='string'?body.nome.trim():'',email=emailOf(body?.email);
  if(!nome||nome.length>120||!validEmail(email))invalid('Informe nome e e-mail válido.');
  if(body?.papel!=='ADMIN'&&body?.papel!=='OPERACIONAL')invalid('Selecione o papel do usuário.');
  if((!existing||emailOf(existing.email)!==email)&&db.internalUsers.some(u=>emailOf(u.email)===email))conflict('Este e-mail pertence a uma conta interna da Arckatech. Use outro e-mail.');
  if(companyUsers(t).some(u=>u.id!==existing?.id&&emailOf(u.email)===email))conflict('Já existe um usuário com este e-mail nesta empresa.');
  const status=existing?body?.status:'ATIVO';
  if(status!=='ATIVO'&&status!=='INATIVO')invalid('Situação do usuário inválida.');
  if(t.status!=='ATIVO'&&(!existing||existing.status!==status&&status==='ATIVO'))conflict('Ative o cadastro da empresa antes de liberar novos acessos.');
  return {nome,email,status:status as TenantUser['status'],admin:body.papel==='ADMIN'};
}
const readOnly:RbacProfile['permissions']={apolices:'ver',clientes:'ver',coberturas:'ver',relatorios:'ver',usuarios:'sem_acesso',delegacao_corretora:'sem_acesso'};
function resolveProfile(t:Tenant,admin:boolean,selected:unknown){
  if(t.role==='TRANSPORTADOR')return undefined;
  if(admin){
    const p=ensureDefaultBackofficeProfile(t);
    if(!p)conflict('Empresa sem vínculo de gestão válido. Regularize o cadastro.');
    return p!.id;
  }
  if(selected!==undefined&&selected!==null&&selected!==''){
    const p=typeof selected==='string'?validBackofficeProfile(t,selected):undefined;
    if(!p||p.permissions.usuarios==='editar'||t.role==='CORRETORA'&&p.permissions.delegacao_corretora!=='sem_acesso')invalid('Selecione um perfil operacional válido da própria empresa.');
    return p!.id;
  }
  // Se ainda não existe perfil operacional, cria um conjunto de leitura explícito e isolado.
  const canonical=ownerProfiles(t).find(p=>(Object.keys(readOnly) as (keyof typeof readOnly)[]).every(k=>p.permissions[k]===readOnly[k]));
  if(canonical)return canonical.id;
  const owner=t.role==='SEGURADORA'?db.insurers.filter(o=>o.tenant_id===t.id):db.brokers.filter(o=>o.tenant_id===t.id);
  if(owner.length!==1)conflict('Empresa sem vínculo de gestão válido. Regularize o cadastro.');
  const p:RbacProfile={id:randomUUID(),owner_type:t.role as 'SEGURADORA'|'CORRETORA',owner_id:owner[0].id,nome_perfil:'Operacional — consulta',permissions:{...readOnly},created_at:new Date().toISOString()};
  db.rbacProfiles.push(p);return p.id;
}
function audit(req:BackofficeAuthenticatedRequest,t:Tenant,u:TenantUser,before?:ReturnType<typeof userView>){
  try{
    auditService.record({actor_type:'INTERNAL_USER',actor_id:req.backoffice!.user_id,actor_name:req.backoffice!.nome,tenant_id:t.id,module:'account_users',entity_type:'TenantUser',entity_id:u.id,
      action:before?'UPDATE':'CREATE',before,after:userView(t,u)});
    return undefined;
  }catch{
    console.error('[account-users] Falha no registro de auditoria; alteração já aplicada.');
    return 'Alteração aplicada, mas o registro de auditoria falhou. Acione a sustentação.';
  }
}
adminAccountUsersRouter.get('/',route((_req,res)=>res.json({status:'sucesso',companies:db.tenants.filter(t=>roles.includes(t.role)).map(companyView)})));
adminAccountUsersRouter.get('/:tenantId',route((req,res)=>{
  const t=company(req.params.tenantId);
  return res.json({status:'sucesso',company:companyView(t),users:companyUsers(t).map(u=>userView(t,u)),
    profiles:ownerProfiles(t).map(p=>({id:p.id,nome_perfil:p.nome_perfil,permissions:p.permissions}))});
}));
adminAccountUsersRouter.post('/:tenantId',route(async(req,res)=>{
  let t=company(req.params.tenantId);writeScope(req,t);fields(req.body,t);
  const password=randomBytes(15).toString('base64url'),password_hash=await bcrypt.hash(password,10);
  // Revalida após bcrypt para impedir duplicidade e dois administradores iniciais concorrentes.
  t=company(req.params.tenantId);writeScope(req,t);const f=fields(req.body,t);
  if(req.body?.primeiro_cadastro===true&&!isFirstAccountUser(t))conflict('O primeiro usuário já foi cadastrado. Atualize a empresa.');
  const first=isFirstAccountUser(t);
  const u:TenantUser={id:randomUUID(),tenant_id:t.id,nome:f.nome,email:f.email,status:'ATIVO',password_hash,
    is_admin_da_conta:first||f.admin,created_at:new Date().toISOString(),access_revision:randomUUID()};
  if(first){if(!initializeFirstAccountAdmin(t,u))conflict('Empresa sem vínculo de gestão válido.');}
  else u.rbac_profile_id=resolveProfile(t,f.admin,req.body?.rbac_profile_id);
  db.tenantUsers.push(u);db.persist();
  return res.status(201).json({status:'sucesso',user:userView(t,u),senha_inicial:password,audit_warning:audit(req,t,u)});
}));
adminAccountUsersRouter.put('/:tenantId/:userId',route(async(req,res)=>{
  let t=company(req.params.tenantId);writeScope(req,t);
  const find=()=>companyUsers(t).find(u=>u.id===req.params.userId);
  let u=find();
  if(!u)throw new AccountError(404,'Usuário não encontrado nesta empresa.');
  if(req.body?.expected_revision!==(u.access_revision??null))conflict('Usuário alterado por outra sessão. Atualize a lista.');
  let f=fields(req.body,t,u);
  const changedEmail=emailOf(u.email)!==f.email;
  const password=changedEmail?randomBytes(15).toString('base64url'):undefined;
  const hash=password?await bcrypt.hash(password,10):undefined;
  t=company(req.params.tenantId);writeScope(req,t);u=find();
  if(!u)throw new AccountError(404,'Usuário não encontrado nesta empresa.');
  if(req.body?.expected_revision!==(u.access_revision??null))conflict('Usuário alterado por outra sessão. Atualize a lista.');
  f=fields(req.body,t,u);
  if((emailOf(u.email)!==f.email)!==changedEmail)conflict('E-mail alterado por outra sessão. Atualize a lista.');
  // Evita deixar outra empresa sem nenhum administrador ativo; não promove terceiros.
  if(u.status==='ATIVO'&&managed(t,u)&&(!f.admin||f.status==='INATIVO')&&
    !companyUsers(t).some(x=>x.id!==u!.id&&x.status==='ATIVO'&&managed(t,x)))conflict('Mantenha pelo menos um administrador ativo nesta empresa.');
  const before=userView(t,u);
  const profileId=resolveProfile(t,f.admin,req.body?.rbac_profile_id);
  if(changedEmail||u.status!==f.status){
    // Invalida convites/reset antigos deste usuário, sem tocar outros vínculos do mesmo e-mail.
    PortalIdentityService.invalidateUserAccessTokens(u.id);
    for(const invite of db.activationTokens){
      if(invite.tenant_id===t.id&&!invite.aceite&&emailOf(invite.convite_email)===emailOf(u.email))invite.expira_em=new Date(0).toISOString();
    }
  }
  Object.assign(u,{nome:f.nome,email:f.email,status:f.status,is_admin_da_conta:f.admin,rbac_profile_id:profileId,access_revision:randomUUID()});
  if(hash)u.password_hash=hash;
  db.persist();
  return res.json({status:'sucesso',user:userView(t,u),...(password?{senha_inicial:password}:{}),audit_warning:audit(req,t,u,before)});
}));
