import { XMLParserService } from './xmlParser';
import { resolveRcvInput, validateRcvInput } from './rcvInputService';
import { captureRcvPublications, processRcvPublications, type RCVTripPublication } from './rcvPublicationService';
import { dbStore } from './dbStore';
import { RCVTripService } from './rcvTripService';
import { FiscalEventService } from './fiscalEventService';
import type { Averbacao, Connector, Policy, RCVPolicyConfigVersion, RCVTrip, Tenant } from '../types';

const config = {
  id:'v1', policy_id:'p',version:1,documentos_aceitos:['MDF-e','CT-e'],transportes_aceitos:['ETC','TAC','CTC','Transporte Próprio'],
  exigir_tag_transporte:false,exigir_tag_rcv:false,modo:'automatico',referencia:'emissao',
  exigir_placa:true,exigir_motorista:true,prazo_mdfe:{regra:'antes'},prazo_outros:{regra:'nunca'}
} as RCVPolicyConfigVersion;
const key='35261212345678000190580010000001231123456789';
const manifest = (time='2027-01-01T00:30:00-03:00', transp='2', emit='1') =>
  '<MDFe><infMDFe Id="MDFe'+key+'"><ide><nMDF>123</nMDF><dhEmi>2026-12-30T10:00:00-03:00</dhEmi><dhIniViagem>'+time+'</dhIniViagem><tpEmit>'+emit+'</tpEmit><tpTransp>'+transp+'</tpTransp><UFIni>SP</UFIni><UFFim>RJ</UFFim><tpAmb>2</tpAmb></ide><emit><CNPJ>12345678000190</CNPJ></emit><tot><vCarga>1000</vCarga></tot></infMDFe></MDFe>';

describe('RC-V P0 — entrada e eventos fiscais',()=>{
  test('MDF-e usa embarque e transporte nativos, nunca os metadados externos, com prazo estrito',()=>{
    const doc=XMLParserService.parse(manifest());
    const ctx=resolveRcvInput(doc,{boarding_datetime:'2030-01-01T00:00:00Z',transport_type:'ETC'});
    expect(ctx).toMatchObject({boarding_datetime:'2027-01-01T00:30:00-03:00',transport_type:'TAC'});
    expect(validateRcvInput(doc,ctx,config,'2027-01-01T03:29:59.999Z')).toMatchObject({ok:true,context:{boarding:{instant_utc:'2027-01-01T03:30:00.000Z'}}});
    expect(validateRcvInput(doc,ctx,config,'2027-01-01T03:30:00Z')).toMatchObject({ok:false,code:'ERR-RCV-047'});
    const own=XMLParserService.parse(manifest('2027-01-01T00:30:00-03:00','','2'));
    expect(resolveRcvInput(own).transport_type).toBe('Transporte Próprio');
    expect(validateRcvInput(doc,ctx,{...config,transportes_aceitos:['ETC']},'2027-01-01T03:29:59Z')).toMatchObject({ok:false,code:'ERR-RCV-031-TRANSPORTE'});
  });
  test('MDF-e sem embarque nativo ou inválido não usa emissão, nem quando o prazo não tem trava',()=>{
    for(const value of ['','2027-02-31T10:00:00-03:00']){
      const doc=XMLParserService.parse(manifest(value));
      expect(validateRcvInput(doc,resolveRcvInput(doc),{...config,prazo_mdfe:{regra:'nunca'}},'2027-01-01T00:00:00Z')).toMatchObject({ok:false,code:'ERR-RCV-046'});
    }
  });
  test('tag explícita, UF e tipo exigidos; Método A não exige embarque',()=>{
    const doc=XMLParserService.parse(JSON.stringify({tipoDocumento:'CTE',chaveDocumento:'CTE1',dataEmissao:'2026-12-01T10:00:00-03:00',ufOrigem:'SP',ufDestino:'RJ'}));
    const tagConfig={...config,exigir_tag_rcv:true};
    expect(validateRcvInput(doc,resolveRcvInput(doc),tagConfig,'2026-12-01T20:00:00Z')).toMatchObject({ok:false,code:'ERR-RCV-033-TAG'});
    expect(validateRcvInput(doc,resolveRcvInput(doc,{rcv_tag:true}),tagConfig,'2026-12-01T20:00:00Z')).toMatchObject({ok:true});
    expect(validateRcvInput({...doc,ufDestino:'XX'},{rcv_tag:true},tagConfig,'2026-12-01T20:00:00Z')).toMatchObject({ok:false,code:'ERR-RCV-049-UF'});
    expect(validateRcvInput(doc,{rcv_tag:true},{...tagConfig,documentos_aceitos:['MDF-e']},'2026-12-01T20:00:00Z')).toMatchObject({ok:false,code:'ERR-RCV-054-DOCUMENTO'});
  });
  test('evento fiscal confirmado encerra somente manifesto, preserva viagem; reenvio não duplica evento',async()=>{
    await dbStore.runTestLabEphemeral(async()=>{
      dbStore.fiscalEvents=[];dbStore.rcvTripEvents=[];
      dbStore.averbacoes=[{id:'a',tenant_id:'t',policy_id:'p',status:'SUCESSO',tipo_documento:'MDFE',chave_documento:key,tp_amb_sefaz:2} as Averbacao];
      dbStore.rcvTrips=[{id:'trip',tenant_id:'t',policy_id:'p',source:'MDFE',status:'FECHADA',version:1,manifest_averbacao_id:'a',config_version_id:'v1'} as RCVTrip];
      const xml='<procEventoMDFe><eventoMDFe><infEvento><chMDFe>'+key+'</chMDFe><tpEvento>110112</tpEvento><tpAmb>2</tpAmb></infEvento></eventoMDFe><retEventoMDFe><infEvento><chMDFe>'+key+'</chMDFe><tpEvento>110112</tpEvento><tpAmb>2</tpAmb><cStat>135</cStat><nProt>123456789012345</nProt><dhRegEvento>2027-01-02T10:00:00-03:00</dhRegEvento></infEvento></retEventoMDFe></procEventoMDFe>';
      const connector={id:'c',tenant_id:'t'} as Connector;
      expect(FiscalEventService.process({connector,provider:'MDFE',event:{xml:xml.replace('<cStat>135','<cStat>999')}}).status).toBe('ERRO');
      expect(FiscalEventService.process({connector,provider:'MDFE',event:{xml}}).status).toBe('PROCESSADO');
      expect(dbStore.rcvTrips[0]).toMatchObject({status:'FECHADA',version:1,manifest_fiscal_status:'ENCERRADO'});
      expect(FiscalEventService.process({connector,provider:'MDFE',event:{xml}}).status).toBe('DUPLICADO');
      expect(RCVTripService.applyMdfeFiscalClosure('other',key,'1','2027-01-02T13:00:00Z',2)).toEqual([]);
      expect(dbStore.rcvTripEvents.filter(e=>e.event_type==='MDFE_FISCALLY_CLOSED')).toHaveLength(1);
    });
  });
});

