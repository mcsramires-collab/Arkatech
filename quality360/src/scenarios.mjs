import {need,check,guard,success,request,safeCode,Blocked,Failure} from './config.mjs';
import {identity,cte,cancelXml} from './fixtures.mjs';
import {invitation,activate,portalSmoke,browserTask} from './mail-browser.mjs';
import {telegramJourney} from './telegram.mjs';
import {join} from 'node:path';
const RCV_CONFIG={
  'rcv:documentos-aceitos':['CT-e'],'rcv:transporte-aceitos':['ETC','CTC','TAC','Transporte Próprio'],
  'rcv:replicacao-automatica':true,'rcv:exigir-tag':false,'rcv:exigir-tag-transporte':false,
  'rcv:composicao-v2':{
    modo:'automatico',referencia:'emissao',adicional:false,porTrajeto:false,placa:false,motorista:false,
    ...Object.fromEntries(['principal','averbacao','embarque'].map(k=>[k,Object.fromEntries(['padrao','municipal','intraestadual','interestadual'].map(p=>[p,{valor:'60',unidade:'Minutos'}]))])),
    publicacao:{valor:'60',unidade:'Minutos'},prazoMdfe:{regra:'nunca',dias:'2'},prazoOutros:{regra:'nunca',dias:'2'}
  }
};
const api='/api/v1';
const admin=api+'/admin';
// Resolve exclusively the configured leader; never substitute an arbitrary broker.
export function requireLeaderBroker(brokers,id){
  const broker=Array.isArray(brokers)?brokers.find(b=>b.id===id):undefined;
  need(broker,'QUALITY_BROKER_ID não localizado na base da API de teste. Informe o ID interno de uma corretora cadastrada.');
  need(broker.partner_type!=='ASSESSORIA','QUALITY_BROKER_ID aponta para uma assessoria. Selecione uma corretora líder ou parceiro AMBOS.');
  need(typeof broker.cnpj==='string'&&/^[A-Z0-9]{12}[0-9]{2}$/.test(broker.cnpj.replace(/[.\/\-\s]/g,'').toUpperCase()),'Corretora líder cadastrada sem CNPJ válido para seleção no portal. Corrija a ficha da corretora.');
  return broker;
}
export function suite(c,runId,dir,step) {
  let account,actor,accountError,attempted=false,uiAccount,uiAttempted=false;
  const accounts=[];
  const action=async(path,body,token,method='POST')=>success(c,path,{method,token,body});
  async function loginInsurer(){
    if(actor)return actor;
    need(c.insurerEmail && c.insurerPassword && c.insurerId && c.brokerId,'Seguradora e corretora exclusivas de teste não configuradas');
    const d=await action(api+'/auth/backoffice-login',{email:c.insurerEmail,senha:c.insurerPassword});
    check(d.usuario?.tipo==='SEGURADORA'&&d.usuario.insurer_id===c.insurerId&&d.access_token,'Credencial deve pertencer à seguradora de teste configurada');
    return actor=d.access_token;
  }
  async function getLeaderBroker(token){
    const d=await success(c,admin+'/brokers',{token});
    return requireLeaderBroker(d.brokers,c.brokerId);
  }
  async function setupAccount(second=false){
    need(c.emailTemplate?.includes('{id}')&&c.imapHost&&c.imapUser&&c.imapPassword&&c.mailFrom&&c.portal&&c.browser,'Configure alias único de e-mail, IMAP e navegador de homologação');
    const token=await loginInsurer();
    const acc=identity(c,runId);
    check(/^\S+@\S+\.\S+$/.test(acc.email)&&!acc.email.includes('{'),'Template de e-mail inválido');
    acc.policies={};
    const since=Date.now();
    await guard(c);
    await getLeaderBroker(token);
    step('Corretora líder de homologação confirmada na API');
    const lookup=await success(c,admin+'/tenants/lookup?cnpj='+acc.cnpj,{token});
    check(lookup.encontrado===false,'CNPJ sintético já existente: execute nova rodada');
    const d=await action(admin+'/insurer-clients',policyBody(acc,'RCTRC'),token);
    check(d.tenant?.ambiente==='teste'&&d.tenant.cnpj===acc.cnpj&&d.tenant.razao_social===acc.name&&d.policy?.tenant_id===d.tenant.id&&d.policy?.broker_id===c.brokerId&&d.policy?.insurer_id===c.insurerId,'Cadastro retornado não corresponde ao cenário sintético de teste');
    acc.id=d.tenant.id;acc.policies.RCTRC=d.policy.id;accounts.push(acc);
    check(d.convite?.enviado===true,'Cadastro criado, mas provedor não confirmou envio do convite');
    step('Cadastro sintético criado e convite enviado pelo sistema');
    const link=await invitation(c,acc.email,since);
    step('Convite localizado na caixa IMAP (sem usar token da API)');
    await activate(c,link,acc,join(dir,second?'portal-segurado-2.png':'portal-segurado.png'));
    step('Portal real: convite aberto, senha definida e login concluído');
    const auth=await action(api+'/auth/portal-login',{email:acc.email,senha:acc.password});
    const company=auth.empresas?.find(e=>e.tenant_id===acc.id&&e.conta_ativada&&e.papel==='Admin');
    check(company?.access_token,'Login HTTP não retornou o vínculo ativo de ADM');
    acc.token=company.access_token;
    const visible=await success(c,api+'/tenant/policies',{token:acc.token});
    check(visible.policies?.some(p=>p.id===acc.policies.RCTRC),'Apólice RCTR-C não está visível ao segurado');
    return acc;
  }
  function policyBody(acc,ramo) {
    return {cnpj:acc.cnpj,razao_social:acc.name,contato_nome:'Quality 360',contato_email:acc.email,ramo,
      numero_apolice:'Q360-'+acc.name.slice(9)+'-'+ramo,insurer_id:c.insurerId,broker_id:c.brokerId,lmi:100000,
      tipo_operacao:'TRANSPORTADOR',vigencia_inicio:new Date(Date.now()-86400000).toISOString(),vigencia_fim:new Date(Date.now()+86400000*30).toISOString()};
  }
  async function getAccount(){
    if(account)return account;
    if(attempted)throw new Blocked('Dependência cadastro/ativação falhou: '+accountError);
    attempted=true;
    try{account=await setupAccount();return account;}catch(e){accountError=e instanceof Blocked||e instanceof Failure?e.message:'erro externo';throw e;}
  }
  async function policy(a,ramo){
    if(!a.policies[ramo]){
      const d=await action(admin+'/insurer-clients',policyBody(a,ramo),await loginInsurer());
      check(d.tenant?.ambiente==='teste'&&d.tenant.id===a.id&&d.policy?.ramo===ramo,'Apólice não foi criada para o cadastro correto');
      a.policies[ramo]=d.policy.id;
      if(ramo==='RCV')await settings(a,ramo,RCV_CONFIG);
    }
    return a.policies[ramo];
  }
  async function settings(a,ramo,config) {await action(admin+'/policy-business-settings',{policy_id:a.policies[ramo],config},await loginInsurer(),'PUT');}
  async function send(a,doc,ramo='RCTRC'){
    const r=await request(c,api+'/averbar',{method:'POST',token:a.token,body:{ramo,xml_content:doc.xml}});
    step('Envio '+ramo+' — HTTP '+r.http+' / '+safeCode(r.data.codigo));
    return r;
  }
  async function list(a){const d=await success(c,api+'/averbacoes',{token:a.token});check(d.ambiente==='teste','Consulta não está em teste');return d.averbacoes||[];}
  async function accepted(a,doc,ramo='RCTRC'){
    const r=await send(a,doc,ramo);
    check(r.http===200&&r.data.status==='sucesso'&&r.data.averbacao_id&&r.data.protocolo_interno_averbacao,'Esperado SUCESSO com identificador e protocolo');
    const rows=await list(a);
    const row=rows.find(x=>x.id===r.data.averbacao_id);
    check(row?.status==='SUCESSO'&&row.policy_id===a.policies[ramo]&&row.chave_documento===doc.key&&row.ambiente==='teste','Consulta não confirma o mesmo documento e apólice');
    step('Persistido: '+row.id+' / protocolo '+row.protocolo_interno_averbacao);
    return row;
  }
  async function rejected(a,doc,code,ramo='RCTRC'){
    const r=await send(a,doc,ramo);
    check(r.data.status==='erro'&&r.data.codigo===code,'Esperado recusa '+code+', obtido '+safeCode(r.data.codigo));
    check(!(await list(a)).some(x=>x.chave_documento===doc.key&&x.status==='SUCESSO'),'Documento recusado consta como sucesso');
  }
  // UI targets are limited to synthetic fixtures proven in the attested API. Never use
  // data from an existing customer or accept a portal-generated ID without API verification.
  const anchor=a=>({id:a.id,cnpj:a.cnpj,name:a.name});
  const uiNeed=()=>need(c.insurerPortal&&c.browser,'Configure QUALITY_INSURER_PORTAL_URL no Quality 360 e no navegador');
  const ui=async(kind,payload,file)=>{
    uiNeed();await guard(c);
    if(kind!=='insurer-smoke')await loginInsurer();
    await browserTask(c,{kind,...(kind==='insurer-smoke'?{}:{email:c.insurerEmail,password:c.insurerPassword}),...payload},join(dir,file+'.png'));
  };
  const policyNumber=(a,ramo)=>'Q360-'+a.name.slice(9)+'-'+ramo;
  const policyUi=(a,ramo)=>({number:policyNumber(a,ramo),branch:ramo,brokerId:c.brokerId,start:new Date(Date.now()-86400000).toISOString().slice(0,10),end:new Date(Date.now()+86400000*30).toISOString().slice(0,10)});
  async function verifyUiPolicy(a,x){
    const {policies}=await success(c,admin+'/policies',{token:await loginInsurer()});
    const found=policies?.filter(p=>p.tenant_id===a.id&&p.ramo===x.branch&&p.numero_apolice===x.number&&p.broker_id===c.brokerId&&p.insurer_id===c.insurerId&&Number(p.lmi)===100000&&p.status==='ATIVA'&&p.vigencia_inicio?.slice(0,10)===x.start&&p.vigencia_fim?.slice(0,10)===x.end)||[];
    check(found.length===1,'Apólice preenchida na interface não foi confirmada na API com ramo, corretora, seguradora, LMG e vigência esperados');
    a.policies[x.branch]=found[0].id;return found[0];
  }
  async function getUIAccount(){
    if(uiAccount)return uiAccount;
    if(uiAttempted)throw new Blocked('Cadastro visual anterior não confirmado; verifique o resultado antes de nova rodada');
    uiNeed();uiAttempted=true;
    const baseline=await getAccount(); // proves portal BFF is pointed at this exact synthetic tenant
    const token=await loginInsurer(),a=identity(c,runId),x=policyUi(a,'RCTRC');
    a.policies={};
    check(/^\S+@\S+\.\S+$/.test(a.email)&&!a.email.includes('{'),'Template de e-mail inválido');
    const lookup=await success(c,admin+'/tenants/lookup?cnpj='+a.cnpj,{token});
    check(lookup.encontrado===false,'CNPJ sintético já existente: execute nova rodada');
    const broker=await getLeaderBroker(token);
    const since=Date.now();
    step('Cadastro âncora validado; iniciando novo cadastro pelo wizard da seguradora. Evidência anterior corresponde ao Cargo Portal da âncora.');
    let uiError;
    try{await ui('insurer-create',{anchor:anchor(baseline),fixture:{name:a.name,cnpj:a.cnpj,email:a.email},policy:x,brokerCnpj:broker.cnpj},'seguradora-cadastro');}catch(e){uiError=e;}
    const list=await success(c,admin+'/tenants',{token});
    const t=list.tenants?.find(t=>t.id?.startsWith('tenant_'+a.cnpj+'_')&&t.cnpj?.replace(/\D/g,'')===a.cnpj&&t.razao_social===a.name&&t.ambiente==='teste');
    if(t){a.id=t.id;accounts.push(a);}
    if(uiError)throw uiError;
    check(t&&t.contato_email===a.email,'Cadastro visual não confirmado na API de teste');
    await verifyUiPolicy(a,x);step('Cadastro e apólice RCTR-C criados pelo formulário real e confirmados na API');
    const link=await invitation(c,a.email,since);step('Convite do cadastro visual recebido pelo IMAP');
    await activate(c,link,a,join(dir,'seguradora-cadastro-ativado.png'));
    const auth=await action(api+'/auth/portal-login',{email:a.email,senha:a.password});
    const company=auth.empresas?.find(e=>e.tenant_id===a.id&&e.conta_ativada&&e.papel==='Admin');
    check(company?.access_token,'Cadastro visual não retornou vínculo ADM ativo');a.token=company.access_token;
    const visible=await success(c,api+'/tenant/policies',{token:a.token});
    check(visible.policies?.some(p=>p.id===a.policies.RCTRC),'Apólice do cadastro visual não está visível ao segurado');
    step('Ativação e login no Cargo Portal realizados com a apólice correta');
    return uiAccount=a;
  }
  async function addUIPolicy(ramo){
    const a=await getUIAccount();
    if(a.policies[ramo])throw new Blocked('Apólice já criada nesta rodada');
    const x=policyUi(a,ramo);
    await ui('insurer-policy',{anchor:anchor(a),policy:x},'seguradora-apolice-'+ramo.toLowerCase());
    await verifyUiPolicy(a,x);
    step('Apólice '+ramo+' criada pela interface; ID e condições confirmados pela API');
  }
  async function uiChannel(){
    const a=await getUIAccount();
    await ui('insurer-channel',{anchor:anchor(a),blocked:true},'seguradora-canal-bloqueado');
    try{await rejected(a,cte(a.cnpj),'CHANNEL_BLOCKED');step('Bloqueio visual efetivo no motor de averbação');}
    finally{await ui('insurer-channel',{anchor:anchor(a),blocked:false},'seguradora-canal-liberado');}
    await accepted(a,cte(a.cnpj));
  }
  async function uiSuspension(){
    const a=await getUIAccount(),policyNumberUI=policyNumber(a,'RCTRC');
    await ui('insurer-suspension',{anchor:anchor(a),policyNumber:policyNumberUI,blocked:true},'seguradora-suspensa');
    try{await rejected(a,cte(a.cnpj),'ERR-4017');step('Suspensão realizada na interface bloqueou a averbação');}
    finally{await ui('insurer-suspension',{anchor:anchor(a),policyNumber:policyNumberUI,blocked:false},'seguradora-reativada');}
    await accepted(a,cte(a.cnpj));
  }
  async function uiReport(recused=false){
    const a=await getUIAccount(),doc=cte(a.cnpj,recused?200000:1500);
    if(recused){
      // Use LMI of the known synthetic policy; require actual persisted refusal for UI test.
      await settings(a,'RCTRC',{'regras:estrategia-lmg':'exigir-codigo'});
      await rejected(a,doc,'ERR-4010');
    }else await accepted(a,doc);
    const d=await success(c,admin+'/insurer-averbacoes?tenant_id='+encodeURIComponent(a.id)+'&page_size=200',{token:await loginInsurer()});
    const row=d.averbacoes?.find(r=>r.chave_documento===doc.key&&r.status===(recused?'ERRO':'SUCESSO'));
    check(row,'Documento esperado não localizado na carteira da seguradora');
    await ui('insurer-report',{anchor:anchor(a),document:String(row.numero_averbacao??row.chave_documento),filter:recused?'Recusada':'Averbada'},recused?'seguradora-consulta-recusada':'seguradora-consulta-averbada');
    step('Registro exato da API localizado na consulta visual filtrada pelo segurado e status');
  }
  async function cargoReport(recused=false){
    const a=await getAccount(),doc=cte(a.cnpj,recused?200000:1500);
    if(recused){await settings(a,'RCTRC',{'regras:estrategia-lmg':'exigir-codigo'});await rejected(a,doc,'ERR-4010');}
    else await accepted(a,doc);
    const rows=await list(a);
    const row=rows.find(r=>r.chave_documento===doc.key&&r.status===(recused?'ERRO':'SUCESSO'));
    check(row&&row.numero_documento!=null,'Registro esperado não encontrado na API do segurado');
    const reason=row.explicacao_nao_tecnica??row.mensagem_resposta;
    if(recused)check(typeof reason==='string'&&reason.length>0,'Recusa sem motivo retornado pela API');
    await guard(c);
    await browserTask(c,{kind:recused?'cargo-refusal':'cargo-report',email:a.email,password:a.password,key:doc.key,document:String(row.numero_documento),...(recused?{reason}:{})},join(dir,recused?'cargo-consulta-recusada.png':'cargo-consulta-averbada.png'));
    step('Documento encontrado na interface autenticada do segurado, com o resultado da API');
  }
  const handlers={
    health:async()=>{await guard(c);const r=await request(c,'/health');check(r.http===200&&r.data.status==='ONLINE','Health não respondeu ONLINE');step('API disponível e homologação atestada');},
    portal:async()=>{await portalSmoke(c,join(dir,'portal-login.png'));step('Formulário de login encontrado');},
    activation:async()=>{await getAccount();},
    'insurer-smoke':async()=>{await ui('insurer-smoke',{},'seguradora-login');step('Formulário corporativo encontrado');},
    'insurer-login':async()=>{await ui('insurer-login',{},'seguradora-autenticada');step('Login corporativo real; abriu Consultar Segurados');},
    'insurer-create':async()=>{await getUIAccount();},
    'insurer-policy-55':async()=>{await addUIPolicy('RCDC');},
    'insurer-policy-59':async()=>{await addUIPolicy('RCV');},
    'insurer-channel':uiChannel,
    'insurer-suspension':uiSuspension,
    'insurer-report':async()=>{await uiReport();},
    'insurer-refusal':async()=>{await uiReport(true);},
    'cargo-report':async()=>{await cargoReport();},
    'cargo-refusal':async()=>{await cargoReport(true);},
    m2m:async()=>{
      need(c.m2mId&&c.m2mSecret&&/^\d{14}$/.test(c.m2mCnpj||''),'Credenciais M2M de um segurado sintético não configuradas');
      const d=await action(api+'/auth/token',{client_id:c.m2mId,client_secret:c.m2mSecret});
      check(d.ambiente==='teste'&&d.access_token,'Token M2M não pertence ao ambiente de teste');
      let claims;try{claims=JSON.parse(Buffer.from(d.access_token.split('.')[1],'base64url').toString());}catch{throw new Failure('Token M2M sem claims válidos');}
      check(String(claims.cnpj).replace(/\D/g,'')===c.m2mCnpj&&claims.ambiente==='teste','Credencial M2M não corresponde ao CNPJ sintético configurado');
      const p=await success(c,api+'/tenant/policies',{token:d.access_token});
      const policies=p.policies?.filter(x=>x.ramo==='RCTRC'&&x.status==='ATIVA')||[];
      need(policies.length===1,'Segurado M2M precisa ter uma apólice RCTR-C ativa e exclusiva');
      await accepted({token:d.access_token,cnpj:c.m2mCnpj,policies:{RCTRC:policies[0].id}},cte(c.m2mCnpj));
    },
    rctrc:async()=>{const a=await getAccount();await accepted(a,cte(a.cnpj));},
    rcdc:async()=>{const a=await getAccount();await policy(a,'RCDC');await accepted(a,cte(a.cnpj),'RCDC');},
    dual:async()=>{const a=await getAccount();await policy(a,'RCDC');const doc=cte(a.cnpj);await accepted(a,doc,'RCDC');const rows=(await list(a)).filter(x=>x.chave_documento===doc.key&&x.status==='SUCESSO');check(rows.some(x=>x.policy_id===a.policies.RCTRC)&&rows.some(x=>x.policy_id===a.policies.RCDC),'Ramo 55 não gerou registros distintos nos ramos 54 e 55');},
    rcv:async()=>{const a=await getAccount();const id=await policy(a,'RCV');await accepted(a,cte(a.cnpj),'RCV');const d=await success(c,api+'/tenant/rcv-trips?policy_id='+encodeURIComponent(id),{token:a.token});check(d.viagens?.some(v=>v.policy_id===id),'Viagem RC-V não encontrada');},
    duplicate:async()=>{const a=await getAccount(),doc=cte(a.cnpj);const first=await accepted(a,doc);const r=await send(a,doc);check(['DUPLICATE_INGESTION','ERR-4007'].includes(r.data.codigo)||r.data.averbacao_id===first.id,'Duplicata não reconhecida');const rows=(await list(a)).filter(x=>x.chave_documento===doc.key&&x.policy_id===a.policies.RCTRC&&x.status==='SUCESSO');check(rows.length===1&&rows[0].id===first.id,'Duplicata gerou outra averbação');},
    cnpj:async()=>{const a=await getAccount();await rejected(a,cte('00000000000003'),'ERR-4008');},
    lmi:async()=>{const a=await getAccount();await settings(a,'RCTRC',{'regras:estrategia-lmg':'exigir-codigo'});await rejected(a,cte(a.cnpj,200000),'ERR-4010');},
    suspension:async()=>{const a=await getAccount(),p=admin+'/policies/'+encodeURIComponent(a.policies.RCTRC)+'/suspensao';await action(p,{desde:new Date(Date.now()-60000).toISOString()},await loginInsurer());try{const doc=cte(a.cnpj),r=await send(a,doc);check(r.data.codigo==='ERR-4017'&&r.data.status!=='sucesso','Suspensão não bloqueou');check(!(await list(a)).some(x=>x.chave_documento===doc.key&&x.status==='SUCESSO'),'Documento aceito com apólice suspensa');}finally{await success(c,p,{method:'DELETE',token:await loginInsurer()});}await accepted(a,cte(a.cnpj));},
    channel:async()=>{const a=await getAccount(),p=api+'/channel-controls/'+encodeURIComponent(a.id);const token=await loginInsurer();const set=async blocked=>{const r=await request(c,p,{method:'POST',token,body:{channel:'API',blocked}});check(r.http===200&&r.data.channels?.some(x=>x.key==='API'&&x.enabled===!blocked),'Flag do canal não persistiu');};await set(true);try{await rejected(a,cte(a.cnpj),'CHANNEL_BLOCKED');}finally{await set(false);}await accepted(a,cte(a.cnpj));},
    import:async()=>{const a=await getAccount(),doc=cte(a.cnpj);const form=new FormData();form.append('arquivos',new Blob([doc.xml],{type:'application/xml'}),'q360.xml');form.append('policy_ids',a.policies.RCTRC);const r=await request(c,api+'/tenant/importar-lote',{method:'POST',token:a.token,form});check(r.http===200&&r.data.total_sucesso===1&&r.data.total_erro===0,'Importação não confirmou um sucesso');check((await list(a)).some(x=>x.chave_documento===doc.key&&x.status==='SUCESSO'),'Documento importado ausente da consulta');},
    cancel:async()=>{const a=await getAccount(),doc=cte(a.cnpj);await settings(a,'RCTRC',{'regras:cancelamento-sem-limite':true});const row=await accepted(a,doc);await action(api+'/tenant/averbacoes/'+encodeURIComponent(row.id)+'/cancelar',{xml_evento_cancelamento:cancelXml(doc.key)},a.token);check((await list(a)).some(x=>x.id===row.id&&x.status==='CANCELADO'),'Cancelamento não refletido na consulta');},
    report:async()=>{const a=await getAccount(),row=await accepted(a,cte(a.cnpj));const d=await success(c,admin+'/insurer-averbacoes?tenant_id='+encodeURIComponent(a.id)+'&page_size=200',{token:await loginInsurer()});check(d.averbacoes?.some(x=>x.id===row.id&&x.protocolo_interno_averbacao===row.protocolo_interno_averbacao),'Carteira da seguradora não reflete a averbação');},
    telegram:async()=>{need(c.tgSession&&c.tgBot&&c.tgApiId&&c.tgApiHash,'Telegram real não configurado');const a=await getAccount();await telegramJourney(c,a,step);},
    isolation:async()=>{const a=await getAccount(),row=await accepted(a,cte(a.cnpj)),b=await setupAccount(true);check(a.id!==b.id,'Cadastros não separados');check(!(await list(b)).some(x=>x.id===row.id),'Vazamento de averbação entre empresas');const r=await request(c,api+'/tenant/averbacoes/'+encodeURIComponent(row.id)+'/cancelar',{method:'POST',token:b.token,body:{xml_evento_cancelamento:cancelXml(row.chave_documento)}});check(r.http===404,'Outro segurado conseguiu acessar o documento');check((await list(a)).some(x=>x.id===row.id&&x.status==='SUCESSO'),'Averbação original foi alterada');}
  };
  return {handlers,accounts};
}

