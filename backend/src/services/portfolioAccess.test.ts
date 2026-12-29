import {openPortfolioMiniApp,actPortfolioMiniApp} from './telegramPortfolioMiniApp';
import { dbStore as db } from './dbStore';
import { pollOnce } from './telegram';
import app from '../server';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import { aplicarAcaoDelegada } from './delegatedActions';
import type {AddressInfo} from 'net';
import { actorFor, issueCode, issueLinkCode, consumeCode, decideLink, actorForLink, canManageTelegramLinks, telegramLinkAdminCount, has, csvReport, saveFavorite, favorites, monitorSummary, deliverPortfolioNotifications, localDay } from './portfolioAccess';
import { beginDraft, updateDraft, submitDraft, resolveManaged, publicDraft, analyzeDraft, readDocument, missingFields, resendDraftInvite, canResendDraftInvite } from './portfolioIntake';
import { handlePortfolio, portfolioMarkup, portfolioCallback } from './portfolioBot';
import type { Tenant, TenantUser, RbacProfile, Policy, Averbacao, Insurer, Broker } from '../types';
function setup(){
  process.env.TELEGRAM_ENV='teste';
  const tenant=(id:string,role:Tenant['role'],cnpj:string,ambiente:Tenant['ambiente']='teste')=>({id,role,cnpj,ambiente,razao_social:id,status:'ATIVO',conta_ativada:true} as Tenant);
  db.tenants=[tenant('is','SEGURADORA','11111111000111'),tenant('br','CORRETORA','22222222000122'),tenant('client','TRANSPORTADOR','33333333000133'),tenant('other','TRANSPORTADOR','44444444000144'),tenant('prod','TRANSPORTADOR','55555555000155','producao')];
  db.insurers=[{id:'I',tenant_id:'is',nome:'Seguradora'} as Insurer];db.brokers=[{id:'B',tenant_id:'br',nome:'Corretora'} as Broker];
  const permissions={clientes:'editar',apolices:'editar',coberturas:'editar',relatorios:'ver',usuarios:'editar',delegacao_corretora:'editar'} as const;
  db.rbacProfiles=[{id:'ip',owner_id:'I',owner_type:'SEGURADORA',permissions} as RbacProfile,{id:'bp',owner_id:'B',owner_type:'CORRETORA',permissions} as RbacProfile];
  db.tenantUsers=[{id:'uI',tenant_id:'is',rbac_profile_id:'ip',status:'ATIVO'} as TenantUser,{id:'uB',tenant_id:'br',rbac_profile_id:'bp',status:'ATIVO'} as TenantUser];
  db.policies=[{id:'p',tenant_id:'client',insurer_id:'I',broker_id:'B',numero_apolice:'A1',ramo:'RCTRC',status:'ATIVA'} as Policy,{id:'f',tenant_id:'other',insurer_id:'foreign',broker_id:'foreign',numero_apolice:'X'} as Policy,{id:'prod-p',tenant_id:'prod',insurer_id:'I',broker_id:'B'} as Policy];
  db.portfolioLinks=[];db.portfolioFavorites=[];db.portfolioDrafts=[];db.approvalRequests=[];db.delegationPermissions=[{id:'dp',broker_id:'B',insurer_id:'I',action:'CRIAR_CLIENTE',requires_approval:false}];db.delegationExceptions=[];db.channelBlocks=[];db.tenantCnpjsAdicionais=[];
  db.averbacoes=[];db.fiscalDocuments=[];db.activationTokens=[];
  const i=actorFor('uI','is'),b=actorFor('uB','br');
  const bind=(a:typeof i,chat:number)=>{
    const code=issueCode(a),link=consumeCode(code,a.tenant.cnpj,chat,'5511999998888');
    expect(link.status).toBe('PENDENTE');expect(()=>actorForLink(chat,link.id)).toThrow();
    expect(()=>consumeCode(code,a.tenant.cnpj,chat,'5511999998888')).toThrow();
    decideLink(a,link.id,'approve');return link;
  };
  return {i,b,bind};
}
const env=()=>process.env.TELEGRAM_ENV;
afterEach(()=>{delete process.env.TELEGRAM_ENV});
test('vínculo pessoal e revogação, CSV com RLS da carteira e proteção contra fórmulas',async()=>{
  await db.runTestLabEphemeral(()=>{
    const {i,b,bind}=setup(),l=bind(b,123);
    expect(()=>actorForLink(456,l.id)).toThrow();
    const row={id:'a',tenant_id:'client',policy_id:'p',ambiente:'teste',timestamp:'2026-12-20T12:00:00Z',status:'SUCESSO',numero_documento:'=1+1',valor_considerado_averbacao:42} as Averbacao;
    db.averbacoes=[row,{...row,id:'b',tenant_id:'other',policy_id:'f',numero_documento:'SEGREDO'},{...row,id:'c',tenant_id:'prod',policy_id:'prod-p',ambiente:'producao',numero_documento:'PROD'}];
    const x=csvReport(b,{from:'2026-12-20',to:'2026-12-20'});
    expect(x.rows).toBe(1);expect(x.csv).toContain("'=1+1");expect(x.csv).not.toContain('SEGREDO');expect(x.csv).not.toContain('PROD');
    expect(()=>csvReport(b,{client:'other',from:'2026-12-20',to:'2026-12-20'})).toThrow();
    expect(()=>decideLink(i,l.id,'revoke')).toThrow();
    decideLink(b,l.id,'revoke');expect(()=>actorForLink(123,l.id)).toThrow();
  });
});
test('cadastro mesmo com autonomia nasce pendente; aprovação única, ambiente isolado e convite simulado',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const {i,b,bind}=setup();bind(b,321);bind(i,322);
    const d=beginDraft(b,'I','CRIAR_CLIENTE');
    updateDraft(b,d.id,{cnpj:'99999999000199',razao_social:'Novo Segurado',contato_nome:'Ana',contato_email:'ana@example.test',tipo_operacao:'TRANSPORTADOR',ramo:'RCTRC',numero_apolice:'TESTE-1',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',lmi:'500000'});
    await submitDraft(b,d.id);expect(d.status).toBe('PENDENTE');
    expect(db.tenants.some(t=>t.cnpj==='99999999000199')).toBe(false);
    await expect(resolveManaged(b,d.approvalId!,'APROVADO')).rejects.toThrow();
    await resolveManaged(i,d.approvalId!,'APROVADO');
    const t=db.tenants.find(t=>t.cnpj==='99999999000199')!;
    expect(t.ambiente).toBe('teste');expect(d.result?.invite).toBe('SIMULACAO_SEM_EMAIL');expect(db.activationTokens).toHaveLength(0);
    expect(db.policies.filter(p=>p.tenant_id===t.id)).toHaveLength(1);
    await expect(resolveManaged(i,d.approvalId!,'APROVADO')).rejects.toThrow();
    expect(publicDraft(d).status).toBe('APROVADO');
  });
});
test('favoritos pessoais, digest no período encerrado, revogação impede entrega',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const {i,b,bind}=setup();const l=bind(b,987);
    const f=saveFavorite(b,'client',['RECUSAS','VALOR_AVERBADO'],'DIARIO');f.created='2026-12-19T12:00:00Z';
    expect(favorites(i)).toHaveLength(0);expect(()=>saveFavorite(b,'other',['RECUSAS'],'DIARIO')).toThrow();
    db.averbacoes=[{id:'a',tenant_id:'client',policy_id:'p',ambiente:'teste',timestamp:'2026-12-20T12:00:00Z',status:'ERRO'} as Averbacao];
    expect(monitorSummary(b,'client','2026-12-20','2026-12-20').RECUSAS).toBe(1);
    l.notify=false;const sent:string[]=[];const send=async(_c:number,text:string)=>{sent.push(text)};
    await deliverPortfolioNotifications(send,new Date('2026-12-21T12:00:00Z'));expect(sent).toHaveLength(1);
    await deliverPortfolioNotifications(send,new Date('2026-12-21T13:00:00Z'));expect(sent).toHaveLength(1);
    decideLink(b,l.id,'revoke');l.notify=false;
    await deliverPortfolioNotifications(send,new Date('2026-12-22T12:00:00Z'));expect(sent).toHaveLength(1);
  });
});
test('menu de gestão tem callback descartável e opções dependem de perfil',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const {b,bind}=setup();bind(b,555);
    const r=await handlePortfolio({chat:555,text:'/gestao'}),m=portfolioMarkup(555,r);
    const first='inline_keyboard' in m?m.inline_keyboard![0][0]:undefined;
    const data=first&&'callback_data' in first?first.callback_data:'';
    expect(portfolioCallback(999,data)).toBeUndefined();
    const a=portfolioCallback(555,data)!;expect(portfolioCallback(555,data)).toBeUndefined();
    expect((await handlePortfolio({chat:555,action:a})).text).toContain('Gestão');
  });
});

