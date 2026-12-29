import {createHash} from 'crypto';
import {dbStore as db} from './dbStore';
import {actorForLink,portfolioBrokers,PortfolioError,type PortfolioActor} from './portfolioAccess';
import {draftFor,editable,editableFields,fieldLabels,missingFields,operationChoices,ramoChoices,updateDraft,submitDraft,resolveManaged,readDocument,type PortfolioDraft} from './portfolioIntake';

const titles:Record<string,string>={CRIAR_CLIENTE:'Novo cadastro de segurado',EDITAR_CLIENTE:'Alterar cadastro',EDITAR_APOLICE:'Alterar apólice',CRIAR_COBERTURA_ADICIONAL:'Adicionar cobertura',EDITAR_COBERTURA_ADICIONAL:'Alterar cobertura'};
const revision=(d:PortfolioDraft)=>createHash('sha256').update(JSON.stringify([d.updated,d.history.length,d.status,d.fields,d.leaderId,d.document?.sha256])).digest('hex');
function scope(chat:number,input:any){
  if(typeof input?.link!=='string'||input.link.length>80||typeof input.draft!=='string'||input.draft.length>80)throw new PortfolioError(400,'Ficha inválida.');
  const actor=actorForLink(chat,input.link);
  return {actor,draft:draftFor(actor,input.draft)};
}
function view(a:PortfolioActor,d:PortfolioDraft){
  let writable=false;
  try{editable(a,d.id);writable=true}catch{}
  const insurer=db.insurers.find(i=>i.id===d.insurerId);
  const leader=db.brokers.find(b=>b.id===d.leaderId);
  const selectLeader=writable&&a.role==='SEGURADORA'&&d.action==='CRIAR_CLIENTE';
  const leaders=selectLeader?portfolioBrokers(a,d.insurerId).filter(b=>b.partner!=='ASSESSORIA').map(b=>({id:b.id,name:b.name})):[];
  const leaderValid=!!leader&&(!selectLeader||leaders.some(b=>b.id===d.leaderId));
  const needs=missingFields(d);
  const fields=editableFields(d).map(key=>{
    const target=d.action==='EDITAR_CLIENTE'?db.tenants.find(t=>t.id===d.targetId):d.action==='EDITAR_APOLICE'?db.policies.find(p=>p.id===d.targetId):d.action==='EDITAR_COBERTURA_ADICIONAL'?db.policyCoverageValues.find(v=>v.id===d.targetId):undefined;
    const current=(target as Record<string,unknown>|undefined)?.[key];
    const existing=typeof current==='boolean'?(current?'sim':'não'):current===undefined||current===null?'':String(current);
    const value=d.fields[key]??(key.startsWith('vigencia_')?existing.slice(0,10):existing);
    const suggested=key==='lmi'&&!value&&d.limits?.lmi!==undefined?String(d.limits.lmi):undefined;
    const options=key==='tipo_operacao'?operationChoices:key==='ramo'?ramoChoices:key==='desconta_lmi'?[['Sim','sim'],['Não','não']]:undefined;
    return {key,label:fieldLabels[key]||key,value,suggested,options,missing:needs.includes(key),extracted:!!value&&d.extractedValues?.[key]===value,
      group:['cnpj','razao_social','nome_fantasia','contato_nome','contato_email','contato_telefone_fixo','contato_celular','tipo_operacao'].includes(key)?'Segurado':key==='valor'||key==='desconta_lmi'?'Cobertura':'Apólice',
      type:options?'select':key.startsWith('vigencia_')?'date':key==='contato_email'?'email':key==='lmi'||key==='valor'?'money':'text'};
  });
  return {title:titles[d.action]||'Ficha',status:d.status,environment:d.env,role:a.role,revision:revision(d),writable,fields,selectLeader,leaders,
    leaderId:leaderValid?d.leaderId||'':'',leaderName:leaderValid?leader?.nome_fantasia||leader?.razao_social||leader?.nome||'':'',
    leaderRequired:d.action==='CRIAR_CLIENTE',insurerName:insurer?.nome_fantasia||insurer?.razao_social||insurer?.nome||'',
    partial:a.role==='CORRETORA'&&d.action==='CRIAR_CLIENTE'&&d.status==='RASCUNHO',
    warnings:d.suggestions||[],document:d.document?{filename:d.document.filename,type:d.documentType}:null,
    invite:d.result?.invite};
}
export function openPortfolioMiniApp(chat:number,input:any){const {actor,draft}=scope(chat,input);return view(actor,draft)}
export function portfolioMiniAppDocument(chat:number,input:any){const {actor,draft}=scope(chat,input);return readDocument(actor,draft.id)}
export async function actPortfolioMiniApp(chat:number,input:any){
  const {actor,draft}=scope(chat,input);
  editable(actor,draft.id);
  if(input.revision!==revision(draft))throw new PortfolioError(409,'Ficha alterada. Reabra para revisar a versão atual.');
  const action=input.action;
  if(!['save','submit','approve','reject'].includes(action))throw new PortfolioError(400,'Ação inválida.');
  if(action==='submit'&&draft.status!=='RASCUNHO'||['approve','reject'].includes(action)&&(draft.status!=='PENDENTE'||actor.role!=='SEGURADORA'||!draft.approvalId))throw new PortfolioError(409,'Ação indisponível nesta situação.');
  if(action==='reject'){return view(actor,await resolveManaged(actor,draft.approvalId!,'REJEITADO'))}
  if(!input.values||typeof input.values!=='object'||Array.isArray(input.values))throw new PortfolioError(400,'Campos inválidos.');
  if(draft.document&&action!=='save'&&input.reviewed!==true)throw new PortfolioError(400,'Confirme a revisão do PDF antes de enviar.');
  if(draft.limits?.lmi!==undefined&&!draft.fields.lmi&&input.values.lmi&&input.limitReviewed!==true)throw new PortfolioError(400,'Confirme o LMI antes de salvar.');
  const values:Record<string,string>=Object.create(null);
  for(const [k,v] of Object.entries(input.values)){
    if(!editableFields(draft).includes(k)||typeof v!=='string')throw new PortfolioError(400,'Campo não permitido.');
    if(v!== (draft.fields[k]||''))values[k]=v;
  }
  const leader=input.leaderId;
  if(leader!==undefined&&(typeof leader!=='string'||leader.length>120))throw new PortfolioError(400,'Corretora inválida.');
  if(Object.keys(values).length||leader!==undefined&&leader!==draft.leaderId)updateDraft(actor,draft.id,values,leader===draft.leaderId?undefined:leader);
  if(action==='submit')await submitDraft(actor,draft.id);
  if(action==='approve')await resolveManaged(actor,draft.approvalId!,'APROVADO');
  return view(actor,draft);
}
