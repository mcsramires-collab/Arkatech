import { AverbacaoService } from './averbacao';
import { dbStore } from './dbStore';
import { RCVConfigService } from './rcvConfigService';
import { withClock } from './clock';
import type { Policy, Tenant } from '../types';

function settings(params: {
  modo?: 'automatico' | 'embarque';
  placa?: boolean;
  motorista?: boolean;
} = {}) {
  const janela = {
    padrao: { valor: '120', unidade: 'Minutos' },
    municipal: { valor: '120', unidade: 'Minutos' },
    intraestadual: { valor: '120', unidade: 'Minutos' },
    interestadual: { valor: '120', unidade: 'Minutos' }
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
      placa: params.placa ?? false,
      motorista: params.motorista ?? false,
      principal: janela,
      averbacao: janela,
      embarque: janela,
      publicacao: { valor: '120', unidade: 'Minutos' },
      prazoMdfe: { regra: 'nunca', dias: '2' },
      prazoOutros: { regra: 'nunca', dias: '2' }
    }
  };
}

function seed(config = settings()) {
  const tenant: Tenant = {
    id: 'tenant-rcv-identity',
    cnpj: '12345678000190',
    razao_social: 'RCV Identity Test',
    status: 'ATIVO',
    ambiente: 'teste',
    client_id: 'client-rcv-identity',
    client_secret_hash: 'hash',
    role: 'TRANSPORTADOR',
    token_duration_hours: 8,
    conta_ativada: true,
    created_at: '2026-01-01T00:00:00.000Z'
  };
  const policy: Policy = {
    id: 'policy-rcv-identity',
    numero_apolice: 'RCV-IDENTITY-001',
    ramo: 'RCV',
    tenant_id: tenant.id,
    insurer_id: 'insurer-rcv-identity',
    broker_id: 'broker-rcv-identity',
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
    id: 'settings-rcv-identity',
    policy_id: policy.id,
    config,
    updated_at: '2026-01-01T00:00:00.000Z'
  }];
  dbStore.rcvPolicyConfigVersions = [];
  dbStore.rcvTrips = [];
  dbStore.rcvTripDocumentLinks = [];
  dbStore.rcvTripEvents = [];
  dbStore.rcvMdfeReferences = [];

  RCVConfigService.captureFromBusinessSettings(policy.id, config, 'test');
  return { tenant, policy };
}

function document(key: string) {
  return JSON.stringify({
    tipoDocumento: 'CTE',
    chaveDocumento: key,
    numeroDocumento: key.replace(/\D/g, '').slice(-8) || '100',
    valorCarga: 1000,
    dataEmissao: '2026-11-10T08:00:00-03:00',
    cnpjEmitente: '12345678000190',
    ufOrigem: 'SP',
    ufDestino: 'SP',
    municipioOrigem: 'Campinas',
    municipioDestino: 'Campinas',
    tpAmbSefaz: 2,
    protocoloAceitacaoSefaz: `PROTO-${key}`
  });
}

function makeCpf(base9: string): string {
  if (!/^\d{9}$/.test(base9)) throw new Error('Base CPF inválida');
  const calc = (digits: string, factor: number) => {
    let sum = 0;
    for (let index = 0; index < digits.length; index += 1) {
      sum += Number(digits[index]) * (factor - index);
    }
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };
  const first = calc(base9, 10);
  const second = calc(base9 + String(first), 11);
  return base9 + String(first) + String(second);
}

function submit(
  tenantId: string,
  policyId: string,
  key: string,
  boarding: string,
  context: {
    plates?: string[];
    drivers?: string[];
  } = {}
) {
  return withClock(Date.parse('2026-11-10T11:00:00.000Z'), () =>
    AverbacaoService.process({
      tenant_id: tenantId,
      ramo: 'RCV',
      policy_id: policyId,
      xml_content: document(key),
      rcv_context: {
        boarding_datetime: boarding,
        ...context
      }
    })
  );
}

