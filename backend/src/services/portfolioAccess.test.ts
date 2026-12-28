import { dbStore as db } from './dbStore';
import { pollOnce } from './telegram';
import app from '../server';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import type {AddressInfo} from 'net';
import { actorFor, issueCode, consumeCode, decideLink, actorForLink, csvReport, saveFavorite, favorites, monitorSummary, deliverPortfolioNotifications, localDay } from './portfolioAccess';
import { beginDraft, updateDraft, submitDraft, resolveManaged, publicDraft, analyzeDraft, readDocument } from './portfolioIntake';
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
