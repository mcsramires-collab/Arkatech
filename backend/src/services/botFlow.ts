import { resolveRcvInput } from './rcvInputService';
import { randomUUID, randomBytes } from 'crypto';
import { calendar, timeGrid, today, brDay, formatCnpj, monthLabel, type ActionRow } from './telegramPresentation';
import { dbStore as db } from './dbStore';
import { telegramEnvironment, telegramTenantEligible } from './channelAccess';
import { normalizePhone } from './whatsappMessageService';
import { sameCnpj, normalizeCnpj, isCnpjFormatValid } from '../utils/cnpj';
import { XMLParserService } from './xmlParser';
import { ConnectorFiscalService } from './connectorFiscalService';
import { AverbacaoService } from './averbacao';
import { DocumentIngestionService } from './ingestion/documentIngestion';
import type { Averbacao, Tenant } from '../types';

type SearchStep={kind:'search';ids:string[];view?:'filters'|'input'|'calendar'|'hours'|'minutes'|'results';mode?:'doc'|'protocol'|'avb';month?:string;day?:string;hour?:string;results?:string[]};
type Step = {kind:'cnpj'} | {kind:'confirm';id:string;cnpj:string} | {kind:'analysis';cnpj:string} | {kind:'scope';ids:string[];page?:number} |
  SearchStep | {kind:'choose';ids:string[];xml:string;ref:string;selected?:string[];page?:number};
