import { AverbacaoService } from './averbacao';
import { dbStore } from './dbStore';
import { RCVConfigService } from './rcvConfigService';
import { withClock } from './clock';
import type { Policy, Tenant } from '../types';

const NOW = Date.parse('2026-11-10T11:00:00.000Z');

const CONFIG = {
  'rcv:documentos-aceitos': ['CT-e'],
  'rcv:transporte-aceitos': ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
  'rcv:replicacao-automatica': true,
  'rcv:exigir-tag': false,
  'rcv:exigir-tag-transporte': false,
  'rcv:composicao-v2': {
    modo: 'automatico',
    referencia: 'emissao',
    adicional: false,
    porTrajeto: false,
    placa: false,
    motorista: false,
    principal: {
      padrao: { valor: '60', unidade: 'Minutos' },
      municipal: { valor: '60', unidade: 'Minutos' },
      intraestadual: { valor: '60', unidade: 'Minutos' },
      interestadual: { valor: '60', unidade: 'Minutos' }
    },
    averbacao: {
      padrao: { valor: '60', unidade: 'Minutos' },
      municipal: { valor: '60', unidade: 'Minutos' },
      intraestadual: { valor: '60', unidade: 'Minutos' },
      interestadual: { valor: '60', unidade: 'Minutos' }
    },
    embarque: {
      padrao: { valor: '60', unidade: 'Minutos' },
      municipal: { valor: '60', unidade: 'Minutos' },
      intraestadual: { valor: '60', unidade: 'Minutos' },
      interestadual: { valor: '60', unidade: 'Minutos' }
    },
    publicacao: { valor: '60', unidade: 'Minutos' },
    prazoMdfe: { regra: 'nunca', dias: '2' },
    prazoOutros: { regra: 'nunca', dias: '2' }
  }
};

function policy(id: string, ramo: 'RCV' | 'RCTRC'): Policy {
  return {
    id,
    numero_apolice: `AP-${id}`,
    ramo,
    tenant_id: 'tenant-rcv-idem',
    insurer_id: 'insurer-rcv-idem',
    broker_id: 'broker-rcv-idem',
    status: 'ATIVA',
    permitir_inativo_vencido: false,
    vigencia_inicio: '2026-01-01T00:00:00.000Z',
    vigencia_fim: '2027-12-31T23:59:59.000Z',
    aceita_averbacao_como_destinatario: false
  };
}

function seed() {
  const tenant: Tenant = {
    id: 'tenant-rcv-idem',
    cnpj: '12345678000190',
    razao_social: 'Transportadora Idempotência',
    status: 'ATIVO',
    ambiente: 'teste',
    client_id: 'client-rcv-idem',
    client_secret_hash: 'hash',
    role: 'TRANSPORTADOR',
    token_duration_hours: 8,
    conta_ativada: true,
    created_at: '2026-01-01T00:00:00.000Z'
  };

  dbStore.tenants = [tenant];
  dbStore.insurers = [{
    id: 'insurer-rcv-idem',
    cnpj: '99887766000155',
    nome: 'Seguradora Idempotência',
    created_at: '2026-01-01T00:00:00.000Z'
  }] as any;
  dbStore.brokers = [{
    id: 'broker-rcv-idem',
    cnpj: '11223344000188',
    nome: 'Corretora Idempotência',
    partner_type: 'CORRETORA',
    created_at: '2026-01-01T00:00:00.000Z'
  }] as any;
  dbStore.policies = [
    policy('policy-rcv-idem-a', 'RCV'),
    policy('policy-rcv-idem-b', 'RCV'),
    policy('policy-rctrc-idem', 'RCTRC')
  ];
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

  for (const id of ['policy-rcv-idem-a', 'policy-rcv-idem-b']) {
    dbStore.policyBusinessSettings.push({
      id: `settings-${id}`,
      policy_id: id,
      config: CONFIG,
      updated_at: '2026-01-01T00:00:00.000Z'
    });
    RCVConfigService.captureFromBusinessSettings(id, CONFIG, 'test');
  }
}

function document(key: string, protocol = 'PROTO-SEFAZ-1') {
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
    protocoloAceitacaoSefaz: protocol
  });
}

function send(policyId: string, ramo: 'RCV' | 'RCTRC', xml: string) {
  return withClock(NOW, () =>
    AverbacaoService.process({
      tenant_id: 'tenant-rcv-idem',
      ramo,
      policy_id: policyId,
      xml_content: xml
    })
  );
}

