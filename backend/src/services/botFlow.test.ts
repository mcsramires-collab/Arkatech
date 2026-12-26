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