function minimalPdf(lines:string[]){
  const content='BT /F1 12 Tf 50 780 Td '+lines.map((l,i)=>(i?'0 -18 Td ':'')+'('+l+') Tj').join(' ')+' ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+Buffer.byteLength(content)+' >>\nstream\n'+content+'\nendstream'];
  let out='%PDF-1.4\n';const offsets=[0];
  for(const [n,obj] of objects.entries()){offsets.push(Buffer.byteLength(out));out+=(n+1)+' 0 obj\n'+obj+'\nendobj\n'}
  const xref=Buffer.byteLength(out);out+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(out);
}
test('PDF real gera sugestões, original cifrado e restrito à seguradora após envio',async()=>{
  const previous=process.env.ENCRYPTION_KEY;process.env.ENCRYPTION_KEY=randomBytes(32).toString('hex');
  try{await db.runTestLabEphemeral(async()=>{
    const {i,b,bind}=setup();bind(b,654);bind(i,655);
    const d=beginDraft(b,'I','CRIAR_CLIENTE');const pdf=minimalPdf(['PROPOSTA','Segurado: Transportadora Teste','CNPJ do Segurado: 99.999.999/0001-99','Ramo: 54 - RCTRC']);
    await analyzeDraft(b,d.id,'proposta.pdf',pdf);
    expect(d.fields.cnpj).toBe('99999999000199');expect(d.fields.razao_social).toContain('Transportadora Teste');
    expect(d.document?.sealed).toBeDefined();expect(JSON.stringify(publicDraft(d))).not.toContain('sealed');
    expect(()=>readDocument(i,d.id)).toThrow();expect(readDocument(b,d.id).base64).toBe(pdf.toString('base64'));
    await submitDraft(b,d.id);expect(d.status).toBe('PENDENTE');
    expect(readDocument(i,d.id).base64).toBe(pdf.toString('base64'));
    await expect(resolveManaged(i,d.approvalId!,'APROVADO')).rejects.toThrow('Complete');
    expect(d.status).toBe('PENDENTE');
  })}finally{if(previous===undefined)delete process.env.ENCRYPTION_KEY;else process.env.ENCRYPTION_KEY=previous}
});
test('smoke HTTP pessoal e entrega de CSV via callback Telegram, sem chave interna',async()=>{
  const prevSecret=process.env.JWT_SECRET,prevToken=process.env.TELEGRAM_BOT_TOKEN;
  process.env.JWT_SECRET=randomBytes(32).toString('hex');process.env.TELEGRAM_BOT_TOKEN='offline';
  try{await db.runTestLabEphemeral(async()=>{
    const {b,bind}=setup(),link=bind(b,87501);link.notify=false;db.telegramOffset=0;db.botContacts=[];db.telegramCompanyRequests=[];
    const stamp=new Date().toISOString();
    db.averbacoes=[{id:'test-row',tenant_id:'client',policy_id:'p',ambiente:'teste',timestamp:stamp,status:'SUCESSO',numero_documento:'HM-123',valor_considerado_averbacao:50} as Averbacao];
    const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/portfolio';
    const signed=jwt.sign({actor_type:'CORRETORA',role:'CORRETORA',user_id:b.user.id,tenant_id:b.tenant.id,rbac_profile_id:b.profile.id,broker_id:b.owner},process.env.JWT_SECRET!,{expiresIn:600});
    const realFetch=global.fetch;
    const sent:{text:string;reply_markup?:any}[]=[];let documents:string[]=[];let seq=0;let updates:unknown[]=[];
    const mock=jest.spyOn(global,'fetch').mockImplementation(async(url,opts)=>{
      const endpoint=String(url);
      if(endpoint.endsWith('/getUpdates'))return Response.json({ok:true,result:updates});
      if(endpoint.endsWith('/answerCallbackQuery'))return Response.json({ok:true,result:true});
      if(endpoint.endsWith('/sendMessage')){sent.push(JSON.parse(String(opts?.body)));return Response.json({ok:true,result:true})}
      if(endpoint.endsWith('/sendDocument')){const form=opts!.body as FormData;expect(form.get('chat_id')).toBe('87501');const file=form.get('document') as Blob;documents.push(await file.text());return Response.json({ok:true,result:true})}
      return realFetch(url,opts);
    });
    try{
      const no=await realFetch(base+'/overview');expect(no.status).toBe(401);
      const res=await realFetch(base+'/overview',{headers:{Authorization:'Bearer '+signed}});expect(res.status).toBe(200);
      const body=await res.json() as any;expect(body.clients.map((c:any)=>c.id)).toEqual(['client']);
      const current=()=>sent.at(-1)?.reply_markup?.inline_keyboard?.flat()||[];
      const tap=async(label:string)=>{
        const b=current().find((x:any)=>x.text.includes(label));expect(b).toBeDefined();
        updates=[{update_id:++seq,callback_query:{id:String(seq),from:{id:87501,is_bot:false,first_name:'Ana'},message:{chat:{type:'private',id:87501}},data:b.callback_data}}];await pollOnce();
      };
      updates=[{update_id:++seq,message:{chat:{type:'private',id:87501},from:{id:87501,is_bot:false,first_name:'Ana'},text:'/gestao'}}];await pollOnce();
      await tap('br');await tap('Relatório CSV');await tap('Hoje');
      expect(documents).toHaveLength(1);expect(documents[0]).toContain('HM-123');
      decideLink(b,link.id,'revoke');link.notify=false;
      const reports=await realFetch(base+'/report?from='+localDay(stamp)+'&to='+localDay(stamp),{headers:{Authorization:'Bearer '+signed}});
      // A revogação do canal não revoga o acesso de relatório pelo portal.
      expect(reports.status).toBe(200);
    }finally{mock.mockRestore();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()))}
  })}finally{if(prevSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=prevSecret;if(prevToken===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=prevToken}
},30000);