describe('RC-V RF-RCV-039 — idempotência de aceite por chave + apólice 59', () => {
  it('retorna exatamente o aceite existente sem criar RawXML, averbação, viagem, vínculo ou evento', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const key = '35261112345678000190570010000012341000010101';
      const first = send('policy-rcv-idem-a', 'RCV', document(key));

      expect(first.status).toBe('sucesso');
      const accepted = dbStore.averbacoes.find((item) => item.id === first.averbacao_id)!;
      accepted.protocolo_seguradora = 'PROTO-EXTERNO-EXISTENTE';
      dbStore.persist();

      const counts = {
        raw: dbStore.rawXmlStore.length,
        averbacoes: dbStore.averbacoes.length,
        trips: dbStore.rcvTrips.length,
        links: dbStore.rcvTripDocumentLinks.length,
        events: dbStore.rcvTripEvents.length
      };

      // Mesmo key+policy, inclusive com outro protocolo SEFAZ no payload: RF-RCV-039 usa a chave.
      const second = send(
        'policy-rcv-idem-a',
        'RCV',
        document(key, 'PROTO-SEFAZ-DIFERENTE')
      );

      expect(second).toMatchObject({
        status: 'sucesso',
        codigo: accepted.codigo_resposta,
        mensagem: accepted.mensagem_resposta,
        averbacao_id: accepted.id,
        numero_averbacao: accepted.numero_averbacao,
        protocolo_interno_averbacao: accepted.protocolo_interno_averbacao,
        protocolo_seguradora: 'PROTO-EXTERNO-EXISTENTE',
        timestamp: accepted.timestamp
      });
      expect(dbStore.rawXmlStore).toHaveLength(counts.raw);
      expect(dbStore.averbacoes).toHaveLength(counts.averbacoes);
      expect(dbStore.rcvTrips).toHaveLength(counts.trips);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(counts.links);
      expect(dbStore.rcvTripEvents).toHaveLength(counts.events);
    });
  });

  it('mesma chave em outra apólice 59 é uma averbação independente', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const key = '35261112345678000190570010000012341000020202';
      const first = send('policy-rcv-idem-a', 'RCV', document(key));
      const second = send('policy-rcv-idem-b', 'RCV', document(key));

      expect(first.status).toBe('sucesso');
      expect(second.status).toBe('sucesso');
      expect(second.averbacao_id).not.toBe(first.averbacao_id);
      expect(dbStore.averbacoes.filter((item) => item.status === 'SUCESSO')).toHaveLength(2);
      expect(dbStore.rcvTrips).toHaveLength(2);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(2);
    });
  });

  it('não muda o contrato legado de duplicidade do RCTR-C', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const key = '35261112345678000190570010000012341000030303';
      const first = send('policy-rctrc-idem', 'RCTRC', document(key));
      expect(first.status).toBe('sucesso');

      const before = dbStore.averbacoes.length;
      const second = send('policy-rctrc-idem', 'RCTRC', document(key));

      expect(second).toMatchObject({
        status: 'erro',
        codigo: 'ERR-4007'
      });
      expect(dbStore.averbacoes).toHaveLength(before + 1);
      expect(dbStore.averbacoes[0]).toMatchObject({
        status: 'ERRO',
        codigo_resposta: 'ERR-4007'
      });
    });
  });

  it('retry 59 após aceite replicado devolve a réplica existente e não cria nova viagem', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const key = '35261112345678000190570010000012341000040404';

      const source = send('policy-rctrc-idem', 'RCTRC', document(key));
      expect(source.status).toBe('sucesso');

      // Neste caso queremos uma única apólice 59 elegível para exercitar o fluxo de réplica.
      dbStore.policies = dbStore.policies.filter((item) => item.id !== 'policy-rcv-idem-b');

      const { RCVReplicationService } = await import('./rcvReplicationService');
      const replication = RCVReplicationService.replicateFromAccepted(source.averbacao_id!);
      expect(replication.status).toBe('CREATED');
      const target = dbStore.averbacoes.find(
        (item) => item.id === replication.target_averbacao_id
      )!;
      expect(target.status).toBe('SUCESSO');

      const counts = {
        raw: dbStore.rawXmlStore.length,
        averbacoes: dbStore.averbacoes.length,
        trips: dbStore.rcvTrips.length,
        links: dbStore.rcvTripDocumentLinks.length,
        events: dbStore.rcvTripEvents.length
      };

      const directRetry = send('policy-rcv-idem-a', 'RCV', document(key));

      expect(directRetry).toMatchObject({
        status: 'sucesso',
        averbacao_id: target.id,
        numero_averbacao: target.numero_averbacao,
        protocolo_interno_averbacao: target.protocolo_interno_averbacao
      });
      expect(dbStore.rawXmlStore).toHaveLength(counts.raw);
      expect(dbStore.averbacoes).toHaveLength(counts.averbacoes);
      expect(dbStore.rcvTrips).toHaveLength(counts.trips);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(counts.links);
      expect(dbStore.rcvTripEvents).toHaveLength(counts.events);
    });
  });

  it('uma recusa 59 anterior não bloqueia nova tentativa corrigida', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const key = '35261112345678000190570010000012341000050505';

      // Força uma recusa de negócio apenas na primeira tentativa.
      const cfg = dbStore.rcvPolicyConfigVersions.find(
        (item) => item.policy_id === 'policy-rcv-idem-a'
      )!;
      cfg.exigir_tag_transporte = true;
      cfg.transportes_aceitos = ['ETC'];

      const rejected = withClock(NOW, () =>
        AverbacaoService.process({
          tenant_id: 'tenant-rcv-idem',
          ramo: 'RCV',
          policy_id: 'policy-rcv-idem-a',
          xml_content: document(key),
          rcv_context: { transport_type: 'TAC' }
        })
      );
      expect(rejected).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-031-TRANSPORTE'
      });

      const corrected = withClock(NOW + 1_000, () =>
        AverbacaoService.process({
          tenant_id: 'tenant-rcv-idem',
          ramo: 'RCV',
          policy_id: 'policy-rcv-idem-a',
          xml_content: document(key),
          rcv_context: { transport_type: 'ETC' }
        })
      );

      expect(corrected.status).toBe('sucesso');
      expect(corrected.averbacao_id).not.toBe(rejected.averbacao_id);
      expect(
        dbStore.averbacoes.filter(
          (item) => item.policy_id === 'policy-rcv-idem-a' && item.chave_documento === key
        )
      ).toHaveLength(2);
      expect(dbStore.rcvTrips).toHaveLength(1);
    });
  });
});