type Session={expires:number;phone:string;step?:Step;attempts:number;ui?:{nonce:string;actions:string[]}};
const sessions=new Map<number,Session>();
export function expireSessions(){
  for(const [id,s] of sessions) if(s.expires<=Date.now()) sessions.delete(id);
}
const date=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const when=(x:Averbacao)=>date.format(new Date(x.timestamp)).replace(',','');
const company=(t:Tenant)=>t.razao_social+' • '+formatCnpj(t.cnpj)+' • '+t.ambiente;
const companyCard=(t:Tenant)=>'Empresa: '+t.razao_social+'\nCNPJ: '+formatCnpj(t.cnpj)+'\nAmbiente: '+(t.ambiente==='teste'?'Homologação':'Produção');
const statusLabel:Record<Averbacao['status'],string>={
  SUCESSO:'✅ SUCESSO — Documento averbado',ERRO:'❌ ERRO — Documento recusado',
  PENDENTE_APROVACAO:'⏳ PENDENTE_APROVACAO — Aguardando análise',PENDENTE_ENVIO:'⏳ PENDENTE_ENVIO — Aguardando confirmação da seguradora',
  CANCELADO_NAO_AVERBADO:'⚠️ CANCELADO_NAO_AVERBADO — Sem averbação',CANCELADO:'⚠️ CANCELADO — Averbação cancelada'
};
function receipt(t:Tenant,x:Averbacao){
  const simulated=t.ambiente==='teste'||x.tp_amb_sefaz===2;
  const p=db.policies.find(p=>p.id===x.policy_id&&p.tenant_id===t.id);
  return [statusLabel[x.status]||x.status,simulated?'🧪 SIMULAÇÃO — Não comprova cobertura real':'',companyCard(t),
    'Documento: '+(x.tipo_documento||'Fiscal')+' '+(x.numero_documento||'—')+(x.serie_documento?' • Série '+x.serie_documento:''),
    p?'Ramo: '+p.ramo+'\nApólice: '+p.numero_apolice:'',
    'Protocolo: '+(x.protocolo_interno_averbacao||'—'),'Averbação: '+(x.numero_averbacao||'—'),
    'Data/hora: '+when(x)+' (São Paulo)',x.codigo_resposta?'Código: '+x.codigo_resposta:'',
    x.status!=='SUCESSO'&&x.mensagem_resposta?'Motivo: '+x.mensagem_resposta.slice(0,400):''].filter(Boolean).join('\n');
}
export function selection(input:string,ids:string[],multiple:boolean){
  if(input.toLowerCase()==='todas')return ids;
  if(!/^\d+(?:\s*,\s*\d+)*$/.test(input))return [];
  const items=[...new Set(input.split(',').map(v=>ids[Number(v)-1]))];
  return items.every(Boolean)&&(multiple||items.length===1)?items:[];
}
function authorized(chat:number,phone:string){
  return db.tenants.filter(t=>telegramTenantEligible(t)&&db.botContacts.some(x=>x.tenant===t.id && x.status==='ATIVO' && x.chat===chat && x.phone===phone));
}
function destinations(tenants:Tenant[],xml:string){
  const doc=XMLParserService.parse(xml);
  return tenants.map(t=>{
    const policies=ConnectorFiscalService.resolveAutomaticPolicies(t.id,doc.tipoDocumento,doc.dataEmissao,resolveRcvInput(doc)).filter(p=>{
      const policy=db.policies.find(v=>v.id===p.id && v.tenant_id===t.id);
      if(!policy)return false;
      const m=AverbacaoService.matchOwner(t,policy,doc);
      return m.isEmitente||m.matchedByFuncao||m.matchedByBypass;
    });
    return {t,policies};
  }).filter(d=>d.policies.length);
}
function submit(chat:number,phone:string,xml:string,ref:string,ids:string[]){
  const options=destinations(authorized(chat,phone),xml);
  const results=ids.map(id=>{
    const dest=options.find(d=>d.t.id===id);
    if(!dest)return 'Destino indisponível. Envio cancelado para essa empresa.';
    const {t,policies}=dest;
    const person=db.botContacts.find(c=>c.tenant===id && c.chat===chat && c.phone===phone && c.status==='ATIVO')!;
    try{
      const [r]=DocumentIngestionService.processXmlBatch({tenant_id:id,source:'TELEGRAM',
        app_base_url:process.env.PUBLIC_API_URL||'http://localhost:3000',
        files:[{filename:'documento.xml',xml_content:xml,external_id:'telegram:'+ref+':'+person.id}],policies});
      const lines=r.tentativas.map(a=>{
        const record=db.averbacoes.find(v=>v.id===a.averbacao_id && v.tenant_id===id && v.ambiente===t.ambiente);
        return record?receipt(t,record):companyCard(t)+'\nRamo: '+a.ramo+'\nStatus: '+a.status+'\nCódigo: '+a.codigo;
      });
      return '📋 Retorno do envio\nEnviado por: '+person.name+'\n\n'+(r.duplicate?'⚠️ Documento duplicado — nenhuma nova averbação.\n'+companyCard(t)+'\nConsulte o registro original.':lines.join('\n\n')||company(t)+' • sem confirmação.');
    }catch{return company(t)+' • processamento inconclusivo. Consulte antes de reenviar.'}
  });
  return results.join('\n\n');
}
export const menu='📋 Menu principal\nEnvie um XML ou escolha uma opção abaixo.';
const finish=(message:string)=>message+'\n\n'+menu;
const ask='🏢 Vincular empresa\nInforme o CNPJ da transportadora (14 caracteres, com ou sem pontuação).';
const search='🔎 Como deseja consultar?\nEscolha um filtro abaixo ou digite o nº do documento, protocolo, número de averbação ou DD/MM/AAAA [HH:mm] (São Paulo).';
const list=(ts:Tenant[],page=0)=>ts.slice(page*8,page*8+8).map((t,i)=>(page*8+i+1)+'. '+company(t)+
  (ts.some(other=>other.id!==t.id&&sameCnpj(other.cnpj,t.cnpj))?' • cadastro '+t.id:'')).join('\n');
