import { randomUUID, createHash, randomBytes, createCipheriv, createDecipheriv } from 'crypto';
import { pdfText } from './portfolioPdf';
import { dbStore as db } from './dbStore';
import { normalizeCnpj, isCnpjFormatValid, sameCnpj } from '../utils/cnpj';
import { normalizeRamo } from '../utils/ramo';
import { insuranceAmount } from '../utils/insuranceAmount';
import { extractFields } from './onboardingMigration';
import { aplicarAcaoDelegada, resolveRequiresApproval } from './delegatedActions';
import { createAndSendInsuredInvitation } from './insuredInvitationService';
import { actorFor, bad, deny, botEnabled, has, requireAccess, belongs, policies, portfolioInsurers, portfolioBrokers, validDay, PortfolioError, type PortfolioActor } from './portfolioAccess';
import type { ApprovalRequest, DelegationAction, Tenant, Policy } from '../types';

type DraftStatus='RASCUNHO'|'PENDENTE'|'APROVADO'|'REJEITADO'|'CANCELADO';
type Fields=Record<string,string>;
export interface PortfolioDraft {
  id:string;userId:string;tenantId:string;env:Tenant['ambiente'];insurerId:string;requesterBrokerId?:string;leaderId?:string;action:DelegationAction;
  targetId?:string;coverageId?:string;baseline?:string;fields:Fields;extractedValues?:Fields;suggestions?:string[];document?:{filename:string;sha256:string;sealed:string};
  limits?:{lmi?:number;lmg?:number;ambiguous?:number};documentType?:'APOLICE'|'PROPOSTA'|'DESCONHECIDO';
  status:DraftStatus;created:string;updated:string;approvalId?:string;resolvedBy?:string;notify?:boolean;result?:{tenantId?:string;policyId?:string;invite?:string;inviteReason?:string;inviteAttemptAt?:string};history:{by:string;at:string;action:string}[];
}
export const newFields=['cnpj','razao_social','contato_nome','contato_email','tipo_operacao','ramo','numero_apolice','vigencia_inicio','vigencia_fim','lmi'] as const;
export const fieldLabels:Record<string,string>={cnpj:'CNPJ do segurado',razao_social:'Razão social',contato_nome:'Nome do contato',contato_email:'E-mail de ativação',tipo_operacao:'Tipo de operação',ramo:'Ramo',numero_apolice:'Número da apólice',vigencia_inicio:'Início da vigência',vigencia_fim:'Fim da vigência',lmi:'LMI (R$)',nome_fantasia:'Nome fantasia',contato_telefone_fixo:'Telefone',contato_celular:'Celular',valor:'Valor da cobertura',desconta_lmi:'Desconta do LMI?'};
const fieldsFor=(action:DelegationAction):readonly string[]=>action==='CRIAR_CLIENTE'||action==='CRIAR_APOLICE'?newFields:
  action==='EDITAR_CLIENTE'?['razao_social','nome_fantasia','contato_nome','contato_telefone_fixo','contato_celular']:
  action==='EDITAR_APOLICE'?['numero_apolice','vigencia_inicio','vigencia_fim','lmi']:['valor','desconta_lmi'];