describe('RC-V Método B — RF-RCV-055 placa e motorista', () => {
  it('recusa somente o 59 quando placa é exigida e nenhuma placa válida existe', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(settings({ placa: true }));

      const result = submit(
        tenant.id,
        policy.id,
        'KEY-PLATE-MISSING',
        '2026-11-10T10:00:00-03:00',
        { plates: ['placa???'] }
      );

      expect(result).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-055-PLACA'
      });
      expect(result.numero_averbacao).toBeUndefined();
      expect(dbStore.averbacoes[0]).toMatchObject({
        status: 'ERRO',
        rcv_context: {
          plates_invalid: ['placa???']
        }
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('normaliza placas antigas/Mercosul, ignora inválidas adicionais e mantém auditoria', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(settings({ placa: true }));

      const result = submit(
        tenant.id,
        policy.id,
        'KEY-PLATE-NORMALIZE',
        '2026-11-10T10:00:00-03:00',
        { plates: ['abc-1234', ' BRA 1A23 ', 'INV@LIDA', 'ABC1234'] }
      );

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        plates: ['ABC1234', 'BRA1A23'],
        plates_invalid: ['INV@LIDA']
      });
      expect(dbStore.averbacoes[0]?.regras_internas_aplicadas.join(' ')).toContain(
        'placas inválidas ignoradas com auditoria'
      );
      expect(dbStore.rcvTripDocumentLinks[0]?.plates).toEqual(['ABC1234', 'BRA1A23']);
    });
  });

  it('recusa motorista ausente/inválido quando exigido', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(settings({ motorista: true }));

      const result = submit(
        tenant.id,
        policy.id,
        'KEY-DRIVER-INVALID',
        '2026-11-10T10:00:00-03:00',
        { drivers: ['111.111.111-11', '00.000.000/0000-00'] }
      );

      expect(result).toMatchObject({
        status: 'erro',
        codigo: 'ERR-RCV-055-MOTORISTA'
      });
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        drivers_invalid: ['111.111.111-11', '00.000.000/0000-00']
      });
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('normaliza CPF e CNPJ válidos, preserva zeros e aceita CNPJ alfanumérico oficial', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(settings({ motorista: true }));
      const cpf = '529.982.247-25';

      const result = submit(
        tenant.id,
        policy.id,
        'KEY-DRIVER-NORMALIZE',
        '2026-11-10T10:00:00-03:00',
        {
          drivers: [
            cpf,
            '12.ABC.345/01DE-35',
            'motorista-invalido',
            '52998224725'
          ]
        }
      );

      expect(result.status).toBe('sucesso');
      expect(dbStore.averbacoes[0]?.rcv_context).toMatchObject({
        drivers: ['52998224725', '12ABC34501DE35'],
        drivers_invalid: ['motorista-invalido']
      });
      expect(dbStore.rcvTripDocumentLinks[0]?.drivers).toEqual([
        '52998224725',
        '12ABC34501DE35'
      ]);
    });
  });

  it('C-10 rejeita coincidência em cadeia: exige interseção global de placas', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(settings({ placa: true }));
      const boarding = '2026-11-10T10:00:00-03:00';

      expect(
        submit(tenant.id, policy.id, 'KEY-CHAIN-1', boarding, {
          plates: ['ABC1D23', 'DEF4G56']
        }).status
      ).toBe('sucesso');
      expect(
        submit(tenant.id, policy.id, 'KEY-CHAIN-2', '2026-11-10T10:10:00-03:00', {
          plates: ['DEF4G56', 'GHI7J89']
        }).status
      ).toBe('sucesso');

      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(2);

      expect(
        submit(tenant.id, policy.id, 'KEY-CHAIN-3', '2026-11-10T10:20:00-03:00', {
          plates: ['ABC1D23', 'GHI7J89']
        }).status
      ).toBe('sucesso');

      // D3 cruza com D1 e D2 separadamente, mas D1∩D2∩D3 é vazio.
      expect(dbStore.rcvTrips).toHaveLength(2);
      const sizes = dbStore.rcvTrips
        .map((trip) =>
          dbStore.rcvTripDocumentLinks.filter(
            (link) => link.trip_id === trip.id && link.status === 'VIGENTE'
          ).length
        )
        .sort((a, b) => a - b);
      expect(sizes).toEqual([1, 2]);

      const linkedEvent = dbStore.rcvTripEvents.find(
        (event) =>
          event.event_type === 'DOCUMENT_LINKED' &&
          event.averbacao_id === dbStore.averbacoes.find(
            (item) => item.chave_documento === 'KEY-CHAIN-2'
          )?.id
      );
      expect(linkedEvent?.details.plate_intersection).toEqual(['DEF4G56']);
    });
  });

  it('quando placa e motorista são exigidos, as duas interseções são independentes e obrigatórias', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(settings({ placa: true, motorista: true }));
      const cpf1 = makeCpf('123456789');
      const cpf2 = makeCpf('987654321');

      expect(
        submit(tenant.id, policy.id, 'KEY-BOTH-1', '2026-11-10T10:00:00-03:00', {
          plates: ['ABC1D23'],
          drivers: [cpf1]
        }).status
      ).toBe('sucesso');

      expect(
        submit(tenant.id, policy.id, 'KEY-BOTH-2', '2026-11-10T10:05:00-03:00', {
          plates: ['ABC1D23'],
          drivers: [cpf2]
        }).status
      ).toBe('sucesso');

      expect(dbStore.rcvTrips).toHaveLength(2);
      expect(dbStore.rcvTripDocumentLinks.map((link) => link.plates)).toEqual([
        ['ABC1D23'],
        ['ABC1D23']
      ]);
      expect(dbStore.rcvTripDocumentLinks.map((link) => link.drivers)).toEqual([
        [cpf1],
        [cpf2]
      ]);
    });
  });

  it('sem exigência não impõe placa/motorista e documentos compõem normalmente', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(settings());

      expect(
        submit(tenant.id, policy.id, 'KEY-NO-ID-1', '2026-11-10T10:00:00-03:00').status
      ).toBe('sucesso');
      expect(
        submit(tenant.id, policy.id, 'KEY-NO-ID-2', '2026-11-10T10:10:00-03:00').status
      ).toBe('sucesso');

      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(2);
    });
  });

  it('Método A não aplica placa/motorista mesmo quando as flags estão ligadas', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed(
        settings({ modo: 'automatico', placa: true, motorista: true })
      );

      const result = withClock(Date.parse('2026-11-10T11:00:00.000Z'), () =>
        AverbacaoService.process({
          tenant_id: tenant.id,
          ramo: 'RCV',
          policy_id: policy.id,
          xml_content: document('KEY-METHOD-A-NO-ID')
        })
      );

      expect(result.status).toBe('sucesso');
      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks[0]?.plates).toBeUndefined();
      expect(dbStore.rcvTripDocumentLinks[0]?.drivers).toBeUndefined();
    });
  });
});
