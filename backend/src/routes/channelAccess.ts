import { Router } from 'express';
import { randomUUID } from 'crypto';
import { dbStore as db } from '../services/dbStore';
import { channels, allowed, telegramTenantEligible, matchesTelegramCompany } from '../services/channelAccess';
import { listLabPortfolioLinks, decideLabPortfolioLink, PortfolioError } from '../services/portfolioAccess';
import { normalizePhone } from '../services/whatsappMessageService';
import { authMiddleware, AuthenticatedRequest, backofficeAuthMiddleware, BackofficeAuthenticatedRequest } from '../middleware/authMiddleware';

export const channelRouter=Router();
channelRouter.post('/tenant/bot-contacts',authMiddleware,(req:AuthenticatedRequest,res)=>{
  const t=db.tenants.find(x=>x.id===req.tenant?.tenant_id);
  const admin=db.tenantUsers.find(u=>u.id===req.tenant?.tenant_user_id && u.tenant_id===t?.id && u.status==='ATIVO' && u.is_admin_da_conta);
  if(!admin || !t?.conta_ativada || t.status!=='ATIVO' || t.role!=='TRANSPORTADOR' || req.tenant?.ambiente!==t.ambiente) return res.sendStatus(403);
  const {action,id,phone,name}=req.body||{};
  const list=db.botContacts.filter(x=>x.tenant===t.id);
  const updated=new Date().toISOString();
  if(action==='add'){
    if(!allowed(t.id,'TELEGRAM'))return res.sendStatus(409);
    const number=normalizePhone(phone);
    if(!/^55[1-9]\d\d{8,9}$/.test(number)||typeof name!=='string'||!name.trim()||name.length>80) return res.sendStatus(400);
    if(list.some(x=>x.phone===number && ['ATIVO','PENDENTE'].includes(x.status))) return res.sendStatus(409);
    db.botContacts.push({id:randomUUID(),tenant:t.id,phone:number,name:name.trim(),status:'ATIVO',by:admin.id,updated});
  }else if(action!=='list'){
    const x=list.find(c=>c.id===id);
    if(!x || !(x.status==='PENDENTE' && ['approve','reject'].includes(action) || x.status==='ATIVO' && action==='revoke')) return res.sendStatus(409);
    if(action==='approve'&&!allowed(t.id,'TELEGRAM'))return res.sendStatus(409);
    delete x.notifyAttemptAt;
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
  const {action,id,tenant,cnpj,kind='link'}=req.body||{};
  if(!['list','approve','reject'].includes(action)||!['link','analysis','management'].includes(kind)){
    return res.status(400).json({status:'erro',mensagem:'Ação inválida.'});
  }
  const companies=new Map(db.tenants.filter(t=>t.ambiente==='teste' && t.role==='TRANSPORTADOR').map(t=>[t.id,t]));
  const pending=db.botContacts.filter(c=>c.status==='PENDENTE' && c.chat && companies.has(c.tenant));
  const analyses=db.telegramCompanyRequests.filter(r=>r.ambiente==='teste' && r.status==='PENDENTE');
  const conflict=()=>res.status(409).json({status:'erro',mensagem:'Pedido indisponível, alterado ou bloqueado. Atualize a lista.'});
  const now=new Date().toISOString();
  if(action!=='list'&&kind==='management'){
    try{decideLabPortfolioLink(actor.user_id,{id,tenant,cnpj},action);}
    catch(e){return res.status(e instanceof PortfolioError?e.status:500).json({status:'erro',mensagem:e instanceof PortfolioError?e.message:'Não foi possível concluir a operação.'});}
  }
  if(action!=='list' && kind==='link'){
    const contact=pending.find(c=>c.id===id && c.tenant===tenant);
    const company=companies.get(tenant);
    if(!contact || !company || company.cnpj!==cnpj || (action==='approve'&&!telegramTenantEligible(company,'teste')))return conflict();
    if(action==='approve' && db.botContacts.some(c=>c.id!==contact.id&&c.tenant===tenant&&c.phone===contact.phone&&['ATIVO','PENDENTE'].includes(c.status)))return conflict();
    contact.status=action==='approve'?'ATIVO':'RECUSADO';
    contact.updated=now;
    contact.by=actor.user_id;
    contact.notify=true;
    delete contact.notifyAttemptAt;
    db.persist();
  }
  if(action!=='list' && kind==='analysis'){
    const request=analyses.find(r=>r.id===id&&r.cnpj===cnpj);
    if(!request)return conflict();
    if(action==='approve'){
      const company=companies.get(tenant);
      if(!company||!matchesTelegramCompany(company,request.cnpj)||!telegramTenantEligible(company,'teste'))return conflict();
      const existing=db.botContacts.filter(c=>c.tenant===company.id&&c.phone===request.phone&&['ATIVO','PENDENTE'].includes(c.status));
      if(existing.length>1||existing.some(c=>c.chat && c.chat!==request.chat))return conflict();
      const contact=existing[0];
      if(contact){
        contact.chat=request.chat;
        contact.status='ATIVO';
        contact.updated=now;
        contact.by=actor.user_id;
        contact.notify=false;
        delete contact.notifyAttemptAt;
      }else{
        db.botContacts.push({id:randomUUID(),tenant:company.id,name:request.name,phone:request.phone,chat:request.chat,
          status:'ATIVO',updated:now,by:actor.user_id});
      }
      request.resolvedTenant=company.id;
    }
    request.status=action==='approve'?'ATIVO':'RECUSADO';
    request.by=actor.user_id;
    request.updated=now;
    request.notify=true;
    delete request.notifyAttemptAt;
    db.persist();
  }
  const contacts=pending.filter(c=>c.status==='PENDENTE').map(({id,tenant,name,phone,updated})=>{
    const t=companies.get(tenant)!;
    return {id,tenant,name,phone,updated,company:t.razao_social,cnpj:t.cnpj,enabled:telegramTenantEligible(t,'teste'),kind:'link' as const};
  });
  const requests=analyses.filter(r=>r.status==='PENDENTE').map(({id,name,phone,updated,cnpj})=>{
    const candidates=[...companies.values()].filter(t=>matchesTelegramCompany(t,cnpj)&&telegramTenantEligible(t,'teste'))
      .map(t=>({id:t.id,company:t.razao_social,cnpj:t.cnpj}));
    return {id,tenant:'',name,phone,updated,company:'Cadastro em análise',cnpj,enabled:candidates.length>0,kind:'analysis' as const,candidates};
  });
  return res.json({status:'sucesso',contacts:[...contacts,...requests,...listLabPortfolioLinks(actor.user_id)].sort((a,b)=>b.updated.localeCompare(a.updated))});
});
