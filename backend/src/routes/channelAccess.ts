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