const yes=(text:string)=>/^sim$/i.test(text);
const no=(text:string)=>/^n[aã]o$/i.test(text);
function ownAnalyses(chat:number,phone:string){
  return db.telegramCompanyRequests.filter(r=>r.chat===chat && r.phone===phone && r.ambiente===telegramEnvironment());
}
function ownContacts(chat:number,phone:string){
  return db.botContacts.filter(c=>c.chat===chat&&c.phone===phone&&db.tenants.some(t=>t.id===c.tenant&&t.ambiente===telegramEnvironment()));
}
function overview(chat:number,phone:string){
  const contacts=[...new Map(ownContacts(chat,phone).sort((a,b)=>a.updated.localeCompare(b.updated))
    .map(c=>[c.tenant,c])).values()];
  const lines=contacts.map(c=>{
    const t=db.tenants.find(t=>t.id===c.tenant)!;
    const status=c.status==='ATIVO'?(telegramTenantEligible(t)?'AUTORIZADO':'INDISPONÍVEL / BLOQUEADO'):c.status;
    return (status==='AUTORIZADO'?'✅ ':status==='PENDENTE'?'⏳ ':'⚠️ ')+status+'\n'+companyCard(t);
  });
  const analyses=[...new Map(ownAnalyses(chat,phone).sort((a,b)=>a.updated.localeCompare(b.updated)).map(r=>[r.cnpj,r])).values()];
  for(const r of analyses.filter(r=>r.status!=='ATIVO'))lines.push(r.cnpj+' • análise '+r.status);
  return lines.length?'🏢 Meus CNPJs ('+lines.length+'):\n'+lines.slice(0,30).join('\n\n')+
    (lines.length>30?'\nHá outros registros. Consulte seu ADM.':''):'Você ainda não possui vínculos.';
}
function inputCommand(value:string){
  const key=value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const labels:Record<string,string>={
    'vincular outro cnpj':'/empresa','solicitar outro cnpj':'/empresa','solicitar vinculo':'/empresa',
    'meus cnpjs':'/empresas','consultar averbacao':'/consultar','enviar xml':'/enviar','cancelar':'/cancelar'
  };
  return Object.prototype.hasOwnProperty.call(labels,key)?labels[key]:value;
}
export interface BotInput {chat:number;name:string;text?:string;phone?:string;xml?:string;ref:string;action?:string}
export function handle(input:BotInput):string{
  expireSessions();
  const {chat,ref,xml}=input;
  const text=input.action||inputCommand((input.text||'').trim());
  let s=sessions.get(chat);
  if(input.phone){
    const phone=normalizePhone(input.phone);
    if(!/^55[1-9]\d\d{8,9}$/.test(phone))return 'Compartilhe seu número brasileiro com DDD.';
    s={phone,expires:Date.now()+15*60000,attempts:s?.attempts||0};
    sessions.set(chat,s);
    for(const c of db.botContacts)if(c.phone===phone && !c.chat && c.status==='ATIVO' && db.tenants.some(t=>t.id===c.tenant&&telegramTenantEligible(t)))c.chat=chat;
    db.persist();
  }
  if(!s)return 'CONTACT';
  delete s.ui;
  const {phone,step}=s;
  const ts=authorized(chat,phone);
  const name=(input.name||'Usuário Telegram').slice(0,80);
  if(text==='/cancelar'){s.step=undefined;return finish('Operação cancelada.')}
  if(text==='/menu'&&step?.kind!=='choose'){s.step=undefined;return menu}
  if(input.phone || text==='/start'){
    s.step=undefined;
    if(!ts.length && !ownContacts(chat,phone).length && !ownAnalyses(chat,phone).length){
      s.step={kind:'cnpj'};return ask;
    }
    return finish(overview(chat,phone));
  }
  if(step?.kind==='choose' && (xml || text.startsWith('/'))){
    return 'Há um XML aguardando escolha. Escolha as empresas ou use /cancelar antes de iniciar outra operação.';
  }
  if(text==='/empresa'){s.step={kind:'cnpj'};return ask}
  if(text==='/empresas'){s.step=undefined;return finish(overview(chat,phone))}
  if(text==='/enviar'){
    s.step=undefined;
    return finish(ts.length?'Envie o arquivo XML. Vou identificar as empresas autorizadas e apólices compatíveis.':'Solicite um vínculo em /empresa e aguarde a aprovação.');
  }
  if(xml){
    s.step=undefined;
    if(!ts.length)return finish('Solicite acesso em /empresa.');
    const candidates=destinations(ts,xml);
    const ids=candidates.map(d=>d.t.id);
    if(!ids.length)return finish('Nenhuma empresa autorizada com apólice compatível. Confira o CNPJ, o documento e as regras no portal.');
    if(ids.length===1)return finish(submit(chat,phone,xml,ref,ids));
    s.step={kind:'choose',ids,xml,ref,selected:[]};
    return choiceText(s.step,ts);
  }
  const records=visibleRecords(ts);
  const show=(a:Averbacao)=>receipt(ts.find(t=>t.id===a.tenant_id)!,a);
  if(text==='/consultar'){
    if(!ts.length){s.step=undefined;return finish('Nenhuma empresa autorizada para consultar. Solicite um vínculo em /empresa.')}
    const last=records.find(a=>a.status==='SUCESSO');
    s.step={kind:ts.length===1?'search':'scope',ids:ts.map(t=>t.id)};
    return (last?'📋 Última averbação com sucesso\n'+show(last):'Sem averbação com sucesso.')+
      '\n\n'+(ts.length===1?search:'🏢 Selecione a empresa para consultar\nEscolha o número ou Todas.\n'+list(ts));
  }
  if(step?.kind==='cnpj'){
    if(++s.attempts>5){s.step=undefined;return finish('Limite de consultas de cadastro. Aguarde a sessão expirar.')}
    if(!isCnpjFormatValid(text)||!/^[a-z0-9.\/\s-]+$/i.test(text))return 'CNPJ inválido. '+ask;
    const cnpj=normalizeCnpj(text);
    const existing=ownAnalyses(chat,phone).find(r=>r.cnpj===cnpj&&r.status==='PENDENTE');
    if(existing){s.step=undefined;return finish('Já existe pedido de análise pendente para '+cnpj+'. Aguarde o ADM.')}
    const matches=db.tenants.filter(t=>telegramTenantEligible(t)&&sameCnpj(t.cnpj,cnpj));
    if(!matches.length&&db.tenants.some(t=>t.ambiente===telegramEnvironment()&&t.status==='ATIVO'&&['SEGURADORA','CORRETORA'].includes(t.role)&&sameCnpj(t.cnpj,cnpj))){s.step=undefined;return finish('Conta de gestão: utilize /gestao e o código de vínculo gerado no portal.')}
    if(matches.length!==1){
      if(telegramEnvironment()!=='teste'){
        s.step=undefined;
        return finish('Cadastro indisponível ou ambíguo. Solicite a regularização pela seguradora/corretora ou ADM.');
      }
      s.step={kind:'analysis',cnpj};
      return '⚠️ Cadastro não localizado ou ambíguo\nCNPJ: '+formatCnpj(cnpj)+'\nDeseja solicitar análise ao ADM? Sim ou Não';
    }
    const t=matches[0];
    if(ts.includes(t)){s.step=undefined;return finish('✅ Você já está autorizado.\n'+companyCard(t))}
    s.step={kind:'confirm',id:t.id,cnpj};return '🏢 Cadastro localizado\n'+companyCard(t)+'\n\nConfirma o vínculo? Sim ou Não';
  }
  if(step?.kind==='analysis'){
    if(no(text)){s.step={kind:'cnpj'};return ask}
    if(!yes(text))return 'Responda Sim ou Não.';
    s.step=undefined;
    if(telegramEnvironment()!=='teste')return finish('Solicitação de análise disponível somente em homologação.');
    if(ownAnalyses(chat,phone).some(r=>r.cnpj===step.cnpj&&r.status==='PENDENTE'))return finish('Pedido de análise já pendente.');
    if(ownAnalyses(chat,phone).filter(r=>r.status==='PENDENTE').length>=10)return finish('Já há 10 análises pendentes. Aguarde a decisão do ADM.');
    const now=new Date().toISOString();
    db.telegramCompanyRequests.push({id:randomUUID(),ambiente:telegramEnvironment(),cnpj:step.cnpj,phone,chat,name,status:'PENDENTE',created:now,updated:now});
    db.persist();
    return finish('Pedido de análise pendente para '+step.cnpj+'. O ADM verificará o cadastro. Nenhuma averbação foi liberada para esse CNPJ.');
  }
  if(step?.kind==='confirm'){
    if(no(text)){s.step={kind:'cnpj'};return ask}
    if(!yes(text))return 'Responda Sim ou Não.';
    s.step=undefined;
    const t=db.tenants.find(t=>t.id===step.id&&telegramTenantEligible(t)&&sameCnpj(t.cnpj,step.cnpj));
    if(!t)return finish('Cadastro indisponível. Solicite novamente em /empresa.');
    if(ts.includes(t))return finish(company(t)+' • Você já está autorizado.');
    const old=db.botContacts.find(c=>c.tenant===t.id&&c.phone===phone&&['PENDENTE','ATIVO'].includes(c.status));
    if(old && old.chat!==chat)return finish('Solicite revisão do vínculo ao ADM.');
    if(!old){
      db.botContacts.push({id:randomUUID(),tenant:t.id,phone,chat,name,status:'PENDENTE',updated:new Date().toISOString()});
      db.persist();
    }
    return finish('⏳ Pedido de vínculo pendente\n'+companyCard(t)+'\nPeça ao ADM para aprovar em Usuários → Números autorizados. Avisaremos aqui.');
  }
  if(step?.kind==='scope'||step?.kind==='choose'){
    if(input.action?.startsWith('ui:page:')){
      step.page=Number(input.action.slice(8));return step.kind==='choose'?choiceText(step,ts):'🏢 Selecione a empresa para consultar\n'+step.ids.slice(step.page*8,step.page*8+8).map((id,i)=>{const t=ts.find(t=>t.id===id);return (step.page!*8+i+1)+'. '+(t?company(t):'Indisponível')}).join('\n');
    }
    if(step.kind==='choose'&&input.action?.startsWith('ui:toggle:')){
      const id=step.ids[Number(input.action.slice(10))];
      if(!id||!ts.some(t=>t.id===id))return choiceText(step,ts);
      const selected=step.selected||[];
      step.selected=selected.includes(id)?selected.filter(x=>x!==id):[...selected,id];
      return choiceText(step,ts);
    }
    if(step.kind==='choose'&&input.action==='ui:all'){
      step.selected=step.ids.filter(id=>ts.some(t=>t.id===id));return choiceText(step,ts);
    }
    const ids=step.kind==='choose'&&input.action==='ui:submit'?step.selected||[]:selection(text,step.ids,step.kind==='choose');
    if(!ids.length)return 'Escolha inválida. Informe um número da lista ou Todas.';
    if(step.kind==='scope'){s.step={kind:'search',ids,view:'filters'};return search}
    s.step=undefined;
    return finish(submit(chat,phone,step.xml,step.ref,ids));
  }
  if(step?.kind==='search'){
    const scoped=records.filter(a=>step.ids.includes(a.tenant_id));
    if(!ts.some(t=>step.ids.includes(t.id))){s.step=undefined;return finish('Nenhuma empresa autorizada para consultar.')}
    const results=(found:Averbacao[],recent=false)=>{
      step.results=[];step.view='results';
      if(found.length>5&&!recent)return found.length+' resultados. Refine com horário ou protocolo.\n'+search;
      const items=found.slice(0,5);
      step.results=items.map(a=>a.id).filter(Boolean);
      if(!items.length)return '🔎 Nenhum resultado.\n'+search;
      if(items.length===1)return show(items[0]);
      return '🔎 '+(recent?'Últimos documentos':items.length+' resultados')+'\n'+items.map(a=>
        (a.numero_documento||'—')+' • '+a.status+' • '+when(a)+'\n'+ts.find(t=>t.id===a.tenant_id)!.razao_social).join('\n\n')+'\n\nToque em um documento para abrir a ficha.';
    };
    const action=input.action;
    if(action==='ui:filters'){step.view='filters';delete step.mode;delete step.results;return search}
    if(action==='ui:recent')return results(scoped,true);
    if(action?.startsWith('ui:filter:')){
      step.mode=action.slice(10) as SearchStep['mode'];step.view='input';
      const label=step.mode==='doc'?'número do documento fiscal':step.mode==='avb'?'número da averbação':'protocolo';
      return '🔎 Digite o '+label+'.';
    }
    if(action==='ui:date'||action?.startsWith('ui:month:')){
      delete step.mode;
      step.month=action==='ui:date'?today().slice(0,7):action.slice(9);
      step.view='calendar';return '📅 Selecione uma data\n'+monthLabel(step.month)+' • horário de São Paulo';
    }
    if(action?.startsWith('ui:day:')){
      step.day=action.slice(7);step.view='hours';
      return '🕒 '+brDay(step.day)+'\nSelecione uma hora ou consulte o dia inteiro.';
    }
    if(action==='ui:dayall'&&step.day){
      const found=scoped.filter(a=>when(a).startsWith(brDay(step.day!)));
      if(found.length>5){step.view='hours';return found.length+' resultados. Refine selecionando uma hora.'}
      return results(found);
    }
    if(action?.startsWith('ui:hour:')&&step.day){
      step.hour=action.slice(8);
      const found=scoped.filter(a=>when(a).startsWith(brDay(step.day!)+' '+step.hour+':'));
      if(found.length>5){step.view='minutes';return '🕒 '+brDay(step.day)+' às '+step.hour+'h\n'+found.length+' resultados. Selecione o minuto.'}
      return results(found);
    }
    if(action?.startsWith('ui:minute:')&&step.day&&step.hour)
      return results(scoped.filter(a=>when(a).startsWith(brDay(step.day!)+' '+step.hour+':'+action.slice(10))));
    if(action?.startsWith('ui:result:')){
      const id=step.results?.[Number(action.slice(10))];
      const a=id&&scoped.find(x=>x.id===id);
      return a?show(a):'Registro indisponível. Escolha outra consulta.';
    }
    if(action)return search;
    const byDate=/^\d{2}\/\d{2}\/\d{4}( \d{2}:\d{2})?$/.test(text);
    const same=(v?:string)=>!!v&&(v===text||(/^\d+$/.test(v)&&/^\d+$/.test(text)&&v.replace(/^0+(?=\d)/,'')===text.replace(/^0+(?=\d)/,'')));
    const found=scoped.filter(a=>byDate?when(a).startsWith(text):!!text&&(
      step.mode==='doc'?same(a.numero_documento):step.mode==='avb'?a.numero_averbacao===text:
      step.mode==='protocol'?a.protocolo_interno_averbacao===text:
      same(a.numero_documento)||a.numero_averbacao===text||a.protocolo_interno_averbacao===text));
    return results(found);
  }
  return menu;
}
export function canReceive(chat:number){
  expireSessions();
  const s=sessions.get(chat);
  return !!s && authorized(chat,s.phone).length>0;
}

