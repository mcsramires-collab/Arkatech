import { dbStore as db } from './dbStore';
import { handle,selection,canReceive } from './botFlow';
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
