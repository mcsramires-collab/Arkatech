import { resolveRcvInput } from './rcvInputService';
import { randomUUID, randomBytes } from 'crypto';
import { calendar, timeGrid, today, brDay, formatCnpj, monthLabel, type ActionRow } from './telegramPresentation';
import { dbStore as db } from './dbStore';
import { telegramEnvironment, telegramTenantEligible, matchesTelegramCompany } from './channelAccess';
import { normalizePhone } from './whatsappMessageService';
import { sameCnpj, normalizeCnpj, isCnpjFormatValid } from '../utils/cnpj';
import { XMLParserService } from './xmlParser';
import { ConnectorFiscalService } from './connectorFiscalService';
import { AverbacaoService } from './averbacao';
import { DocumentIngestionService } from './ingestion/documentIngestion';
import { miniAppUrl } from './telegramWebAppAuth';
import { fiscalKey, validateFiscalContent, maxDocuments, type TelegramDocument, type TelegramDocuments } from './telegramDocuments';
import type { Averbacao, Tenant } from '../types';

type SearchStep={kind:'search';ids:string[];view?:'filters'|'input'|'calendar'|'hours'|'minutes'|'results';mode?:'doc'|'protocol'|'avb';month?:string;day?:string;hour?:string;results?:string[]};
type BatchItem=TelegramDocument & {ids:string[]};
type BatchStep={kind:'batch';items:BatchItem[];issues:string[];review?:boolean};
type ManualStep={kind:'manual';field:'key'|'value'|'emission';data?:ReturnType<typeof fiscalKey>&{valorCarga?:number}};
type Step = {kind:'cnpj'} | {kind:'link-choice';cnpj:string;ids:string[];page?:number} | BatchStep | ManualStep | {kind:'confirm';id:string;cnpj:string} | {kind:'analysis';cnpj:string} | {kind:'scope';ids:string[];page?:number} |
  SearchStep | {kind:'choose';ids:string[];xml:string;ref:string;selected?:string[];page?:number};
