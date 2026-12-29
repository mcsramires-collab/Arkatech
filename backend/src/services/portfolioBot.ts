import { randomBytes } from 'crypto';
import { dbStore as db } from './dbStore';
import { sameCnpj } from '../utils/cnpj';
import { telegramEnvironment } from './channelAccess';
import { normalizePhone } from './whatsappMessageService';
import { formatCnpj, brDay, type ActionRow } from './telegramPresentation';
import { actorForLink, linksForChat, consumeCode, pairingCode, pairingStart, has, requireAccess, policies, clients, clientById, portfolioInsurers, portfolioBrokers, reportRows, portfolioTotals, csvReport, localDay, shift, metrics, favorites, saveFavorite, removeFavorite, PortfolioError, type Metric, type Cadence, type PortfolioActor } from './portfolioAccess';
import { beginDraft, draftFor, editableFields, fieldLabels, analyzeDraft, updateDraft, missingFields, submitDraft, resolveManaged, cancelDraft, listDrafts, type PortfolioDraft, canResendDraftInvite, resendDraftInvite, operationChoices, ramoChoices, normalizeDraftValue } from './portfolioIntake';
import {miniAppUrl} from './telegramWebAppAuth';
import type { Policy } from '../types';

interface Session {expires:number;step:string;phone?:string;cnpj?:string;attempts:number;pairCode?:string;link?:string;client?:string;insurer?:string;policy?:string;draft?:string;field?:string;selected?:Metric[];actions?:string[];nonce?:string;editAction?:'EDITAR_CLIENTE';leaderQuery?:string;leaderPage?:number;moneyValue?:string}
const sessions=new Map<number,Session>();
export interface PortfolioReply {text:string;rows?:ActionRow[];contact?:boolean;webApp?:{text:string;url:string};file?:{filename:string;csv:string}}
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
  const s=session(chat);if(!s||(!r.rows?.length&&!r.webApp))return {remove_keyboard:true};
  s.nonce=randomBytes(8).toString('hex');s.actions=[];
  return {inline_keyboard:[...(r.webApp?[[{text:r.webApp.text,web_app:{url:r.webApp.url}}]]:[]),...(r.rows||[]).map(row=>row.map(([text,action])=>({text:text.slice(0,64),callback_data:'bo:'+s.nonce+':'+(s.actions!.push(action)-1),...(action==='submit'||action==='approve'?{style:'success'}:action==='reject'||action==='cancel'?{style:'danger'}:{})})))]};
}
function homeScreen(chat:number,s:Session){
  s.step='home';delete s.draft;delete s.client;delete s.policy;delete s.pairCode;delete s.cnpj;delete s.link;s.attempts=0;
  const links=linksForChat(chat);const pending=db.portfolioLinks.filter(l=>l.chat===chat&&l.status==='PENDENTE'&&l.env===telegramEnvironment());const rows:ActionRow[]=links.slice(0,15).map(l=>[[l.actor.tenant.razao_social+' • '+l.actor.role,'link:'+l.link.id]]);
  return reply('🏢 Gestão de carteira\nSelecione uma empresa autorizada ou solicite vínculo. Para ativar, gere um código em Configurações → Telegram no portal.\nO acesso só é liberado após aprovação.'+(pending.length?'\n⏳ '+pending.length+' solicitação(ões) aguardando aprovação no portal.':''),[...rows,[['➕ Vincular empresa','pair'],['🚚 Transportador','transport']]]);
}
function menu(a:PortfolioActor,s:Session){
  s.step='menu';delete s.draft;delete s.client;delete s.policy;
  const rows:ActionRow[]=[];
  if(has(a,'clientes')||has(a,'relatorios'))rows.push([['🏢 Consultar segurados','clients']]);
  if(has(a,'relatorios'))rows.push([['📊 Relatório CSV','report:all'],['🔎 Consultar averbação','query']],[['⭐ Monitoramento','favorites']]);
  if(has(a,'clientes',true)&&has(a,'apolices',true))rows.push([['📄 Cadastrar segurado','new']]);
  if(has(a,'clientes')||has(a,'apolices')||has(a,'coberturas'))rows.push([['📬 Solicitações e rascunhos','requests']]);
  return reply('📋 Gestão • '+a.tenant.razao_social+'\nCNPJ: '+formatCnpj(a.tenant.cnpj)+'\nAmbiente: '+a.tenant.ambiente+'\nPerfil: '+a.profile.nome_perfil,[...rows,[['↔ Trocar empresa','home'],['🚚 Transportador','transport']]]);
}
const cash=(n?:number)=>Number.isFinite(n)?Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
const queryButtons:ActionRow[]=[[['🕘 Recentes','query:recent'],['📊 Resumo dos últimos 30 dias','query:summary']],...back];
function totalsText(a:PortfolioActor,client:string|undefined,days=30){
  const to=localDay(new Date()),from=shift(to,1-days);
  const rows=reportRows(a,{client,from,to}),v=portfolioTotals(rows);
  return '📊 '+(client?'Resumo do segurado':'Resumo da carteira')+' • '+brDay(from)+' a '+brDay(to)+'\n'+(client?clientById(a,client).name+'\n':'')+
    'IS averbada (soma por apólice): '+cash(v.insuredValue)+'\nDocumentos distintos: '+v.documents+'\n✅ Averbados: '+v.success+'\n🚫 Cancelados: '+v.cancelled+'\n❌ Recusados: '+v.refused+'\n⏳ Pendentes: '+v.pending+'\nRegistros por apólice: '+v.records+'\nStatus atuais dos registros enviados no período. Um documento pode integrar mais de uma situação quando possui apólices diferentes.';
}
function clientScreen(a:PortfolioActor,s:Session,id:string){
  const c=clientById(a,id);s.client=id;s.step='client';
  const rows:ActionRow[]=[];
  if(has(a,'relatorios'))rows.push([['📊 Relatório CSV','report:client'],['⭐ Monitorar cliente','favorite:new']],[['🔎 Consultar averbações','query:client']]);
  if(has(a,'clientes',true))rows.push([['Editar cadastro','edit:client']]);
  if(has(a,'apolices')||has(a,'coberturas')){
    for(const p of policies(a).filter(p=>p.tenant_id===id).slice(0,15))rows.push([[p.ramo+' • '+p.numero_apolice,'policy:'+p.id]]);
  }
  return reply('🏢 Segurado\nEmpresa: '+c.name+'\nCNPJ: '+formatCnpj(c.cnpj)+'\nApólices autorizadas: '+policies(a).filter(p=>p.tenant_id===id).length+(has(a,'relatorios')?'\n\n'+totalsText(a,id):''),[...rows,...back]);
}
function policyScreen(a:PortfolioActor,s:Session,id:string){
  const p=policies(a).find(p=>p.id===id);if(!p||(!has(a,'apolices')&&!has(a,'coberturas')))throw new PortfolioError(403,'Apólice indisponível.');
  s.policy=id;s.client=p.tenant_id;s.step='policy';
  const rows:ActionRow[]=[];
  if(has(a,'apolices',true))rows.push([['Editar apólice','edit:policy']]);
  if(has(a,'coberturas',true))rows.push([['Coberturas','coverages']]);
  return reply('📋 Apólice\nRamo: '+p.ramo+'\nApólice: '+p.numero_apolice+'\nSituação: '+p.status+'\nVigência: '+p.vigencia_inicio.slice(0,10)+' a '+p.vigencia_fim.slice(0,10)+'\nLMI: '+cash(p.lmi),[...rows,[['↩ Segurado','client:'+p.tenant_id]],...back]);
}
const sectionFields:Record<string,readonly string[]>={
  insured:['cnpj','razao_social','contato_nome','contato_email','tipo_operacao'],
  policy:['ramo','numero_apolice','vigencia_inicio','vigencia_fim','lmi']
};
const dateLabel=(v?:string)=>v&&/^\d{4}-\d{2}-\d{2}$/.test(v)?brDay(v):v||'—';
const displayField=(key:string,v?:string)=>{
  if(!v)return '—';
  if(key==='cnpj')return formatCnpj(v);
  if(key==='lmi'||key==='valor')return cash(Number(v));
  if(key.startsWith('vigencia_'))return dateLabel(v);
  if(key==='tipo_operacao')return operationChoices.find(([,code])=>code===v.toUpperCase())?.[0]||v;
  if(key==='ramo')return ramoChoices.find(([,code])=>code===v)?.[0]||v;
  return v;
};
const backDraft=(d:PortfolioDraft):ActionRow[]=>[[['↩ Voltar à ficha','draft:'+d.id]],...back];
const ownDraft=(a:PortfolioActor,d:PortfolioDraft)=>d.userId===a.user.id&&d.tenantId===a.tenant.id;
const editingDraft=(a:PortfolioActor,d:PortfolioDraft)=>ownDraft(a,d)&&d.status==='RASCUNHO'||a.role==='SEGURADORA'&&d.status==='PENDENTE'&&has(a,'delegacao_corretora',true);
const pdfEditable=(a:PortfolioActor,d:PortfolioDraft)=>ownDraft(a,d)&&d.status==='RASCUNHO'&&d.action==='CRIAR_CLIENTE';
const fieldButton=(d:PortfolioDraft,k:string):[string,string]=>[(d.fields[k]?.trim()?'✓ ':'• ')+(fieldLabels[k]||k),'field:'+k];
function withDraftApp(s:Session,d:PortfolioDraft,r:PortfolioReply,label:string){
  const url=s.link?miniAppUrl('portfolio',{draft:d.id,link:s.link}):undefined;
  return url?{...r,webApp:{text:label,url}}:r;
}
function uploadScreen(s:Session,d:PortfolioDraft){
  s.draft=d.id;s.step='upload';delete s.field;
  return withDraftApp(s,d,reply('📎 Envie a proposta ou apólice em PDF\n\nToque no clipe (📎) do Telegram, escolha Arquivo e envie o PDF nesta conversa.\nLimite: 5 MiB. O bot vai ler os dados e abrir uma ficha para conferência.\n\nSe não tiver o documento, pode preencher manualmente.',[[['📝 Preencher / ver ficha','draft:'+d.id]],[['Cancelar rascunho','cancel']],...back]),'📝 Abrir ficha de cadastro');
}
function leaderScreen(a:PortfolioActor,s:Session,d:PortfolioDraft,query='',page=0){
  if(a.role!=='SEGURADORA'||d.action!=='CRIAR_CLIENTE'||!editingDraft(a,d))throw new PortfolioError(403,'Seleção de corretora indisponível.');
  s.step='leader';s.leaderQuery=query;s.leaderPage=page;
  const q=query.trim().toLowerCase(),normalized=q.replace(/[^a-z0-9]/g,'');
  const all=portfolioBrokers(a,d.insurerId).filter(b=>b.partner!=='ASSESSORIA');
  const list=all.filter(b=>!q||b.name.toLowerCase().includes(q)||(normalized.length>=3&&db.brokers.some(x=>x.id===b.id&&String(x.cnpj||'').replace(/[^a-z0-9]/gi,'').toLowerCase().includes(normalized))));
  const shown=list.slice(page*10,page*10+10);
  const rows:ActionRow[]=shown.map(b=>[[(b.id===d.leaderId?'✓ ':'')+b.name,'leader:'+b.id]]);
  const pagination:ActionRow=[];
  if(page>0)pagination.push(['‹ Anterior','leaderpage:'+(page-1)]);
  if((page+1)*10<list.length)pagination.push(['Próximas ›','leaderpage:'+(page+1)]);
  if(pagination.length)rows.push(pagination);
  return reply('🤝 Corretora líder (obrigatória)\nEscolha uma corretora autorizada para esta seguradora.\n'+(list.length?list.length+' encontradas. Digite nome ou CNPJ para buscar.':all.length?'Nenhum resultado. Digite outro nome ou CNPJ.':'Nenhuma corretora elegível. Revise os vínculos no portal.'),[...rows,...(query?[[['Limpar busca','leader']] as ActionRow]:[]),...backDraft(d)]);
}
function sectionScreen(a:PortfolioActor,s:Session,d:PortfolioDraft,group:string){
  if(!editingDraft(a,d)||d.action!=='CRIAR_CLIENTE'||!sectionFields[group])throw new PortfolioError(403,'Seção indisponível.');
  s.step='draft';delete s.field;delete s.moneyValue;
  const fields=sectionFields[group],title=group==='insured'?'👤 Dados do segurado':'🛡️ Dados da apólice';
  const rows:ActionRow[]=[];
  for(let i=0;i<fields.length;i+=2)rows.push(fields.slice(i,i+2).map(k=>fieldButton(d,k)));
  return reply(title+'\n\n'+fields.map(k=>(fieldLabels[k]||k)+': '+displayField(k,d.fields[k])).join('\n')+'\n\nToque no campo que deseja revisar.',[...rows,...backDraft(d)]);
}
function draftScreen(a:PortfolioActor,s:Session,d:PortfolioDraft){
  s.draft=d.id;s.step='draft';delete s.field;delete s.moneyValue;
  const editing=editingDraft(a,d),fields=editableFields(d);
  const rows:ActionRow[]=[];
  let text:string;
  if(d.action==='CRIAR_CLIENTE'){
    const insurer=db.insurers.find(i=>i.id===d.insurerId);
    const leader=db.brokers.find(b=>b.id===d.leaderId);
    const leaderValid=!!leader&&(a.role!=='SEGURADORA'||portfolioBrokers(a,d.insurerId).some(b=>b.id===leader.id&&b.partner!=='ASSESSORIA'));
    const missing=missingFields(d);
    if(!leaderValid&&!missing.includes('leader'))missing.push('leader');
    const labels:Record<string,string>={RASCUNHO:'Em preenchimento',PENDENTE:'Aguardando seguradora',APROVADO:'Cadastro efetivado',REJEITADO:'Recusado',CANCELADO:'Cancelado'};
    const partialAllowed=ownDraft(a,d)&&a.role==='CORRETORA'&&d.status==='RASCUNHO';
    text=['📋 Ficha de cadastro','Situação: '+(labels[d.status]||d.status),
      d.document?'📎 PDF recebido • '+(d.documentType==='PROPOSTA'?'Proposta':d.documentType==='APOLICE'?'Apólice':'Documento'):'📎 Nenhum PDF anexado',
      '', '🏢 1. Seguradora',insurer?.nome_fantasia||insurer?.razao_social||insurer?.nome||'—',
      '', '🤝 2. Corretora líder',leaderValid?(leader?.nome_fantasia||leader?.razao_social||leader?.nome||'—'):'⚠️ Seleção obrigatória antes da efetivação',
      '', '👤 3. Segurado',d.fields.razao_social||'Não preenchido','CNPJ: '+displayField('cnpj',d.fields.cnpj),
      '', '🛡️ 4. Apólice',displayField('ramo',d.fields.ramo)+' • '+(d.fields.numero_apolice||'Número pendente'),
      'Vigência: '+dateLabel(d.fields.vigencia_inicio)+' a '+dateLabel(d.fields.vigencia_fim),
      'LMI: '+(d.fields.lmi?displayField('lmi',d.fields.lmi)+(d.limits?.lmi!==undefined&&Number(d.fields.lmi)!==d.limits.lmi?' ⚠️ diferente do PDF':''):d.limits?.lmi!==undefined?'⚠️ '+cash(d.limits.lmi)+' a confirmar':'Pendente'),
      ...(editing?['',missing.length?'⚠️ '+missing.length+' campo(s) pendente(s). Abra as seções para revisar.':'✅ Dados preenchidos. Confira antes de confirmar.']:[]),
      ...(d.result?.invite?['', '✉️ Convite de ativação',d.result.invite==='ENVIADO'?'Envio aceito pelo provedor. Confira a caixa de entrada.':d.result.invite==='FALHOU'?'⚠️ Não enviado. '+(d.result.inviteReason||'Revise as configurações e tente novamente.'):d.result.invite==='SIMULACAO_SEM_EMAIL'?'Envio simulado no ambiente de teste.':d.result.invite==='PENDENTE'?'Envio pendente.':d.result.invite]:[])].join('\n');
    if(editing){
      if(pdfEditable(a,d))rows.push([[d.document?'📎 Substituir PDF':'📎 Enviar PDF','pdf:upload']]);
      if(a.role==='SEGURADORA')rows.push([[(leaderValid?'✓ ':'⚠️ ')+'Selecionar corretora líder','leader']]);
      rows.push([['👤 Dados do segurado','section:insured'],['🛡️ Dados da apólice','section:policy']]);
      if(d.document)rows.push([['📄 Ver detalhes do PDF','pdf:details']]);
      if(d.status==='RASCUNHO'){
        if(partialAllowed)rows.push([['✅ Enviar para seguradora','submit']]);
        else if(!missing.length)rows.push([['✅ Efetivar cadastro','submit']]);
        else rows.push([['⚠️ Revisar pendências','pending']]);
        rows.push([['Cancelar rascunho','cancel']]);
      }else {
        if(!missing.length)rows.push([['✅ Efetivar aprovação','approve']]);
        else rows.push([['⚠️ Revisar pendências','pending']]);
        rows.push([['❌ Recusar','reject']]);
      }
    }else {
      if(canResendDraftInvite(a,d))rows.push([['✉️ Enviar / reenviar convite','invite:review']]);
      if(d.document)rows.push([['📄 Ver detalhes do PDF','pdf:details']]);
    }
  }else{
    text=['📄 '+d.action.replaceAll('_',' ')+' • '+d.status,
      ...fields.map(k=>(fieldLabels[k]||k)+': '+displayField(k,d.fields[k]))].join('\n');
    if(editing){
      for(let i=0;i<fields.length;i+=2)rows.push(fields.slice(i,i+2).map(k=>fieldButton(d,k)));
      if(d.status==='RASCUNHO')rows.push([['✅ Confirmar solicitação','submit'],['Cancelar rascunho','cancel']]);
      else rows.push([['✅ Efetivar aprovação','approve'],['❌ Recusar','reject']]);
    }
  }
  return withDraftApp(s,d,reply(text,[...rows,...back]),editing?(d.document?'📋 Revisar ficha preenchida':'📋 Abrir ficha'):'📋 Consultar ficha');
}
function fieldScreen(s:Session,d:PortfolioDraft,key:string){
  if(!editableFields(d).includes(key))throw new PortfolioError(400,'Campo indisponível.');
  s.field=key;delete s.moneyValue;
  const choices=key==='tipo_operacao'?operationChoices:key==='ramo'?ramoChoices:key==='desconta_lmi'?[['Sim','sim'],['Não','não']] as const:undefined;
  if(choices){
    s.step='choice';
    return reply('📋 '+fieldLabels[key]+'\nSelecione uma opção.',[...choices.map(([label,value])=>[[(d.fields[key]?.toUpperCase()===value.toUpperCase()?'✓ ':'')+label,'choice:'+value]] as ActionRow),...backDraft(d)]);
  }
  if(key==='lmi'||key==='valor'){
    s.step='money';
    const current=d.fields[key],suggested=key==='lmi'?d.limits?.lmi:undefined;
    const rows:ActionRow[]=[];
    const lines=['💰 '+fieldLabels[key],current?'Valor atual: '+displayField(key,current):'Nenhum valor confirmado.'];
    if(current&&suggested!==undefined&&Number(current)!==suggested)lines.push('⚠️ O valor atual é diferente do identificado no PDF.');
    if(suggested!==undefined&&suggested>0&&suggested<=1e12){
      lines.push('LMI identificado no PDF: '+cash(suggested),'Confira se o valor está correto.');
      rows.push([['✅ Usar '+cash(suggested),'money:use']]);
    }else if(key==='lmi'&&(d.limits?.lmg!==undefined||d.limits?.ambiguous!==undefined)){
      lines.push((d.limits.lmg!==undefined?'LMG identificado: ':'Limite sem tipo confirmado: ')+cash(d.limits.lmg??d.limits.ambiguous),'Esse valor não preenche automaticamente o LMI.');
    }else if(key==='lmi'&&d.suggestions?.some(v=>v.includes('LMI/LMG')))lines.push('O PDF anterior tem um limite não classificado. Consulte os detalhes ou reenvie o documento.');
    lines.push('Digite outro valor em reais (ex.: 1.500.000,00).');
    rows.push([['✏️ Digitar outro valor','enter']]);if(current)rows.push([['Manter valor atual','draft:'+d.id]]);
    return reply(lines.join('\n'),[...rows,...backDraft(d)]);
  }
  s.step='field';
  const date=key==='vigencia_inicio'||key==='vigencia_fim';
  return reply('📋 '+fieldLabels[key]+'\n'+(d.fields[key]?'Atual: '+displayField(key,d.fields[key])+'\n':'')+(date?'Informe uma data no formato DD/MM/AAAA ou selecione hoje.':'Digite o novo valor.'),[...(date?[[['Hoje','date:today']] as ActionRow]:[]),...(d.fields[key]?[[['Manter valor atual','draft:'+d.id]] as ActionRow]:[]),...backDraft(d)]);
}
function afterField(a:PortfolioActor,s:Session,d:PortfolioDraft,key:string){
  if(d.action==='CRIAR_CLIENTE'){
    const group=Object.keys(sectionFields).find(g=>sectionFields[g].includes(key));
    if(group)return sectionScreen(a,s,d,group);
  }
  return draftScreen(a,s,d);
}
function moneyPreview(s:Session,d:PortfolioDraft,raw:string){
  const key=s.field;
  if(key!=='valor'&&key!=='lmi')throw new PortfolioError(400,'Campo indisponível.');
  const amount=normalizeDraftValue(key,raw);if(!amount)throw new PortfolioError(400,'Informe um valor em reais.');
  s.moneyValue=amount;s.step='moneyConfirm';
  return reply('💰 Confirme o valor em reais\n'+cash(Number(amount))+'\nO valor será registrado com duas casas decimais.',[[['✅ Confirmar '+cash(Number(amount)),'money:confirm']],[['✏️ Corrigir valor','enter']],...backDraft(d)]);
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
    const incoming=pairingStart(input.text||'')||(input.action==='pair:code'||s?.step==='home'?pairingCode(input.text||''):undefined);
    if(incoming){
      s={expires:Date.now()+10*60000,step:'direct-phone',attempts:0,pairCode:incoming};sessions.set(chat,s);
      return {text:'🔐 Vincular seu acesso de gestão\nCompartilhe seu próprio contato. O administrador da empresa aprovará o vínculo antes de liberar o acesso.',contact:true};
    }
    if(!s||input.text==='/gestao'||input.action==='/gestao'){s={expires:Date.now()+15*60000,step:'home',attempts:0};sessions.set(chat,s);return homeScreen(chat,s)}
    delete s.nonce;delete s.actions;
    const action=input.action,text=(input.text||'').trim();
    if(action==='home'||text==='/menu'||text==='/cancelar'||(!action&&['home','menu'].includes(s.step)&&/^(ol[aá]|oi|bom dia|boa tarde|boa noite|iniciar)$/i.test(text)))return homeScreen(chat,s);
    if(s.step==='direct-phone'){
      const phone=normalizePhone(input.phone||'');
      if(!/^55[1-9]\d\d{8,9}$/.test(phone))return {text:'Compartilhe seu próprio contato pelo botão para concluir o vínculo.',contact:true};
      const code=s.pairCode||'';delete s.pairCode;s.step='home';
      consumeCode(code,undefined,chat,phone);
      return reply('⏳ Pedido registrado. Solicite aprovação do administrador no portal.',home);
    }
    if(action==='pair'){s.step='phone';return {text:'🔐 Compartilhe seu próprio contato. Depois informe CNPJ e código gerado no portal.',contact:true}}
    if(s.step==='phone'){
      const phone=normalizePhone(input.phone||'');if(!/^55[1-9]\d\d{8,9}$/.test(phone))return {text:'Compartilhe seu contato brasileiro pelo botão.',contact:true};
      s.phone=phone;s.step='cnpj';return reply('Informe o CNPJ da empresa de gestão.');
    }
    if(s.step==='cnpj'&&!action){if(!/^[A-Z0-9]{14}$/i.test(text.replace(/[.\/-]/g,'')))return reply('Informe um CNPJ válido ou use o link do portal.');s.cnpj=text;s.step='code';return reply('Cole o código de vínculo de 24 caracteres gerado no portal (válido por 10 minutos). Não envie senha.')}
    if(s.step==='code'&&!action){
      if(++s.attempts>5){leavePortfolio(chat);throw new PortfolioError(429,'Limite de tentativas. Abra /gestao novamente.')}
      consumeCode(text,s.cnpj||'',chat,s.phone||'');s.step='home';s.attempts=0;delete s.cnpj;return reply('⏳ Pedido registrado. Solicite aprovação do administrador no portal.',home);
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
      return reply('🔎 Escolha Recentes ou digite o número do documento, averbação ou protocolo (até 93 dias).',queryButtons);
    }
    if(s.step==='query'&&(action==='query:summary'||action==='query:recent'||!action)){
      if(action==='query:summary')return reply(totalsText(a,s.client),queryButtons);
      const now=localDay(new Date());const all=reportRows(a,{client:s.client,from:shift(now,-92),to:now});
      const recent=action==='query:recent'||text.toLowerCase()==='recentes';
      const found=recent?all.slice(0,5):all.filter(r=>[r.numero_documento,r.numero_averbacao,r.protocolo_interno_averbacao].includes(text));
      const result=found.length>5?found.length+' resultados. Refine pelo protocolo.':found.length?found.map(r=>{
        const p=policies(a).find(p=>p.id===r.policy_id),c=clientById(a,r.tenant_id);
        return '📄 '+(r.numero_documento||'—')+' • '+r.status+'\n'+c.name+' • '+(p?.ramo||'—')+'\nValor da carga: '+cash(r.valor_carga)+'\nImportância segurada considerada: '+cash(r.valor_considerado_averbacao)+'\nProtocolo: '+r.protocolo_interno_averbacao+'\nAverbação: '+(r.numero_averbacao||'—')+'\nData/hora: '+r.timestamp+'\nCódigo: '+r.codigo_resposta;
      }).join('\n\n'):'Nenhum registro localizado.';
      return reply(result,queryButtons);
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
      return reply('🏢 1. Seguradora responsável\nSelecione a seguradora para iniciar o cadastro.',[...insurers.slice(0,20).map(i=>[[i.name,'insurer:'+i.id]] as ActionRow),...back]);
    }
    if(action==='edit:client'){
      s.editAction='EDITAR_CLIENTE';const ids=new Set(policies(a).filter(p=>p.tenant_id===s!.client).map(p=>p.insurer_id));
      return reply('Escolha a seguradora responsável.',[...portfolioInsurers(a).filter(i=>ids.has(i.id)).map(i=>[[i.name,'insurer:'+i.id]] as ActionRow),...back]);
    }
    if(action?.startsWith('insurer:')){
      const d=beginDraft(a,action.slice(8),s.editAction||'CRIAR_CLIENTE',s.editAction?s.client:undefined);
      delete s.editAction;return d.action==='CRIAR_CLIENTE'?uploadScreen(s,d):draftScreen(a,s,d);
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
    if(action==='pdf:upload'&&pdfEditable(a,d))return uploadScreen(s,d);
    if(action==='pdf:details'){
      const lines=['📎 Documento de origem',d.document?.filename||'Nenhum documento anexado',
        'Compare os dados da ficha com o PDF enviado. O arquivo original fica disponível no portal para usuários autorizados.',
        ...(d.limits?.lmi!==undefined?['LMI: '+cash(d.limits.lmi)]:[]),...(d.limits?.lmg!==undefined?['LMG: '+cash(d.limits.lmg)]:[]),
        ...(d.limits?.ambiguous!==undefined?['Limite não classificado: '+cash(d.limits.ambiguous)]:[]),...(d.suggestions||[]).filter(v=>!/^LMI identificado no PDF:|^LMG identificado no PDF:|^Limite detectado sem tipo confirmado:/.test(v)).map(v=>'• '+v)];
      return reply(lines.join('\n'),backDraft(d));
    }
    if(action==='pending'){
      if(!d.leaderId&&a.role==='SEGURADORA')return leaderScreen(a,s,d);
      const missing=missingFields(d);
      if(a.role==='SEGURADORA'&&d.action==='CRIAR_CLIENTE'&&!portfolioBrokers(a,d.insurerId).some(b=>b.id===d.leaderId&&b.partner!=='ASSESSORIA'))return leaderScreen(a,s,d);
      return reply('⚠️ Revise os campos pendentes:\n'+missing.map(k=>'• '+(k==='leader'?'Corretora líder':fieldLabels[k]||k)).join('\n'),[[['👤 Dados do segurado','section:insured'],['🛡️ Dados da apólice','section:policy']],...backDraft(d)]);
    }
    if(action?.startsWith('section:'))return sectionScreen(a,s,d,action.slice(8));
    if(action==='leader')return leaderScreen(a,s,d);
    if(action?.startsWith('leaderpage:')&&s.step==='leader')return leaderScreen(a,s,d,s.leaderQuery,Math.max(0,Number(action.slice(11))||0));
    if(s.step==='leader'&&!action&&text)return leaderScreen(a,s,d,text);
    if(action?.startsWith('leader:'))return draftScreen(a,s,updateDraft(a,d.id,{},action.slice(7)));
    if(action?.startsWith('field:')&&editingDraft(a,d))return fieldScreen(s,d,action.slice(6));
    if(!editingDraft(a,d)&&['choice','field','money','moneyConfirm'].includes(s.step))throw new PortfolioError(403,'Ficha não está mais editável.');
    if(action?.startsWith('choice:')&&s.step==='choice'&&s.field)return afterField(a,s,updateDraft(a,d.id,{[s.field]:action.slice(7)}),s.field);
    if(s.step==='choice'&&!action&&s.field)return fieldScreen(s,d,s.field);
    if(action==='date:today'&&s.step==='field'&&(s.field==='vigencia_inicio'||s.field==='vigencia_fim'))return afterField(a,s,updateDraft(a,d.id,{[s.field]:localDay(new Date())}),s.field);
    if(action==='money:use'&&s.step==='money'&&s.field==='lmi'&&d.limits?.lmi!==undefined)return afterField(a,s,updateDraft(a,d.id,{lmi:String(d.limits.lmi)}),'lmi');
    if(action==='enter'&&(s.step==='money'||s.step==='moneyConfirm')&&(s.field==='lmi'||s.field==='valor')){
      s.step='money';delete s.moneyValue;return reply('💰 Digite o valor em reais. Exemplo: 1.500.000,00. Em seguida, confirme o valor exibido.',backDraft(d));
    }
    if(action==='money:confirm'&&s.step==='moneyConfirm'&&s.field&&s.moneyValue)return afterField(a,s,updateDraft(a,d.id,{[s.field]:s.moneyValue}),s.field);
    if(!action&&(s.step==='money'||s.step==='moneyConfirm')&&text)return moneyPreview(s,d,text);
    if(s.step==='field'&&!action&&s.field&&text)return afterField(a,s,updateDraft(a,d.id,{[s.field]:text}),s.field);
    if(action==='invite:review'){
      if(!canResendDraftInvite(a,d))throw new PortfolioError(403,'Reenvio indisponível.');
      const tenant=db.tenants.find(t=>t.id===d.result?.tenantId);
      return reply('✉️ Enviar convite de homologação\nO link de ativação será enviado para o e-mail de contato cadastrado:\n'+(tenant?.contato_email||'Não informado')+'\nUm novo convite invalida os anteriores pendentes.',[[['✅ Confirmar envio','invite:send']],...backDraft(d)]);
    }
    if(action==='invite:send')return draftScreen(a,s,await resendDraftInvite(a,d.id));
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