const fullDraftFields={cnpj:'96872143000162',razao_social:'Transportadora HML',contato_nome:'Joana',contato_email:'joana@example.test',tipo_operacao:'transportador',ramo:'RCTR-C',numero_apolice:'HML-2026-000017',vigencia_inicio:'28/12/2026',vigencia_fim:'28/12/2027',lmi:'1.500.000,00'};
test('cadastro direto bloqueia corretora líder ausente ou indisponível e não desloca decimais',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const {i,bind}=setup();bind(i,702);
    const d=beginDraft(i,'I','CRIAR_CLIENTE');
    updateDraft(i,d.id,fullDraftFields);
    expect(d.fields).toMatchObject({tipo_operacao:'TRANSPORTADOR',ramo:'RCTRC',vigencia_inicio:'2026-12-28',lmi:'1500000.00'});
    expect(missingFields(d)).toContain('leader');
    await expect(submitDraft(i,d.id)).rejects.toThrow('corretora líder');
    expect(db.tenants).toHaveLength(5);
    expect(()=>updateDraft(i,d.id,{},'foreign')).toThrow();
    updateDraft(i,d.id,{},'B');
    const brokerTenant=db.tenants.find(t=>t.id==='br')!;
    brokerTenant.status='INATIVO';
    await expect(submitDraft(i,d.id)).rejects.toThrow('corretora líder');
    expect(db.tenants).toHaveLength(5);
    brokerTenant.status='ATIVO';
    await submitDraft(i,d.id);
    expect(d.status).toBe('APROVADO');
    expect(db.policies.find(p=>p.id===d.result?.policyId)).toMatchObject({broker_id:'B',insurer_id:'I',lmi:1500000});
  });
});
test('assessoria encaminha pedido, mas aprovação exige corretora líder não assessoria',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const {i,b,bind}=setup();bind(i,704);bind(b,705);
    db.brokers[0].partner_type='ASSESSORIA';
    db.tenants.push({...db.tenants.find(t=>t.id==='br')!,id:'br2',cnpj:'98617324000178'});
    db.brokers.push({id:'B2',tenant_id:'br2',nome:'Líder HML',partner_type:'CORRETORA'} as Broker);
    db.delegationPermissions.push({id:'dp2',broker_id:'B2',insurer_id:'I',action:'CRIAR_CLIENTE',requires_approval:true});
    const d=beginDraft(b,'I','CRIAR_CLIENTE');expect(d.leaderId).toBeUndefined();
    updateDraft(b,d.id,fullDraftFields);
    await submitDraft(b,d.id);expect(d.status).toBe('PENDENTE');
    await expect(resolveManaged(i,d.approvalId!,'APROVADO')).rejects.toThrow('corretora líder');
    expect(()=>updateDraft(i,d.id,{},'B')).toThrow();
    updateDraft(i,d.id,{},'B2');await resolveManaged(i,d.approvalId!,'APROVADO');
    expect(db.policies.find(p=>p.id===d.result?.policyId)).toMatchObject({broker_id:'B2',assessoria_id:'B'});
  });
});
test('jornada PDF, seletores, busca de corretora e confirmação monetária pelo bot',async()=>{
  const previousEnv={...process.env};process.env.ENCRYPTION_KEY=randomBytes(32).toString('hex');
  process.env.PUBLIC_API_URL='https://hml.example';process.env.TELEGRAM_MINI_APP_ENABLED='true';
  try{await db.runTestLabEphemeral(async()=>{
    const {i,bind}=setup(),link=bind(i,706);
    const chat=706,act=(action:string)=>handlePortfolio({chat,action}),send=(text:string)=>handlePortfolio({chat,text});
    await send('/gestao');await act('link:'+link.id);await act('new');
    const upload=await act('insurer:I');
    expect(upload.text).toContain('clipe');expect(upload.text).toContain('PDF');expect(upload.rows?.flat().some(([_,a])=>a.startsWith('draft:'))).toBe(true);
    const d=db.portfolioDrafts[0];
    const result=await handlePortfolio({chat,pdf:{filename:'apolice.pdf',buffer:minimalPdf(['APOLICE: HML-2026-000017','Segurado: Transportadora HML','CNPJ do Segurado: 96.872.143/0001-62','Ramo: 54 - RCTRC','LMI: R$ 1.500.000,00','LMG: R$ 2.000.000,00'])}});
    expect(result.text).toContain('Corretora líder');expect(result.text).toContain('1.500.000,00');expect(d.fields.lmi).toBeUndefined();
    expect(result.webApp?.url).toContain('view=portfolio&draft='+d.id+'&link='+link.id);
    const review=openPortfolioMiniApp(chat,{draft:d.id,link:link.id});expect(review.fields.find(f=>f.key==='lmi')?.suggested).toBe('1500000');
    expect(review.fields.find(f=>f.key==='cnpj')?.extracted).toBe(true);
    expect(result.rows?.flat().some(([_,a])=>a==='submit')).toBe(false);
    await act('leader');expect((await send('inexistente')).text).toContain('Nenhum resultado');
    const search=await send('Corretora');expect(search.rows?.flat()).toContainEqual(['Corretora','leader:B']);
    await act('leader:B');expect(d.leaderId).toBe('B');
    await act('section:insured');
    const ops=await act('field:tipo_operacao');expect(ops.rows?.flat()).toContainEqual(['Transportador','choice:TRANSPORTADOR']);
    await act('choice:TRANSPORTADOR');expect(d.fields.tipo_operacao).toBe('TRANSPORTADOR');
    await act('section:policy');
    const ramos=await act('field:ramo');expect(ramos.rows?.flat().some(([_,a])=>a==='choice:RCDC')).toBe(true);
    await act('choice:RCTRC');
    const money=await act('field:lmi');expect(money.text).toContain('1.500.000,00');expect(money.rows?.flat().some(([_,a])=>a==='money:use')).toBe(true);
    await act('money:use');expect(d.fields.lmi).toBe('1500000.00');
    await act('field:lmi');const preview=await send('15.000,50');expect(preview.text).toContain('15.000,50');expect(d.fields.lmi).toBe('1500000.00');
    await act('money:confirm');expect(d.fields.lmi).toBe('15000.50');
    // Re-upload with LMG only cannot populate LMI or re-use a stale confirmation.
    await handlePortfolio({chat,pdf:{filename:'proposta.pdf',buffer:minimalPdf(['PROPOSTA','Segurado: Transportadora HML','CNPJ do Segurado: 96.872.143/0001-62','Ramo: RC-DC','LMG: R$ 800.000,00'])}});
    expect(d.fields.lmi).toBeUndefined();expect(d.limits?.lmg).toBe(800000);expect(d.fields.ramo).toBe('RCDC');
    const lmg=await act('field:lmi');expect(lmg.text).toContain('não preenche automaticamente');expect(lmg.rows?.flat().some(([_,a])=>a==='money:use')).toBe(false);
  })}finally{process.env=previousEnv}
},30000);

