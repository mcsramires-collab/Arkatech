import { AverbacaoService } from './averbacao';
import { dbStore } from './dbStore';
import { withClock } from './clock';
import { RCVConfigService } from './rcvConfigService';
import { RCVReplicationService } from './rcvReplicationService';
import { DocumentIngestionService } from './ingestion/documentIngestion';
import type { Policy, RamoApolice, Tenant } from '../types';

const NOW = Date.parse('2026-11-10T11:00:00.000Z');

function rcvSettings(params: {
  modo?: 'automatico' | 'embarque';
  replicacao?: boolean;
  documentos?: string[];
  placa?: boolean;
  motorista?: boolean;
} = {}) {
  const janela = {
    padrao: { valor: '60', unidade: 'Minutos' },
    municipal: { valor: '60', unidade: 'Minutos' },
    intraestadual: { valor: '60', unidade: 'Minutos' },
    interestadual: { valor: '60', unidade: 'Minutos' }
  };
  const replicacao = params.replicacao ?? true;
  return {
    'rcv:documentos-aceitos': params.documentos ?? ['CT-e'],
    'rcv:transporte-aceitos': ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
    'rcv:replicacao-automatica': replicacao,
    'rcv:exigir-tag': !replicacao,
    'rcv:exigir-tag-transporte': false,
    'rcv:composicao-v2': {
      modo: params.modo ?? 'automatico',
      referencia: 'emissao',
      adicional: false,
      porTrajeto: false,
      placa: params.placa ?? false,
      motorista: params.motorista ?? false,
      principal: janela,
      averbacao: janela,
      embarque: janela,
      publicacao: { valor: '60', unidade: 'Minutos' },
      prazoMdfe: { regra: 'nunca', dias: '2' },
      prazoOutros: { regra: 'nunca', dias: '2' }
    }
  };
}

