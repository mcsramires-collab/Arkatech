import { dbStore as db } from './dbStore';
import { actorFor, issueCode, consumeCode, decideLink, actorForLink, csvReport, saveFavorite, favorites, monitorSummary, deliverPortfolioNotifications } from './portfolioAccess';
import { beginDraft, updateDraft, submitDraft, resolveManaged, publicDraft } from './portfolioIntake';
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
    const data='inline_keyboard' in m?m.inline_keyboard![0][0].callback_data:'';
    expect(portfolioCallback(999,data)).toBeUndefined();
    const a=portfolioCallback(555,data)!;expect(portfolioCallback(555,data)).toBeUndefined();
    expect((await handlePortfolio({chat:555,action:a})).text).toContain('Gestão');
  });
});
