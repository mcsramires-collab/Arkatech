import { randomBytes, randomUUID, createHash } from 'crypto';
import { dbStore as db } from './dbStore';
import { allowed, telegramEnvironment } from './channelAccess';
import { sameCnpj } from '../utils/cnpj';
import type { Tenant, TenantUser, RbacProfile, Policy, Averbacao } from '../types';

export class PortfolioError extends Error {
  constructor(public status:number, message:string){super(message)}
}
export const deny=()=>{throw new PortfolioError(403,'Operação indisponível para este perfil ou carteira.')};
export const bad=(msg:string)=>{throw new PortfolioError(400,msg)};
export interface PortfolioActor {user:TenantUser; tenant:Tenant; profile:RbacProfile; role:'SEGURADORA'|'CORRETORA'; owner:string}
export function actorFor(userId:string,tenantId:string):PortfolioActor {
  const user=db.tenantUsers.find(u=>u.id===userId&&u.tenant_id===tenantId&&u.status==='ATIVO');
  const t=db.tenants.find(t=>t.id===tenantId&&t.status==='ATIVO');
  if(!user||!t||!(t.role==='SEGURADORA'||t.role==='CORRETORA'))throw new PortfolioError(403,'Conta de gestão indisponível.');
  const owners=(t.role==='SEGURADORA'?db.insurers:db.brokers).filter(o=>o.tenant_id===t.id);
  const owner=owners.length===1?owners[0]:undefined;
  const profile=db.rbacProfiles.find(p=>p.id===user.rbac_profile_id&&p.owner_type===t.role&&p.owner_id===owner?.id);
  if(!owner||!profile)throw new PortfolioError(403,'Perfil de acesso indisponível.');
  return {user,tenant:t,profile,role:t.role,owner:owner.id};
}
export function has(a:PortfolioActor,key:keyof RbacProfile['permissions'],edit=false){
  const v=a.profile.permissions[key];return edit?v==='editar':v==='ver'||v==='editar';
}
export function requireAccess(a:PortfolioActor,key:keyof RbacProfile['permissions'],edit=false){if(!has(a,key,edit))deny()}
// Account administrators are explicitly marked by backoffice onboarding/internal ADM.
// Grant this authority only for the company's Telegram links, not for other RBAC modules.
export function canManageTelegramLinks(a:PortfolioActor){
  return a.user.is_admin_da_conta===true||has(a,'usuarios',true);
}
export function telegramLinkAdminCount(a:PortfolioActor){
  return db.tenantUsers.filter(u=>u.tenant_id===a.tenant.id&&u.status==='ATIVO').filter(u=>{
    try{return canManageTelegramLinks(actorFor(u.id,a.tenant.id))}catch{return false}
  }).length;
}

