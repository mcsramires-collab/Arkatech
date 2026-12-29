import bcrypt from 'bcryptjs';
import {randomUUID,randomBytes,createHash} from 'crypto';
import {Router} from 'express';
import {dbStore as db} from './dbStore';
import type {InternalUser} from '../types';
import {sendInternalReset} from './portalIdentityEmailService';

export const emailOf=(v:unknown)=>typeof v==='string'?v.trim().toLowerCase():'';
export const validEmail=(v:string)=>v.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const passwordOK=(v:unknown):v is string=>typeof v==='string' && v.trim().length>=12 && Buffer.byteLength(v)<=72;
const configured=(u:InternalUser)=>/^\$2[aby]\$\d\d\$.{53}$/.test(u.password_hash);
const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
const active=(email:string)=>db.internalUsers.find(u=>u.status==='ATIVO' && emailOf(u.email)===email && configured(u));

export function bootstrapAdmin(){
  const email=emailOf(process.env.ARCKATECH_ADMIN_EMAIL);
  const password=process.env.ARCKATECH_ADMIN_PASSWORD;
  const recoveryId=(process.env.ARCKATECH_ADMIN_RECOVERY_ID||'').trim();
  if(!email && !password && !recoveryId){
    console.info('[ADM] Inicialização por variáveis desativada. Contas cadastradas preservadas.');
    return;
  }
  const errors:string[]=[];
  if(!email)errors.push('ARCKATECH_ADMIN_EMAIL ausente');
  else if(!validEmail(email))errors.push('ARCKATECH_ADMIN_EMAIL não é um e-mail completo');
  if(!password)errors.push('ARCKATECH_ADMIN_PASSWORD ausente');
  else if(password.trim().length<12)errors.push('ARCKATECH_ADMIN_PASSWORD precisa ter ao menos 12 caracteres úteis');
  else if(Buffer.byteLength(password)>72)errors.push('ARCKATECH_ADMIN_PASSWORD excede 72 bytes');
  if(recoveryId && !/^[a-zA-Z0-9_-]{8,80}$/.test(recoveryId))errors.push('ARCKATECH_ADMIN_RECOVERY_ID inválido (8 a 80 letras, números, hífen ou sublinhado)');
  if(errors.length || !passwordOK(password)){
    console.warn('[ADM] Configuração rejeitada: '+errors.join('; ')+'. Nenhuma conta alterada.');
    return;
  }
  const matches=db.internalUsers.filter(u=>emailOf(u.email)===email);
  if(matches.length>1){
    console.warn('[ADM] E-mail com cadastros duplicados. Nenhuma conta alterada.');
    return;
  }
  const exact=matches[0];
  const recoveryDigest=recoveryId?digest(recoveryId):undefined;
  if(exact && (exact.role!=='ADM' || exact.status!=='ATIVO')){
    console.warn('[ADM] O e-mail configurado não pertence a um ADM ativo. Nenhuma conta alterada.');
    return;
  }
  if(recoveryDigest && exact?.admin_recovery_ids?.includes(recoveryDigest)){
    console.info('[ADM] Redefinição por ambiente já aplicada. Credenciais preservadas.');
    return;
  }
  if(!recoveryDigest && db.internalUsers.some(u=>u.role==='ADM' && u.status==='ATIVO' && configured(u))){
    console.info(exact && configured(exact)?'[ADM] ADM configurado anteriormente. Use a senha atual ou ARCKATECH_ADMIN_RECOVERY_ID para redefinir.':
      '[ADM] Outro administrador ativo já possui senha. Use a conta existente ou ARCKATECH_ADMIN_RECOVERY_ID para recuperar o acesso.');
    return;
  }
  const seed=db.internalUsers.find(u=>u.role==='ADM' && u.status==='ATIVO' &&
    u.email==='admin@arckatech.com.br' && !configured(u));
  const existing=exact||seed;
  const admin:InternalUser=existing||{id:randomUUID(),nome:'Admin ARCKATECH',email,role:'ADM',status:'ATIVO',
    created_at:new Date().toISOString(),password_hash:''};
  admin.email=email;
  admin.password_hash=bcrypt.hashSync(password,12);
  admin.credential_version=randomUUID();
  delete admin.temporary_until;
  delete admin.password_reset;
  delete admin.password_reset_requested_at;
  if(recoveryDigest)admin.admin_recovery_ids=[...(admin.admin_recovery_ids||[]),recoveryDigest];
  if(!existing)db.internalUsers.push(admin);
  db.persist();
  console.info(recoveryDigest?'[ADM] Redefinição por ambiente aplicada. Valide o login e remova as três variáveis de recuperação.':
    '[ADM] Administrador inicial configurado. Confira o acesso e a persistência antes de retirar as variáveis.');
}

