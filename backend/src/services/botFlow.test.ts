import { dbStore as db } from './dbStore';
import { handle,selection,canReceive,buttonsFor,takeButton } from './botFlow';
import { privateSender } from './telegram';
import { allowed } from './channelAccess';
import type { Tenant,Averbacao } from '../types';

const talk=(text:string,phone?:string)=>handle({chat:871,name:'Ana',ref:'1',phone,text});
test('contato próprio em conversa privada e seleção restrita',()=>{
  const message={chat:{id:1,type:'private'},from:{id:1,is_bot:false,first_name:'A'},contact:{user_id:1,phone_number:'11999998888'}};
  expect(privateSender(message)).toBe(true);
  expect(privateSender({...message,forward_origin:{}})).toBe(false);
  expect(privateSender({...message,contact:{...message.contact,user_id:2}})).toBe(false);
  expect(privateSender({...message,chat:{id:1,type:'group'}})).toBe(false);
  expect(selection('1,2,1',['a','b'],true)).toEqual(['a','b']);
  expect(selection('1,3',['a','b'],true)).toEqual([]);
  expect(selection('Todas',['a','b'],false)).toEqual(['a','b']);
});
test('ativação, solicitação única, aprovação, consulta restrita e revogação',async()=>{
  await db.runTestLabEphemeral(()=>{
    db.tenants=[{id:'a',role:'TRANSPORTADOR',cnpj:'AB123456000112',razao_social:'Matriz',ambiente:'teste',status:'ATIVO',conta_ativada:true} as Tenant];
    db.botContacts=[];db.channelBlocks=[];
    expect(talk('/start')).toBe('CONTACT');
    expect(talk('','11999998888')).toContain('CNPJ');
    for(let i=0;i<2;i++){
      talk('/empresa');
      expect(talk('AB123456000112')).toContain('Matriz');
      expect(talk('Sim')).toContain('pendente');
    }
    expect(db.botContacts).toHaveLength(1);
    expect(canReceive(871)).toBe(false);
    db.botContacts[0].status='ATIVO';
    expect(canReceive(871)).toBe(true);
    const row={tenant_id:'a',ambiente:'teste',timestamp:'2026-12-26T15:20:00Z',numero_averbacao:'AVB',protocolo_interno_averbacao:'P1',status:'SUCESSO'} as Averbacao;
    db.averbacoes=[{...row,tenant_id:'b',numero_averbacao:'OUTRA'},row];
    expect(talk('/consultar')).toContain('AVB');
    expect(talk('P1')).not.toContain('OUTRA');
    expect(talk('26/12/2026 12:20')).toContain('P1');
    db.averbacoes=Array(6).fill(row);
    expect(talk('26/12/2026')).toContain('Refine');
    db.channelBlocks.push({tenant:'a',channel:'TELEGRAM',owner:'broker:b',by:'x'});
    expect(allowed('a','API')).toBe(true);
    expect(canReceive(871)).toBe(false);
    db.channelBlocks=[];
    db.botContacts[0].status='REVOGADO';
    expect(canReceive(871)).toBe(false);
  });
});

import { MockGeneratorService } from './mockGenerator';
import type { Policy } from '../types';
test('CT-e real do gerador: escolha, revogação, processamento e duplicidade',async()=>{
  await db.runTestLabEphemeral(()=>{
    const chat=872;
    const base={chat,name:'Ana',ref:'100'};
    db.channelBlocks=[];
    db.fiscalDocuments=[];db.averbacoes=[];db.documentRules=[];db.policyRules=[];
    db.insurerCoverages=[];db.policyBusinessSettings=[];db.policyTitularityRules=[];
    db.tenants=['12345678000190','98765432000188'].map((cnpj,i)=>({
      id:'tg'+i,cnpj,role:'TRANSPORTADOR',razao_social:'Empresa '+i,ambiente:'teste',status:'ATIVO',conta_ativada:true
    } as Tenant));
    db.policies=db.tenants.map(t=>({id:t.id+'-p',numero_apolice:'Teste',tenant_id:t.id,ramo:'RCTRC',
      status:'ATIVA',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',
      insurer_id:'i',broker_id:'b',permitir_inativo_vencido:false,aceita_averbacao_como_destinatario:true} as Policy));
    db.botContacts=db.tenants.map(t=>({tenant:t.id,id:t.id+'-c',name:'Ana',phone:'5511999998888',status:'ATIVO',updated:''}));
    const xml=MockGeneratorService.generateMockXML({tenantId:'tg0',tipoDoc:'CTE',documentNumber:101,
      tpAmbSefaz:2,incluirProtocoloSefaz:true,cStatSefaz:'100',emissionDate:'2026-12-01T12:00:00Z'});
    handle({...base,phone:'11999998888'});
    expect(handle({...base,xml})).toContain('Todas');
    expect(db.fiscalDocuments).toHaveLength(0);
    db.botContacts[1].status='REVOGADO';
    const result=handle({...base,text:'Todas'});
    expect(result).toContain('indisponível');
    expect(result).toContain('SUCESSO');
    expect(db.fiscalDocuments.map(d=>d.tenant_id)).toEqual(['tg0']);
    expect(handle({...base,xml,ref:'101'})).toContain('duplicado');
    expect(db.averbacoes).toHaveLength(1);
  });
});