export function botEnabled(a:PortfolioActor){
  return a.tenant.ambiente===telegramEnvironment()&&allowed(a.tenant.id,'TELEGRAM')&&
    (a.tenant.ambiente==='teste'||process.env.TELEGRAM_BACKOFFICE_PRODUCTION==='true');
}
export function belongs(a:PortfolioActor,p:Policy){
  const t=db.tenants.find(t=>t.id===p.tenant_id);
  return !!t&&t.ambiente===a.tenant.ambiente&&t.role==='TRANSPORTADOR'&&
    (a.role==='SEGURADORA'?p.insurer_id===a.owner:[p.broker_id,p.co_broker_id,p.assessoria_id].includes(a.owner));
}
export function policies(a:PortfolioActor){return db.policies.filter(p=>belongs(a,p))}
export function clients(a:PortfolioActor){
  if(!has(a,'clientes')&&!has(a,'relatorios'))deny();
  const ids=new Set(policies(a).map(p=>p.tenant_id));
  return db.tenants.filter(t=>ids.has(t.id)).map(t=>({id:t.id,cnpj:t.cnpj,name:t.razao_social}));
}
export function clientById(a:PortfolioActor,id:string){
  const t=clients(a).find(t=>t.id===id);if(!t)throw new PortfolioError(403,'Segurado fora da carteira.');return t;
}
export function portfolioInsurers(a:PortfolioActor){
  const ids=new Set(a.role==='SEGURADORA'?[a.owner]:[
    ...policies(a).map(p=>p.insurer_id),...db.delegationPermissions.filter(d=>d.broker_id===a.owner).map(d=>d.insurer_id),
    ...db.delegationExceptions.filter(d=>d.broker_id===a.owner).map(d=>d.insurer_id)]);
  return db.insurers.filter(i=>ids.has(i.id)&&db.tenants.some(t=>t.id===i.tenant_id&&t.role==='SEGURADORA'&&t.status==='ATIVO'&&t.ambiente===a.tenant.ambiente)).map(i=>({id:i.id,name:i.nome_fantasia||i.razao_social||i.nome}));
}
export function portfolioBrokers(a:PortfolioActor,insurerId:string){
  const ids=new Set(a.role==='CORRETORA'?[a.owner]:[
    ...policies(a).filter(p=>p.insurer_id===insurerId).flatMap(p=>[p.broker_id,p.co_broker_id,p.assessoria_id]),
    ...db.delegationPermissions.filter(d=>d.insurer_id===insurerId).map(d=>d.broker_id),...db.delegationExceptions.filter(d=>d.insurer_id===insurerId).map(d=>d.broker_id)]);
  return db.brokers.filter(b=>ids.has(b.id)&&db.tenants.some(t=>t.id===b.tenant_id&&t.role==='CORRETORA'&&t.status==='ATIVO'&&t.ambiente===a.tenant.ambiente)).map(b=>({id:b.id,name:b.nome_fantasia||b.razao_social||b.nome,partner:b.partner_type||'CORRETORA'}));
}
export interface PortfolioLink {id:string;userId:string;tenantId:string;env:Tenant['ambiente'];status:'CODE'|'PENDENTE'|'ATIVO'|'REVOGADO'|'RECUSADO';codeHash?:string;expires?:number;chat?:number;phone?:string;created:string;updated:string;by?:string;notify?:boolean;replaces?:string}
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export function pairingCode(value:string){
  // Copy/paste from Telegram or portal may contain non-printing formatting characters.
  const code=value.trim().replace(/[\u200B-\u200D\uFEFF]/g,'').toLowerCase();
  return /^[a-f0-9]{24}$/.test(code)?code:undefined;
}
export function pairingStart(value:string){
  const m=/^\/start(?:@[a-z0-9_]+)?\s+pair_([a-f0-9]{24})$/i.exec(value.trim());
  return m?pairingCode(m[1]):undefined;
}
export function pairingUrl(code:string){
  const username=(process.env.TELEGRAM_BOT_USERNAME||(telegramEnvironment()==='teste'?'ArckatechHomologBot':'')).replace(/^@/,'').trim();
  return /^[A-Za-z0-9_]{5,32}$/.test(username)&&pairingCode(code)?'https://t.me/'+username+'?start=pair_'+code:undefined;
}
const activeStatus=(s:PortfolioLink)=>['CODE','PENDENTE','ATIVO'].includes(s.status);
const linkScope=(l:PortfolioLink,a:PortfolioActor)=>l.tenantId===a.tenant.id&&l.env===a.tenant.ambiente;
const terminal=(status:PortfolioLink['status'])=>status==='REVOGADO'||status==='RECUSADO';
const validPhone=(p:unknown)=>typeof p==='string'&&/^55[1-9]\d\d{8,9}$/.test(p);
const validChat=(id:unknown)=>typeof id==='number'&&Number.isSafeInteger(id)&&id>0;
export function issueLinkCode(a:PortfolioActor,relinkId?:unknown){
  if(!botEnabled(a))throw new PortfolioError(403,'Canal Telegram indisponível para esta empresa ou ambiente.');
  let previous:PortfolioLink|undefined;
  if(relinkId!==undefined){
    if(typeof relinkId!=='string')bad('Vínculo anterior inválido.');
    previous=db.portfolioLinks.find(l=>l.id===relinkId&&linkScope(l,a)&&l.userId===a.user.id);
    if(!previous)throw new PortfolioError(404,'Vínculo anterior não encontrado.');
    if(!terminal(previous.status))throw new PortfolioError(409,'Apenas vínculos revogados ou recusados podem ser vinculados novamente.');
  }
  if(db.portfolioLinks.some(l=>linkScope(l,a)&&l.userId===a.user.id&&['PENDENTE','ATIVO'].includes(l.status)))throw new PortfolioError(409,'Já existe vínculo pendente ou autorizado. Revogue-o antes de emitir outro código.');
  // Only replace this user's unused codes in this exact company and environment. Keep decisions/audit history.
  const current=db.portfolioLinks.filter(l=>!(linkScope(l,a)&&l.userId===a.user.id&&l.status==='CODE'));
  if(current.length>=10000)throw new PortfolioError(429,'Limite de vínculos atingido.');
  const code=randomBytes(12).toString('hex'),now=new Date().toISOString();
  const link:PortfolioLink={id:randomUUID(),userId:a.user.id,tenantId:a.tenant.id,env:a.tenant.ambiente,status:'CODE',codeHash:digest(code),expires:Date.now()+10*60000,created:now,updated:now,...(previous?{replaces:previous.id}:{})};
  db.portfolioLinks=[...current,link];db.persist();return {code,link};
}
export function issueCode(a:PortfolioActor){return issueLinkCode(a).code}
export function consumeCode(code:string,cnpj:string|undefined,chat:number,phone:string){
  const normalized=pairingCode(code);
  if(!normalized||!validPhone(phone)||!validChat(chat))bad('Código inválido. Gere um novo no portal e abra o link.');
  const l=db.portfolioLinks.find(x=>x.status==='CODE'&&x.codeHash===digest(normalized!)&&Number(x.expires)>Date.now()&&x.env===telegramEnvironment());
  if(!l)throw new PortfolioError(400,'Código expirado, utilizado ou substituído. Gere um novo código no portal.');
  const a=actorFor(l.userId,l.tenantId);
  if(!botEnabled(a)||l.env!==a.tenant.ambiente)deny();
  if(cnpj!==undefined&&!sameCnpj(a.tenant.cnpj,cnpj))bad('O código não corresponde ao CNPJ informado. Use o link do portal ou solicite outro vínculo.');
  if(db.portfolioLinks.some(x=>x.id!==l.id&&linkScope(x,a)&&['PENDENTE','ATIVO'].includes(x.status)&&(x.chat===chat||x.phone===phone||x.userId===l.userId)))throw new PortfolioError(409,'Já existe vínculo deste contato ou usuário nesta empresa. Revogue o vínculo anterior pelo portal.');
  l.status='PENDENTE';l.chat=chat;l.phone=phone;l.updated=new Date().toISOString();delete l.codeHash;delete l.expires;db.persist();return l;
}
export function decideLink(a:PortfolioActor,id:string,action:'approve'|'reject'|'revoke'){
  const l=db.portfolioLinks.find(l=>l.id===id&&linkScope(l,a));
  if(!l)throw new PortfolioError(404,'Vínculo não encontrado nesta empresa.');
  if((action!=='revoke'||l.userId!==a.user.id)&&!canManageTelegramLinks(a))throw new PortfolioError(403,'Apenas o administrador da conta, um perfil com edição de usuários pode gerenciar estes vínculos.');
  return applyLinkDecision(a,l,action,a.user.id);
}
// Common validation and persistence for portal and laboratory; never fake the target's RBAC.
function applyLinkDecision(a:PortfolioActor,l:PortfolioLink,action:'approve'|'reject'|'revoke',operatorId:string){
  if(action==='approve'){
    if(!botEnabled(a))throw new PortfolioError(403,'Canal Telegram indisponível para esta empresa ou ambiente.');
    if(l.status!=='PENDENTE'&&l.status!=='ATIVO')throw new PortfolioError(409,'O pedido não está mais pendente. Atualize a lista.');
    if(!validChat(l.chat)||!validPhone(l.phone))throw new PortfolioError(409,'Contato não confirmado no Telegram. Gere um novo vínculo.');
    let target:PortfolioActor;
    try{target=actorFor(l.userId,l.tenantId)}catch{throw new PortfolioError(409,'Usuário solicitado inativo ou sem perfil válido. Revise seu cadastro.');}
    if(!botEnabled(target)||target.tenant.ambiente!==l.env)throw new PortfolioError(409,'O vínculo solicitado não pertence ao ambiente ativo.');
    if(db.portfolioLinks.some(x=>x.id!==l.id&&linkScope(x,a)&&x.status==='ATIVO'&&(x.userId===l.userId||x.phone===l.phone||x.chat===l.chat)))throw new PortfolioError(409,'Já existe outro vínculo autorizado para este usuário ou contato. Revogue-o antes de aprovar.');
    if(l.status==='ATIVO')return l.status; // a confirmed retry does not send another notification
    l.status='ATIVO';
  }else if(action==='reject'&&l.status==='PENDENTE')l.status='RECUSADO';
  else if(action==='revoke'&&activeStatus(l))l.status='REVOGADO';
  else throw new PortfolioError(409,'Situação do vínculo alterada. Atualize a lista.');
  delete l.codeHash;delete l.expires;l.by=operatorId;l.updated=new Date().toISOString();l.notify=!!l.chat;db.persist();return l.status;
}

