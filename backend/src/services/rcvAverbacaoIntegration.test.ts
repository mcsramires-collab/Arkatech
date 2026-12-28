import { AverbacaoService } from './averbacao';
import { dbStore } from './dbStore';
import { RCVConfigService } from './rcvConfigService';
import type { Policy, Tenant } from '../types';

function config() {
  const janela = {
    padrao: { valor: '60', unidade: 'Minutos' },
    municipal: { valor: '60', unidade: 'Minutos' },
    intraestadual: { valor: '60', unidade: 'Minutos' },
    interestadual: { valor: '60', unidade: 'Minutos' }
  };
  return {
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
      principal: janela,
      averbacao: janela,
      embarque: janela,
      publicacao: { valor: '60', unidade: 'Minutos' },
      prazoMdfe: { regra: 'nunca', dias: '2' },
      prazoOutros: { regra: 'nunca', dias: '2' }
    }
  };
}

function seed(ambiente: 'teste' | 'producao') {
  const tenant: Tenant = {
    id: 'tenant-rcv-hook',
    cnpj: '12345678000190',
    razao_social: 'RCV Hook Test',
    status: 'ATIVO',
    ambiente,
    client_id: 'client-rcv-hook',
    client_secret_hash: 'hash',
    role: 'TRANSPORTADOR',
    token_duration_hours: 8,
    conta_ativada: true,
    created_at: '2026-01-01T00:00:00.000Z'
  };
  const policy: Policy = {
    id: 'policy-rcv-hook',
    numero_apolice: 'RCV-HOOK-001',
    ramo: 'RCV',
    tenant_id: tenant.id,
    insurer_id: 'insurer-rcv-hook',
    broker_id: 'broker-rcv-hook',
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
  dbStore.policyBusinessSettings = [{ id: 'settings-rcv-hook', policy_id: policy.id, config: config(), updated_at: '2026-01-01T00:00:00.000Z' }];
  dbStore.rcvPolicyConfigVersions = [];
  dbStore.rcvTrips = [];
  dbStore.rcvTripDocumentLinks = [];
  dbStore.rcvTripEvents = [];
  RCVConfigService.captureFromBusinessSettings(policy.id, config(), 'test');

  return { tenant, policy };
}

function document(tpAmbSefaz: 1 | 2) {
  return JSON.stringify({
    tipoDocumento: 'CTE',
    chaveDocumento: `KEY-RCV-HOOK-${tpAmbSefaz}`,
    numeroDocumento: '100',
    valorCarga: 1000,
    dataEmissao: '2026-11-10T08:00:00-03:00',
    cnpjEmitente: '12345678000190',
    ufOrigem: 'SP',
    ufDestino: 'SP',
    municipioOrigem: 'Campinas',
    municipioDestino: 'Campinas',
    tpAmbSefaz,
    protocoloAceitacaoSefaz: `PROTO-${tpAmbSefaz}`
  });
}

describe('AverbacaoService -> RC-V trip hook', () => {
  it('compõe imediatamente em ambiente de teste após o aceite individual', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed('teste');

      const result = AverbacaoService.process({
        tenant_id: tenant.id,
        ramo: 'RCV',
        policy_id: policy.id,
        xml_content: document(2)
      });

      expect(result.status).toBe('sucesso');
      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks[0]?.averbacao_id).toBe(result.averbacao_id);
    });
  });

  it('não compõe em produção antes do ACK externo', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed('producao');

      const result = AverbacaoService.process({
        tenant_id: tenant.id,
        ramo: 'RCV',
        policy_id: policy.id,
        xml_content: document(1)
      });

      expect(result.status).toBe('pendente');
      expect(result.numero_averbacao).toBeUndefined();
      expect(dbStore.rcvTrips).toHaveLength(0);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(0);
    });
  });

  it('permite homologação SEFAZ tpAmb=2 mesmo com tenant de produção sem aguardar ACK', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const { tenant, policy } = seed('producao');

      const result = AverbacaoService.process({
        tenant_id: tenant.id,
        ramo: 'RCV',
        policy_id: policy.id,
        xml_content: document(2)
      });

      expect(result.status).toBe('sucesso');
      expect(dbStore.rcvTrips).toHaveLength(1);
    });
  });
});