test('CNPJ alfanumérico e análise confirmada são isolados por chat e não duplicam pedido',async()=>{
  await db.runTestLabEphemeral(()=>{
    const before=process.env.TELEGRAM_ENV;
    process.env.TELEGRAM_ENV='teste';
    db.botContacts=[];db.telegramCompanyRequests=[];db.channelBlocks=[];
    db.tenants=[{id:'prod-only',cnpj:'12ABC345000199',razao_social:'Nome sigiloso produção',role:'TRANSPORTADOR',
      ambiente:'producao',status:'ATIVO',conta_ativada:true} as Tenant];
    const chat=879;
    const talk=(text:string,phone?:string,id=chat)=>handle({chat:id,name:'Ana',ref:'t',text,phone});
    try{
      expect(talk('','11999998888')).toContain('CNPJ');
      expect(talk('errado')).toContain('inválido');
      const prompt=talk('12.ABC.345/0001-99');
      expect(prompt).toContain('solicitar análise');
      expect(prompt).not.toContain('Nome sigiloso');
      expect(talk('Não')).toContain('CNPJ');
      expect(db.telegramCompanyRequests).toHaveLength(0);
      expect(talk('12ABC345000199')).toContain('solicitar análise');
      expect(talk('Sim')).toContain('pendente');
      expect(talk('/start')).toContain('análise PENDENTE');
      expect(talk('/empresa')).toContain('CNPJ');
      expect(talk('12ABC345000199')).toContain('Já existe');
      expect(db.telegramCompanyRequests).toHaveLength(1);
      expect(db.botContacts).toHaveLength(0);
      expect(canReceive(chat)).toBe(false);
      expect(talk('/empresas',undefined,880)).toBe('CONTACT');
      talk('','11988887777',880);
      expect(talk('/empresas',undefined,880)).not.toContain('12ABC345000199');
    }finally{if(before===undefined)delete process.env.TELEGRAM_ENV;else process.env.TELEGRAM_ENV=before}
  });
});

test('consulta guiada por hora e minuto, escopo vivo e callbacks descartáveis',async()=>{
  await db.runTestLabEphemeral(()=>{
    const chat=99811, phone='5511999998888';
    db.tenants=[{id:'a',role:'TRANSPORTADOR',cnpj:'11111111000111',razao_social:'Matriz',ambiente:'teste',status:'ATIVO',conta_ativada:true} as Tenant];
    db.channelBlocks=[];db.botContacts=[{id:'c',tenant:'a',phone,chat,status:'ATIVO',name:'Ana',updated:''}];
    db.averbacoes=Array.from({length:6},(_,i)=>({id:'r'+i,tenant_id:'a',ambiente:'teste',timestamp:'2026-12-26T15:'+String(20+i)+':00Z',
      numero_documento:String(100+i),numero_averbacao:'AV'+i,protocolo_interno_averbacao:'P'+i,status:'SUCESSO'} as Averbacao));
    const base={chat,name:'Ana',ref:'1'};
    handle({...base,phone});
    const click=(label:string)=>{
      const button=buttonsFor(chat)!.inline_keyboard.flat().find(b=>b.text===label)!;
      expect(button).toBeDefined();
      if(!('callback_data' in button))throw Error('Expected callback');
      expect(takeButton(chat+1,button.callback_data)).toBeUndefined();
      const action=takeButton(chat,button.callback_data)!;
      expect(takeButton(chat,button.callback_data)).toBeUndefined();
      return handle({...base,action});
    };
    handle({...base,text:'/consultar'});
    expect(click('📄 Nº documento')).toContain('número do documento fiscal');
    expect(handle({...base,text:'000100'})).toContain('P0');
    expect(click('↩ Outra consulta')).toContain('Como deseja consultar');
    expect(click('📅 Data e hora')).toContain('Selecione uma data');
    // Simula o calendário de dezembro de 2026 sem depender da data do executor.
    handle({...base,action:'ui:month:2026-12'});
    handle({...base,action:'ui:day:2026-12-26'});
    expect(click('Dia inteiro')).toContain('Refine');
    expect(click('12')).toContain('Selecione o minuto');
    expect(click('20')).toContain('P0');
    db.botContacts[0].status='REVOGADO';
    expect(click('↩ Outra consulta')).not.toContain('P0');
  });
});

