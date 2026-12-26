import { randomUUID } from 'crypto';
import { dbStore as db } from './dbStore';
import { allowed } from './channelAccess';
import { normalizePhone } from './whatsappMessageService';
import { sameCnpj } from '../utils/cnpj';
import { XMLParserService } from './xmlParser';
import { ConnectorFiscalService } from './connectorFiscalService';
import { AverbacaoService } from './averbacao';
import { DocumentIngestionService } from './ingestion/documentIngestion';
import type { Averbacao, Tenant } from '../types';

type Step = {kind:'cnpj'} | {kind:'confirm';id:string} | {kind:'scope';ids:string[]} |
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
function available(t:Tenant){
  return t.role==='TRANSPORTADOR' && t.status==='ATIVO' && t.conta_ativada &&
    t.ambiente===(process.env.TELEGRAM_ENV==='producao'?'producao':'teste') && allowed(t.id,'TELEGRAM');
}
function authorized(chat:number,phone:string){
  return db.tenants.filter(t=>available(t)&&db.botContacts.some(x=>x.tenant===t.id && x.status==='ATIVO' && x.chat===chat && x.phone===phone));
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
const menu='Envie um XML ou escolha /consultar, /empresa ou /cancelar.';
const ask='Informe o CNPJ da transportadora.';
const search='Digite o protocolo, número de averbação ou DD/MM/AAAA [HH:mm] (São Paulo).';
const list=(ts:Tenant[])=>ts.map((t,i)=>(i+1)+'. '+company(t)).join('\n');
export interface BotInput {chat:number;name:string;text?:string;phone?:string;xml?:string;ref:string}
export function handle(input:BotInput):string{
  expireSessions();
  const {chat,ref,xml}=input;
  const text=(input.text||'').trim();
  let s=sessions.get(chat);
  if(input.phone){
    const phone=normalizePhone(input.phone);
    if(!/^55[1-9]\d\d{8,9}$/.test(phone))return 'Compartilhe seu número brasileiro com DDD.';
    s={phone,expires:Date.now()+15*60000,attempts:s?.attempts||0};
    sessions.set(chat,s);
    for(const c of db.botContacts)if(c.phone===phone && !c.chat && c.status==='ATIVO' && db.tenants.some(t=>t.id===c.tenant&&available(t)))c.chat=chat;
    db.persist();
  }
  if(!s)return 'CONTACT';
  const {phone,step}=s;
  const ts=authorized(chat,phone);
  if(text==='/cancelar'){s.step=undefined;return 'Operação cancelada.'}
  if(text==='/empresa'||(!ts.length && step?.kind!=='cnpj' && step?.kind!=='confirm')){
    s.step={kind:'cnpj'};return ask;
  }
  if(input.phone || text==='/start'){s.step=undefined;return menu}
  if(xml){
    if(step?.kind==='choose')return 'Há um XML aguardando escolha. Escolha as empresas ou use /cancelar antes de enviar outro.';
    s.step=undefined;
    if(!ts.length)return 'Solicite acesso em /empresa.';
    const candidates=destinations(ts,xml).map(d=>d.t);
    const ids=candidates.map(t=>t.id);
    if(!ids.length)return 'Nenhuma empresa autorizada com apólice compatível. Confira o documento no portal.';
    if(ids.length===1)return submit(chat,phone,xml,ref,ids);
    s.step={kind:'choose',ids,xml,ref};
    return 'Qual empresa? Digite 1, 1,2 ou Todas. Use /cancelar para sair.\n'+list(candidates);
  }
  if(step?.kind==='cnpj'){
    if(++s.attempts>5)return 'Limite de consultas de cadastro. Aguarde a sessão expirar.';
    const matches=db.tenants.filter(t=>available(t)&&sameCnpj(t.cnpj,text));
    if(matches.length!==1)return 'Cadastro indisponível ou ambíguo. Confira o CNPJ ou solicite pré-autorização pelo ADM.';
    s.step={kind:'confirm',id:matches[0].id};return company(matches[0])+'\nConfirma? Sim ou Não';
  }
  if(step?.kind==='confirm'){
    if(/^n[aã]o$/i.test(text)){s.step={kind:'cnpj'};return ask}
    if(!/^sim$/i.test(text))return 'Responda Sim ou Não.';
    s.step=undefined;
    const t=db.tenants.find(t=>t.id===step.id&&available(t));
    if(!t)return 'Cadastro indisponível.';
    if(ts.includes(t))return menu;
    const old=db.botContacts.find(c=>c.tenant===t.id&&c.phone===phone&&['PENDENTE','ATIVO'].includes(c.status));
    if(old && old.chat!==chat)return 'Solicite revisão do vínculo ao ADM.';
    if(!old){
      db.botContacts.push({id:randomUUID(),tenant:t.id,phone,chat,name:input.name.slice(0,80),status:'PENDENTE',updated:new Date().toISOString()});
      db.persist();
    }
    return 'Pedido pendente. Peça ao ADM para aprovar em Usuários → Números autorizados. Avisaremos aqui.';
  }
  const records=db.averbacoes.filter(a=>ts.some(t=>t.id===a.tenant_id&&t.ambiente===a.ambiente))
    .sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp));
  const show=(a:Averbacao)=>receipt(ts.find(t=>t.id===a.tenant_id)!,a);
  if(text==='/consultar'){
    const last=records.find(a=>a.status==='SUCESSO');
    s.step={kind:ts.length===1?'search':'scope',ids:ts.map(t=>t.id)};
    return (last?'Última averbação com sucesso\n'+show(last):'Sem averbação com sucesso.')+
      '\nPara continuar, '+(ts.length===1?search:'escolha o número ou Todas.\n'+list(ts))+'\n/cancelar para sair.';
  }
  if(step?.kind==='scope'||step?.kind==='choose'){
    const ids=selection(text,step.ids,step.kind==='choose');
    if(!ids.length)return 'Escolha inválida. Informe um número da lista ou Todas.';
    if(step.kind==='scope'){s.step={kind:'search',ids};return search}
    s.step=undefined;
    return submit(chat,phone,step.xml,step.ref,ids);
  }
  if(step?.kind==='search'){
    const byDate=/^\d{2}\/\d{2}\/\d{4}( \d{2}:\d{2})?$/.test(text);
    const found=records.filter(a=>step.ids.includes(a.tenant_id) && (byDate?when(a).startsWith(text):
      !!text && [a.numero_averbacao,a.protocolo_interno_averbacao].includes(text)));
    if(found.length>5)return found.length+' resultados. Refine com horário ou protocolo.';
    return found.length?found.map(show).join('\n'):'Nenhum resultado. '+search;
  }
  return menu;
}
export function canReceive(chat:number){
  expireSessions();
  const s=sessions.get(chat);
  return !!s && authorized(chat,s.phone).length>0;
}