type Session={expires:number;phone:string;step?:Step;attempts:number;ui?:{nonce:string;actions:string[]}};
const sessions=new Map<number,Session>();
export function expireSessions(){
  for(const [id,s] of sessions) if(s.expires<=Date.now()) sessions.delete(id);
}
const cash=(v:number|undefined)=>Number.isFinite(v)?Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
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
    'Valor da carga: '+cash(x.valor_carga),'IS considerada: '+cash(x.valor_considerado_averbacao),'Protocolo: '+(x.protocolo_interno_averbacao||'—'),'Averbação: '+(x.numero_averbacao||'—'),
    'Data/hora: '+when(x)+' (São Paulo)',x.codigo_resposta?'Código: '+x.codigo_resposta:'',
    x.status!=='SUCESSO'&&x.mensagem_resposta?'Motivo: '+x.mensagem_resposta.slice(0,400):''].filter(Boolean).join('\n');
}
export function selection(input:string,ids:string[],multiple:boolean){
  if(input.toLowerCase()==='todas')return ids;
  if(!/^\d+(?:\s*,\s*\d+)*$/.test(input))return [];
  const items=[...new Set(input.split(',').map(v=>ids[Number(v)-1]))];
  return items.every(Boolean)&&(multiple||items.length===1)?items:[];
}
export function verifiedTransportPhone(chat:number){
  const phones=[...new Set(db.botContacts.filter(c=>c.chat===chat&&['ATIVO','PENDENTE'].includes(c.status)&&db.tenants.some(t=>t.id===c.tenant&&telegramTenantEligible(t))).map(c=>c.phone))];
  return phones.length===1?phones[0]:undefined;
}
function resumeSession(chat:number){
  const current=sessions.get(chat);if(current)return current;
  const phone=verifiedTransportPhone(chat);if(!phone)return undefined;
  const restored:Session={phone,expires:Date.now()+15*60000,attempts:0};sessions.set(chat,restored);return restored;
}
export function transportIdle(chat:number){expireSessions();return !sessions.get(chat)?.step}
function authorized(chat:number,phone:string){
  return db.tenants.filter(t=>telegramTenantEligible(t)&&db.botContacts.some(x=>x.tenant===t.id && x.status==='ATIVO' && x.chat===chat && x.phone===phone));
}
function destinations(tenants:Tenant[],xml:string){
  const doc=XMLParserService.parse(xml);
  const exactEmissionTime=typeof doc.dataEmissao==='string'&&/T\d{2}:\d{2}/.test(doc.dataEmissao);
  return tenants.map(t=>{
    const policies=ConnectorFiscalService.resolveAutomaticPolicies(t.id,doc.tipoDocumento,doc.dataEmissao,resolveRcvInput(doc)).filter(p=>{
      const policy=db.policies.find(v=>v.id===p.id && v.tenant_id===t.id);
      if(!policy||policy.ramo==='RCV'&&xml.trimStart().startsWith('{')&&!exactEmissionTime)return false;
      const m=AverbacaoService.matchOwner(t,policy,doc);
      return m.isEmitente||m.matchedByFuncao||m.matchedByBypass;
    });
    return {t,policies};
  }).filter(d=>d.policies.length);
}
function submit(chat:number,phone:string,xml:string,ref:string,ids:string[],filename='documento.xml',compact=false){
  const options=destinations(authorized(chat,phone),xml);
  const results=ids.map(id=>{
    const dest=options.find(d=>d.t.id===id);
    if(!dest)return 'Destino indisponível. Envio cancelado para essa empresa.';
    const {t,policies}=dest;
    const person=db.botContacts.find(c=>c.tenant===id && c.chat===chat && c.phone===phone && c.status==='ATIVO')!;
    try{
      const [r]=DocumentIngestionService.processXmlBatch({tenant_id:id,source:'TELEGRAM',
        app_base_url:process.env.PUBLIC_API_URL||'http://localhost:3000',
        files:[{filename,xml_content:xml,external_id:'telegram:'+ref+':'+person.id}],policies});
      const lines=r.tentativas.map(a=>{
        const record=db.averbacoes.find(v=>v.id===a.averbacao_id && v.tenant_id===id && v.ambiente===t.ambiente);
        if(compact)return t.razao_social+' • '+a.ramo+' • '+(record?.status||a.status)+(record?' • IS considerada '+cash(record.valor_considerado_averbacao)+' • Protocolo '+(record.protocolo_interno_averbacao||'—')+' • Averbação '+(record.numero_averbacao||'—')+' • '+when(record)+(record.status!=='SUCESSO'&&record.mensagem_resposta?' • '+record.mensagem_resposta.slice(0,180):''):' • '+a.codigo);
        return record?receipt(t,record):companyCard(t)+'\nRamo: '+a.ramo+'\nStatus: '+a.status+'\nCódigo: '+a.codigo;
      });
      return '📋 Retorno do envio\nEnviado por: '+person.name+'\n\n'+(r.duplicate?'⚠️ Documento duplicado — nenhuma nova averbação.\n'+companyCard(t)+'\nConsulte o registro original.':lines.join('\n\n')||company(t)+' • sem confirmação.');
    }catch{return company(t)+' • processamento inconclusivo. Consulte antes de reenviar.'}
  });
  return results.join('\n\n');
}
// Shared with the signed Mini App: use precisely the same live channel permissions and engine.
export function webAppCompanies(chat:number){
  const phone=verifiedTransportPhone(chat);
  return phone?authorized(chat,phone):[];
}
export function webAppPreview(chat:number,content:string){
  validateFiscalContent(content);
  return destinations(webAppCompanies(chat),content).map(({t,policies})=>({id:t.id,name:t.razao_social,cnpj:t.cnpj,policies:policies.map(p=>({id:p.id,ramo:p.ramo}))}));
}
export function webAppSubmit(chat:number,content:string,ref:string,ids:string[]){
  const phone=verifiedTransportPhone(chat);
  if(!phone)throw Error('Vínculo indisponível. Solicite autorização novamente.');
  return submit(chat,phone,content,ref,ids,'ficha-manual.json');
}
export function webAppQuery(chat:number,filter:{company?:string;kind:string;value:string}){
  const companies=webAppCompanies(chat);
  const scoped=filter.company?companies.filter(t=>t.id===filter.company):companies;
  if(!scoped.length)throw Error('Empresa indisponível.');
  let found=visibleRecords(scoped);
  if(filter.kind==='date'){
    const m=/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(filter.value);
    if(!m)throw Error('Selecione uma data válida.');
    const prefix=m[3]+'/'+m[2]+'/'+m[1]+(m[4]?' '+m[4]+':'+m[5]:'');
    found=found.filter(a=>when(a).startsWith(prefix));
  }else{
    if(!['document','protocol','averbacao'].includes(filter.kind)||!filter.value||filter.value.length>100)throw Error('Informe um identificador válido.');
    const v=filter.value.trim().toLowerCase(),normalize=(n:string)=>filter.kind==='document'&&/^\d+$/.test(n)?n.replace(/^0+(?=\d)/,''):n;
    found=found.filter(a=>normalize(String(filter.kind==='document'?a.numero_documento:filter.kind==='protocol'?a.protocolo_interno_averbacao:a.numero_averbacao).toLowerCase())===normalize(v));
  }
  return {count:found.length,records:found.length>5?[]:found.map(a=>receipt(scoped.find(t=>t.id===a.tenant_id)!,a))};
}
export const menu='📋 Menu principal\nEnvie XML, ZIP, PDF, TXT ou escolha uma opção abaixo.';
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
    'meus cnpjs':'/empresas','consultar averbacao':'/consultar','enviar xml':'/enviar','enviar documentos':'/enviar','enviar lote':'/lote','averbacao manual':'/manual','cancelar':'/cancelar'
  };
  return Object.prototype.hasOwnProperty.call(labels,key)?labels[key]:value;
}
function batchText(b:BatchStep,ts:Tenant[]){
  const rows=b.items.map((d,i)=>{
    const doc=XMLParserService.parse(d.content);
    const names=d.ids.map(id=>ts.find(t=>t.id===id)?.razao_social||'indisponível');
    return (i+1)+'. '+doc.tipoDocumento+' '+doc.numeroDocumento+' • '+cash(doc.valorCarga)+' • '+(names.length?names.join(' / '):'sem destino compatível')+(d.reviewRequired?'\n⚠ OCR — confira chave '+doc.chaveDocumento+' • emitente '+doc.cnpjEmitente+' • emissão '+doc.dataEmissao+'; valor acima precisa de revisão.':'');
  });
  return '📦 Ficha de envio • '+b.items.length+' documento(s)\n'+rows.join('\n')+
    (b.issues.length?'\n\n⚠️ Arquivos não incluídos:\n'+b.issues.slice(0,8).join('\n')+(b.issues.length>8?'\n… e mais '+(b.issues.length-8):''):'')+
    '\n\nAnexe mais arquivos ou confirme. Documentos com múltiplas empresas só seguem para todas se você confirmar essa opção.'+(b.items.some(x=>x.reviewRequired)?'\n⚠ Se algum dado OCR estiver incorreto, cancele e use a ficha manual.':'');
}
function addBatch(b:BatchStep,incoming:TelegramDocuments,ts:Tenant[]){
  b.issues.push(...incoming.issues);b.issues=b.issues.slice(0,50);
  for(const d of incoming.items){
    if(b.items.length>=maxDocuments||b.items.reduce((n,x)=>n+Buffer.byteLength(x.content),0)+Buffer.byteLength(d.content)>10*1024*1024){b.issues.push('Limite de 25 documentos ou 10 MiB de conteúdo. Envie o restante em outro lote.');break}
    const otherBytes=[...sessions.values()].reduce((n,s)=>n+(s.step?.kind==='batch'?s.step.items.reduce((a,x)=>a+Buffer.byteLength(x.content),0):0),0);
    if(otherBytes+Buffer.byteLength(d.content)>40*1024*1024){b.issues.push('Fila temporária cheia. Confirme ou cancele e tente novamente.');break}
    try{validateFiscalContent(d.content);b.items.push({...d,ids:destinations(ts,d.content).map(x=>x.t.id)})}catch{b.issues.push(d.filename+': documento inválido.')}
  }
}
export interface BotInput {chat:number;name:string;text?:string;phone?:string;xml?:string;documents?:TelegramDocuments;ref:string;action?:string}
export function handle(input:BotInput):string{
  expireSessions();
  const {chat,ref,xml}=input;
  let text=input.action||inputCommand((input.text||'').trim());
  const original=sessions.get(chat);
  let s=original||resumeSession(chat);
  if(!input.action&&/^\/start(?:@[a-z0-9_]+)?$/i.test(text))text='/start';
  if(!input.action&&!s?.step&&!input.phone&&!xml&&!input.documents&&!text.startsWith('/'))text='/start';
  if(input.phone){
    const phone=normalizePhone(input.phone);
    if(!/^55[1-9]\d\d{8,9}$/.test(phone))return 'Compartilhe seu número brasileiro com DDD.';
    s={phone,expires:Date.now()+15*60000,attempts:s?.attempts||0};
    sessions.set(chat,s);
    for(const c of db.botContacts)if(c.phone===phone && !c.chat && c.status==='ATIVO' && db.tenants.some(t=>t.id===c.tenant&&telegramTenantEligible(t)))c.chat=chat;
    db.persist();
  }
  if(!s)return 'CONTACT';
  s.expires=Date.now()+15*60000;
  delete s.ui;
  const {phone,step}=s;
  const ts=authorized(chat,phone);
  const name=(input.name||'Usuário Telegram').slice(0,80);
  if(text==='/cancelar'){s.step=undefined;return finish('Operação cancelada.')}
  if(text==='/menu'&&step?.kind!=='choose'&&step?.kind!=='batch'){s.step=undefined;return menu}
  if(input.phone || text==='/start'){
    s.step=undefined;
    if(!ts.length && !ownContacts(chat,phone).length && !ownAnalyses(chat,phone).length){
      s.step={kind:'cnpj'};return ask;
    }
    return finish(overview(chat,phone));
  }
  if(step?.kind==='choose' && (xml || input.documents || text.startsWith('/'))){
    return 'Há um XML aguardando escolha. Escolha as empresas ou use /cancelar antes de iniciar outra operação.';
  }
  if(step?.kind==='batch'){
    if(input.documents||xml){
      if(!ts.length){s.step=undefined;return finish('Vínculo indisponível. Solicite acesso em /empresa.')}
      const incoming=input.documents||{items:[{filename:'documento.xml',content:xml!,ref}],issues:[]};
      addBatch(step,incoming,ts);return batchText(step,ts);
    }
    if(input.action==='batch:unique'||input.action==='batch:all'||input.action?.startsWith('batch:company:')){
      const companyIds=[...new Set(step.items.flatMap(d=>d.ids))];
      const chosen=input.action.startsWith('batch:company:')?companyIds[Number(input.action.slice(14))]:undefined;
      if(input.action.startsWith('batch:company:')&&!chosen)return batchText(step,ts);
      s.step=undefined;
      let skipped=0;const results:string[]=[];
      for(const d of step.items){
        const ids=chosen?d.ids.filter(id=>id===chosen):d.ids;
        if(!ids.length||(ids.length>1&&input.action==='batch:unique')){skipped++;results.push('⏭ '+d.filename+' — '+(ids.length?'destino ambíguo':'sem destino selecionado compatível'));continue}
        try{const doc=XMLParserService.parse(d.content);results.push('📄 '+doc.tipoDocumento+' '+doc.numeroDocumento+' • '+d.filename+'\n'+submit(chat,phone,d.content,d.ref,ids,d.filename,true))}catch{results.push('⚠ '+d.filename+' — processamento inconclusivo; consulte antes de reenviar.')}
      }
      return finish('📦 Lote concluído • '+step.items.length+' documentos • '+skipped+' não enviados\n'+results.join('\n\n'));
    }
    return batchText(step,ts);
  }
  if(input.documents){
    if(!ts.length)return finish('Solicite acesso em /empresa.');
    const b:BatchStep={kind:'batch',items:[],issues:[]};s.step=b;addBatch(b,input.documents,ts);return batchText(b,ts);
  }
  if(text==='/lote'){
    if(!ts.length)return finish('Solicite acesso em /empresa.');
    s.step={kind:'batch',items:[],issues:[]};
    return '📦 Envio em lote\nAnexe até 25 documentos (XML, PDF, TXT, CSV ou um ZIP). Você pode enviar vários arquivos separadamente. Depois confirme a ficha.';
  }
  if(text==='/manual'){
    if(!ts.length)return finish('Solicite acesso em /empresa.');
    s.step={kind:'manual',field:'key'};
    return '📝 Averbação manual • 1/3\nInforme a chave de acesso fiscal (44 posições). Identificarei tipo, emitente, série e número.';
  }
  if(step?.kind==='manual'&&!text.startsWith('/')){
    try{
      if(step.field==='key'){step.data=fiscalKey(text);step.field='value';return '📝 Averbação manual • 2/3\n'+step.data.tipoDocumento+' '+step.data.numeroDocumento+' • '+formatCnpj(step.data.cnpjEmitente)+'\nInforme o valor da carga em reais (ex.: 1500,00).'}
      if(step.field==='value'){
        if(!/^\d{1,12}(?:[.,]\d{1,2})?$/.test(text))throw Error('Informe um valor sem separador de milhar, com até duas casas decimais.');
        const value=Number(text.replace(',','.'));if(!(value>0))throw Error('Valor deve ser maior que zero.');
        step.data!.valorCarga=value;step.field='emission';return '📝 Averbação manual • 3/3\nInforme a emissão real: DD/MM/AAAA HH:mm (horário de São Paulo).';
      }
      const m=/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(text);
      if(!m||Number(m[4])>23||Number(m[5])>59)throw Error('Informe data e hora válidas.');
      const day=m[3]+'-'+m[2]+'-'+m[1],stamp=day+'T'+m[4]+':'+m[5]+':00-03:00';
      if(!Number.isFinite(Date.parse(stamp))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('Data inválida.');
      const content=JSON.stringify({...step.data,dataEmissao:stamp});validateFiscalContent(content);
      const b:BatchStep={kind:'batch',items:[],issues:[]};s.step=b;addBatch(b,{items:[{filename:'ficha-manual.json',content,ref}],issues:[]},ts);return batchText(b,ts)+'\nA ficha não substitui o XML autorizado; regras que exigirem dados adicionais poderão recusar.';
    }catch(e){return e instanceof Error?e.message:'Dados inválidos.'}
  }
  if(text==='/empresa'){s.step={kind:'cnpj'};return ask}
  if(text==='/empresas'){s.step=undefined;return finish(overview(chat,phone))}
  if(text==='/enviar'){
    s.step=undefined;
    return finish(ts.length?'Anexe XML, PDF, TXT, CSV ou ZIP. Para vários arquivos, use 📦 Enviar lote. Para digitar, use 📝 Averbação manual.':'Solicite um vínculo em /empresa e aguarde a aprovação.');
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
    const registered=db.tenants.filter(t=>t.ambiente===telegramEnvironment()&&t.role==='TRANSPORTADOR'&&matchesTelegramCompany(t,cnpj));
    const matches=registered.filter(t=>telegramTenantEligible(t));
    if(!registered.length&&db.tenants.some(t=>t.ambiente===telegramEnvironment()&&t.status==='ATIVO'&&['SEGURADORA','CORRETORA'].includes(t.role)&&sameCnpj(t.cnpj,cnpj))){s.step=undefined;return finish('Conta de gestão: utilize /gestao e o código de vínculo gerado no portal.')}
    if(matches.length>1){
      // Do not grant anything here. User chooses exact tenant and its admin decides.
      s.step={kind:'link-choice',cnpj,ids:matches.map(t=>t.id)};
      return '🏢 Mais de um cadastro corresponde ao CNPJ neste ambiente. Selecione o cadastro correto para solicitar aprovação. Nenhum vínculo foi concedido.\n'+list(matches);
    }
    if(!matches.length){
      const why=registered.length?'Cadastro encontrado neste ambiente, mas indisponível para Telegram (ativação, situação ou canal bloqueado).':'Cadastro não localizado neste ambiente do Telegram.';
      if(telegramEnvironment()!=='teste'){s.step=undefined;return finish(why+' Solicite regularização ao ADM.')}
      s.step={kind:'analysis',cnpj};
      return '⚠️ '+why+'\nCNPJ: '+formatCnpj(cnpj)+'\nDeseja solicitar análise ao ADM? Sim ou Não';
    }
    const t=matches[0];
    if(ts.includes(t)){s.step=undefined;return finish('✅ Você já está autorizado.\n'+companyCard(t))}
    s.step={kind:'confirm',id:t.id,cnpj};return '🏢 Cadastro localizado\n'+companyCard(t)+'\n\nConfirma o vínculo? Sim ou Não';
  }
  if(step?.kind==='link-choice'){
    if(input.action?.startsWith('ui:page:')){step.page=Number(input.action.slice(8));return 'Selecione o cadastro correto.'}
    const ids=selection(text,step.ids,false);if(ids.length!==1)return 'Selecione somente um cadastro.';
    const t=db.tenants.find(t=>t.id===ids[0]&&telegramTenantEligible(t)&&matchesTelegramCompany(t,step.cnpj));
    if(!t){s.step=undefined;return finish('Cadastro indisponível. Solicite novamente em /empresa.')}
    if(ts.includes(t)){s.step=undefined;return finish('✅ Você já está autorizado.\n'+companyCard(t))}
    s.step={kind:'confirm',id:t.id,cnpj:step.cnpj};return '🏢 Cadastro localizado\n'+companyCard(t)+'\nConfirma o vínculo? Sim ou Não';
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
    const t=db.tenants.find(t=>t.id===step.id&&telegramTenantEligible(t)&&matchesTelegramCompany(t,step.cnpj));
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
  const s=resumeSession(chat);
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
const mainRows:ActionRow[]=[[['📄 Enviar documentos','/enviar'],['🔎 Consultar averbação','/consultar']],
  [['📦 Enviar lote','/lote'],['📝 Averbação manual','/manual']],
  [['🏢 Meus CNPJs','/empresas'],['➕ Vincular outro CNPJ','/empresa']],[['🏢 Gestão de carteira','/gestao']]];
const cancelRows:ActionRow[]=[[['✖ Cancelar','/cancelar']]];
const backRows:ActionRow[]=[[['↩ Outra consulta','ui:filters'],['🏠 Menu','/menu']]];
function rowsFor(chat:number,s:Session):ActionRow[]{
  const step=s.step,ts=authorized(chat,s.phone);
  if(step?.kind==='batch'){
    const rows:ActionRow[]=[];
    if(step.items.some(d=>d.ids.length===1))rows.push([['✅ Enviar destinos únicos','batch:unique']]);
    if(step.items.some(d=>d.ids.length>1))rows.push([['✅ Enviar a todos os destinos compatíveis','batch:all']]);
    const companies=[...new Set(step.items.flatMap(d=>d.ids))];
    if(companies.length>1){
      companies.slice(0,12).forEach((id,i)=>{
        const t=ts.find(t=>t.id===id);
        if(t)rows.push([[('Enviar para '+t.razao_social+' ('+step.items.filter(d=>d.ids.includes(id)).length+' docs)').slice(0,64),'batch:company:'+i]]);
      });
    }
    return [...rows,...cancelRows];
  }
  if(step?.kind==='manual')return cancelRows;
  if(step?.kind==='link-choice'){
    const page=step.page||0;
    const rows:ActionRow[]=step.ids.slice(page*8,page*8+8).flatMap((id,i)=>{
      const t=db.tenants.find(t=>t.id===id&&telegramTenantEligible(t)&&matchesTelegramCompany(t,step.cnpj));
      return t?[[[(page*8+i+1)+'. '+t.razao_social.slice(0,28)+' • '+id.slice(-8),String(page*8+i+1)]] as ActionRow]:[];
    });
    const pages:ActionRow=[];if(page>0)pages.push(['‹ Anterior','ui:page:'+(page-1)]);if((page+1)*8<step.ids.length)pages.push(['Próxima ›','ui:page:'+(page+1)]);if(pages.length)rows.push(pages);
    return [...rows,...cancelRows];
  }
  if(step?.kind==='confirm'||step?.kind==='analysis')return [[['✅ Sim, confirmar','Sim'],['Não, corrigir','Não']],...cancelRows];
  if(step?.kind==='cnpj')return [[['🏢 Sou seguradora ou corretora','/gestao']],...cancelRows];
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
  const url=miniAppUrl();
  // A Web App button is available in a private conversation only, on a verified live link.
  const webRows=url&&!s.step&&authorized(chat,s.phone).length?[[{text:'📋 Abrir ficha e consulta',web_app:{url}}],...rows]:rows;
  return {inline_keyboard:webRows};
}
export function takeButton(chat:number,data:string){
  expireSessions();
  const s=sessions.get(chat),match=/^([a-f0-9]{24}):(\d{1,3})$/.exec(data);
  if(!s?.ui||!match||match[1]!==s.ui.nonce)return undefined;
  const action=s.ui.actions[Number(match[2])];
  if(action&&action!=='noop')delete s.ui;
  return action;
}