test('serviço delegado comum não efetiva apólice sem seguradora e corretora líder válidas',async()=>{
  await db.runTestLabEphemeral(()=>{
    setup();
    const p={...fullDraftFields,tenant_id:'client',ramo:'RCTRC'};
    expect(aplicarAcaoDelegada('CRIAR_CLIENTE','I','',p).ok).toBe(false);
    expect(aplicarAcaoDelegada('CRIAR_APOLICE','ausente','B',p).ok).toBe(false);
    db.brokers[0].partner_type='ASSESSORIA';
    expect(aplicarAcaoDelegada('CRIAR_CLIENTE','I','B',p).ok).toBe(false);
    expect(db.policies).toHaveLength(3);expect(db.tenants).toHaveLength(5);
  });
});

const inviteEnv=['TEST_ACTIVATION_EMAIL_ENABLED','TEST_ACTIVATION_EMAIL_ALLOWLIST','PUBLIC_APP_URL','RESEND_API_KEY','JWT_SECRET'] as const;
function setupInviteEnv(){
  const previous=Object.fromEntries(inviteEnv.map(k=>[k,process.env[k]]));
  process.env.PUBLIC_APP_URL='https://portal-hml.example.com';
  process.env.RESEND_API_KEY='mock-only-key';
  process.env.JWT_SECRET=randomBytes(32).toString('hex');
  delete process.env.TEST_ACTIVATION_EMAIL_ALLOWLIST;
  delete process.env.TEST_ACTIVATION_EMAIL_ENABLED;
  return ()=>{for(const k of inviteEnv){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k]!}};
}
test('convite real de homologação só após aprovação e permite definir senha e login com token de teste',async()=>{
  const restore=setupInviteEnv();
  process.env.TEST_ACTIVATION_EMAIL_ENABLED='true';
  const sent:any[]=[];const realFetch=global.fetch;
  const mock=jest.spyOn(global,'fetch').mockImplementation(async(url,opts)=>{
    if(String(url)==='https://api.resend.com/emails'){sent.push(JSON.parse(String(opts?.body)));return Response.json({id:'provider-mock'})}
    return realFetch(url,opts);
  });
  try{await db.runTestLabEphemeral(async()=>{
    const {i,b,bind}=setup();bind(b,710);bind(i,711);db.tenantUsers.forEach(u=>u.email=u.id+'@example.com');
    const d=beginDraft(b,'I','CRIAR_CLIENTE');
    updateDraft(b,d.id,{...fullDraftFields,contato_email:'joana@example.com'});
    await submitDraft(b,d.id);
    expect(sent).toHaveLength(0);expect(db.activationTokens).toHaveLength(0);
    await resolveManaged(i,d.approvalId!,'APROVADO');
    expect(d.result?.invite).toBe('ENVIADO');expect(sent).toHaveLength(1);
    const token=db.activationTokens[0];
    expect(token.tenant_id).toBe(d.result?.tenantId);expect(token.aceite).toBe(false);
    expect(sent[0].to).toEqual(['joana@example.com']);expect(sent[0].subject).toContain('[HOMOLOGAÇÃO]');
    expect(sent[0].html).toContain('https://portal-hml.example.com/ativacao/'+token.token);
    expect(JSON.stringify(publicDraft(d))).not.toContain(token.token);
    await expect(resendDraftInvite(i,d.id)).rejects.toThrow('1 minuto');
    expect(sent).toHaveLength(1);
    const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1';
    try{
      const lookup=await realFetch(base+'/tenant/activation/'+token.token);expect(lookup.status).toBe(200);expect((await lookup.json() as any).convite.email_convidado).toBe('joana@example.com');
      const senha='Senha-teste-'+randomBytes(8).toString('hex');
      const post=(path:string,body:object)=>realFetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const activated=await post('/tenant/activation/'+token.token+'/definir-senha',{senha});expect(activated.status).toBe(200);
      const login=await post('/auth/portal-login',{email:'joana@example.com',senha});expect(login.status).toBe(200);
      const body=await login.json() as any;
      expect(body.empresas.map((x:any)=>x.tenant_id)).toEqual([d.result?.tenantId]);
      expect(body.empresas[0].conta_ativada).toBe(true);expect(jwt.decode(body.empresas[0].access_token)).toMatchObject({ambiente:'teste'});
      expect(canResendDraftInvite(i,d)).toBe(false);await expect(resendDraftInvite(i,d.id)).rejects.toThrow('já foi ativada');
    }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()))}
  })}finally{mock.mockRestore();restore()}
},30000);
test('reenvia cadastro de teste já criado sem enviar fora da lista opcional; falha visível e sem duplicar cadastro',async()=>{
  const restore=setupInviteEnv();
  const sent:any[]=[];let reject=true;const mock=jest.spyOn(global,'fetch').mockImplementation(async(url,opts)=>{
    if(String(url)!=='https://api.resend.com/emails')throw Error('Rede não prevista no teste');
    sent.push(JSON.parse(String(opts?.body)));return reject?Response.json({error:'mock'}, {status:403}):Response.json({id:'provider-mock'});
  });
  try{await db.runTestLabEphemeral(async()=>{
    const {i,b,bind}=setup(),link=bind(i,713);bind(b,714);
    const d=beginDraft(i,'I','CRIAR_CLIENTE');updateDraft(i,d.id,{...fullDraftFields,contato_email:'joana@example.com'},'B');
    await submitDraft(i,d.id);expect(d.result?.invite).toBe('SIMULACAO_SEM_EMAIL');expect(sent).toHaveLength(0);expect(db.activationTokens).toHaveLength(0);
    process.env.TEST_ACTIVATION_EMAIL_ENABLED='true';
    process.env.TEST_ACTIVATION_EMAIL_ALLOWLIST='outro@example.com';
    await resendDraftInvite(i,d.id);expect(d.result?.invite).toBe('FALHOU');expect(d.result?.inviteReason).toContain('lista');expect(sent).toHaveLength(0);
    process.env.TEST_ACTIVATION_EMAIL_ALLOWLIST='JOANA@EXAMPLE.COM';
    const before=db.policies.length;
    await resendDraftInvite(i,d.id);
    expect(d.result?.invite).toBe('FALHOU');expect(d.result?.inviteReason).toContain('403');expect(sent).toHaveLength(1);
    const old=db.activationTokens[0];expect(old.aceite).toBe(false);
    await expect(resendDraftInvite(i,d.id)).rejects.toThrow('1 minuto');
    d.result!.inviteAttemptAt=new Date(Date.now()-61000).toISOString();
    reject=false;
    // Reutiliza a ficha aprovada e confirma reenvio pelo bot.
    const chat=713;await handlePortfolio({chat,text:'/gestao'});await handlePortfolio({chat,action:'link:'+link.id});
    const ficha=await handlePortfolio({chat,action:'draft:'+d.id});expect(ficha.rows?.flat().some(([,a])=>a==='invite:review')).toBe(true);
    const review=await handlePortfolio({chat,action:'invite:review'});expect(review.text).toContain('joana@example.com');expect(sent).toHaveLength(1);
    const confirmed=await handlePortfolio({chat,action:'invite:send'});
    expect(confirmed.text).toContain('Envio aceito pelo provedor');expect(d.result?.invite).toBe('ENVIADO');expect(sent).toHaveLength(2);
    expect(old.aceite).toBe(true);expect(db.activationTokens.filter(x=>!x.aceite)).toHaveLength(1);expect(db.policies).toHaveLength(before);
    db.policies=db.policies.filter(p=>p.id!==d.result?.policyId);
    await expect(resendDraftInvite(i,d.id)).rejects.toThrow('indisponível');
  })}finally{mock.mockRestore();restore()}
});