function assertLabAdm(operatorId:string){
  if(telegramEnvironment()!=='teste'||!db.internalUsers.some(u=>u.id===operatorId&&u.role==='ADM'&&u.status==='ATIVO'))throw new PortfolioError(403,'Acesso reservado ao ADM interno em homologação.');
}
function labTarget(l:PortfolioLink){
  if(l.env!=='teste'||l.status!=='PENDENTE'||!validChat(l.chat)||!validPhone(l.phone))throw new PortfolioError(409,'Pedido não está pendente ou contato não confirmado. Atualize a lista.');
  const tenant=db.tenants.find(t=>t.id===l.tenantId&&t.ambiente==='teste'&&(t.role==='CORRETORA'||t.role==='SEGURADORA'));
  if(!tenant)throw new PortfolioError(409,'Empresa de gestão não localizada em homologação.');
  let target:PortfolioActor;try{target=actorFor(l.userId,tenant.id)}catch{throw new PortfolioError(409,'Usuário inativo ou sem perfil válido. Revise o cadastro antes de aprovar.');}
  if(!botEnabled(target))throw new PortfolioError(409,'Canal Telegram bloqueado ou indisponível para esta empresa.');
  return target;
}
export function listLabPortfolioLinks(operatorId:string){
  assertLabAdm(operatorId);
  return db.portfolioLinks.filter(l=>l.env==='teste'&&l.status==='PENDENTE').flatMap(l=>{
    const company=db.tenants.find(t=>t.id===l.tenantId&&t.ambiente==='teste'&&(t.role==='CORRETORA'||t.role==='SEGURADORA'));
    if(!company)return [];
    const user=db.tenantUsers.find(u=>u.id===l.userId&&u.tenant_id===company.id);
    let enabled=false,blockReason='',adminCount:number|undefined;
    try{const target=labTarget(l);enabled=true;adminCount=telegramLinkAdminCount(target);}catch(e){blockReason=e instanceof PortfolioError?e.message:'Cadastro indisponível.';}
    return [{id:l.id,tenant:company.id,name:user?.nome||'Usuário indisponível',email:user?.email,phone:l.phone||'',company:company.razao_social,cnpj:company.cnpj,updated:l.updated,role:company.role,kind:'management' as const,enabled,adminCount,blockReason}];
  });
}
export function decideLabPortfolioLink(operatorId:string,scope:{id:unknown;tenant:unknown;cnpj:unknown},action:'approve'|'reject'){
  assertLabAdm(operatorId);
  const l=db.portfolioLinks.find(l=>l.id===scope.id&&l.tenantId===scope.tenant&&l.env==='teste'&&l.status==='PENDENTE');
  const company=l&&db.tenants.find(t=>t.id===l.tenantId&&t.cnpj===scope.cnpj&&t.ambiente==='teste'&&(t.role==='CORRETORA'||t.role==='SEGURADORA'));
  if(!l||!company)throw new PortfolioError(409,'Pedido alterado, empresa incorreta ou fora de homologação. Atualize a lista.');
  // Reject can still close a stale/blocked request, without granting any access.
  if(action==='reject'){
    l.status='RECUSADO';delete l.codeHash;delete l.expires;l.by=operatorId;l.updated=new Date().toISOString();l.notify=validChat(l.chat);db.persist();return {link_status:l.status};
  }
  const target=labTarget(l);
  return {link_status:applyLinkDecision(target,l,'approve',operatorId)};
}
export function linksForChat(chat:number){
  return db.portfolioLinks.filter(l=>l.chat===chat&&l.env===telegramEnvironment()&&l.status==='ATIVO').flatMap(l=>{
    try{const a=actorFor(l.userId,l.tenantId);return botEnabled(a)?[{link:l,actor:a}]:[]}catch{return []}
  });
}
export function actorForLink(chat:number,id:string){
  const entry=linksForChat(chat).find(x=>x.link.id===id);if(!entry)throw new PortfolioError(403,'Vínculo revogado ou indisponível.');return entry.actor;
}

const dayFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
export function localDay(date:Date|string){
  const d=new Date(date);if(!Number.isFinite(d.getTime()))return '';
  const p=Object.fromEntries(dayFmt.formatToParts(d).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;
}
export function shift(day:string,n:number){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
export function validDay(day:string){return /^20\d\d-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day}
export interface ReportFilter {client?:string;from:string;to:string;status?:string}
export const statuses=['SUCESSO','ERRO','PENDENTE_APROVACAO','PENDENTE_ENVIO','CANCELADO','CANCELADO_NAO_AVERBADO'];
export function reportRows(a:PortfolioActor,filter:ReportFilter){
  requireAccess(a,'relatorios');
  if(!validDay(filter.from)||!validDay(filter.to)||filter.from>filter.to||Date.parse(filter.to)-Date.parse(filter.from)>92*86400000||filter.to>localDay(new Date()))bad('Selecione um período válido de até 93 dias.');
  if(filter.status&&!statuses.includes(filter.status))bad('Status inválido.');
  if(filter.client)clientById(a,filter.client);
  const scoped=new Map(policies(a).filter(p=>!filter.client||p.tenant_id===filter.client).map(p=>[p.id,p]));
  return db.averbacoes.filter(x=>{
    const p=scoped.get(x.policy_id),day=localDay(x.timestamp);
    return p&&x.tenant_id===p.tenant_id&&x.ambiente===a.tenant.ambiente&&day>=filter.from&&day<=filter.to&&(!filter.status||filter.status===x.status);
  }).sort((x,y)=>y.timestamp.localeCompare(x.timestamp));
}
// Aggregation is scoped by the very same report authorization, dates and policy IDs.
export function portfolioTotals(rows:Averbacao[]){
  const unique=(list:Averbacao[])=>new Set(list.map(x=>x.tenant_id+':'+(x.chave_documento||x.id))).size;
  const success=rows.filter(x=>x.status==='SUCESSO'),cancelled=rows.filter(x=>x.status==='CANCELADO'||x.status==='CANCELADO_NAO_AVERBADO'),refused=rows.filter(x=>x.status==='ERRO'),pending=rows.filter(x=>x.status==='PENDENTE_APROVACAO'||x.status==='PENDENTE_ENVIO');
  return {documents:unique(rows),success:unique(success),cancelled:unique(cancelled),refused:unique(refused),pending:unique(pending),records:rows.length,
    insuredValue:success.reduce((sum,x)=>sum+(Number.isFinite(x.valor_considerado_averbacao)?x.valor_considerado_averbacao:0),0)};
}
const safeCell=(v:unknown)=>{
  let s=String(v??'');
  if(/^[\s\uFEFF]*[=+\-@\t\r]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
};
const money=(v:number|undefined)=>Number.isFinite(v)?Number(v).toFixed(2).replace('.',','):'';
export function csvReport(a:PortfolioActor,filter:ReportFilter){
  const rows=reportRows(a,filter);
  if(rows.length>10000)bad('Mais de 10.000 registros. Reduza o período ou selecione um cliente.');
  const policyMap=new Map(policies(a).map(p=>[p.id,p]));
  const clientMap=new Map(clients(a).map(t=>[t.id,t]));
  const csv=[['Ambiente','CNPJ segurado','Segurado','Seguradora','Ramo','Apólice','Documento','Tipo','Protocolo','Averbação','Situação','Data/hora ISO','Valor carga (BRL)','Valor considerado (BRL)','Código','Cancelado em ISO'],
    ...rows.map(x=>{
      const p=policyMap.get(x.policy_id)!;const t=clientMap.get(x.tenant_id)!;
      return [x.ambiente,t.cnpj,t.name,db.insurers.find(i=>i.id===p.insurer_id)?.nome||'',p.ramo,p.numero_apolice,x.numero_documento,x.tipo_documento,x.protocolo_interno_averbacao,x.numero_averbacao,x.status,x.timestamp,money(x.valor_carga),money(x.valor_considerado_averbacao),x.codigo_resposta,x.cancelado_em];
    })].map(r=>r.map(safeCell).join(';')).join('\r\n');
  return {filename:'averbacoes-'+a.tenant.ambiente+'-'+filter.from+'-'+filter.to+'.csv',csv:'\uFEFF'+csv,rows:rows.length,summary:portfolioTotals(rows)};
}

export const metrics=['RECUSAS','VALOR_AVERBADO','DOCUMENTOS','CANCELAMENTOS','PENDENCIAS'] as const;
export type Metric=typeof metrics[number];
export type Cadence='DIARIO'|'SEMANAL'|'MENSAL'|'IMEDIATO';
export interface PortfolioFavorite {id:string;userId:string;tenantId:string;clientId:string;env:Tenant['ambiente'];metrics:Metric[];cadence:Cadence;created:string;updated:string;lastPeriod?:string;seenRefusals?:string[];attemptAt?:number}
export function favorites(a:PortfolioActor){
  requireAccess(a,'relatorios');
  const ids=new Set(clients(a).map(t=>t.id));return db.portfolioFavorites.filter(f=>f.userId===a.user.id&&f.tenantId===a.tenant.id&&f.env===a.tenant.ambiente&&ids.has(f.clientId));
}
export function saveFavorite(a:PortfolioActor,clientId:string,selected:Metric[],cadence:Cadence){
  requireAccess(a,'relatorios');clientById(a,clientId);
  if(!Array.isArray(selected)||!selected.length||selected.some(m=>!metrics.includes(m))||!['DIARIO','SEMANAL','MENSAL','IMEDIATO'].includes(cadence)||(cadence==='IMEDIATO'&&(selected.length!==1||selected[0]!=='RECUSAS')))bad('Selecione indicadores válidos; imediato disponível apenas para recusas.');
  const old=favorites(a).find(f=>f.clientId===clientId&&f.cadence===cadence);const now=new Date().toISOString();
  if(!old&&favorites(a).length>=50)bad('Limite de 50 regras de monitoramento por usuário.');
  const f:PortfolioFavorite={id:old?.id||randomUUID(),userId:a.user.id,tenantId:a.tenant.id,clientId,env:a.tenant.ambiente,metrics:[...new Set(selected)],cadence,created:now,updated:now};
  if(old)db.portfolioFavorites=db.portfolioFavorites.filter(x=>x.id!==old.id);
  db.portfolioFavorites.push(f);db.persist();return f;
}
export function removeFavorite(a:PortfolioActor,id:string){
  requireAccess(a,'relatorios');
  const f=db.portfolioFavorites.find(x=>x.id===id&&x.userId===a.user.id&&x.tenantId===a.tenant.id);if(!f)deny();
  db.portfolioFavorites=db.portfolioFavorites.filter(x=>x.id!==id);db.persist();
}
export function periodFor(cadence:Cadence,now:Date){
  const day=localDay(now);
  if(cadence==='DIARIO')return {from:shift(day,-1),to:shift(day,-1)};
  if(cadence==='SEMANAL'){
    const dow=(new Date(day+'T12:00:00Z').getUTCDay()+6)%7;const mon=shift(day,-dow);
    return {from:shift(mon,-7),to:shift(mon,-1)};
  }
  const first=day.slice(0,7)+'-01',end=shift(first,-1);
  return {from:end.slice(0,7)+'-01',to:end};
}
export function monitorSummary(a:PortfolioActor,clientId:string,from:string,to:string){
  const rows=reportRows(a,{client:clientId,from,to});
  const scoped=new Set(policies(a).filter(p=>p.tenant_id===clientId).map(p=>p.id));
  const inPeriod=(s?:string)=>!!s&&localDay(s)>=from&&localDay(s)<=to;
  const cancelled=db.averbacoes.filter(x=>x.tenant_id===clientId&&scoped.has(x.policy_id)&&x.ambiente===a.tenant.ambiente&&x.status==='CANCELADO'&&inPeriod(x.cancelado_em)).length;
  // FiscalDocument does not have environment itself; require matched tenant and attempted policy to avoid exposing another insurer.
  const docs=db.fiscalDocuments.filter(d=>d.tenant_id===clientId&&inPeriod(d.received_at)&&(d.policy_ids_attempted||[]).some(id=>scoped.has(id))).length;
  return {RECUSAS:rows.filter(x=>x.status==='ERRO').length,VALOR_AVERBADO:rows.filter(x=>x.status==='SUCESSO').reduce((s,x)=>s+(Number.isFinite(x.valor_considerado_averbacao)?x.valor_considerado_averbacao:0),0),DOCUMENTOS:docs,CANCELAMENTOS:cancelled,PENDENCIAS:rows.filter(x=>x.status==='PENDENTE_APROVACAO'||x.status==='PENDENTE_ENVIO').length};
}
export function metricText(metric:Metric,value:number){
  const labels:Record<Metric,string>={RECUSAS:'Registros recusados',VALOR_AVERBADO:'Valor considerado (sucesso)',DOCUMENTOS:'Documentos recebidos com tentativa na carteira',CANCELAMENTOS:'Averbações canceladas no período',PENDENCIAS:'Registros pendentes'};
  return labels[metric]+': '+(metric==='VALOR_AVERBADO'?value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):String(value));
}
export async function deliverPortfolioNotifications(send:(chat:number,text:string)=>Promise<void>,now=new Date()){
  for(const link of db.portfolioLinks.filter(l=>l.notify&&l.chat&&l.env===telegramEnvironment()).slice(0,10)){
    try{const name=db.tenants.find(t=>t.id===link.tenantId&&t.ambiente===link.env)?.razao_social||'Empresa';const state=link.status==='ATIVO'?'✅ Acesso autorizado. Use /gestao para acessar sua carteira.':link.status==='REVOGADO'?'⚠️ Acesso revogado. Gere um novo vínculo no portal se precisar.':'❌ Solicitação recusada. Consulte o administrador da empresa.';await send(link.chat!,'📬 '+name+'\n'+state);link.notify=false;db.persist()}catch{/* retry */}
  }
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}).format(now));
  let deliveries=0;
  const groups=new Map<string,{chat:number;cadence:Cadence;from:string;to:string;company:string;env:string;items:{favorite:PortfolioFavorite;text:string}[]}>();
  for(const f of db.portfolioFavorites.filter(f=>f.env===telegramEnvironment()).sort((x,y)=>(x.attemptAt||0)-(y.attemptAt||0))){
    if(now.getTime()-(f.attemptAt||0)<60000)continue;
    const l=db.portfolioLinks.find(x=>x.userId===f.userId&&x.tenantId===f.tenantId&&x.status==='ATIVO'&&x.chat&&x.env===f.env);
    if(!l)continue;
    try{
      const a=actorForLink(l.chat!,l.id);requireAccess(a,'relatorios');const c=clientById(a,f.clientId);
      if(f.cadence==='IMEDIATO'){
        if(deliveries>=5)continue;
        const scoped=new Set(policies(a).filter(p=>p.tenant_id===f.clientId).map(p=>p.id));
        const minimum=Math.max(Date.parse(f.created),now.getTime()-7*86400000);
        const recent=db.averbacoes.filter(r=>r.tenant_id===f.clientId&&r.ambiente===a.tenant.ambiente&&scoped.has(r.policy_id)&&r.status==='ERRO'&&Date.parse(r.decidido_em||r.timestamp)>=minimum&&!(f.seenRefusals||[]).includes(r.id)).slice(0,10);
        if(!recent.length)continue;
        f.attemptAt=now.getTime();deliveries++;db.persist();
        await send(l.chat!,'⚠️ Recusas identificadas • '+a.tenant.razao_social+'\nEmpresa: '+c.name+'\n'+recent.map(r=>(r.numero_documento||'—')+' • '+r.codigo_resposta+' • '+r.protocolo_interno_averbacao).join('\n'));
        f.seenRefusals=[...new Set([...(f.seenRefusals||[]),...recent.map(r=>r.id)])].slice(-10000);db.persist();continue;
      }
      if(hour<8)continue;
      const period=periodFor(f.cadence,now);
      if(f.lastPeriod===period.to||localDay(f.created)>period.to)continue;
      const groupKey=[l.chat,a.tenant.id,a.user.id,f.cadence,period.to].join(':');
      const group=groups.get(groupKey)||{chat:l.chat!,cadence:f.cadence,from:period.from,to:period.to,company:a.tenant.razao_social,env:a.tenant.ambiente,items:[]};
      if(group.items.length>=20)continue; // remainder is included in the next polling iteration
      group.items.push({favorite:f,text:''});groups.set(groupKey,group);
    }catch{/* escopo revogado ou falha de entrega */}
  }
  for(const g of [...groups.values()].slice(0,5)){
    // Não use o conteúdo calculado antes de revalidar o vínculo: outra entrega pode ter aguardado a rede.
    const items=g.items.flatMap(({favorite:f})=>{
      try{
        if(!db.portfolioFavorites.some(x=>x.id===f.id&&x.updated===f.updated))return [];
        const link=db.portfolioLinks.find(l=>l.userId===f.userId&&l.tenantId===f.tenantId&&l.chat===g.chat&&l.status==='ATIVO'&&l.env===f.env);
        if(!link)return [];const a=actorForLink(g.chat,link.id);requireAccess(a,'relatorios');const c=clientById(a,f.clientId);const totals=monitorSummary(a,f.clientId,g.from,g.to);
        return [{favorite:f,text:'Empresa: '+c.name+'\n'+f.metrics.map(m=>metricText(m,totals[m])).join('\n')}];
      }catch{return []}
    });
    if(!items.length)continue;
    for(const {favorite:f} of items)f.attemptAt=now.getTime();db.persist();
    try{
      await send(g.chat,'📊 Monitoramento '+g.cadence+' • '+g.from+' a '+g.to+'\nCarteira: '+g.company+' • '+g.env+'\n\n'+items.map(x=>x.text).join('\n\n'));
      for(const {favorite:f} of items)f.lastPeriod=g.to;db.persist();
    }catch{/* retry */}
  }
}