describe('RC-V P0 — publicação e competência',()=>{
  it('preserva versões imutáveis, ordena ACK, repete a mesma chave e nunca envia teste',async()=>{
    const trip={id:'trip',tenant_id:'t',policy_id:'p',status:'FECHADA',source:'MDFE',version:1,
      initial_published_at:'2026-12-31T23:00:00Z',manifest_averbacao_id:'a',billing_competence:'2026-12'} as RCVTrip;
    const store={rcvPublications:[] as RCVTripPublication[],rcvTrips:[trip],rcvTripDocumentLinks:[],rcvTripEvents:[],
      policies:[{id:'p',tenant_id:'t',insurer_id:'seg-test'} as Policy],tenants:[{id:'t',ambiente:'producao'} as Tenant],
      averbacoes:[{id:'a',tenant_id:'t',tp_amb_sefaz:2,protocolo_seguradora:'ack'} as Averbacao],persist:()=>{}};
    captureRcvPublications(store);expect(store.rcvPublications).toHaveLength(0);
    store.averbacoes[0].tp_amb_sefaz=1;captureRcvPublications(store);
    trip.version=2;trip.billing_competence='2027-01';captureRcvPublications(store);
    expect(store.rcvPublications.map(p=>p.payload.billing.competence)).toEqual(['2026-12','2027-01']);
    expect(store.rcvPublications[1].payload.billing.previous_competence).toBe('2026-12');
    const fetchSpy=jest.spyOn(global,'fetch');
    const env=['RCV_TRIP_ADAPTER_URL_SEG_TEST','RCV_TRIP_ADAPTER_TOKEN_SEG_TEST'];const prev=env.map(k=>process.env[k]);
    process.env[env[0]]='https://example.invalid/rcv';process.env[env[1]]='test-token';
    try {
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({accepted:true,event_id:'wrong',version:1}),{status:200}));
      expect(await processRcvPublications(store)).toMatchObject({retried:1});
      expect(store.rcvPublications[1].status).toBe('PENDING');
      store.rcvPublications[0].next_attempt_at=undefined;
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({accepted:true,event_id:'rcv-trip:trip:1',version:1}),{status:200}));
      expect(await processRcvPublications(store)).toMatchObject({confirmed:1});
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({accepted:true,event_id:'rcv-trip:trip:2',version:2}),{status:200}));
      expect(await processRcvPublications(store)).toMatchObject({confirmed:1});
      expect(fetchSpy.mock.calls.map(call=>(call[1]?.headers as Record<string,string>)['idempotency-key'])).toEqual(['rcv-trip:trip:1','rcv-trip:trip:1','rcv-trip:trip:2']);
    } finally {fetchSpy.mockRestore();env.forEach((k,i)=>prev[i]===undefined?delete process.env[k]:process.env[k]=prev[i]);}
  });
});