function visibleRecords(ts:Tenant[]){
  return db.averbacoes.filter(a=>ts.some(t=>t.id===a.tenant_id&&t.ambiente===a.ambiente))
    .sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp));
}
function choiceText(step:Extract<Step,{kind:'choose'}>,ts:Tenant[]){
  const options=destinations(ts,step.xml);
  const page=step.page||0;
  return '📄 Este XML possui mais de um destino possível.\nSelecione as empresas e confirme o envio (ou digite 1, 1,2 ou Todas).\n\n'+
    step.ids.slice(page*8,page*8+8).map((id,i)=>{
      const d=options.find(x=>x.t.id===id);
      return (step.selected?.includes(id)?'☑️ ':'◻️ ')+(page*8+i+1)+'. '+(d?company(d.t)+' • '+d.policies.map(p=>p.ramo+' / apólice '+p.numero_apolice).join(', ')+(options.some(x=>x.t.id!==id&&sameCnpj(x.t.cnpj,d.t.cnpj))?' • cadastro '+id:''):'Destino indisponível');
    }).join('\n')+'\n\nSelecionados: '+(step.selected?.length||0)+' de '+step.ids.length;
}
const mainRows:ActionRow[]=[[['📄 Enviar XML','/enviar'],['🔎 Consultar averbação','/consultar']],
  [['🏢 Meus CNPJs','/empresas'],['➕ Vincular outro CNPJ','/empresa']],[['🏢 Gestão de carteira','/gestao']]];