test('vínculo por filial ativa, CNPJ duplicado exige seleção e ambiente permanece isolado',async()=>{
  await db.runTestLabEphemeral(()=>{
    const chat=18711,base={chat,name:'Ana',ref:'hml'};
    const company=(id:string,cnpj:string,ambiente='teste',activated=true)=>({id,cnpj,razao_social:id,ambiente,role:'TRANSPORTADOR',status:'ATIVO',conta_ativada:activated} as Tenant);
    db.tenants=[company('A','11111111000111'),company('B','11111111000111'),company('C','22222222000122','teste',false),company('Prod sigilosa','33333333000133','producao')];
    db.botContacts=[];db.channelBlocks=[];db.telegramCompanyRequests=[];
    db.tenantCnpjsAdicionais=[{id:'f',tenant_id:'A',cnpj:'11111111000200',status:'ATIVO',tipo:'filial',created_at:''}];
    const say=(text:string)=>handle({...base,text});
    handle({...base,phone:'11999998888'});
    expect(say('11111111000111')).toContain('Mais de um cadastro');
    expect(db.botContacts).toHaveLength(0);
    expect(say('2')).toContain('Empresa: B');
    expect(say('Sim')).toContain('pendente');expect(db.botContacts[0].tenant).toBe('B');
    say('/empresa');expect(say('11111111000200')).toContain('Empresa: A');
    say('Sim');expect(db.botContacts.map(x=>x.tenant)).toEqual(['B','A']);
    say('/empresa');expect(say('22222222000122')).toContain('Cadastro encontrado neste ambiente, mas indisponível');
    say('/empresa');const prod=say('33333333000133');expect(prod).toContain('não localizado neste ambiente');expect(prod).not.toContain('Prod sigilosa');
  });
});
test('lote guarda dois arquivos antes da confirmação e revalida vínculo revogado',async()=>{
  await db.runTestLabEphemeral(()=>{
    const chat=18712,base={chat,name:'Ana',ref:'batch'};
    db.tenants=[{id:'A',cnpj:'11111111000111',razao_social:'A',ambiente:'teste',role:'TRANSPORTADOR',status:'ATIVO',conta_ativada:true} as Tenant];
    db.policies=[{id:'p',tenant_id:'A',ramo:'RCTRC',numero_apolice:'T',status:'ATIVA',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',insurer_id:'i',broker_id:'b',aceita_averbacao_como_destinatario:true} as Policy];
    db.botContacts=[{tenant:'A',id:'contact',name:'Ana',phone:'5511999998888',status:'ATIVO',chat,updated:''}];db.channelBlocks=[];db.fiscalDocuments=[];db.averbacoes=[];
    const xml=MockGeneratorService.generateMockXML({tenantId:'A',tipoDoc:'CTE',documentNumber:102,tpAmbSefaz:2,incluirProtocoloSefaz:true,cStatSefaz:'100',emissionDate:'2026-12-28T12:00:00Z'});
    // use actual previously accepted CT-e shape and two distinct refs
    handle({...base,phone:'11999998888'});handle({...base,text:'/lote'});
    const first=handle({...base,documents:{items:[{filename:'a.xml',content:xml,ref:'a'}],issues:[]}});
    expect(first).toContain('1 documento');
    expect(handle({...base,documents:{items:[{filename:'b.xml',content:xml,ref:'b'}],issues:[]}})).toContain('2 documento');
    expect(db.fiscalDocuments).toHaveLength(0);
    db.botContacts[0].status='REVOGADO';
    expect(handle({...base,action:'batch:unique'})).toContain('Destino indisponível');
    expect(db.fiscalDocuments).toHaveLength(0);
  });
});

test('lote de dois CT-es distintos só averba na confirmação e retorna protocolos',async()=>{
  await db.runTestLabEphemeral(()=>{
    const chat=18713,base={chat,name:'Ana',ref:'batch-ok'};
    db.tenants=[{id:'B',cnpj:'12345678000190',razao_social:'B',ambiente:'teste',role:'TRANSPORTADOR',status:'ATIVO',conta_ativada:true} as Tenant];
    db.policies=[{id:'pB',tenant_id:'B',ramo:'RCTRC',numero_apolice:'T',status:'ATIVA',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',insurer_id:'i',broker_id:'b'} as Policy];
    db.botContacts=[{tenant:'B',id:'contactB',name:'Ana',phone:'5511999998888',status:'ATIVO',chat,updated:''}];
    db.channelBlocks=[];db.fiscalDocuments=[];db.averbacoes=[];db.documentRules=[];db.policyRules=[];db.insurerCoverages=[];db.policyBusinessSettings=[];db.policyTitularityRules=[];
    const items=[103,104].map(n=>({filename:n+'.xml',ref:String(n),content:MockGeneratorService.generateMockXML({tenantId:'B',tipoDoc:'CTE',documentNumber:n,tpAmbSefaz:2,incluirProtocoloSefaz:true,cStatSefaz:'100',emissionDate:'2026-12-28T12:00:00Z'})}));
    handle({...base,phone:'11999998888'});handle({...base,text:'/lote'});
    const preview=handle({...base,documents:{items,issues:[]}});
    expect(preview).toContain('2 documento');expect(db.fiscalDocuments).toHaveLength(0);
    const result=handle({...base,action:'batch:unique'});
    expect(result).toContain('Lote concluído');expect(result.match(/SUCESSO/g)).toHaveLength(2);
    expect(result.match(/Protocolo /g)).toHaveLength(2);
    expect(db.fiscalDocuments).toHaveLength(2);
    expect(db.averbacoes).toHaveLength(2);
  });
});


test('mensagem livre inicia contato e telefone previamente verificado retorna menu sem /start',async()=>{
  await db.runTestLabEphemeral(()=>{
    const newChat=18823,existing=18824;
    db.tenants=[{id:'hello',role:'TRANSPORTADOR',cnpj:'11111111000111',razao_social:'Empresa',ambiente:'teste',status:'ATIVO',conta_ativada:true} as Tenant];
    db.channelBlocks=[];db.botContacts=[{id:'h',tenant:'hello',chat:existing,phone:'5511999998888',name:'Ana',status:'ATIVO',updated:''}];db.telegramCompanyRequests=[];
    expect(handle({chat:newChat,name:'Ana',text:'Olá',ref:'h'})).toBe('CONTACT');
    expect(handle({chat:existing,name:'Ana',text:'Qualquer mensagem',ref:'h'})).toContain('Empresa');
    expect(canReceive(existing)).toBe(true);
    handle({chat:existing,name:'Ana',text:'/manual',ref:'h'});
    expect(handle({chat:existing,name:'Ana',text:'Oi',ref:'h'})).toContain('chave');
    db.botContacts[0].status='REVOGADO';expect(canReceive(existing)).toBe(false);
  });
});


test('menu autorizado abre Mini Apps separadas para averbação manual e consulta',async()=>{
 const saved={...process.env};
 try{await db.runTestLabEphemeral(()=>{
   process.env.PUBLIC_API_URL='https://hml.example';process.env.TELEGRAM_MINI_APP_ENABLED='true';process.env.TELEGRAM_ENV='teste';
   const chat=99812,phone='5511999998888';
   db.tenants=[{id:'a',role:'TRANSPORTADOR',cnpj:'11111111000111',razao_social:'Matriz',ambiente:'teste',status:'ATIVO',conta_ativada:true} as Tenant];
   db.channelBlocks=[];db.botContacts=[{id:'c',tenant:'a',phone,chat,status:'ATIVO',name:'Ana',updated:''}];
   handle({chat,phone,name:'Ana',ref:'1'});
   const buttons=buttonsFor(chat)!.inline_keyboard.flat();
   expect(buttons.find(b=>b.text.includes('Averbação manual'))).toMatchObject({web_app:{url:'https://hml.example/telegram/app?view=manual'}});
   expect(buttons.find(b=>b.text.includes('Consultar averbação'))).toMatchObject({web_app:{url:'https://hml.example/telegram/app?view=query'}});
   expect(buttons.some(b=>b.text.includes('Abrir ficha e consulta'))).toBe(false);
 })}finally{process.env=saved}
});
