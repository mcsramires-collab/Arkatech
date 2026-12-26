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
  if(!email && !password)return;
  if(!validEmail(email)||!passwordOK(password)){
    console.warn('[ADM] Configuração inicial incompleta. Verifique e-mail e senha de 12 caracteres ou mais (até 72 bytes).');
    return;
  }
  if(db.internalUsers.some(u=>u.role==='ADM' && configured(u))){
    console.info('[ADM] Já existe administrador configurado. Credenciais preservadas.');
    return;
  }
  const seed=db.internalUsers.find(u=>u.role==='ADM' && u.status==='ATIVO' &&
    u.email==='admin@arckatech.com.br' && u.password_hash.startsWith('hash_'));
  if(db.internalUsers.some(u=>u!==seed && emailOf(u.email)===email)){
    console.warn('[ADM] E-mail já cadastrado. Nenhuma conta alterada.');
    return;
  }
  const admin:InternalUser=seed||{id:randomUUID(),nome:'Admin ARCKATECH',email,role:'ADM',status:'ATIVO',
    created_at:new Date().toISOString(),password_hash:''};
  admin.email=email;
  admin.password_hash=bcrypt.hashSync(password,12);
  admin.credential_version=randomUUID();
  if(!seed)db.internalUsers.push(admin);
  db.persist();
  console.info('[ADM] Administrador inicial configurado. Confira o acesso e a persistência antes de retirar as variáveis.');
}

export function internalSessionValid(actor:{actor_type:string;user_id:string;credential_version?:string;role:string}){
  if(actor.actor_type!=='INTERNAL_USER')return true;
  const u=db.internalUsers.find(u=>u.id===actor.user_id);
  return !!u && u.status==='ATIVO' && u.role===actor.role && !u.temporary_until &&
    u.credential_version===actor.credential_version;
}

export const internalAccess=Router();
const generic='Se a conta estiver ativa e apta à recuperação, enviaremos um link válido por 15 minutos.';
internalAccess.post('/internal/forgot', (req,res)=>{
  const email=emailOf(req.body?.email);
  const base=process.env.INTERNAL_PANEL_URL;
  let origin='';
  try{const parsed=new URL(base||''); if(parsed.protocol==='https:')origin=parsed.origin}catch{}
  if(!origin || !process.env.RESEND_API_KEY){
    return res.status(503).json({status:'erro',mensagem:'Recuperação por e-mail indisponível. Verifique INTERNAL_PANEL_URL e Resend no backend.'});
  }
  const user=active(email);
  const now=Date.now();
  if(user && (!user.password_reset || now-user.password_reset.requested>=60000)){
    const code=randomBytes(32).toString('hex');
    user.password_reset={digest:digest(code),expires:now+900000,requested:now};
    db.persist();
    void sendInternalReset(email,origin+'/#adm-reset='+code).catch(()=>console.warn('[ADM] Falha de envio.'));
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