const cancelRows:ActionRow[]=[[['✖ Cancelar','/cancelar']]];
const backRows:ActionRow[]=[[['↩ Outra consulta','ui:filters'],['🏠 Menu','/menu']]];
function rowsFor(chat:number,s:Session):ActionRow[]{
  const step=s.step,ts=authorized(chat,s.phone);
  if(step?.kind==='confirm'||step?.kind==='analysis')return [[['✅ Sim, confirmar','Sim'],['Não, corrigir','Não']],...cancelRows];
  if(step?.kind==='cnpj')return cancelRows;
  if(step?.kind==='scope'||step?.kind==='choose'){
    const page=step.page||0;
    const rows:ActionRow[]=step.ids.slice(page*8,page*8+8).flatMap<ActionRow>((id,i)=>{
      const t=ts.find(t=>t.id===id);if(!t)return [];
      const n=page*8+i;
      return [[[(step.kind==='choose'?(step.selected?.includes(id)?'☑️ ':'◻️ '):'')+(n+1)+'. '+t.razao_social.slice(0,35)+' • '+formatCnpj(t.cnpj),step.kind==='choose'?'ui:toggle:'+n:String(n+1)]]];
    });
    const pages:ActionRow=[];
    if(page>0)pages.push(['‹ Anterior','ui:page:'+(page-1)]);
    if((page+1)*8<step.ids.length)pages.push(['Próxima ›','ui:page:'+(page+1)]);
    if(pages.length)rows.push(pages);
    rows.push([['Todas as empresas',step.kind==='choose'?'ui:all':'Todas']]);
    if(step.kind==='choose'&&step.selected?.length)rows.push([['✅ Confirmar envio ('+step.selected.length+')','ui:submit']]);
    return [...rows,...cancelRows];
  }
  if(step?.kind==='search'){
    if(step.view==='calendar'&&step.month)return [...calendar(step.month),...backRows];
    if(step.view==='hours'&&step.day)return [[['Dia inteiro','ui:dayall']],...timeGrid(Array.from({length:24},(_,i)=>String(i).padStart(2,'0')),'ui:hour:'),...backRows];
    if(step.view==='minutes'&&step.day&&step.hour){
      const prefix=brDay(step.day)+' '+step.hour+':';
      const minutes=[...new Set(visibleRecords(ts).filter(a=>step.ids.includes(a.tenant_id)&&when(a).startsWith(prefix)).map(a=>when(a).slice(-2)))].sort();
      return [...timeGrid(minutes,'ui:minute:'),[['↩ Escolher outra hora','ui:day:'+step.day]],...backRows];
    }
    if(step.view==='input')return backRows;
    if(step.view==='results'&&step.results?.length){
      const records=visibleRecords(ts).filter(a=>step.ids.includes(a.tenant_id));
      const rows:ActionRow[]=step.results.flatMap<ActionRow>((id,i)=>{
        const a=records.find(x=>x.id===id);
        return a?[[[(a.numero_documento||'Doc.')+' • '+a.status+' • '+(ts.find(t=>t.id===a.tenant_id)?.razao_social||'').slice(0,22),'ui:result:'+i]]]:[];
      });
      return [...rows,...backRows];
    }
    return [[['📅 Data e hora','ui:date'],['📄 Nº documento','ui:filter:doc']],
      [['Nº averbação','ui:filter:avb'],['Protocolo','ui:filter:protocol']],
      [['🕘 Últimos documentos','ui:recent']],...backRows];
  }
  return mainRows;
}
// Cada teclado é descartável, vinculado à sessão e ao chat; os IDs de empresas e registros nunca vão no callback.
export function buttonsFor(chat:number){
  expireSessions();
  const s=sessions.get(chat);if(!s)return undefined;
  const nonce=randomBytes(12).toString('hex'),actions:string[]=[];
  const rows=rowsFor(chat,s).map(row=>row.map(([text,action])=>{
    const style=action==='Sim'||action==='ui:submit'||text.startsWith('☑️')?'success':
      action==='/cancelar'?'danger':['/consultar','/enviar','ui:date','ui:recent'].includes(action)?'primary':undefined;
    return {text,callback_data:nonce+':'+(actions.push(action)-1),...(style?{style}:{})};
  }));
  s.ui={nonce,actions};
  return {inline_keyboard:rows};
}
export function takeButton(chat:number,data:string){
  expireSessions();
  const s=sessions.get(chat),match=/^([a-f0-9]{24}):(\d{1,3})$/.exec(data);
  if(!s?.ui||!match||match[1]!==s.ui.nonce)return undefined;
  const action=s.ui.actions[Number(match[2])];
  if(action&&action!=='noop')delete s.ui;
  return action;
}

