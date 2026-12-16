import { AverbacaoService } from './averbacao';
import { dbStore } from './dbStore';
import { withClock } from './clock';
import { RCVConfigService } from './rcvConfigService';
import type { Policy, RCVPrazoRegra, Tenant } from '../types';

function config(params: {
  modo?: 'automatico' | 'embarque';
  prazo?: RCVPrazoRegra;
  dias?: number;
  janelaMin?: number;
} = {}) {
  const janelaMin = params.janelaMin ?? 60;
  const janela = {
    padrao: { valor: String(janelaMin), unidade: 'Minutos' },
    municipal: { valor: String(janelaMin), unidade: 'Minutos' },
    intraestadual: { valor: String(janelaMin), unidade: 'Minutos' },
    interestadual: { valor: String(janelaMin), unidade: 'Minutos' }
  };
  return {
    'rcv:documentos-aceitos': ['CT-e'],
    'rcv:transporte-aceitos': ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
    'rcv:replicacao-automatica': true,
    'rcv:exigir-tag': false,
    'rcv:exigir-tag-transporte': false,
    'rcv:composicao-v2': {
      modo: params.modo ?? 'embarque',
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
      prazoOutros: {
        regra: params.prazo ?? 'nunca',
        dias: String(params.dias ?? 0)
      }
    }
  };
}

function seed(settings = config()) {
  const tenant: Tenant = {
    id: 'tenant-rcv-method-b',
    cnpj: '12345678000190',
    razao_social: 'RCV Method B Test',
    status: 'ATIVO',
    ambiente: 'teste',
    client_id: 'client-rcv-method-b',
    client_secret_hash: 'hash',
    role: 'TRANSPORTADOR',
    token_duration_hours: 8,
    conta_ativada: true,
    created_at: '2026-01-01T00:00:00.000Z'
  };
  const policy: Policy = {
    id: 'policy-rcv-method-b',
    numero_apolice: 'RCV-METHOD-B-001',
    ramo: 'RCV',
    tenant_id: tenant.id,
    insurer_id: 'insurer-rcv-method-b',
    broker_id: 'broker-rcv-method-b',
    status: 'ATIVA',
    permitir_inativo_vencido: false,
    vigencia_inicio: '2026-01-01',
    vigencia_fim: '2027-12-31',
    aceita_averbacao_como_destinatario: false
  };

  dbStore.tenants = [tenant];
  dbStore.policies = [policy];
  dbStore.averbacoes = [];
  dbStore.rawXmlStore = [];
  dbStore.policyRules = [];
  dbStore.documentRules = [];
  dbStore.policyTitularityRules = [];
  dbStore.policyBypassRules = [];
  dbStore.policySublimites = [];
  dbStore.policyCoverageValues = [];
  dbStore.insurerCoverages = [];
  dbStore.policyBusinessSettings = [{
    id: 'settings-rcv-method-b',
    policy_id: policy.id,
    config: settings,
    updated_at: '2026-01-01T00:00:00.000Z'
  }];
  dbStore.rcvPolicyConfigVersions = [];
  dbStore.rcvTrips = [];
  dbStore.rcvTripDocumentLinks = [];
  dbStore.rcvTripEvents = [];
  dbStore.rcvMdfeReferences = [];

  RCVConfigService.captureFromBusinessSettings(policy.id, settings, 'test');
  return { tenant, policy };
}

function document(key: string, emission = '2026-11-10T08:00:00-03:00') {
  return JSON.stringify({
    tipoDocumento: 'CTE',
    chaveDocumento: key,
    numeroDocumento: key.replace(/\D/g, '').slice(-8) || '100',
    valorCarga: 1000,
    dataEmissao: emission,
    cnpjEmitente: '12345678000190',
    ufOrigem: 'SP',
    ufDestino: 'SP',
    municipioOrigem: 'Campinas',
    municipioDestino: 'Campinas',
    tpAmbSefaz: 2,
    protocoloAceitacaoSefaz: `PROTO-${key}`
  });
}

