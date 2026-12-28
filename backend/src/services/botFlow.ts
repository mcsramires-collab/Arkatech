import { randomUUID } from 'crypto';
import { dbStore as db } from './dbStore';
import { telegramEnvironment, telegramTenantEligible } from './channelAccess';
import { normalizePhone } from './whatsappMessageService';
import { sameCnpj, normalizeCnpj, isCnpjFormatValid } from '../utils/cnpj';
import { XMLParserService } from './xmlParser';
import { ConnectorFiscalService } from './connectorFiscalService';
import { AverbacaoService } from './averbacao';
import { DocumentIngestionService } from './ingestion/documentIngestion';
import type { Averbacao, Tenant } from '../types';

type Step = {kind:'cnpj'} | {kind:'confirm';id:string;cnpj:string} | {kind:'analysis';cnpj:string} | {kind:'scope';ids:string[]} |
  {kind:'search';ids:string[]} | {kind:'choose';ids:string[];xml:string;ref:string};
type Session={expires:number;phone:string;step?:Step;attempts:number};
const sessions=new Map<number,Session>();
export function expireSessions(){
  for(const [id,s] of sessions) if(s.expires<=Date.now()) sessions.delete(id);
}
const date=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const when=(x:Averbacao)=>date.format(new Date(x.timestamp)).replace(',','');
const company=(t:Tenant)=>t.razao_social+' • '+t.cnpj+' • '+t.ambiente;
function receipt(t:Tenant,x:Averbacao){
  const simulated=t.ambiente==='teste'||x.tp_amb_sefaz===2;
  return [company(t),simulated?'SIMULAÇÃO':'',x.status,'Doc. '+(x.numero_documento||'—'),
    'Protocolo '+(x.protocolo_interno_averbacao||'—'),'Averbação '+(x.numero_averbacao||'—'),when(x)].filter(Boolean).join(' | ');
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
    const policies=ConnectorFiscalService.resolveAutomaticPolicies(t.id,doc.tipoDocumento,doc.dataEmissao).filter(p=>{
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
        return a.ramo+' • '+(record?receipt(t,record):company(t)+' • '+a.status)+' • '+a.codigo;
      });
      return 'Enviado por '+person.name+'\n'+(r.duplicate?company(t)+' • duplicado. Consulte o original.':lines.join('\n')||company(t)+' • sem confirmação.');
    }catch{return company(t)+' • processamento inconclusivo. Consulte antes de reenviar.'}
  });
  return results.join('\n\n');
}
export const menu='Envie um XML ou escolha uma opção:\n/consultar — consultar averbação\n/empresas — meus CNPJs\n/empresa — vincular outro CNPJ\n/cancelar — cancelar operação.';
const finish=(message:string)=>message+'\n\n'+menu;
const ask='Informe o CNPJ da transportadora (14 caracteres, com ou sem pontuação).';
const search='Digite o protocolo, número de averbação ou DD/MM/AAAA [HH:mm] (São Paulo).';
const list=(ts:Tenant[])=>ts.map((t,i)=>(i+1)+'. '+company(t)+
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
    return company(t)+' • '+status;
  });
  const analyses=[...new Map(ownAnalyses(chat,phone).sort((a,b)=>a.updated.localeCompare(b.updated)).map(r=>[r.cnpj,r])).values()];
  for(const r of analyses.filter(r=>r.status!=='ATIVO'))lines.push(r.cnpj+' • análise '+r.status);
  return lines.length?'Meus CNPJs ('+lines.length+'):\n'+lines.slice(0,30).join('\n')+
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
export interface BotInput {chat:number;name:string;text?:string;phone?:string;xml?:string;ref:string}
export function handle(input:BotInput):string{
  expireSessions();
  const {chat,ref,xml}=input;
  const text=inputCommand((input.text||'').trim());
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
  const {phone,step}=s;
  const ts=authorized(chat,phone);
  const name=(input.name||'Usuário Telegram').slice(0,80);
  if(text==='/cancelar'){s.step=undefined;return finish('Operação cancelada.')}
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
    s.step={kind:'choose',ids,xml,ref};
    return 'Este XML possui mais de um destino possível. Escolha os CNPJs pelo número da lista (1, 1,2 ou Todas). Use /cancelar para sair.\n'+candidates.map(({t,policies},i)=>(i+1)+'. '+company(t)+' • '+policies.map(p=>p.ramo+' / apólice '+p.numero_apolice).join(', ')+
      (candidates.some(d=>d.t.id!==t.id&&sameCnpj(d.t.cnpj,t.cnpj))?' • cadastro '+t.id:'')).join('\n');
  }
  const records=db.averbacoes.filter(a=>ts.some(t=>t.id===a.tenant_id&&t.ambiente===a.ambiente))
    .sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp));
  const show=(a:Averbacao)=>receipt(ts.find(t=>t.id===a.tenant_id)!,a);
  if(text==='/consultar'){
    if(!ts.length){s.step=undefined;return finish('Nenhuma empresa autorizada para consultar. Solicite um vínculo em /empresa.')}
    const last=records.find(a=>a.status==='SUCESSO');
    s.step={kind:ts.length===1?'search':'scope',ids:ts.map(t=>t.id)};
    return (last?'Última averbação com sucesso\n'+show(last):'Sem averbação com sucesso.')+
      '\nPara continuar, '+(ts.length===1?search:'escolha o número ou Todas.\n'+list(ts))+'\n/cancelar para sair.';
  }
  if(step?.kind==='cnpj'){
    if(++s.attempts>5){s.step=undefined;return finish('Limite de consultas de cadastro. Aguarde a sessão expirar.')}
    if(!isCnpjFormatValid(text)||!/^[a-z0-9.\/\s-]+$/i.test(text))return 'CNPJ inválido. '+ask;
    const cnpj=normalizeCnpj(text);
    const existing=ownAnalyses(chat,phone).find(r=>r.cnpj===cnpj&&r.status==='PENDENTE');
    if(existing){s.step=undefined;return finish('Já existe pedido de análise pendente para '+cnpj+'. Aguarde o ADM.')}
    const matches=db.tenants.filter(t=>telegramTenantEligible(t)&&sameCnpj(t.cnpj,cnpj));
    if(matches.length!==1){
      if(telegramEnvironment()!=='teste'){
        s.step=undefined;
        return finish('Cadastro indisponível ou ambíguo. Solicite a regularização pela seguradora/corretora ou ADM.');
      }
      s.step={kind:'analysis',cnpj};
      return 'Não encontrei um cadastro único disponível para '+cnpj+'. Deseja solicitar análise ao ADM? Sim ou Não';
    }
    const t=matches[0];
    if(ts.includes(t)){s.step=undefined;return finish(company(t)+' • Você já está autorizado.')}
    s.step={kind:'confirm',id:t.id,cnpj};return company(t)+'\nConfirma o vínculo? Sim ou Não';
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
    return finish('Pedido pendente para '+company(t)+'. Peça ao ADM para aprovar em Usuários → Números autorizados. Avisaremos aqui.');
  }
  if(step?.kind==='scope'||step?.kind==='choose'){
    const ids=selection(text,step.ids,step.kind==='choose');
    if(!ids.length)return 'Escolha inválida. Informe um número da lista ou Todas.';
    if(step.kind==='scope'){s.step={kind:'search',ids};return search}
    s.step=undefined;
    return finish(submit(chat,phone,step.xml,step.ref,ids));
  }
  if(step?.kind==='search'){
    const byDate=/^\d{2}\/\d{2}\/\d{4}( \d{2}:\d{2})?$/.test(text);
    const found=records.filter(a=>step.ids.includes(a.tenant_id) && (byDate?when(a).startsWith(text):
      !!text && [a.numero_averbacao,a.protocolo_interno_averbacao].includes(text)));
    if(found.length>5)return found.length+' resultados. Refine com horário ou protocolo.';
    return finish(found.length?found.map(show).join('\n'):'Nenhum resultado. '+search);
  }
  return menu;
}
export function canReceive(chat:number){
  expireSessions();
  const s=sessions.get(chat);
  return !!s && authorized(chat,s.phone).length>0;
}