test('resumo por documento preserva carteira e soma IS somente por registros averbados',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const {b,bind}=setup();bind(b,18713);
    const now=new Date().toISOString();
    const doc={tenant_id:'client',policy_id:'p',ambiente:'teste',timestamp:now,numero_documento:'101',chave_documento:'fiscal-1',valor_carga:100,valor_considerado_averbacao:125,status:'SUCESSO'} as Averbacao;
    db.averbacoes=[{...doc,id:'s'},{...doc,id:'r',chave_documento:'fiscal-2',status:'ERRO'},{...doc,id:'x',tenant_id:'other',policy_id:'f',valor_considerado_averbacao:99999}];
    await handlePortfolio({chat:18713,text:'/gestao'});
    const link=db.portfolioLinks.find(l=>l.chat===18713)!;
    await handlePortfolio({chat:18713,action:'link:'+link.id});
    const query=await handlePortfolio({chat:18713,action:'query'});
    expect(query.rows!.flat().map(x=>x[0])).toContain('🕘 Recentes');
    const recent=await handlePortfolio({chat:18713,action:'query:recent'});
    expect(recent.text).toContain('Importância segurada');expect(recent.text).not.toContain('99999');
    const summary=await handlePortfolio({chat:18713,action:'query:summary'});
    expect(summary.text).toContain('Documentos distintos: 2');expect(summary.text).toContain('Averbados: 1');expect(summary.text).toContain('Recusados: 1');
  });
});