export function editableFields(d:PortfolioDraft){return fieldsFor(d.action)}
function checkAction(a:PortfolioActor,action:DelegationAction){
  if(action==='CRIAR_CLIENTE'||action==='CRIAR_APOLICE'){requireAccess(a,'clientes',true);requireAccess(a,'apolices',true)}
  else if(action==='EDITAR_CLIENTE')requireAccess(a,'clientes',true);
  else if(action==='EDITAR_APOLICE')requireAccess(a,'apolices',true);
  else requireAccess(a,'coberturas',true);
}
const history=(d:PortfolioDraft,a:PortfolioActor,action:string)=>{d.updated=new Date().toISOString();d.history.push({by:a.user.id,at:d.updated,action})};
function validInsurer(a:PortfolioActor,id:string){
  if(!portfolioInsurers(a).some(i=>i.id===id))deny();
}
function targetPolicy(d:PortfolioDraft){
  if(d.action==='EDITAR_APOLICE')return db.policies.find(p=>p.id===d.targetId);
  if(d.action==='CRIAR_COBERTURA_ADICIONAL')return db.policies.find(p=>p.id===d.targetId);
  if(d.action==='EDITAR_COBERTURA_ADICIONAL'){const val=db.policyCoverageValues.find(v=>v.id===d.targetId);return db.policies.find(p=>p.id===val?.policy_id)}
  return undefined;
}
function checkCoverage(d:PortfolioDraft){
  const p=targetPolicy(d);const c=db.insurerCoverages.find(c=>c.id===d.coverageId);
  if(!p||!c||c.insurer_id!==p.insurer_id||(c.ramo&&c.ramo!==p.ramo)||(!c.aplicar_todos_clientes&&c.tenant_id!==p.tenant_id))deny();
  if(db.policyCoverageValues.some(v=>v.policy_id===p!.id&&v.insurer_coverage_id===c!.id))bad('Cobertura já ativa.');
}
function fingerprint(d:PortfolioDraft){
  const p=targetPolicy(d);
  if(d.action==='EDITAR_CLIENTE'){const t=db.tenants.find(t=>t.id===d.targetId);return t?JSON.stringify(fieldsFor(d.action).map(k=>(t as any)[k])):''}
  if(d.action==='EDITAR_APOLICE')return p?JSON.stringify(fieldsFor(d.action).map(k=>(p as any)[k])):'';
  if(d.action==='EDITAR_COBERTURA_ADICIONAL'){const val=db.policyCoverageValues.find(v=>v.id===d.targetId);return val?JSON.stringify([val.valor,val.desconta_lmi]):''}
  return undefined;
}
function targetTenant(a:PortfolioActor,d:PortfolioDraft){
  if(d.action==='EDITAR_CLIENTE'){
    if(!policies(a).some(p=>p.tenant_id===d.targetId&&p.insurer_id===d.insurerId))deny();
    return d.targetId;
  }
  const policy=targetPolicy(d);
  if(d.action==='EDITAR_APOLICE'||d.action==='CRIAR_COBERTURA_ADICIONAL'||d.action==='EDITAR_COBERTURA_ADICIONAL'){
    if(!policy||!belongs(a,policy)||policy.insurer_id!==d.insurerId)deny();
    return policy!.tenant_id;
  }
  const matches=db.tenants.filter(t=>t.ambiente===a.tenant.ambiente&&t.role==='TRANSPORTADOR'&&sameCnpj(t.cnpj,d.fields.cnpj||''));
  if(matches.length>1)throw new PortfolioError(409,'Cadastro ambíguo. Revise no portal.');
  return matches[0]?.id;
}
export function beginDraft(a:PortfolioActor,insurerId:string,action:DelegationAction,targetId?:string,coverageId?:string){
  if(!botEnabled(a))deny();checkAction(a,action);validInsurer(a,insurerId);
  if(!['CRIAR_CLIENTE','EDITAR_CLIENTE','EDITAR_APOLICE','CRIAR_COBERTURA_ADICIONAL','EDITAR_COBERTURA_ADICIONAL'].includes(action))bad('Operação não suportada.');
  if(db.portfolioDrafts.filter(d=>d.userId===a.user.id&&['RASCUNHO','PENDENTE'].includes(d.status)).length>=10)bad('Finalize os rascunhos anteriores primeiro.');
  const now=new Date().toISOString();
  const d:PortfolioDraft={id:randomUUID(),userId:a.user.id,tenantId:a.tenant.id,env:a.tenant.ambiente,insurerId,requesterBrokerId:a.role==='CORRETORA'?a.owner:undefined,leaderId:a.role==='CORRETORA'&&db.brokers.find(b=>b.id===a.owner)?.partner_type!=='ASSESSORIA'?a.owner:undefined,action,targetId,coverageId,fields:{},status:'RASCUNHO',created:now,updated:now,history:[]};
  if(action!=='CRIAR_CLIENTE')targetTenant(a,d);
  if(action==='CRIAR_COBERTURA_ADICIONAL')checkCoverage(d);
  d.baseline=fingerprint(d);history(d,a,'CRIADO');
  db.portfolioDrafts.push(d);db.persist();return d;
}
function owns(a:PortfolioActor,d:PortfolioDraft){return a.user.id===d.userId&&a.tenant.id===d.tenantId&&a.tenant.ambiente===d.env}
function canReview(a:PortfolioActor,d:PortfolioDraft){return a.role==='SEGURADORA'&&a.owner===d.insurerId&&a.tenant.ambiente===d.env&&d.status!=='RASCUNHO'&&has(a,'delegacao_corretora')}
export function draftFor(a:PortfolioActor,id:string){
  const d=db.portfolioDrafts.find(d=>d.id===id);
  if(!d||(!owns(a,d)&&!canReview(a,d)))throw new PortfolioError(404,'Solicitação não localizada.');
  checkActionView(a,d.action);
  if(owns(a,d)){validInsurer(a,d.insurerId);if(d.action!=='CRIAR_CLIENTE')targetTenant(a,d)}
  return d;
}
function checkActionView(a:PortfolioActor,action:DelegationAction){
  if(action==='CRIAR_CLIENTE'||action==='EDITAR_CLIENTE')requireAccess(a,'clientes');
  else if(action==='EDITAR_APOLICE'||action==='CRIAR_APOLICE')requireAccess(a,'apolices');
  else requireAccess(a,'coberturas');
}
export function editable(a:PortfolioActor,id:string){
  const d=draftFor(a,id);checkAction(a,d.action);
  if(!(owns(a,d)&&d.status==='RASCUNHO'||canReview(a,d)&&d.status==='PENDENTE'&&has(a,'delegacao_corretora',true)))deny();return d;
}
export const operationChoices=[['Transportador','TRANSPORTADOR'],['Embarcador','EMBARCADOR'],['Transportador e embarcador','AMBOS']] as const;
export const ramoChoices=[['RCTR-C','RCTRC'],['RC-DC','RCDC'],['RC-V','RCV']] as const;
export function normalizeDraftValue(key:string,value:string):string {
  const v=value.trim();
  if(!v)return '';
  if(key==='tipo_operacao'){
    const normalized=v.toUpperCase();
    if(!operationChoices.some(([,code])=>code===normalized))bad('Selecione o tipo de operação.');
    return normalized;
  }
  if(key==='ramo'){
    const normalized=normalizeRamo(v);
    if(!normalized)bad('Selecione o ramo da apólice.');
    return normalized!;
  }
  if(key==='desconta_lmi'){
    const normalized=v.toLowerCase();
    if(!['sim','não','nao'].includes(normalized))bad('Selecione Sim ou Não.');
    return normalized==='sim'?'sim':'não';
  }
  if(key==='lmi'||key==='valor'){
    const normalized=insuranceAmount(v);
    if(normalized===undefined||(key==='lmi'&&Number(normalized)<=0))bad('Valor inválido. Exemplo: 1.500.000,00 (em reais).');
    return normalized!;
  }
  if(key==='vigencia_inicio'||key==='vigencia_fim'){
    const match=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
    const date=match?match[3]+'-'+match[2]+'-'+match[1]:v;
    if(!validDay(date))bad('Data inválida. Use DD/MM/AAAA.');
    return date;
  }
  return v;
}
export function updateDraft(a:PortfolioActor,id:string,values:Fields,leaderId?:string){
  const d=editable(a,id);
  if(!values||typeof values!=='object'||Array.isArray(values))bad('Campos inválidos.');
  const normalizedValues:Fields={};
  for(const [key,value] of Object.entries(values)){
    if(!fieldsFor(d.action).includes(key)||typeof value!=='string'||value.length>180||/[\x00-\x1f]/.test(value))bad('Campo não permitido.');
    normalizedValues[key]=normalizeDraftValue(key,value);
  }
  if(leaderId!==undefined){
    if(a.role!=='SEGURADORA'||!portfolioBrokers(a,d.insurerId).some(b=>b.id===leaderId&&b.partner!=='ASSESSORIA'))deny();
    d.leaderId=leaderId;
  }
  Object.assign(d.fields,normalizedValues);history(d,a,'CAMPOS_REVISADOS');
  const request=db.approvalRequests.find(r=>r.id===d.approvalId);
  if(request&&request.status==='PENDENTE')request.payload={...d.fields,portfolio_draft_id:d.id,leader_id:d.leaderId};
  db.persist();return d;
}
const key=()=>{
  const secret=process.env.ENCRYPTION_KEY;
  if(!secret||Buffer.byteLength(secret)<32)throw new PortfolioError(503,'Armazenamento protegido não configurado. Use o portal para enviar o documento.');
  return createHash('sha256').update(secret).digest();
};
function seal(buffer:Buffer){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv),data=Buffer.concat([cipher.update(buffer),cipher.final()]);
  return [iv,cipher.getAuthTag(),data].map(b=>b.toString('base64')).join('.');
}
function unseal(s:string){const [iv,tag,data]=s.split('.').map(x=>Buffer.from(x,'base64'));const dec=createDecipheriv('aes-256-gcm',key(),iv);dec.setAuthTag(tag);return Buffer.concat([dec.update(data),dec.final()])}
export async function analyzeDraft(a:PortfolioActor,id:string,filename:string,buffer:Buffer){
  let d=editable(a,id);
  if(d.action!=='CRIAR_CLIENTE'||!owns(a,d)||!botEnabled(a))deny();
  if(!filename.toLowerCase().endsWith('.pdf')||!buffer.length||buffer.length>5*1024*1024||buffer.subarray(0,5).toString()!=='%PDF-')bad('Envie PDF de até 5 MiB.');
  const revision=d.updated;
  const sealed=seal(buffer);
  let text:string;
  try{text=await pdfText(buffer)}catch{throw new PortfolioError(400,'Não foi possível ler este PDF. Preencha manualmente ou consulte o portal.')}
  if(!botEnabled(actorFor(a.user.id,a.tenant.id)))deny();
  d=editable(actorFor(a.user.id,a.tenant.id),id);
  if(d.updated!==revision)throw new PortfolioError(409,'Rascunho atualizado durante a leitura. Reenvie o documento.');
  const extracted=extractFields(text);
  const fields:Fields={};
  for(const k of ['cnpj','razao_social','numero_apolice','vigencia_inicio','vigencia_fim'] as const){
    const v=extracted.fields[k]?.value;if(v)fields[k]=v.slice(0,180);
  }
  if(extracted.ramos.length===1)fields.ramo=({'54':'RCTRC','55':'RCDC','59':'RCV'} as Record<string,string>)[extracted.ramos[0]];
  // Sugestão numérica separada por tipo; somente ação explícita do usuário
  // preenche o LMI. Se o PDF for substituído, o LMI anterior precisa ser revisto.
  d.documentType=extracted.type;
  d.limits={lmi:extracted.fields.lmi?.value,lmg:extracted.fields.lmg?.value,
    ambiguous:!extracted.fields.lmi&&!extracted.fields.lmg?extracted.fields.lmi_lmg?.value:undefined};
  delete d.fields.lmi;
  if(extracted.type==='PROPOSTA'&&!fields.numero_apolice)delete d.fields.numero_apolice;
  const formatted=(n:number)=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  d.suggestions=[...extracted.warnings,
    ...(d.limits.lmi!==undefined?['LMI identificado no PDF: '+formatted(d.limits.lmi)+'. Confira e confirme o campo LMI.']:[]),
    ...(d.limits.lmg!==undefined?['LMG identificado no PDF: '+formatted(d.limits.lmg)+'. Não equivale ao LMI.']:[]),
    ...(d.limits.ambiguous!==undefined?['Limite detectado sem tipo confirmado: '+formatted(d.limits.ambiguous)+'. Revise o documento.']:[]),
    ...(extracted.type==='PROPOSTA'?['Proposta não é uma apólice emitida; confira o número definitivo.']:[]),
    ...(d.limits.lmg!==undefined&&d.limits.lmi===undefined?['Foi identificado LMG, não LMI. Confirme o limite de indenização separadamente.']:[]),
    ...(extracted.fields.cnpjs_adicionais?['Há outros CNPJs no documento (por exemplo, corretora e seguradora). Nenhum foi vinculado automaticamente.']:[]),
    ...(extracted.ramos.length>1?['Mais de um ramo identificado. Selecione um ramo por solicitação.']:[]),
    ...(!text.trim()?['PDF sem texto extraível; OCR não habilitado. Preencha manualmente.']:[])];
  for(const [k,v] of Object.entries(d.extractedValues||{}))if(d.fields[k]===v&&!Object.hasOwn(fields,k))delete d.fields[k];
  d.extractedValues={...fields};d.fields={...d.fields,...fields};d.document={filename:filename.replace(/[^\w.-]/g,'_').slice(0,100),sha256:createHash('sha256').update(buffer).digest('hex'),sealed};history(d,a,'PDF_ANALISADO');db.persist();return d;
}
export function readDocument(a:PortfolioActor,id:string){
  const d=draftFor(a,id);if(!d.document)throw new PortfolioError(404,'Arquivo indisponível.');
  return {filename:d.document.filename,base64:unseal(d.document.sealed).toString('base64')};
}
export function publicDraft(d:PortfolioDraft){
  const {document,...safe}=d;return {...safe,document:document?{filename:document.filename,sha256:document.sha256}:undefined};
}
export function listDrafts(a:PortfolioActor){return db.portfolioDrafts.filter(d=>owns(a,d)||canReview(a,d)).filter(d=>{try{checkActionView(a,d.action);return true}catch{return false}}).slice(-100).reverse().map(publicDraft)}
export function cancelDraft(a:PortfolioActor,id:string){
  const d=editable(a,id);if(!owns(a,d)||d.status!=='RASCUNHO')deny();d.status='CANCELADO';delete d.document;history(d,a,'CANCELADO');db.persist();
}
export function missingFields(d:PortfolioDraft):string[]{
  if(d.action==='CRIAR_CLIENTE')return [...newFields.filter(k=>!d.fields[k]?.trim()),...(!d.leaderId?['leader']:[])];
  if(d.action==='CRIAR_COBERTURA_ADICIONAL'||d.action==='EDITAR_COBERTURA_ADICIONAL')return ['valor','desconta_lmi'].filter(k=>!d.fields[k]?.trim());
  return Object.values(d.fields).some(v=>v.trim())?[]:['ao menos um campo'];
}
function payloadFor(d:PortfolioDraft,a:PortfolioActor,requireComplete:boolean){
  const tenantId=targetTenant(a,d);
  const values={...d.fields};
  for(const k of ['tipo_operacao','ramo','desconta_lmi'] as const)if(values[k])values[k]=normalizeDraftValue(k,values[k]);
  if(d.action==='CRIAR_CLIENTE'){
    if(!isCnpjFormatValid(values.cnpj||'')||!values.razao_social?.trim())bad('Informe CNPJ e razão social válidos.');
    if(requireComplete&&missingFields(d).length)bad('Complete todos os campos obrigatórios antes de efetivar.');
    if(values.contato_email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.contato_email))bad('E-mail inválido.');
    if(values.tipo_operacao&&!['TRANSPORTADOR','EMBARCADOR','AMBOS'].includes(values.tipo_operacao))bad('Tipo de operação inválido.');
    if(values.ramo&&!normalizeRamo(values.ramo))bad('Ramo inválido.');
    // Não reatribuir seguradoras nem criar duplicidades/filiais involuntárias.
    if(tenantId&&db.policies.some(p=>p.tenant_id===tenantId&&p.ramo===normalizeRamo(values.ramo)&&p.status==='ATIVA'))throw new PortfolioError(409,'Já existe apólice ativa neste ramo. Utilize a jornada de renovação/migração no portal.');
    if(db.tenants.some(t=>t.ambiente===d.env&&t.role!=='TRANSPORTADOR'&&sameCnpj(t.cnpj,values.cnpj)))bad('CNPJ corresponde a uma empresa de gestão.');
    if(db.tenantCnpjsAdicionais.some(c=>c.status==='ATIVO'&&sameCnpj(c.cnpj,values.cnpj)&&db.tenants.some(t=>t.id===c.tenant_id&&t.ambiente===d.env)))bad('CNPJ adicional/filial. Revise no portal.');
  }else if(missingFields(d).length)bad('Informe os campos da alteração.');
  if(values.lmi!==undefined&&(!/^\d+(\.\d{1,2})?$/.test(values.lmi)||Number(values.lmi)<=0||Number(values.lmi)>1e12))bad('LMI inválido.');
  for(const k of ['vigencia_inicio','vigencia_fim'])if(values[k]&&!validDay(values[k]))bad('Vigência inválida.');
  const p=targetPolicy(d);
  const start=values.vigencia_inicio||p?.vigencia_inicio?.slice(0,10);
  const end=values.vigencia_fim||p?.vigencia_fim?.slice(0,10);
  if(start&&end&&start>end)bad('Fim de vigência anterior ao início.');
  if(d.action==='EDITAR_CLIENTE')return {...values,tenant_id:tenantId};
  if(d.action==='EDITAR_APOLICE')return {...values,policy_id:d.targetId,...(values.lmi?{lmi:Number(values.lmi)}:{})};
  if(d.action==='CRIAR_COBERTURA_ADICIONAL'||d.action==='EDITAR_COBERTURA_ADICIONAL'){
    if(d.action==='CRIAR_COBERTURA_ADICIONAL')checkCoverage(d);
    if(!/^\d+(\.\d{1,2})?$/.test(values.valor)||Number(values.valor)>1e12||!['sim','não','nao'].includes(values.desconta_lmi))bad('Valor/desconto inválido.');
    return {id:d.targetId,policy_id:d.targetId,insurer_coverage_id:d.coverageId,valor:Number(values.valor),desconta_lmi:values.desconta_lmi==='sim'};
  }
  return {...values,cnpj:normalizeCnpj(values.cnpj),ramo:normalizeRamo(values.ramo),lmi:Number(values.lmi),permitir_inativo_vencido:false,aceita_averbacao_como_destinatario:false};
}
function policyOutcome(d:PortfolioDraft,actor:PortfolioActor,request?:ApprovalRequest){
  checkAction(actor,d.action);
  const origin=actorFor(d.userId,d.tenantId);checkAction(origin,d.action);validInsurer(origin,d.insurerId);
  if(!db.portfolioLinks.some(l=>l.userId===origin.user.id&&l.tenantId===origin.tenant.id&&l.status==='ATIVO'&&l.env===d.env)||!botEnabled(origin))deny();
  const tenantId=targetTenant(origin,d);
  if(origin.role==='CORRETORA'){
    const permissions=resolveRequiresApproval(d.insurerId,origin.owner,tenantId,d.action);
    if(permissions.blocked)deny();
  }
  if(d.baseline!==undefined&&fingerprint(d)!==d.baseline)throw new PortfolioError(409,'Cadastro alterado desde a solicitação. Revise e envie novamente.');
  let brokerId=d.leaderId||d.requesterBrokerId||'';
  if(d.action==='CRIAR_CLIENTE'){
    validateLeader(actor,d);
    brokerId=d.leaderId!;
  }
  const payload=payloadFor(d,origin,true);
  if(d.action==='CRIAR_CLIENTE'){
    if(d.requesterBrokerId&&d.requesterBrokerId!==brokerId){
      const partner=db.brokers.find(b=>b.id===d.requesterBrokerId);
      Object.assign(payload,partner?.partner_type==='ASSESSORIA'?{assessoria_id:partner.id}:{co_broker_id:partner?.id});
    }
  }
  const result=aplicarAcaoDelegada(d.action,d.insurerId,brokerId,payload,{ambiente:d.env,deferPersist:true});
  if(!result.ok)throw new PortfolioError(result.codigo==='conflito'?409:400,result.mensagem);
  d.status='APROVADO';d.resolvedBy=actor.user.id;d.notify=!!request;d.result={tenantId:result.tenant?.id||tenantId,policyId:result.policy?.id,invite:result.cliente_novo?(d.env==='teste'&&!testInvitesEnabled()?'SIMULACAO_SEM_EMAIL':'PENDENTE'):undefined};
  history(d,actor,'EFETIVADO');
  if(request){request.status='APROVADO';request.resolved_at=d.updated;request.resolved_by=actor.user.id}
  db.persist();
  return {draft:d,tenant:result.cliente_novo?result.tenant as Tenant:undefined};
}
export function testInvitesEnabled(){return process.env.TEST_ACTIVATION_EMAIL_ENABLED?.trim().toLowerCase()==='true'}
function inviteEligibility(tenant:Tenant):string|undefined {
  const email=String(tenant.contato_email||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||/\.(invalid|test|localhost|example)$/i.test(email))return 'Informe um e-mail real no contato do segurado pelo portal.';
  const allowlist=process.env.TEST_ACTIVATION_EMAIL_ALLOWLIST?.trim();
  if(allowlist&&!allowlist.toLowerCase().split(/[\s,;]+/).includes(email))return 'Destinatário não está na lista de e-mails autorizados para teste.';
  if(!process.env.RESEND_API_KEY?.trim())return 'RESEND_API_KEY não configurada no servidor.';
  const publicUrl=process.env.PUBLIC_APP_URL?.trim();
  try{
    if(!publicUrl)throw Error();
    const url=new URL(publicUrl);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error();
  }catch{return 'Configure PUBLIC_APP_URL com o endereço HTTPS publicado do Portal do Segurado.'}
}
async function inviteIfNeeded(d:PortfolioDraft,tenant?:Tenant){
  if(!tenant||!d.result||tenant.ambiente!==d.env)return;
  if(d.env==='teste'){
    if(!testInvitesEnabled()){d.result.invite='SIMULACAO_SEM_EMAIL';delete d.result.inviteReason;db.persist();return}
    const reason=inviteEligibility(tenant);
    if(reason){d.result.invite='FALHOU';d.result.inviteReason=reason;db.persist();return}
  }else if(d.env!=='producao')return;
  d.result.inviteAttemptAt=new Date().toISOString();d.result.invite='PENDENTE';delete d.result.inviteReason;db.persist();
  try{
    const r=await createAndSendInsuredInvitation(tenant,tenant.contato_nome,tenant.contato_email,{replaceAllPending:d.env==='teste'});
    d.result.invite=r.enviado?'ENVIADO':'FALHOU';
    if(!r.enviado)d.result.inviteReason=r.motivo||'Não foi possível enviar o convite.';
  }catch{d.result.invite='FALHOU';d.result.inviteReason='Não foi possível gerar ou enviar o convite.'}
  db.persist();
}
// Reenvio no canal só para cadastro novo de teste ainda não ativado, com autorização atual
// e destinatário cadastrado no segurado (nunca um endereço arbitrário digitado no bot).
function resendTarget(a:PortfolioActor,d:PortfolioDraft):Tenant|undefined {
  if(d.env!=='teste'||a.tenant.ambiente!=='teste'||d.status!=='APROVADO'||d.action!=='CRIAR_CLIENTE'||!d.result?.invite||!d.result.tenantId||!d.result.policyId)return;
  if(!db.portfolioLinks.some(l=>l.userId===a.user.id&&l.tenantId===a.tenant.id&&l.status==='ATIVO'&&l.env==='teste'))return;
  if(!botEnabled(a)||!has(a,'clientes',true)||!has(a,'apolices',true)||(!owns(a,d)&&!(canReview(a,d)&&has(a,'delegacao_corretora',true))))return;
  if(!policies(a).some(p=>p.id===d.result!.policyId&&p.tenant_id===d.result!.tenantId&&p.insurer_id===d.insurerId&&p.status==='ATIVA'))return;
  return db.tenants.find(t=>t.id===d.result!.tenantId&&t.ambiente==='teste'&&t.role==='TRANSPORTADOR'&&t.status==='ATIVO');
}
function alreadyActivated(tenant:Tenant){return !!tenant.conta_ativada||db.tenantUsers.some(u=>u.tenant_id===tenant.id&&u.status==='ATIVO'&&!!u.password_hash)}
export function canResendDraftInvite(a:PortfolioActor,d:PortfolioDraft){
  const tenant=resendTarget(a,d);
  return !!tenant&&!alreadyActivated(tenant)&&testInvitesEnabled();
}
export async function resendDraftInvite(a:PortfolioActor,id:string){
  const d=draftFor(a,id),tenant=resendTarget(a,d);
  if(!tenant)throw new PortfolioError(403,'Reenvio indisponível para esta conta ou carteira.');
  if(alreadyActivated(tenant))bad('A conta do segurado já foi ativada.');
  if(!testInvitesEnabled())bad('Envio de convite de teste ainda não habilitado.');
  if(d.result?.inviteAttemptAt&&Date.now()-Date.parse(d.result.inviteAttemptAt)<60000)throw new PortfolioError(429,'Aguarde 1 minuto antes de solicitar outro convite.');
  history(d,a,'REENVIO_CONVITE');db.persist();
  await inviteIfNeeded(d,tenant);
  return d;
}
function validateLeader(a:PortfolioActor,d:PortfolioDraft) {
  if(!d.leaderId||!portfolioBrokers(a,d.insurerId).some(b=>b.id===d.leaderId&&b.partner!=='ASSESSORIA'))
    bad('Selecione uma corretora líder válida e vinculada à seguradora.');
}
export async function submitDraft(a:PortfolioActor,id:string){
  const d=editable(a,id);if(!owns(a,d)||d.status!=='RASCUNHO'||!botEnabled(a))deny();
  const tenantId=targetTenant(a,d);if(a.role==='CORRETORA'){
    const r=resolveRequiresApproval(d.insurerId,a.owner,tenantId,d.action);if(r.blocked)deny();
    if(d.action==='CRIAR_CLIENTE'&&db.brokers.find(b=>b.id===a.owner)?.partner_type!=='ASSESSORIA')validateLeader(a,d);
    payloadFor(d,a,false);
    const needs=r.requiresApproval||d.action==='CRIAR_CLIENTE'||d.action==='EDITAR_APOLICE';
    if(needs){
      const req:ApprovalRequest={id:randomUUID(),insurer_id:d.insurerId,broker_id:a.owner,action:d.action,payload:{...d.fields,portfolio_draft_id:d.id,leader_id:d.leaderId},status:'PENDENTE',created_at:new Date().toISOString()};
      d.approvalId=req.id;d.status='PENDENTE';history(d,a,'SOLICITADO');db.approvalRequests.push(req);db.persist();return d;
    }
  }
  const {tenant}=policyOutcome(d,a);await inviteIfNeeded(d,tenant);return d;
}
export async function resolveManaged(a:PortfolioActor,requestId:string,decision:'APROVADO'|'REJEITADO'){
  const d=db.portfolioDrafts.find(d=>d.approvalId===requestId);
  const req=db.approvalRequests.find(r=>r.id===requestId);
  if(!d||!req||d.insurerId!==a.owner||a.role!=='SEGURADORA'||d.env!==a.tenant.ambiente)deny();
  requireAccess(a,'delegacao_corretora',true);checkAction(a,d!.action);
  if(d!.status!=='PENDENTE'||req!.status!=='PENDENTE')throw new PortfolioError(409,'Solicitação já decidida.');
  if(decision==='REJEITADO'){
    d!.status='REJEITADO';d!.resolvedBy=a.user.id;d!.notify=true;history(d!,a,'REJEITADO');req!.status='REJEITADO';req!.resolved_at=d!.updated;req!.resolved_by=a.user.id;db.persist();return d!;
  }
  const {tenant}=policyOutcome(d!,a,req!);await inviteIfNeeded(d!,tenant);return d!;
}

