import { randomBytes } from 'crypto';
import { dbStore as db } from './dbStore';
import { sameCnpj } from '../utils/cnpj';
import { normalizePhone } from './whatsappMessageService';
import { formatCnpj, type ActionRow } from './telegramPresentation';
import { actorForLink, linksForChat, consumeCode, has, requireAccess, policies, clients, clientById, portfolioInsurers, portfolioBrokers, reportRows, csvReport, localDay, shift, metrics, favorites, saveFavorite, removeFavorite, PortfolioError, type Metric, type Cadence, type PortfolioActor } from './portfolioAccess';
import { beginDraft, draftFor, editableFields, fieldLabels, analyzeDraft, updateDraft, missingFields, submitDraft, resolveManaged, cancelDraft, listDrafts, type PortfolioDraft } from './portfolioIntake';
import type { Policy } from '../types';

interface Session {expires:number;step:string;phone?:string;cnpj?:string;attempts:number;link?:string;client?:string;insurer?:string;policy?:string;draft?:string;field?:string;selected?:Metric[];actions?:string[];nonce?:string;editAction?:'EDITAR_CLIENTE'}
const sessions=new Map<number,Session>();
export interface PortfolioReply {text:string;rows?:ActionRow[];contact?:boolean;file?:{filename:string;csv:string}}
const reply=(text:string,rows:ActionRow[]=[]):PortfolioReply=>({text,rows});
const home:ActionRow[]=[[['🏠 Gestão','home'],['🚚 Transportador','transport']]];
const back:ActionRow[]=[[['↩ Menu de gestão','menu']]];
function session(chat:number){const s=sessions.get(chat);if(s&&s.expires>Date.now())return s;sessions.delete(chat)}
export function portfolioMode(chat:number){return !!session(chat)}
export function leavePortfolio(chat:number){sessions.delete(chat)}
export function portfolioCallback(chat:number,data:string){
  const s=session(chat),m=/^bo:([a-f0-9]{16}):(\d{1,3})$/.exec(data);
  if(!s||!m||s.nonce!==m[1])return undefined;
  const action=s.actions?.[Number(m[2])];delete s.nonce;delete s.actions;return action;
}
export function portfolioMarkup(chat:number,r:PortfolioReply){
  if(r.contact)return {keyboard:[[{text:'Compartilhar meu número',request_contact:true}]],resize_keyboard:true,one_time_keyboard:true};
  const s=session(chat);if(!s||!r.rows?.length)return {remove_keyboard:true};
  s.nonce=randomBytes(8).toString('hex');s.actions=[];
  return {inline_keyboard:r.rows.map(row=>row.map(([text,action])=>({text:text.slice(0,64),callback_data:'bo:'+s.nonce+':'+(s.actions!.push(action)-1),...(action==='submit'||action==='approve'?{style:'success'}:action==='reject'||action==='cancel'?{style:'danger'}:{})})))};
}
function homeScreen(chat:number,s:Session){
  s.step='home';delete s.draft;delete s.client;delete s.policy;
  const links=linksForChat(chat);const rows:ActionRow[]=links.slice(0,15).map(l=>[[l.actor.tenant.razao_social+' • '+l.actor.role,'link:'+l.link.id]]);
  return reply('🏢 Gestão de carteira\nSelecione uma empresa autorizada ou solicite vínculo. Para ativar, gere um código em Configurações → Telegram no portal.\nO acesso só é liberado após aprovação.',[...rows,[['➕ Vincular empresa','pair'],['🚚 Transportador','transport']]]);
}
function menu(a:PortfolioActor,s:Session){
  s.step='menu';delete s.draft;delete s.client;delete s.policy;
  const rows:ActionRow[]=[];
  if(has(a,'clientes')||has(a,'relatorios'))rows.push([['🏢 Consultar segurados','clients']]);
  if(has(a,'relatorios'))rows.push([['📊 Relatório CSV','report:all'],['🔎 Consultar averbação','query']],[['⭐ Monitoramento','favorites']]);
  if(has(a,'clientes',true)&&has(a,'apolices',true))rows.push([['📄 Novo cadastro / PDF','new']]);
  if(has(a,'clientes')||has(a,'apolices')||has(a,'coberturas'))rows.push([['📬 Solicitações e rascunhos','requests']]);
  return reply('📋 Gestão • '+a.tenant.razao_social+'\nCNPJ: '+formatCnpj(a.tenant.cnpj)+'\nAmbiente: '+a.tenant.ambiente+'\nPerfil: '+a.profile.nome_perfil,[...rows,[['↔ Trocar empresa','home'],['🚚 Transportador','transport']]]);
}
const cash=(n?:number)=>Number.isFinite(n)?Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
function clientScreen(a:PortfolioActor,s:Session,id:string){
  const c=clientById(a,id);s.client=id;s.step='client';
  const rows:ActionRow[]=[];
  if(has(a,'relatorios'))rows.push([['📊 Relatório CSV','report:client'],['⭐ Monitorar cliente','favorite:new']],[['🔎 Averbações recentes','query:client']]);
  if(has(a,'clientes',true))rows.push([['Editar cadastro','edit:client']]);
  if(has(a,'apolices')||has(a,'coberturas')){
    for(const p of policies(a).filter(p=>p.tenant_id===id).slice(0,15))rows.push([[p.ramo+' • '+p.numero_apolice,'policy:'+p.id]]);
  }
  return reply('🏢 Segurado\nEmpresa: '+c.name+'\nCNPJ: '+formatCnpj(c.cnpj)+'\nApólices autorizadas: '+policies(a).filter(p=>p.tenant_id===id).length,[...rows,...back]);
}
function policyScreen(a:PortfolioActor,s:Session,id:string){
  const p=policies(a).find(p=>p.id===id);if(!p||(!has(a,'apolices')&&!has(a,'coberturas')))throw new PortfolioError(403,'Apólice indisponível.');
  s.policy=id;s.client=p.tenant_id;s.step='policy';
  const rows:ActionRow[]=[];
  if(has(a,'apolices',true))rows.push([['Editar apólice','edit:policy']]);
  if(has(a,'coberturas',true))rows.push([['Coberturas','coverages']]);
  return reply('📋 Apólice\nRamo: '+p.ramo+'\nApólice: '+p.numero_apolice+'\nSituação: '+p.status+'\nVigência: '+p.vigencia_inicio.slice(0,10)+' a '+p.vigencia_fim.slice(0,10)+'\nLMI: '+cash(p.lmi),[...rows,[['↩ Segurado','client:'+p.tenant_id]],...back]);
}
function draftScreen(a:PortfolioActor,s:Session,d:PortfolioDraft){
  s.draft=d.id;s.step='draft';const own=d.userId===a.user.id&&d.tenantId===a.tenant.id;
  const editing=own&&d.status==='RASCUNHO'||a.role==='SEGURADORA'&&d.status==='PENDENTE'&&has(a,'delegacao_corretora',true);
  const fields=editableFields(d);
  const text=['📄 '+d.action.replaceAll('_',' ')+' • '+d.status,'Ambiente: '+d.env,
    'Seguradora: '+(db.insurers.find(i=>i.id===d.insurerId)?.nome||'—'),
    'Corretora líder: '+(db.brokers.find(b=>b.id===d.leaderId)?.nome||'A confirmar'),
    ...fields.map(k=>(fieldLabels[k]||k)+': '+(d.fields[k]||'—')),
    d.document?'Documento: '+d.document.filename:'',...(d.suggestions||[]).map(v=>'⚠️ '+v),
    ...(d.status==='RASCUNHO'&&d.action==='CRIAR_CLIENTE'?['Anexe um PDF de até 5 MiB ou preencha os campos pelos botões.']:[]),
    ...(missingFields(d).length&&editing?['Campos pendentes: '+missingFields(d).join(', ')]:[]),
    d.result?.invite?'Convite: '+d.result.invite:''].filter(Boolean).join('\n');
  const rows:ActionRow[]=[];
  if(editing){
    for(let i=0;i<fields.length;i+=2)rows.push(fields.slice(i,i+2).map(k=>[fieldLabels[k]||k,'field:'+k]));
    if(a.role==='SEGURADORA'&&d.action==='CRIAR_CLIENTE')rows.push([['Selecionar corretora líder','leader']]);
    if(d.status==='RASCUNHO')rows.push([['✅ Confirmar solicitação','submit'],['Cancelar rascunho','cancel']]);
    else rows.push([['✅ Efetivar aprovação','approve'],['❌ Recusar','reject']]);
  }
  return reply(text,[...rows,...back]);
}
function reportScreen(s:Session,client?:string){
  s.client=client;s.step='report';
  return reply('📊 Relatório de averbações CSV\nSelecione o período. Até 93 dias e 10.000 registros por arquivo.',[[['Hoje','period:today'],['Últimos 7 dias','period:week'],['Este mês','period:month']],[['Período personalizado','period:custom']],...back]);
}
function favoriteScreen(a:PortfolioActor,s:Session){
  if(!s.client)throw new PortfolioError(400,'Selecione um segurado.');
  const c=clientById(a,s.client),selected=s.selected||[];s.step='favorite';
  const labels:Record<Metric,string>={RECUSAS:'Recusas',VALOR_AVERBADO:'Valor averbado',DOCUMENTOS:'Documentos recebidos',CANCELAMENTOS:'Cancelamentos',PENDENCIAS:'Pendências'};
  const rows:ActionRow[]=metrics.map(m=>[[(selected.includes(m)?'☑️ ':'◻️ ')+labels[m],'metric:'+m]]);
  if(selected.length)rows.push([['Diário','cadence:DIARIO'],['Semanal','cadence:SEMANAL'],['Mensal','cadence:MENSAL']]);
  if(selected.length===1&&selected[0]==='RECUSAS')rows.push([['Imediato (recusas)','cadence:IMEDIATO']]);
  return reply('⭐ '+c.name+'\nMarque os indicadores e escolha a frequência. Resumos às 08h de São Paulo, referentes ao período encerrado.',[...rows,...back]);
}
function showClients(a:PortfolioActor,s:Session,query=''){
  s.step='clients';const normalized=query.replace(/[^a-zA-Z0-9]/g,'').toLowerCase();
  const matches=clients(a).filter(c=>!query||c.name.toLowerCase().includes(query.toLowerCase())||c.cnpj.replace(/[^a-zA-Z0-9]/g,'').toLowerCase().includes(normalized));
  return reply('🔎 Segurados • '+matches.length+' encontrados\nDigite nome ou CNPJ para refinar. Mostrando até 10.',[...matches.slice(0,10).map(c=>[[c.name+' • '+formatCnpj(c.cnpj),'client:'+c.id]] as ActionRow),...back]);
}
export interface PortfolioInput {chat:number;text?:string;action?:string;phone?:string;pdf?:{filename:string;buffer:Buffer}}
export async function handlePortfolio(input:PortfolioInput):Promise<PortfolioReply>{
  const {chat}=input;let s=session(chat);
  try{
    if(!s||input.text==='/gestao'||input.action==='/gestao'){s={expires:Date.now()+15*60000,step:'home',attempts:0};sessions.set(chat,s);return homeScreen(chat,s)}
    delete s.nonce;delete s.actions;
    const action=input.action,text=(input.text||'').trim();
    if(action==='home'||text==='/menu')return homeScreen(chat,s);
    if(action==='pair'){s.step='phone';return {text:'🔐 Compartilhe seu próprio contato. Depois informe CNPJ e código gerado no portal.',contact:true}}
    if(s.step==='phone'){
      const phone=normalizePhone(input.phone||'');if(!/^55[1-9]\d\d{8,9}$/.test(phone))return {text:'Compartilhe seu contato brasileiro pelo botão.',contact:true};
      s.phone=phone;s.step='cnpj';return reply('Informe o CNPJ da empresa de gestão.');
    }
    if(s.step==='cnpj'&&!action){s.cnpj=text;s.step='code';return reply('Cole o código de vínculo de 24 caracteres gerado no portal (válido por 10 minutos). Não envie senha.')}
    if(s.step==='code'&&!action){
      if(++s.attempts>5){leavePortfolio(chat);throw new PortfolioError(429,'Limite de tentativas. Abra /gestao novamente.')}
      consumeCode(text,s.cnpj||'',chat,s.phone||'');return reply('⏳ Pedido registrado. Solicite aprovação do administrador no portal.',home);
    }
    if(action?.startsWith('link:')){s.link=action.slice(5);return menu(actorForLink(chat,s.link),s)}
    if(!s.link)return homeScreen(chat,s);
    const a=actorForLink(chat,s.link);
    if(action==='menu')return menu(a,s);
    if(action==='clients'||s.step==='clients'&&!action&&text)return showClients(a,s,text);
    if(action?.startsWith('client:'))return clientScreen(a,s,action.slice(7));
    if(action?.startsWith('policy:'))return policyScreen(a,s,action.slice(7));
    if(action==='report:all'||action==='report:client'){requireAccess(a,'relatorios');return reportScreen(s,action.endsWith('client')?s.client:undefined)}
    if(action==='period:custom'){s.step='custom';return reply('Digite início e fim: AAAA-MM-DD AAAA-MM-DD.',back)}
    if(action?.startsWith('period:')||s.step==='custom'&&!action){
      const now=localDay(new Date());let from=now,to=now;
      if(action==='period:week')from=shift(now,-6);
      if(action==='period:month')from=now.slice(0,7)+'-01';
      if(!action)[from,to]=text.split(/\s+/);
      const file=csvReport(a,{client:s.client,from,to});s.step='menu';
      return {...reply('📊 CSV preparado • '+file.rows+' registros • '+from+' a '+to+'\nArquivo de uso interno. Guarde com segurança.',[...back]),file};
    }
    if(action==='query'||action==='query:client'){
      requireAccess(a,'relatorios');s.step='query';if(action==='query')delete s.client;
      return reply('🔎 Digite o número do documento, averbação ou protocolo. Use “recentes” para os últimos documentos (até 93 dias).',back);
    }
    if(s.step==='query'&&!action){
      const now=localDay(new Date());const all=reportRows(a,{client:s.client,from:shift(now,-92),to:now});
      const found=text.toLowerCase()==='recentes'?all.slice(0,5):all.filter(r=>[r.numero_documento,r.numero_averbacao,r.protocolo_interno_averbacao].includes(text));
      return reply(found.length>5?found.length+' resultados. Refine pelo protocolo.':found.length?found.map(r=>'📄 '+(r.numero_documento||'—')+' • '+r.status+'\nProtocolo: '+r.protocolo_interno_averbacao+'\nAverbação: '+(r.numero_averbacao||'—')+'\nData/hora: '+r.timestamp+'\nCódigo: '+r.codigo_resposta).join('\n\n'):'Nenhum registro localizado.',back);
    }
    if(action==='favorites'){
      const items=favorites(a);return reply('⭐ Monitoramentos pessoais\n'+(items.length?items.map(f=>clientById(a,f.clientId).name+' • '+f.cadence+' • '+f.metrics.join(', ')).join('\n'):'Nenhuma regra cadastrada.'),[...items.slice(0,15).map(f=>[['Remover '+clientById(a,f.clientId).name+' • '+f.cadence,'unfav:'+f.id]] as ActionRow),[['Selecionar segurado','clients']],...back]);
    }
    if(action?.startsWith('unfav:')){removeFavorite(a,action.slice(6));return reply('Monitoramento removido.',back)}
    if(action==='favorite:new'){s.selected=[];return favoriteScreen(a,s)}
    if(action?.startsWith('metric:')){
      const m=action.slice(7) as Metric;s.selected=s.selected?.includes(m)?s.selected.filter(x=>x!==m):[...(s.selected||[]),m];return favoriteScreen(a,s);
    }
    if(action?.startsWith('cadence:')){saveFavorite(a,s.client||'',s.selected||[],action.slice(8) as Cadence);return reply('✅ Monitoramento salvo na conta. Você pode editar no portal.',back)}
    if(action==='new'){
      requireAccess(a,'clientes',true);requireAccess(a,'apolices',true);delete s.editAction;
      const insurers=portfolioInsurers(a);
      return reply('Escolha a seguradora responsável.',[...insurers.slice(0,20).map(i=>[[i.name,'insurer:'+i.id]] as ActionRow),...back]);
    }
    if(action==='edit:client'){
      s.editAction='EDITAR_CLIENTE';const ids=new Set(policies(a).filter(p=>p.tenant_id===s!.client).map(p=>p.insurer_id));
      return reply('Escolha a seguradora responsável.',[...portfolioInsurers(a).filter(i=>ids.has(i.id)).map(i=>[[i.name,'insurer:'+i.id]] as ActionRow),...back]);
    }
    if(action?.startsWith('insurer:')){
      const d=beginDraft(a,action.slice(8),s.editAction||'CRIAR_CLIENTE',s.editAction?s.client:undefined);
      delete s.editAction;return draftScreen(a,s,d);
    }
    if(action==='edit:policy'){
      const p=policies(a).find(p=>p.id===s!.policy);if(!p)throw new PortfolioError(403,'Apólice indisponível.');
      return draftScreen(a,s,beginDraft(a,p.insurer_id,'EDITAR_APOLICE',p.id));
    }
    if(action==='coverages'){
      const p=policies(a).find(p=>p.id===s!.policy);if(!p)throw new PortfolioError(403,'Apólice indisponível.');requireAccess(a,'coberturas',true);
      const candidates=db.insurerCoverages.filter(c=>c.insurer_id===p.insurer_id&&(!c.ramo||c.ramo===p.ramo)&&(c.aplicar_todos_clientes||c.tenant_id===p.tenant_id));
      return reply('Selecione uma cobertura para ativar ou alterar.',[...candidates.slice(0,15).map(c=>[[c.titulo,'coverage:'+c.id]] as ActionRow),...back]);
    }
    if(action?.startsWith('coverage:')){
      const p=policies(a).find(p=>p.id===s!.policy);if(!p)throw new PortfolioError(403,'Apólice indisponível.');
      const cov=action.slice(9),v=db.policyCoverageValues.find(v=>v.policy_id===p.id&&v.insurer_coverage_id===cov);
      return draftScreen(a,s,beginDraft(a,p.insurer_id,v?'EDITAR_COBERTURA_ADICIONAL':'CRIAR_COBERTURA_ADICIONAL',v?.id||p.id,cov));
    }
    if(action==='requests'){
      return reply('📬 Solicitações e rascunhos mais recentes',[...listDrafts(a).slice(0,15).map(d=>[[d.fields.razao_social||d.action+' • '+d.status,'draft:'+d.id]] as ActionRow),...back]);
    }
    if(action?.startsWith('draft:'))return draftScreen(a,s,draftFor(a,action.slice(6)));
    if(!s.draft)return menu(a,s);
    const d=draftFor(a,s.draft);
    if(input.pdf)return draftScreen(a,s,await analyzeDraft(a,d.id,input.pdf.filename,input.pdf.buffer));
    if(action==='leader'){
      return reply('Escolha a corretora líder.',[...portfolioBrokers(a,d.insurerId).filter(b=>b.partner!=='ASSESSORIA').slice(0,20).map(b=>[[b.name,'leader:'+b.id]] as ActionRow),...back]);
    }
    if(action?.startsWith('leader:'))return draftScreen(a,s,updateDraft(a,d.id,{},action.slice(7)));
    if(action?.startsWith('field:')){s.field=action.slice(6);s.step='field';return reply('Informe '+(fieldLabels[s.field]||s.field)+'.',[ [['↩ Voltar à ficha','draft:'+d.id]],...back])}
    if(s.step==='field'&&!action&&s.field){return draftScreen(a,s,updateDraft(a,d.id,{[s.field]:text}))}
    if(action==='submit'){
      const result=await submitDraft(a,d.id);return draftScreen(a,s,result);
    }
    if(action==='approve'||action==='reject'){
      if(!d.approvalId)throw new PortfolioError(400,'Solicitação inválida.');
      return draftScreen(a,s,await resolveManaged(a,d.approvalId,action==='approve'?'APROVADO':'REJEITADO'));
    }
    if(action==='cancel'){cancelDraft(a,d.id);return menu(a,s)}
    return draftScreen(a,s,d);
  }catch(e){
    const message=e instanceof PortfolioError?e.message:'Não foi possível concluir. Revise no portal.';
    if(s?.step==='code')return reply('⚠️ '+message);
    const rows:ActionRow[]=s?.draft?[[['↩ Voltar à ficha','draft:'+s.draft]],...back]:back;
    return reply('⚠️ '+message,rows);
  }
}
export function canDownloadPortfolio(chat:number){
  const s=session(chat);if(!s?.link||!s.draft)return false;
  try{const a=actorForLink(chat,s.link),d=draftFor(a,s.draft);return d.status==='RASCUNHO'&&d.action==='CRIAR_CLIENTE'&&d.userId===a.user.id&&d.tenantId===a.tenant.id&&has(a,'clientes',true)&&has(a,'apolices',true)}catch{return false}
}