test('link direto de uso único vincula por contato sem digitar CNPJ, aguarda aprovação e não aceita repetição',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const {b}=setup(),chat=18821;
    const code=issueCode(b);
    const first=await handlePortfolio({chat,text:'/start pair_'+code});
    expect(first.contact).toBe(true);
    expect((await handlePortfolio({chat,text:'olá'})).contact).toBe(true);
    const submitted=await handlePortfolio({chat,phone:'5511999998888'});
    expect(submitted.text).toContain('Pedido registrado');
    const l=db.portfolioLinks.find(x=>x.chat===chat)!;
    expect(l.status).toBe('PENDENTE');expect(l.tenantId).toBe(b.tenant.id);
    expect(()=>actorForLink(chat,l.id)).toThrow();
    expect((await handlePortfolio({chat,text:'olá'})).text).toContain('aguardando aprovação');
    expect(()=>consumeCode(code,undefined,chat+1,'5511999998888')).toThrow();
    decideLink(b,l.id,'approve');
    expect(actorForLink(chat,l.id).owner).toBe(b.owner);
    decideLink(b,l.id,'revoke');expect(()=>actorForLink(chat,l.id)).toThrow();
  });
});
test('novo código substitui o anterior, código manual aceita caracteres invisíveis e valida empresa',async()=>{
  await db.runTestLabEphemeral(()=>{
    const {b,i}=setup();
    const old=issueCode(b),next=issueCode(b);
    expect(()=>consumeCode(old,undefined,18822,'5511999998888')).toThrow();
    expect(()=>consumeCode(next,i.tenant.cnpj,18822,'5511999998888')).toThrow(/não corresponde/);
    const l=consumeCode(' '+next.toUpperCase()+'\u200b ',b.tenant.cnpj,18822,'5511999998888');expect(l.status).toBe('PENDENTE');
  });
});


