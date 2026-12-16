import { AverbacaoService } from './averbacao';
import { dbStore } from './dbStore';
import { RCVConfigService } from './rcvConfigService';
import { RCVReplicationService } from './rcvReplicationService';
import { withClock } from './clock';
import type { Policy, RCVTipoTransporte, Tenant } from '../types';

const NOW = Date.parse('2026-11-10T11:00:00.000Z');

function config(params: {
  exigir?: boolean;
  aceitos?: RCVTipoTransporte[];
  modo?: 'automatico' | 'embarque';
} = {}) {
  const janela = {
    padrao: { valor: '60', unidade: 'Minutos' },
    municipal: { valor: '60', unidade: 'Minutos' },
    intraestadual: { valor: '60', unidade: 'Minutos' },
    interestadual: { valor: '60', unidade: 'Minutos' }
  };
  return {
    'rcv:documentos-aceitos': ['CT-e'],
    'rcv:transporte-aceitos': params.aceitos ?? ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
    'rcv:replicacao-automatica': true,
    'rcv:exigir-tag': false,
    'rcv:exigir-tag-transporte': params.exigir ?? false,
    'rcv:composicao-v2': {
      modo: params.modo ?? 'automatico',
      referencia: 'emissao',
      adicional: false,
      porTrajeto: false,
      placa: false,
      motorista: false,
      principal: janela,
      averbacao: janela,
      embarque: janela,
      publicacao: { valor: '60', unidade: 'Minutos' },
      prazoMdfe: { regra: 'nunca', dias: '2' },
      prazoOutros: { regra: 'nunca', dias: '2' }
    }
  };
}

function doc(key = 'KEY-TRANSPORT-1') {
  return JSON.stringify({
    tipoDocumento: 'CTE',
    chaveDocumento: key,
    numeroDocumento: key,
    valorCarga: 1000,
    dataEmissao: '2026-11-10T08:00:00-03:00',
    cnpjEmitente: '12345678000190',
    cnpjRemetente: '12345678000190',
    cnpjDestinatario: '99887766000155',
    cnpjTomador: '12345678000190',
    ufOrigem: 'SP',
    ufDestino: 'SP',
    municipioOrigem: 'Campinas',
    municipioDestino: 'Campinas',
    tpAmbSefaz: 2,
    protocoloAceitacaoSefaz: `PROTO-${key}`
  });
}

function seed(params: {
  settings?: ReturnType<typeof config>;
  source54?: boolean;
} = {}) {
  const tenant: Tenant = {
    id: 'tenant-transport',
    cnpj: '12345678000190',
    razao_social: 'Transportadora Tipo',
    status: 'ATIVO',
    ambiente: 'teste',
    client_id: 'client-transport',
    client_secret_hash: 'hash',
    role: 'TRANSPORTADOR',
    token_duration_hours: 8,
    conta_ativada: true,
    created_at: '2026-01-01T00:00:00.000Z'
  };
  const rcv: Policy = {
    id: 'policy-rcv-transport',
    numero_apolice: 'RCV-TRANSPORT-001',
    ramo: 'RCV',
    tenant_id: tenant.id,
    insurer_id: 'insurer-transport',
    broker_id: 'broker-transport',
    status: 'ATIVA',
    permitir_inativo_vencido: false,
    vigencia_inicio: '2026-01-01T00:00:00.000Z',
    vigencia_fim: '2027-12-31T23:59:59.000Z',
    aceita_averbacao_como_destinatario: false
  };
  const source: Policy = {
    ...rcv,
    id: 'policy-rctrc-transport',
    numero_apolice: 'RCTRC-TRANSPORT-001',
    ramo: 'RCTRC'
  };

  dbStore.tenants = [tenant];
  dbStore.insurers = [{
    id: 'insurer-transport',
    cnpj: '99887766000155',
    nome: 'Seguradora Transporte',
    created_at: '2026-01-01T00:00:00.000Z'
  }] as any;
  dbStore.brokers = [{
    id: 'broker-transport',
    cnpj: '11223344000188',
    nome: 'Corretora Transporte',
    partner_type: 'CORRETORA',
    created_at: '2026-01-01T00:00:00.000Z'
  }] as any;
  dbStore.policies = params.source54 ? [source, rcv] : [rcv];
  dbStore.averbacoes = [];
  dbStore.rawXmlStore = [];
  dbStore.fiscalDocuments = [];
  dbStore.policyRules = [];
  dbStore.documentRules = [];
  dbStore.policyTitularityRules = [];
  dbStore.policyBypassRules = [];
  dbStore.policySublimites = [];
  dbStore.policyCoverageValues = [];
  dbStore.insurerCoverages = [];
  dbStore.policyBusinessSettings = [];
  dbStore.rcvPolicyConfigVersions = [];
  dbStore.rcvTrips = [];
  dbStore.rcvTripDocumentLinks = [];
  dbStore.rcvTripEvents = [];
  dbStore.rcvMdfeReferences = [];

  const settings = params.settings ?? config();
  dbStore.policyBusinessSettings = [{
    id: 'settings-transport',
    policy_id: rcv.id,
    config: settings,
    updated_at: '2026-01-01T00:00:00.000Z'
  }];
  RCVConfigService.captureFromBusinessSettings(rcv.id, settings, 'test');
  return { tenant, rcv, source };
}

function submit(params: {
  transport?: unknown;
  boarding?: string;
  key?: string;
}) {
  return withClock(NOW, () =>
    AverbacaoService.process({
      tenant_id: 'tenant-transport',
      ramo: 'RCV',
      policy_id: 'policy-rcv-transport',
      xml_content: doc(params.key),
      rcv_context: {
        ...(params.transport !== undefined
          ? { transport_type: params.transport as any }
          : {}),
        ...(params.boarding ? { boarding_datetime: params.boarding } : {})
      }
    })
  );
}

