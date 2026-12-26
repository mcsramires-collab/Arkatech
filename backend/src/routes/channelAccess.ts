import { Router } from 'express';
import { randomUUID } from 'crypto';
import { dbStore as db } from '../services/dbStore';
import { channels, allowed } from '../services/channelAccess';
import { normalizePhone } from '../services/whatsappMessageService';
import { authMiddleware, AuthenticatedRequest, backofficeAuthMiddleware, BackofficeAuthenticatedRequest } from '../middleware/authMiddleware';

export const channelRouter=Router();
channelRouter.post('/tenant/bot-contacts',authMiddleware,(req:AuthenticatedRequest,res)=>{
  const t=db.tenants.find(x=>x.id===req.tenant?.tenant_id);
  const admin=db.tenantUsers.find(u=>u.id===req.tenant?.tenant_user_id && u.tenant_id===t?.id && u.status==='ATIVO' && u.is_admin_da_conta);
  if(!admin || !t?.conta_ativada || t.status!=='ATIVO' || t.role!=='TRANSPORTADOR') return res.sendStatus(403);
  const {action,id,phone,name}=req.body||{};
  const list=db.botContacts.filter(x=>x.tenant===t.id);
  const updated=new Date().toISOString();
  if(action==='add'){
    const number=normalizePhone(phone);
    if(!/^55[1-9]\d\d{8,9}$/.test(number)||typeof name!=='string'||!name.trim()||name.length>80) return res.sendStatus(400);
    if(list.some(x=>x.phone===number && ['ATIVO','PENDENTE'].includes(x.status))) return res.sendStatus(409);
    db.botContacts.push({id:randomUUID(),tenant:t.id,phone:number,name:name.trim(),status:'ATIVO',by:admin.id,updated});
  }else if(action!=='list'){
    const x=list.find(c=>c.id===id);
    if(!x || !(x.status==='PENDENTE' && ['approve','reject'].includes(action) || x.status==='ATIVO' && action==='revoke')) return res.sendStatus(409);
    x.status=action==='approve'?'ATIVO':action==='reject'?'RECUSADO':'REVOGADO';
    x.by=admin.id; x.updated=updated; x.notify=!!x.chat;
  }
  if(action!=='list') db.persist();
  return res.json({contacts:db.botContacts.filter(c=>c.tenant===t.id).map(({id,name,phone,status,updated})=>({id,name,phone,status,updated}))});
});

channelRouter.post('/channel-controls/:tenant',backofficeAuthMiddleware,(req:BackofficeAuthenticatedRequest,res)=>{
  const a=req.backoffice!;
  const tenant=req.params.tenant;
  if(!db.tenantUsers.some(u=>u.id===a.user_id && u.tenant_id===a.tenant_id && u.status==='ATIVO') || a.partner_type==='ASSESSORIA')return res.sendStatus(403);
  const insurer=a.actor_type==='SEGURADORA' && a.insurer_id;
  const broker=a.actor_type==='CORRETORA' && a.broker_id;
  if(!db.policies.some(p=>p.tenant_id===tenant && p.status==='ATIVA' &&
    ((insurer && p.insurer_id===insurer)||(broker && p.broker_id===broker)))) return res.sendStatus(403);
  const owner=insurer?'insurer:'+insurer:'broker:'+broker;
  const {channel,blocked}=req.body||{};
  const mine=(key:string)=>db.channelBlocks.find(b=>b.tenant===tenant && b.owner===owner && b.channel===key);
  if(channel!==undefined){
    if(!channels.includes(channel)||typeof blocked!=='boolean')return res.sendStatus(400);
    const old=mine(channel);
    if(blocked && !old) db.channelBlocks.push({tenant,owner,channel,by:a.user_id});
    if(!blocked && old) db.channelBlocks.splice(db.channelBlocks.indexOf(old),1);
    db.persist();
  }
  return res.json({channels:channels.map(key=>({key,blocked:!!mine(key),enabled:allowed(tenant,key)}))});
});

// A chave compartilhada do proxy não identifica o operador. Exigir sessão pessoal.
channelRouter.post('/admin/test-lab/bot-contacts', backofficeAuthMiddleware, (req:BackofficeAuthenticatedRequest,res)=>{
  res.set('Cache-Control','no-store');
  const actor=req.backoffice;
  if(actor?.actor_type!=='INTERNAL_USER' || actor.role!=='ADM' ||
    !db.internalUsers.some(u=>u.id===actor.user_id && u.status==='ATIVO' && u.role==='ADM')){
    return res.status(403).json({status:'erro',mensagem:'Acesso restrito a administradores internos da Arckatech.'});
  }
  if((process.env.TELEGRAM_ENV||'teste')!=='teste'){
    return res.status(403).json({status:'erro',mensagem:'Aprovação disponível somente com o Telegram em teste.'});
  }
  const {action,id,tenant,cnpj}=req.body||{};
  if(action!=='list' && action!=='approve')return res.status(400).json({status:'erro',mensagem:'Ação inválida.'});
  const companies=new Map(db.tenants.filter(t=>t.ambiente==='teste' && t.role==='TRANSPORTADOR' &&
    t.conta_ativada && t.status==='ATIVO').map(t=>[t.id,t]));
  const pending=db.botContacts.filter(c=>c.status==='PENDENTE' && c.chat && companies.has(c.tenant));
  if(action==='approve'){
    const contact=pending.find(c=>c.id===id && c.tenant===tenant);
    const company=companies.get(tenant);
    if(!contact || !company || company.cnpj!==cnpj || !allowed(company.id,'TELEGRAM')){
      return res.status(409).json({status:'erro',mensagem:'Pedido indisponível, alterado ou bloqueado. Atualize a lista.'});
    }
    contact.status='ATIVO';
    contact.updated=new Date().toISOString();
    contact.by=actor.user_id;
    contact.notify=true;
    db.persist();
  }
  const contacts=pending.filter(c=>c.status==='PENDENTE').map(({id,tenant,name,phone,updated})=>{
    const t=companies.get(tenant)!;
    return {id,tenant,name,phone,updated,company:t.razao_social,cnpj:t.cnpj,enabled:allowed(tenant,'TELEGRAM')};
  }).sort((a,b)=>b.updated.localeCompare(a.updated));
  return res.json({status:'sucesso',contacts});
});