test('Mini App de gestão abre PDF revisável, impede troca de vínculo e edição obsoleta e exige aprovação da seguradora',async()=>{
  const saved={...process.env};
  try{await db.runTestLabEphemeral(async()=>{
    const {i,b,bind}=setup();const bl=bind(b,473),il=bind(i,474);
    const d=beginDraft(b,'I','CRIAR_CLIENTE');d.extractedValues={cnpj:'99999999000199',razao_social:'Novo Seguro'};
    Object.assign(d.fields,d.extractedValues);d.limits={lmi:1500000};
    const params={link:bl.id,draft:d.id};
    const opened=openPortfolioMiniApp(473,params);
    expect(opened.fields.find(f=>f.key==='cnpj')?.extracted).toBe(true);
    expect(opened.fields.find(f=>f.key==='lmi')?.suggested).toBe('1500000');
    expect(opened.fields.find(f=>f.key==='contato_email')?.missing).toBe(true);
    expect(()=>openPortfolioMiniApp(474,params)).toThrow();
    expect(()=>openPortfolioMiniApp(474,{link:il.id,draft:d.id})).toThrow();
    await expect(actPortfolioMiniApp(473,{...params,revision:opened.revision,action:'save',values:{lmi:'1500000'}})).rejects.toThrow('Confirme o LMI');
    const savedView=await actPortfolioMiniApp(473,{...params,revision:opened.revision,action:'save',values:{lmi:'1500000'},limitReviewed:true});
    await expect(actPortfolioMiniApp(473,{...params,revision:opened.revision,action:'submit',values:{}})).rejects.toThrow('Ficha alterada');
    const submitted=await actPortfolioMiniApp(473,{...params,revision:savedView.revision,action:'submit',values:{}});
    expect(submitted.status).toBe('PENDENTE');expect(submitted.writable).toBe(false);
    const approval={link:il.id,draft:d.id};const reviewing=openPortfolioMiniApp(474,approval);
    expect(reviewing.writable).toBe(true);expect(reviewing.leaders.map(x=>x.id)).toEqual(['B']);
    await expect(actPortfolioMiniApp(474,{...approval,revision:reviewing.revision,action:'approve',values:{}})).rejects.toThrow();
    const updated=openPortfolioMiniApp(474,approval);
    const done=await actPortfolioMiniApp(474,{...approval,revision:updated.revision,action:'approve',values:{contato_nome:'Ana',contato_email:'ana@example.test',tipo_operacao:'TRANSPORTADOR',ramo:'RCTRC',numero_apolice:'MINI-1',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31'}});
    expect(done.status).toBe('APROVADO');expect(db.policies.filter(p=>p.numero_apolice==='MINI-1')).toHaveLength(1);
    decideLink(b,bl.id,'revoke');expect(()=>openPortfolioMiniApp(473,params)).toThrow();
  })}finally{process.env=saved}
});

test('Administrador explícito da conta aprova vínculos sem elevar outros módulos RBAC; operador não se autoaprova',async()=>{
 await db.runTestLabEphemeral(async()=>{
  const {b,i}=setup();b.profile.permissions={...b.profile.permissions,usuarios:'sem_acesso'};
  expect(canManageTelegramLinks(b)).toBe(false);expect(telegramLinkAdminCount(b)).toBe(0);
  const code=issueCode(b),l=consumeCode(code,b.tenant.cnpj,19301,'5511999998888');
  expect(()=>decideLink(b,l.id,'approve')).toThrow('Apenas o administrador');expect(l.status).toBe('PENDENTE');
  expect(()=>decideLink(i,l.id,'approve')).toThrow('não encontrado');
  // Existing account administrator marked by activation, but assigned an old analyst profile.
  b.user.is_admin_da_conta=true;expect(canManageTelegramLinks(b)).toBe(true);expect(has(b,'usuarios',true)).toBe(false);expect(telegramLinkAdminCount(b)).toBe(1);
  expect(decideLink(b,l.id,'approve')).toBe('ATIVO');expect(l.by).toBe(b.user.id);expect(l.notify).toBe(true);expect(actorForLink(19301,l.id).user.id).toBe(b.user.id);
  expect(decideLink(b,l.id,'approve')).toBe('ATIVO');
  const delivered:string[]=[];await deliverPortfolioNotifications(async(_chat,text)=>{delivered.push(text)});expect(delivered.join('\n')).toContain('Acesso autorizado');expect(l.notify).toBe(false);
  // A different legitimate administrator (RBAC) can approve; ordinary operator can revoke only its own.
  db.tenantUsers.push({id:'manager',tenant_id:'br',rbac_profile_id:'bp',status:'ATIVO'} as TenantUser);
  const op=actorFor('manager','br');expect(canManageTelegramLinks(op)).toBe(false);expect(()=>decideLink(op,l.id,'revoke')).toThrow();
  expect(decideLink(b,l.id,'revoke')).toBe('REVOGADO');expect(()=>actorForLink(19301,l.id)).toThrow();
 })
});
test('Revogação preserva histórico; novo código é de uso único e não reautoriza automaticamente',async()=>{
 await db.runTestLabEphemeral(()=>{
  const {b,i,bind}=setup(),old=bind(b,19302);decideLink(b,old.id,'revoke');
  expect(()=>issueLinkCode(i,old.id)).toThrow('não encontrado');
  const first=issueLinkCode(b,old.id),fresh=issueLinkCode(b,old.id);
  expect(fresh.link.replaces).toBe(old.id);expect(fresh.link.id).not.toBe(old.id);expect(old.status).toBe('REVOGADO');
  expect(()=>consumeCode(first.code,undefined,19302,'5511999998888')).toThrow('expirado');
  const next=consumeCode(fresh.code,undefined,19302,'5511999998888');expect(next.status).toBe('PENDENTE');expect(()=>actorForLink(19302,next.id)).toThrow();
  expect(()=>issueLinkCode(b,old.id)).toThrow('Já existe vínculo');
  expect(()=>consumeCode(fresh.code,undefined,19302,'5511999998888')).toThrow();
  decideLink(b,next.id,'approve');expect(actorForLink(19302,next.id).tenant.id).toBe(b.tenant.id);
  const second=issueLinkCode(i),other=consumeCode(second.code,i.tenant.cnpj,19302,'5511999998888');decideLink(i,other.id,'approve');expect(actorForLink(19302,other.id).tenant.id).toBe(i.tenant.id);
  expect(db.portfolioLinks.find(x=>x.id===old.id)?.status).toBe('REVOGADO');
 })
});
test('HTTP portal confirma aprovação/recusa e relink; permissões e ambiente são avaliados no backend',async()=>{
 const secret=process.env.JWT_SECRET;process.env.JWT_SECRET=randomBytes(32).toString('hex');
 try{await db.runTestLabEphemeral(async()=>{
  const {b,i}=setup();b.profile.permissions={...b.profile.permissions,usuarios:'sem_acesso'};
  const op=actorFor(b.user.id,b.tenant.id),old=consumeCode(issueCode(op),undefined,19303,'5511999998888');
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/portfolio';
  const auth=(a:typeof b)=>jwt.sign({actor_type:a.role,role:a.role,user_id:a.user.id,tenant_id:a.tenant.id,rbac_profile_id:a.profile.id,...(a.role==='CORRETORA'?{broker_id:a.owner}:{insurer_id:a.owner})},process.env.JWT_SECRET!,{expiresIn:600});
  const request=(a:typeof b,path:string,body?:object)=>fetch(base+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+auth(a),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  try{
   let overview=await request(b,'/overview');expect(await overview.json()).toMatchObject({canManage:false,linkAdminCount:0,links:[{id:old.id,status:'PENDENTE',own:true}]});
   const denied=await request(b,'/links/'+old.id,{action:'approve'});expect(denied.status).toBe(403);expect(await denied.json()).toMatchObject({status:'erro',mensagem:expect.stringContaining('administrador')});
   b.user.is_admin_da_conta=true;overview=await request(b,'/overview');expect(await overview.json()).toMatchObject({canManage:true,linkAdminCount:1});
   expect((await request(i,'/links/'+old.id,{action:'approve'})).status).toBe(404);
   let ok=await request(b,'/links/'+old.id,{action:'approve'});expect(ok.status).toBe(200);expect(await ok.json()).toMatchObject({status:'sucesso',link_status:'ATIVO'});
   ok=await request(b,'/links/'+old.id,{action:'revoke'});expect(await ok.json()).toMatchObject({link_status:'REVOGADO'});
   expect((await request(i,'/pair',{relink_id:old.id})).status).toBe(404);
   const fresh=await request(b,'/pair',{relink_id:old.id});expect(fresh.status).toBe(200);const result=await fresh.json() as any;expect(result).toMatchObject({status:'sucesso',code:expect.stringMatching(/^[a-f0-9]{24}$/),link_id:expect.any(String),expires_at:expect.any(Number)});
   expect(result.link_id).not.toBe(old.id);const linked=consumeCode(result.code,undefined,19303,'5511999998888');expect(linked.id).toBe(result.link_id);
   // Ensure channel blocking is an explicit error, not a fake success or elevation.
   db.channelBlocks=[{tenant:'br',owner:'admin',channel:'TELEGRAM',by:'admin'}];const blocked=await request(b,'/links/'+linked.id,{action:'approve'});expect(blocked.status).toBe(403);expect(await blocked.json()).toMatchObject({mensagem:expect.stringContaining('indisponível')});expect(linked.status).toBe('PENDENTE');
   db.channelBlocks=[];const rejected=await request(b,'/links/'+linked.id,{action:'reject'});expect(await rejected.json()).toMatchObject({link_status:'RECUSADO'});expect((await request(b,'/links/'+linked.id,{action:'approve'})).status).toBe(409);
   overview=await request(b,'/overview');const final=await overview.json() as any;expect(final.links.map((x:any)=>x.status)).toEqual(['REVOGADO','RECUSADO']);
  }finally{server.closeAllConnections();server.close()}
 })}finally{if(secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=secret}
});
