import { randomUUID } from 'crypto';
import { fiscalKey,validateFiscalContent } from './telegramDocuments';
import { webAppCompanies,webAppPreview,webAppSubmit,webAppQuery,type MiniAppQueryFilter } from './botFlow';

interface Draft {chat:number;content:string;expires:number;destinations:ReturnType<typeof webAppPreview>}
const drafts=new Map<string,Draft>();
const pending=new Map<number,string>();
const limit=1000,ttl=5*60_000;
export const listMiniAppCompanies=(chat:number)=>webAppCompanies(chat).map(t=>({id:t.id,name:t.razao_social,cnpj:t.cnpj,environment:t.ambiente}));
function purge(){
  for(const [id,d] of drafts)if(d.expires<=Date.now()){drafts.delete(id);if(pending.get(d.chat)===id)pending.delete(d.chat)}
}
export function manualFiscalContent(data:unknown){
  const x=data as Record<string,unknown>;
  if(!x||typeof x!=='object'||typeof x.key!=='string'||x.key.length>90||typeof x.amount!=='string'||typeof x.date!=='string'||typeof x.time!=='string')throw Error('Preencha chave, valor e emissão.');
  const key=fiscalKey(x.key);
  if(!/^\d{1,12}(?:[.,]\d{1,2})?$/.test(x.amount.trim()))throw Error('Informe o valor sem separador de milhar e com até duas casas decimais.');
  const valorCarga=Number(x.amount.trim().replace(',','.'));
  if(!(valorCarga>0))throw Error('O valor deve ser maior que zero.');
  const day=x.date,clock=x.time;
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(day)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('Informe a data e hora reais da emissão.');
  const content=JSON.stringify({...key,valorCarga,dataEmissao:day+'T'+clock+':00-03:00'});
  validateFiscalContent(content);return content;
}
export function prepareMiniApp(chat:number,form:unknown){
  purge();
  if(!listMiniAppCompanies(chat).length)throw Error('Nenhuma empresa autorizada. Solicite acesso pelo bot.');
  const content=manualFiscalContent(form),destinations=webAppPreview(chat,content);
  if(!destinations.length)throw Error('Nenhuma empresa autorizada com apólice compatível. Confira as informações ou envie o XML.');
  const previous=pending.get(chat);if(previous)drafts.delete(previous);
  if(drafts.size>=limit)throw Error('Fila de fichas cheia. Tente novamente em alguns minutos.');
  const ticket=randomUUID(),doc=JSON.parse(content);
  drafts.set(ticket,{chat,content,expires:Date.now()+ttl,destinations});pending.set(chat,ticket);
  return {ticket,document:{type:doc.tipoDocumento,key:doc.chaveDocumento,issuer:doc.cnpjEmitente,number:doc.numeroDocumento,series:doc.serie,amount:doc.valorCarga,emission:doc.dataEmissao},destinations:destinations.map(d=>({id:d.id,name:d.name,cnpj:d.cnpj,ramos:d.policies.map(p=>p.ramo)}))};
}
const fingerprint=(d:Draft['destinations'][number])=>d.policies.map(p=>p.id+':'+p.ramo).sort().join('|');
export function confirmMiniApp(chat:number,ticket:unknown,selected:unknown){
  purge();
  if(typeof ticket!=='string'||!Array.isArray(selected)||selected.length<1||selected.length>25||selected.some(id=>typeof id!=='string')||new Set(selected).size!==selected.length)throw Error('Selecione as empresas para confirmar.');
  const d=drafts.get(ticket);
  if(!d||d.chat!==chat||pending.get(chat)!==ticket)throw Error('Ficha expirada ou já enviada. Gere uma nova.');
  const live=webAppPreview(chat,d.content);
  if(selected.some(id=>{const before=d.destinations.find(t=>t.id===id),after=live.find(t=>t.id===id);return !before||!after||fingerprint(before)!==fingerprint(after)}))throw Error('Os destinos ou apólices mudaram. Revise uma nova ficha antes de enviar.');
  // Consumption precedes ingestion; concurrent/replayed confirmations never trigger another request.
  drafts.delete(ticket);pending.delete(chat);
  return webAppSubmit(chat,d.content,'miniapp:'+ticket,selected);
}
export function miniAppQueryFilter(filter:unknown):MiniAppQueryFilter{
  const x=filter as Record<string,unknown>;
  if(!x||typeof x.kind!=='string'||typeof x.value!=='string'||x.value.length>100||(x.company!==undefined&&typeof x.company!=='string'))throw Error('Filtro inválido.');
  return {company:x.company as string|undefined,kind:x.kind,value:x.value};
}
export function queryMiniApp(chat:number,filter:unknown,page:unknown=0){
  if(typeof page!=='number'||!Number.isSafeInteger(page)||page<0)throw Error('Filtro inválido.');
  return webAppQuery(chat,miniAppQueryFilter(filter),page);
}