export function internalSessionValid(actor:{actor_type:string;user_id:string;credential_version?:string;role:string;tenant_id?:string;rbac_profile_id?:string;tenant_access_revision?:string}){
  if(actor.actor_type!=='INTERNAL_USER'){
    // Sessões pessoais de backoffice emitidas pelo login sempre contêm tenant_id.
    // JWTs antigos sem tenant_id preservam o contrato legado até migração dos consumidores.
    if(!actor.tenant_id)return actor.tenant_access_revision===undefined;
    const user=db.tenantUsers.find(u=>u.id===actor.user_id&&u.tenant_id===actor.tenant_id);
    const tenant=db.tenants.find(t=>t.id===actor.tenant_id);
    return !!user&&user.status==='ATIVO'&&!!tenant&&tenant.status==='ATIVO'&&tenant.role===actor.actor_type&&
      user.rbac_profile_id===actor.rbac_profile_id&&user.access_revision===actor.tenant_access_revision;
  }
  const u=db.internalUsers.find(u=>u.id===actor.user_id);
  return !!u && u.status==='ATIVO' && u.role===actor.role && !u.temporary_until &&
    u.credential_version===actor.credential_version;
}

export const internalAccess=Router();
// A resposta pública não confirma a existência de um usuário nem a entrega.
const generic='Solicitação recebida. Se houver uma conta ativa, o link será enviado quando o serviço de e-mail estiver disponível. Confira spam/lixo eletrônico. Se não chegar, peça ao responsável pelo painel para verificar os logs [ADM].';
internalAccess.post('/internal/forgot', async (req,res)=>{
  res.set('Cache-Control','no-store');
  const email=emailOf(req.body?.email);
  const base=process.env.INTERNAL_PANEL_URL;
  let origin='';
  try{const parsed=new URL(base||''); if(parsed.protocol==='https:')origin=parsed.origin}catch{}
  const missing:string[]=[];
  if(!origin)missing.push('INTERNAL_PANEL_URL (HTTPS)');
  if(!process.env.RESEND_API_KEY?.trim())missing.push('RESEND_API_KEY');
  if(missing.length){
    console.warn('[ADM] Recuperação indisponível: '+missing.join(', '));
    return res.status(503).json({status:'erro',mensagem:'Recuperação por e-mail indisponível. Verifique '+missing.join(' e ')+' no backend.'});
  }
  const user=active(email);
  const now=Date.now();
  if(!user){
    console.warn('[ADM] Recuperação solicitada sem conta interna ativa com senha válida.');
    return res.json({status:'sucesso',mensagem:generic});
  }
  if(now-(user.password_reset_requested_at||user.password_reset?.requested||0)<60000){
    console.info('[ADM] Recuperação já solicitada. Aguarde 60 segundos.');
    return res.json({status:'sucesso',mensagem:generic});
  }
  const code=randomBytes(32).toString('hex');
  const request={digest:digest(code),expires:now+900000,requested:now};
  user.password_reset_requested_at=now;
  user.password_reset=request;
  db.persist();
  try{
    const outcome=await sendInternalReset(user.email,origin+'/#adm-reset='+code);
    if(outcome.enviado){
      console.info('[ADM] Provedor aceitou e-mail de recuperação. Confira a entrega no Resend.');
    }else{
      console.warn('[ADM] E-mail de recuperação não aceito pelo provedor. Consulte os logs de envio.');
      if(user.password_reset?.digest===request.digest){delete user.password_reset;db.persist()}
    }
  }catch{
    console.warn('[ADM] Falha de envio da recuperação.');
    if(user.password_reset?.digest===request.digest){delete user.password_reset;db.persist()}
  }
  return res.json({status:'sucesso',mensagem:generic});
});

// Uma senha temporária só pode ser trocada. Não emite sessão de administração.
internalAccess.post('/internal/password', async (req,res)=>{
  const {email,senha,nova,code}=req.body||{};
  const invalid=()=>res.status(400).json({status:'erro',mensagem:'Dados inválidos ou expirados. Confira a senha ou solicite outro link.'});
  if(!passwordOK(nova))return res.status(400).json({status:'erro',mensagem:'Use ao menos 12 caracteres e no máximo 72 bytes.'});
  const reset=typeof code==='string' && /^[a-f0-9]{64}$/.test(code);
  const user=reset?db.internalUsers.find(u=>u.status==='ATIVO' && u.password_reset?.digest===digest(code)):active(emailOf(email));
  if(!user)return invalid();
  const hash=user.password_hash;
  const valid=()=>db.internalUsers.includes(user) && user.status==='ATIVO' && user.password_hash===hash &&
    (reset?!!user.password_reset && user.password_reset.digest===digest(code) && user.password_reset.expires>Date.now():
    emailOf(user.email)===emailOf(email) && (!user.temporary_until || user.temporary_until>Date.now()));
  if(!valid() || (!reset && (typeof senha!=='string'|| !(await bcrypt.compare(senha,hash)))))return invalid();
  if(await bcrypt.compare(nova,hash))return res.status(400).json({status:'erro',mensagem:'Escolha uma senha diferente da atual.'});
  const next=await bcrypt.hash(nova,12);
  if(!valid())return invalid();
  user.password_hash=next;
  user.credential_version=randomUUID();
  delete user.temporary_until;
  delete user.password_reset;
  db.persist();
  return res.json({status:'sucesso',mensagem:'Senha atualizada. Entre novamente com a nova senha.'});
});
