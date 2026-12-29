import { Router, Response } from 'express';
import { dbStore as db } from '../services/dbStore';
import { backofficeAuthMiddleware, BackofficeAuthenticatedRequest } from '../middleware/authMiddleware';
import { actorFor, has, requireAccess, issueLinkCode, pairingUrl, canManageTelegramLinks, telegramLinkAdminCount, decideLink, botEnabled, clients, csvReport, favorites, saveFavorite, removeFavorite, portfolioBrokers, PortfolioError, type PortfolioActor } from '../services/portfolioAccess';
import { listDrafts, draftFor, publicDraft, readDocument, updateDraft, resolveManaged } from '../services/portfolioIntake';
export const portfolioRouter=Router();
function route(fn:(a:PortfolioActor,req:BackofficeAuthenticatedRequest,res:Response)=>unknown){
  return async(req:BackofficeAuthenticatedRequest,res:Response)=>{
    res.set('Cache-Control','no-store');
    try{
      const actor=req.backoffice;
      if(!actor?.tenant_id||!['SEGURADORA','CORRETORA'].includes(actor.actor_type))return res.sendStatus(403);
      const a=actorFor(actor.user_id,actor.tenant_id);
      if(a.role!==actor.actor_type)return res.sendStatus(403);
      return await fn(a,req,res);
    }catch(e){return res.status(e instanceof PortfolioError?e.status:500).json({status:'erro',mensagem:e instanceof PortfolioError?e.message:'Não foi possível executar a operação.'})}
  };
}
portfolioRouter.use(backofficeAuthMiddleware);
portfolioRouter.get('/overview',route((a,_req,res)=>{
  const links=db.portfolioLinks.filter(l=>l.tenantId===a.tenant.id&&l.env===a.tenant.ambiente&&(l.userId===a.user.id||canManageTelegramLinks(a))).map(l=>({id:l.id,status:l.status,own:l.userId===a.user.id,name:db.tenantUsers.find(u=>u.id===l.userId)?.nome,phone:l.phone,updated:l.updated,expires:l.status==='CODE'?l.expires:undefined,replaces:l.replaces}));
  return res.json({status:'sucesso',ambiente:a.tenant.ambiente,cnpj:a.tenant.cnpj,enabled:botEnabled(a),canManage:canManageTelegramLinks(a),linkAdminCount:telegramLinkAdminCount(a),
    canReport:has(a,'relatorios'),canApprove:a.role==='SEGURADORA'&&has(a,'delegacao_corretora',true),links,clients:has(a,'relatorios')||has(a,'clientes')?clients(a):[],favorites:has(a,'relatorios')?favorites(a):[],
    drafts:listDrafts(a),leaders:a.role==='SEGURADORA'?portfolioBrokers(a,a.owner).filter(b=>b.partner!=='ASSESSORIA'):[]});
}));
portfolioRouter.post('/pair',route((a,req,res)=>{const {code,link}=issueLinkCode(a,req.body?.relink_id);return res.json({status:'sucesso',code,link_id:link.id,link_url:pairingUrl(code),expires_in:600,expires_at:link.expires});}));
portfolioRouter.post('/links/:id',route((a,req,res)=>{
  const action=req.body?.action;if(!['approve','reject','revoke'].includes(action))return res.status(400).json({status:'erro',mensagem:'Ação de vínculo inválida.'});
  return res.json({status:'sucesso',link_status:decideLink(a,req.params.id,action)});
}));
portfolioRouter.get('/report',route((a,req,res)=>{
  const {from,to,client,status}=req.query;
  return res.json({status:'sucesso',...csvReport(a,{from:String(from||''),to:String(to||''),client:client?String(client):undefined,status:status?String(status):undefined})});
}));
portfolioRouter.post('/favorites',route((a,req,res)=>{
  const {clientId,metrics,cadence}=req.body||{};
  return res.json({status:'sucesso',favorite:saveFavorite(a,String(clientId||''),metrics,cadence)});
}));
portfolioRouter.delete('/favorites/:id',route((a,req,res)=>{removeFavorite(a,req.params.id);return res.json({status:'sucesso'})}));
portfolioRouter.get('/drafts/:id',route((a,req,res)=>res.json({status:'sucesso',draft:publicDraft(draftFor(a,req.params.id))})));
portfolioRouter.get('/drafts/:id/document',route((a,req,res)=>res.json({status:'sucesso',...readDocument(a,req.params.id)})));
portfolioRouter.put('/drafts/:id',route((a,req,res)=>res.json({status:'sucesso',draft:publicDraft(updateDraft(a,req.params.id,req.body?.fields||{},req.body?.leaderId))})));
portfolioRouter.post('/drafts/:id/decision',route(async(a,req,res)=>{
  const d=draftFor(a,req.params.id);const decision=req.body?.decision;
  if(!d.approvalId||!['APROVADO','REJEITADO'].includes(decision))return res.sendStatus(400);
  return res.json({status:'sucesso',draft:publicDraft(await resolveManaged(a,d.approvalId,decision))});
}));