function fiscalDocument(key = '35261112345678000190570010000012341000012345') {
  return JSON.stringify({
    tipoDocumento: 'CTE',
    chaveDocumento: key,
    numeroDocumento: key.slice(-8),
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

function policy(params: {
  id: string;
  ramo: RamoApolice;
  tenantId?: string;
  start?: string;
  end?: string;
}): Policy {
  return {
    id: params.id,
    numero_apolice: `AP-${params.id}`,
    ramo: params.ramo,
    tenant_id: params.tenantId ?? 'tenant-repl',
    insurer_id: 'insurer-repl',
    broker_id: 'broker-repl',
    status: 'ATIVA',
    permitir_inativo_vencido: false,
    vigencia_inicio: params.start ?? '2026-01-01T00:00:00.000Z',
    vigencia_fim: params.end ?? '2027-12-31T23:59:59.000Z',
    aceita_averbacao_como_destinatario: false
  };
}

function seed(params: {
  sourceRamo?: 'RCTRC' | 'RCDC';
  config?: ReturnType<typeof rcvSettings>;
  targetPolicies?: Policy[];
  ambiente?: 'teste' | 'producao';
} = {}) {
  const tenant: Tenant = {
    id: 'tenant-repl',
    cnpj: '12345678000190',
    razao_social: 'Transportadora Replicação',
    status: 'ATIVO',
    ambiente: params.ambiente ?? 'teste',
    client_id: 'client-repl',
    client_secret_hash: 'hash-repl',
    role: 'TRANSPORTADOR',
    token_duration_hours: 8,
    conta_ativada: true,
    created_at: '2026-01-01T00:00:00.000Z'
  };
  const source = policy({
    id: 'policy-source',
    ramo: params.sourceRamo ?? 'RCTRC'
  });
  const targets = params.targetPolicies ?? [policy({ id: 'policy-rcv', ramo: 'RCV' })];

  dbStore.tenants = [tenant];
  dbStore.insurers = [{
    id: 'insurer-repl',
    cnpj: '99887766000155',
    nome: 'Seguradora Replicação',
    created_at: '2026-01-01T00:00:00.000Z'
  }] as any;
  dbStore.brokers = [{
    id: 'broker-repl',
    cnpj: '11223344000188',
    nome: 'Corretora Replicação',
    partner_type: 'CORRETORA',
    created_at: '2026-01-01T00:00:00.000Z'
  }] as any;
  dbStore.policies = [source, ...targets];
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
  dbStore.liberationCodes = [];
  dbStore.approvalRequests = [];
  dbStore.recoverySessions = [];
  dbStore.rcvPolicyConfigVersions = [];
  dbStore.rcvTrips = [];
  dbStore.rcvTripDocumentLinks = [];
  dbStore.rcvTripEvents = [];
  dbStore.rcvMdfeReferences = [];

  const config = params.config ?? rcvSettings();
  for (const target of targets) {
    dbStore.policyBusinessSettings.push({
      id: `settings-${target.id}`,
      policy_id: target.id,
      config,
      updated_at: '2026-01-01T00:00:00.000Z'
    });
    RCVConfigService.captureFromBusinessSettings(target.id, config, 'test');
  }

  return { tenant, source, targets };
}

function acceptSource(params: {
  ramo?: 'RCTRC' | 'RCDC';
  rcvContext?: {
    boarding_datetime?: string;
    plates?: string[];
    drivers?: string[];
  };
  key?: string;
}) {
  const source = dbStore.policies.find((item) => item.id === 'policy-source')!;
  expect(source.ramo).toBe(params.ramo ?? source.ramo);

  const result = withClock(NOW, () =>
    AverbacaoService.process({
      tenant_id: 'tenant-repl',
      ramo: source.ramo,
      policy_id: source.id,
      xml_content: fiscalDocument(params.key),
      ...(params.rcvContext ? { rcv_context: params.rcvContext } : {})
    })
  );
  expect(result.status).toBe('sucesso');
  const record = dbStore.averbacoes.find((item) => item.id === result.averbacao_id)!;
  expect(record.status).toBe('SUCESSO');
  return record;
}

function immutableSourceSnapshot(sourceId: string) {
  const source = dbStore.averbacoes.find((item) => item.id === sourceId)!;
  return {
    id: source.id,
    status: source.status,
    numero_averbacao: source.numero_averbacao,
    protocolo_interno_averbacao: source.protocolo_interno_averbacao,
    codigo_resposta: source.codigo_resposta,
    mensagem_resposta: source.mensagem_resposta,
    timestamp: source.timestamp,
    created_at: source.created_at,
    policy_id: source.policy_id
  };
}

describe('RC-V RF-RCV-032 — replicação automática 54/55 → 59', () => {
  it('B-01 replica RCTR-C aceito para 59 e cria viagem com proveniência', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const source = acceptSource({ ramo: 'RCTRC' });
      const before = immutableSourceSnapshot(source.id);

      const result = RCVReplicationService.replicateFromAccepted(source.id);

      expect(result).toMatchObject({
        status: 'CREATED',
        source_averbacao_id: source.id,
        target_policy_id: 'policy-rcv',
        config_version: 1
      });
      const target = dbStore.averbacoes.find((item) => item.id === result.target_averbacao_id)!;
      expect(target).toMatchObject({
        policy_id: 'policy-rcv',
        status: 'SUCESSO',
        replicated_from_averbacao_id: source.id,
        replicated_from_policy_id: 'policy-source',
        replicated_from_ramo: 'RCTRC',
        replicated_from_protocolo_interno: source.protocolo_interno_averbacao,
        replication_config_version: 1
      });
      expect(target.replication_config_version_id).toEqual(expect.any(String));
      expect(target.regras_internas_aplicadas.join(' ')).toContain(
        'Replicação automática 54/55 → 59'
      );
      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks[0]?.averbacao_id).toBe(target.id);
      expect(immutableSourceSnapshot(source.id)).toEqual(before);
    });
  });

  it('replica também RC-DC aceito sem alterar a origem', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ sourceRamo: 'RCDC' });
      const source = acceptSource({ ramo: 'RCDC' });
      const before = immutableSourceSnapshot(source.id);

      const result = RCVReplicationService.replicateFromAccepted(source.id);
      const target = dbStore.averbacoes.find((item) => item.id === result.target_averbacao_id)!;

      expect(target).toMatchObject({
        status: 'SUCESSO',
        replicated_from_ramo: 'RCDC',
        replicated_from_averbacao_id: source.id
      });
      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(immutableSourceSnapshot(source.id)).toEqual(before);
    });
  });

  it('RF-RCV-046: falta de embarque recusa somente 59 e preserva aceite 54 integralmente', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ config: rcvSettings({ modo: 'embarque' }) });
      const source = acceptSource({ ramo: 'RCTRC' });
      const before = immutableSourceSnapshot(source.id);

      const result = RCVReplicationService.replicateFromAccepted(source.id);
      const target = dbStore.averbacoes.find((item) => item.id === result.target_averbacao_id)!;

      expect(result.target_response).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-046'
      });
      expect(target).toMatchObject({
        policy_id: 'policy-rcv',
        status: 'ERRO',
        codigo_resposta: 'ERR-RCV-046',
        replicated_from_averbacao_id: source.id,
        replicated_from_ramo: 'RCTRC',
        replication_config_version: 1
      });
      expect(target.numero_averbacao).toBeUndefined();
      expect(dbStore.rcvTrips).toHaveLength(0);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(0);
      expect(immutableSourceSnapshot(source.id)).toEqual(before);
    });
  });

  it('RF-RCV-055: placa obrigatória inválida recusa somente 59 e mantém origem', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ config: rcvSettings({ modo: 'embarque', placa: true }) });
      const source = acceptSource({
        ramo: 'RCTRC',
        rcvContext: {
          boarding_datetime: '2026-11-10T10:00:00-03:00',
          plates: ['INVALIDA']
        }
      });
      const before = immutableSourceSnapshot(source.id);

      const result = RCVReplicationService.replicateFromAccepted(source.id);
      const target = dbStore.averbacoes.find((item) => item.id === result.target_averbacao_id)!;

      expect(target).toMatchObject({
        status: 'ERRO',
        codigo_resposta: 'ERR-RCV-055-PLACA',
        replicated_from_averbacao_id: source.id
      });
      expect(target.rcv_context?.plates_invalid).toEqual(['INVALIDA']);
      expect(dbStore.rcvTrips).toHaveLength(0);
      expect(immutableSourceSnapshot(source.id)).toEqual(before);
    });
  });

  it('reexecutar a mesma réplica reutiliza o alvo e não duplica viagem/vínculo/evento', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const source = acceptSource({ ramo: 'RCTRC' });

      const first = RCVReplicationService.replicateFromAccepted(source.id);
      const counts = {
        averbacoes: dbStore.averbacoes.length,
        trips: dbStore.rcvTrips.length,
        links: dbStore.rcvTripDocumentLinks.length,
        events: dbStore.rcvTripEvents.length
      };
      const second = RCVReplicationService.replicateFromAccepted(source.id);

      expect(second).toMatchObject({
        status: 'REUSED_EXISTING',
        target_averbacao_id: first.target_averbacao_id,
        reused_existing: true
      });
      expect(dbStore.averbacoes).toHaveLength(counts.averbacoes);
      expect(dbStore.rcvTrips).toHaveLength(counts.trips);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(counts.links);
      expect(dbStore.rcvTripEvents).toHaveLength(counts.events);
    });
  });

  it('reenvio da mesma recusa 59 também é idempotente', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ config: rcvSettings({ modo: 'embarque' }) });
      const source = acceptSource({ ramo: 'RCTRC' });

      const first = RCVReplicationService.replicateFromAccepted(source.id);
      const count = dbStore.averbacoes.length;
      const second = RCVReplicationService.replicateFromAccepted(source.id);

      expect(first.target_response?.codigo).toBe('ERR-RCV-046');
      expect(second).toMatchObject({
        status: 'REUSED_EXISTING',
        target_averbacao_id: first.target_averbacao_id
      });
      expect(dbStore.averbacoes).toHaveLength(count);
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('replicação desligada não cria tentativa 59', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ config: rcvSettings({ replicacao: false }) });
      const source = acceptSource({ ramo: 'RCTRC' });

      const result = RCVReplicationService.replicateFromAccepted(source.id);

      expect(result.status).toBe('SKIPPED_REPLICATION_DISABLED');
      expect(dbStore.averbacoes.filter((item) => item.policy_id === 'policy-rcv')).toHaveLength(0);
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('documento não habilitado no 59 registra recusa independente C-09', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed({ config: rcvSettings({ documentos: ['NF-e'] }) });
      const source = acceptSource({ ramo: 'RCTRC' });

      const result = RCVReplicationService.replicateFromAccepted(source.id);

      expect(result.status).toBe('CREATED');
      expect(result.target_response?.codigo).toBe('ERR-RCV-054-DOCUMENTO');
      expect(dbStore.averbacoes.filter((item) => item.policy_id === 'policy-rcv')).toHaveLength(1);
      expect(source.status).toBe('SUCESSO');
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('duas apólices 59 simultaneamente válidas geram ambiguidade em vez de escolha arbitrária', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const targets = [
        policy({ id: 'policy-rcv-a', ramo: 'RCV' }),
        policy({ id: 'policy-rcv-b', ramo: 'RCV' })
      ];
      seed({ targetPolicies: targets });
      const source = acceptSource({ ramo: 'RCTRC' });

      const result = RCVReplicationService.replicateFromAccepted(source.id);

      expect(result.status).toBe('SKIPPED_AMBIGUOUS_TARGET');
      expect(dbStore.averbacoes.filter((item) => item.policy_id.startsWith('policy-rcv'))).toHaveLength(0);
    });
  });

  it('quando só uma das apólices 59 cobre a data do documento, seleciona a correta', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const targets = [
        policy({
          id: 'policy-rcv-old',
          ramo: 'RCV',
          start: '2025-01-01T00:00:00.000Z',
          end: '2026-10-31T23:59:59.999Z'
        }),
        policy({
          id: 'policy-rcv-current',
          ramo: 'RCV',
          start: '2026-11-01T00:00:00.000Z',
          end: '2027-10-31T23:59:59.999Z'
        })
      ];
      seed({ targetPolicies: targets });
      const source = acceptSource({ ramo: 'RCTRC' });

      const result = RCVReplicationService.replicateFromAccepted(source.id);

      expect(result).toMatchObject({
        status: 'CREATED',
        target_policy_id: 'policy-rcv-current'
      });
      expect(
        dbStore.averbacoes.some(
          (item) => item.policy_id === 'policy-rcv-old' && item.replicated_from_averbacao_id === source.id
        )
      ).toBe(false);
    });
  });

  it('se o 59 já foi averbado diretamente, a réplica reutiliza o registro e não cria outro', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const source = acceptSource({ ramo: 'RCTRC' });
      const raw = dbStore.rawXmlStore.find((item) => item.id === source.raw_xml_id)!;

      const direct = withClock(NOW, () =>
        AverbacaoService.process({
          tenant_id: 'tenant-repl',
          ramo: 'RCV',
          policy_id: 'policy-rcv',
          xml_content: raw.content_xml,
          raw_xml_id: raw.id
        })
      );
      expect(direct.status).toBe('sucesso');
      const before = dbStore.averbacoes.length;

      const replication = RCVReplicationService.replicateFromAccepted(source.id);

      expect(replication).toMatchObject({
        status: 'REUSED_EXISTING',
        target_averbacao_id: direct.averbacao_id
      });
      expect(dbStore.averbacoes).toHaveLength(before);
      expect(dbStore.rcvTrips).toHaveLength(1);
    });
  });

  it('DocumentIngestion preserva IDs da origem e da réplica no FiscalDocument', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();

      const result = withClock(NOW, () =>
        DocumentIngestionService.processXml({
          tenant_id: 'tenant-repl',
          source: 'API',
          app_base_url: 'http://localhost',
          ramo: 'RCTRC',
          policy_id: 'policy-source',
          xml_content: fiscalDocument('35261112345678000190570010000012341000099999')
        })
      );

      expect(result.status).toBe('sucesso');
      const source = dbStore.averbacoes.find((item) => item.id === result.averbacao_id)!;
      const target = dbStore.averbacoes.find(
        (item) => item.replicated_from_averbacao_id === source.id
      )!;
      expect(target).toBeDefined();

      expect(dbStore.fiscalDocuments).toHaveLength(1);
      expect(dbStore.fiscalDocuments[0]?.averbacao_ids).toEqual(
        expect.arrayContaining([source.id, target.id])
      );
      expect(dbStore.fiscalDocuments[0]?.policy_ids_attempted).toEqual(
        expect.arrayContaining(['policy-source', 'policy-rcv'])
      );
    });
  });
});