function processAt(
  instant: string,
  boarding: string | undefined,
  key = 'KEY-MB-1',
  settings?: ReturnType<typeof config>
) {
  const seeded = seed(settings);
  const result = withClock(Date.parse(instant), () =>
    AverbacaoService.process({
      tenant_id: seeded.tenant.id,
      ramo: 'RCV',
      policy_id: seeded.policy.id,
      xml_content: document(key),
      ...(boarding !== undefined
        ? { rcv_context: { boarding_datetime: boarding } }
        : {})
    })
  );
  return { ...seeded, result };
}

describe('RC-V Método B — data/hora de embarque canônica', () => {
  it('E-17 recusa data sem hora e não cria viagem nem fallback por emissão', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { result } = processAt(
        '2026-11-10T12:00:00.000Z',
        '2026-11-10',
        'KEY-MB-DATE-ONLY'
      );

      expect(result).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-046'
      });
      expect(result.numero_averbacao).toBeUndefined();
      expect(dbStore.averbacoes).toHaveLength(1);
      expect(dbStore.averbacoes[0]).toMatchObject({
        status: 'ERRO',
        rcv_context: {
          boarding_input_raw: '2026-11-10',
          boarding_validation_error: 'INVALID'
        }
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(0);
    });
  });

  it('I-17 recusa data civil impossível e preserva o valor original para auditoria', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { result } = processAt(
        '2026-02-20T12:00:00.000Z',
        '2026-02-31T10:00:00-03:00',
        'KEY-MB-INVALID-DATE'
      );

      expect(result).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-046'
      });
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        boarding_input_raw: '2026-02-31T10:00:00-03:00',
        boarding_validation_error: 'INVALID'
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('interpreta timestamp sem offset em America/Sao_Paulo e usa embarque como referência/competência', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { result } = processAt(
        '2026-11-10T11:00:00.000Z',
        '2026-11-10T10:00:00',
        'KEY-MB-SP-NO-OFFSET'
      );

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context?.boarding).toMatchObject({
        raw: '2026-11-10T10:00:00',
        instant_utc: '2026-11-10T13:00:00.000Z',
        timezone: 'America/Sao_Paulo',
        interpretation: 'AMERICA_SAO_PAULO_DEFAULT',
        original_offset: '-03:00',
        local_sao_paulo: '2026-11-10T10:00:00.000-03:00'
      });

      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(dbStore.rcvTrips[0]).toMatchObject({
        reference_at: '2026-11-10T13:00:00.000Z',
        billing_competence: '2026-11',
        reference_source: 'INFERRED_MIN_BOARDING'
      });
      expect(dbStore.rcvTripDocumentLinks[0]).toMatchObject({
        boarding_timestamp: '2026-11-10T13:00:00.000Z',
        boarding_raw: '2026-11-10T10:00:00',
        principal_timestamp: '2026-11-10T13:00:00.000Z',
        reference_source: 'EMBARQUE'
      });
    });
  });

  it('respeita offset explícito e não reinterpreta o literal como horário de São Paulo', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { result } = processAt(
        '2026-11-10T11:00:00.000Z',
        '2026-11-10T10:00:00-04:00',
        'KEY-MB-EXPLICIT-OFFSET'
      );

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context?.boarding).toMatchObject({
        instant_utc: '2026-11-10T14:00:00.000Z',
        interpretation: 'EXPLICIT_OFFSET',
        original_offset: '-04:00',
        local_sao_paulo: '2026-11-10T11:00:00.000-03:00'
      });
      expect(dbStore.rcvTrips[0]?.reference_at).toBe('2026-11-10T14:00:00.000Z');
    });
  });

  it('E-21 aplica regra antes de forma estrita: 09:59:59 aceita e 10:00:00/10:00:01 recusam', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const settings = config({ prazo: 'antes' });
      const { tenant, policy } = seed(settings);
      const boarding = '2026-11-10T10:00:00-03:00';

      const accepted = withClock(Date.parse('2026-11-10T12:59:59.000Z'), () =>
        AverbacaoService.process({
          tenant_id: tenant.id,
          ramo: 'RCV',
          policy_id: policy.id,
          xml_content: document('KEY-MB-BEFORE-1'),
          rcv_context: { boarding_datetime: boarding }
        })
      );
      expect(accepted.status).toBe('sucesso');

      const equal = withClock(Date.parse('2026-11-10T13:00:00.000Z'), () =>
        AverbacaoService.process({
          tenant_id: tenant.id,
          ramo: 'RCV',
          policy_id: policy.id,
          xml_content: document('KEY-MB-BEFORE-2'),
          rcv_context: { boarding_datetime: boarding }
        })
      );
      expect(equal).toMatchObject({ status: 'erro', codigo: 'ERR-RCV-047' });

      const after = withClock(Date.parse('2026-11-10T13:00:01.000Z'), () =>
        AverbacaoService.process({
          tenant_id: tenant.id,
          ramo: 'RCV',
          policy_id: policy.id,
          xml_content: document('KEY-MB-BEFORE-3'),
          rcv_context: { boarding_datetime: boarding }
        })
      );
      expect(after).toMatchObject({ status: 'erro', codigo: 'ERR-RCV-047' });
    });
  });

  it('usa o calendário civil de São Paulo para regra dia mesmo quando o horário tem outro offset', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const settings = config({ prazo: 'dia' });
      const { tenant, policy } = seed(settings);
      const boarding = '2026-11-10T21:00:00-04:00'; // 22:00 do dia 10 em São Paulo.

      const accepted = withClock(Date.parse('2026-11-11T02:59:59.999Z'), () =>
        AverbacaoService.process({
          tenant_id: tenant.id,
          ramo: 'RCV',
          policy_id: policy.id,
          xml_content: document('KEY-MB-DAY-1'),
          rcv_context: { boarding_datetime: boarding }
        })
      );
      expect(accepted.status).toBe('sucesso');

      const rejected = withClock(Date.parse('2026-11-11T03:00:00.000Z'), () =>
        AverbacaoService.process({
          tenant_id: tenant.id,
          ramo: 'RCV',
          policy_id: policy.id,
          xml_content: document('KEY-MB-DAY-2'),
          rcv_context: { boarding_datetime: boarding }
        })
      );
      expect(rejected).toMatchObject({ status: 'erro', codigo: 'ERR-RCV-047' });
    });
  });

  it('I-18 ignora embarque inválido no Método A e compõe pela emissão', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const settings = config({ modo: 'automatico' });
      const { tenant, policy } = seed(settings);

      const result = withClock(Date.parse('2026-11-10T11:00:00.000Z'), () =>
        AverbacaoService.process({
          tenant_id: tenant.id,
          ramo: 'RCV',
          policy_id: policy.id,
          xml_content: document('KEY-MA-INVALID-BOARDING'),
          rcv_context: { boarding_datetime: '2026-11-10T25:30:00' }
        })
      );

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context).toBeUndefined();
      expect(dbStore.rcvTrips[0]).toMatchObject({
        reference_at: '2026-11-10T11:00:00.000Z',
        reference_source: 'INFERRED_MIN_PRINCIPAL'
      });
      expect(dbStore.rcvTripDocumentLinks[0]?.reference_source).toBe('EMISSAO');
      expect(dbStore.rcvTripDocumentLinks[0]?.boarding_timestamp).toBeUndefined();
    });
  });

  it('RF-RCV-057 usa amplitude global e não encadeamento por pares', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const settings = config({ janelaMin: 60 });
      const { tenant, policy } = seed(settings);

      const submit = (key: string, boarding: string) =>
        withClock(Date.parse('2026-11-10T11:00:00.000Z'), () =>
          AverbacaoService.process({
            tenant_id: tenant.id,
            ramo: 'RCV',
            policy_id: policy.id,
            xml_content: document(key),
            rcv_context: { boarding_datetime: boarding }
          })
        );

      expect(submit('KEY-MB-AMP-1', '2026-11-10T10:00:00-03:00').status).toBe('sucesso');
      expect(submit('KEY-MB-AMP-2', '2026-11-10T10:30:00-03:00').status).toBe('sucesso');
      expect(submit('KEY-MB-AMP-3', '2026-11-10T11:01:00-03:00').status).toBe('sucesso');

      expect(dbStore.rcvTrips).toHaveLength(2);
      const sizes = dbStore.rcvTrips
        .map((trip) =>
          dbStore.rcvTripDocumentLinks.filter(
            (link) => link.trip_id === trip.id && link.status === 'VIGENTE'
          ).length
        )
        .sort((a, b) => a - b);
      expect(sizes).toEqual([1, 2]);
    });
  });
});