describe('RC-V RF-RCV-031/054 — tipo de transporte canônico', () => {
  it('exigência desligada aceita sem tipo e não alega restrição', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ settings: config({ exigir: false, aceitos: ['ETC'] }) });

      const result = submit({ key: 'KEY-TRANSPORT-OFF-MISSING' });

      expect(result.status).toBe('sucesso');
      const record = dbStore.averbacoes.find((item) => item.id === result.averbacao_id)!;
      expect(record.rcv_context?.transport_type).toBeUndefined();
      expect(record.rcv_context?.transport_validation_error).toBeUndefined();
      expect(record.regras_internas_aplicadas.join(' ')).not.toContain('transporte recusado');
      expect(dbStore.rcvTrips).toHaveLength(1);
    });
  });

  it('exigência desligada ignora valor fora do contrato sem recusar', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ settings: config({ exigir: false, aceitos: ['ETC'] }) });

      const result = submit({
        transport: 'MODAL-INVENTADO',
        key: 'KEY-TRANSPORT-OFF-INVALID'
      });

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context?.transport_type).toBeUndefined();
      expect(dbStore.averbacoes[0]?.rcv_context?.transport_validation_error).toBeUndefined();
      expect(dbStore.rcvTrips).toHaveLength(1);
    });
  });

  it('C-15 recusa 59 quando exigido e ausente', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ settings: config({ exigir: true, aceitos: ['ETC'] }) });

      const result = submit({ key: 'KEY-TRANSPORT-MISSING' });

      expect(result).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-031-TRANSPORTE'
      });
      expect(dbStore.averbacoes[0]).toMatchObject({
        status: 'ERRO',
        rcv_context: { transport_validation_error: 'MISSING' }
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('recusa valor não pertencente ao contrato canônico quando exigido', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ settings: config({ exigir: true }) });

      const result = submit({
        transport: 'RODOVIARIO',
        key: 'KEY-TRANSPORT-INVALID'
      });

      expect(result).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-031-TRANSPORTE'
      });
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        transport_validation_error: 'INVALID'
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('recusa tipo canônico que não está habilitado na apólice', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ settings: config({ exigir: true, aceitos: ['ETC'] }) });

      const result = submit({
        transport: 'TAC',
        key: 'KEY-TRANSPORT-NOT-ALLOWED'
      });

      expect(result).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-031-TRANSPORTE'
      });
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        transport_type: 'TAC',
        transport_validation_error: 'NOT_ALLOWED'
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('aceita tipo habilitado no Método A e o registra no vínculo', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ settings: config({ exigir: true, aceitos: ['ETC', 'TAC'] }) });

      const result = submit({
        transport: 'TAC',
        key: 'KEY-TRANSPORT-ALLOWED-A'
      });

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        transport_type: 'TAC'
      });
      expect(dbStore.rcvTripDocumentLinks[0]).toMatchObject({
        transport_type: 'TAC'
      });
      expect(dbStore.rcvTripEvents.find((event) => event.event_type === 'DOCUMENT_LINKED')?.details)
        .toMatchObject({ transport_type: 'TAC' });
    });
  });

  it('aceita tipo habilitado no Método B junto do embarque canônico', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({
        settings: config({
          exigir: true,
          aceitos: ['Transporte Próprio'],
          modo: 'embarque'
        })
      });

      const result = submit({
        transport: 'Transporte Próprio',
        boarding: '2026-11-10T10:00:00-03:00',
        key: 'KEY-TRANSPORT-ALLOWED-B'
      });

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        transport_type: 'Transporte Próprio',
        boarding: { instant_utc: '2026-11-10T13:00:00.000Z' }
      });
      expect(dbStore.rcvTripDocumentLinks[0]).toMatchObject({
        transport_type: 'Transporte Próprio',
        reference_source: 'EMBARQUE'
      });
    });
  });

  it('replicação 54→59 com transporte não permitido recusa somente o 59', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { source } = seed({
        source54: true,
        settings: config({ exigir: true, aceitos: ['ETC'] })
      });

      const accepted54 = withClock(NOW, () =>
        AverbacaoService.process({
          tenant_id: 'tenant-transport',
          ramo: 'RCTRC',
          policy_id: source.id,
          xml_content: doc('KEY-TRANSPORT-REPL'),
          rcv_context: { transport_type: 'TAC' }
        })
      );
      expect(accepted54.status).toBe('sucesso');
      const sourceRecord = dbStore.averbacoes.find(
        (item) => item.id === accepted54.averbacao_id
      )!;
      const before = {
        status: sourceRecord.status,
        numero: sourceRecord.numero_averbacao,
        protocolo: sourceRecord.protocolo_interno_averbacao,
        timestamp: sourceRecord.timestamp
      };

      const replication = RCVReplicationService.replicateFromAccepted(sourceRecord.id);
      const target = dbStore.averbacoes.find(
        (item) => item.id === replication.target_averbacao_id
      )!;

      expect(target).toMatchObject({
        policy_id: 'policy-rcv-transport',
        status: 'ERRO',
        codigo_resposta: 'ERR-RCV-031-TRANSPORTE',
        replicated_from_averbacao_id: sourceRecord.id,
        rcv_context: {
          transport_type: 'TAC',
          transport_validation_error: 'NOT_ALLOWED'
        }
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
      expect({
        status: sourceRecord.status,
        numero: sourceRecord.numero_averbacao,
        protocolo: sourceRecord.protocolo_interno_averbacao,
        timestamp: sourceRecord.timestamp
      }).toEqual(before);
    });
  });
});
