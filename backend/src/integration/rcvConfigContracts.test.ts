import crypto from 'crypto';
import type { AddressInfo } from 'net';
import app from '../server';
import { dbStore } from '../services/dbStore';
import type { Policy } from '../types';

const internalKey = crypto.randomBytes(32).toString('hex');
const savedInternalKey = process.env.INTERNAL_API_KEY;

function validConfig() {
  const intervalo = { valor: '60', unidade: 'Minutos' };
  const janela = {
    padrao: { ...intervalo },
    municipal: { ...intervalo },
    intraestadual: { ...intervalo },
    interestadual: { ...intervalo }
  };
  return {
    'rcv:documentos-aceitos': ['MDF-e', 'CT-e'],
    'rcv:transporte-aceitos': ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
    'rcv:exigir-tag-transporte': false,
    'rcv:replicacao-automatica': true,
    'rcv:exigir-tag': false,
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
      prazoMdfe: { regra: 'antes', dias: '2' },
      prazoOutros: { regra: 'antes', dias: '2' }
    }
  };
}

describe('RC-V configuration HTTP contracts', () => {
  beforeAll(() => {
    process.env.INTERNAL_API_KEY = internalKey;
  });

  afterAll(() => {
    if (savedInternalKey === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = savedInternalKey;
  });

  it('validates, persists and exposes a canonical version without changing portal contract', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const policy: Policy = {
        id: 'policy-rcv-http',
        numero_apolice: 'RCV-HTTP',
        ramo: 'RCV',
        tenant_id: 'tenant-rcv-http',
        insurer_id: 'insurer-rcv-http',
        broker_id: 'broker-rcv-http',
        status: 'ATIVA',
        permitir_inativo_vencido: false,
        aceita_averbacao_como_destimatario: false,
        vigencia_inicio: '2026-01-01',
        vigencia_fim: '2027-01-01'
      } as Policy;
      dbStore.policies = [policy];
      dbStore.policyBusinessSettings = [];
      dbStore.rcvPolicyConfigVersions = [];

      const persist = jest.spyOn(dbStore, 'persist');
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin`;
      const headers = {
        'content-type': 'application/json',
        'x-internal-api-key': internalKey
      };

      try {
        const put = await fetch(`${base}/policy-business-settings`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ policy_id: policy.id, config: validConfig() })
        });
        const body = await put.json() as any;
        expect(put.status).toBe(200);
        expect(body.rcv_config_version.version).toBe(1);
        expect(body.rcv_config_version_created).toBe(true);
        expect(dbStore.rcvPolicyConfigVersions).toHaveLength(1);
        expect(dbStore.rcvPolicyConfigVersions[0].publicacao_segundos).toBe(3600);
        expect(persist).toHaveBeenCalledTimes(1);

        const get = await fetch(`${base}/policy-rcv-config?policy_id=${policy.id}`, { headers });
        const read = await get.json() as any;
        expect(get.status).toBe(200);
        expect(read.current.version).toBe(1);
        expect(read.versions).toHaveLength(1);
      } finally {
        persist.mockRestore();
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
  });

  it('rejects invalid RC-V configuration before mutating business settings', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const policy: Policy = {
        id: 'policy-rcv-invalid',
        numero_apolice: 'RCV-INVALID',
        ramo: 'RCV',
        tenant_id: 'tenant-rcv-invalid',
        insurer_id: 'insurer-rcv-invalid',
        broker_id: 'broker-rcv-invalid',
        status: 'ATIVA',
        permitir_inativo_vencido: false,
        aceita_averbacao_como_destinatario: false,
        vigencia_inicio: '2026-01-01',
        vigencia_fim: '2027-01-01'
      };
      dbStore.policies = [policy];
      dbStore.policyBusinessSettings = [];
      dbStore.rcvPolicyConfigVersions = [];

      const persist = jest.spyOn(dbStore, 'persist');
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin`;
      const headers = {
        'content-type': 'application/json',
        'x-internal-api-key': internalKey
      };
      const config = validConfig();
      config['rcv:composicao-v2'].principal.padrao = { valor: '61', unidade: 'Minutos' };

      try {
        const response = await fetch(`${base}/policy-business-settings`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ policy_id: policy.id, config })
        });
        const body = await response.json() as any;
        expect(response.status).toBe(400);
        expect(body.codigo).toBe('RCV_CONFIG_INVALIDA');
        expect(dbStore.policyBusinessSettings).toHaveLength(0);
        expect(dbStore.rcvPolicyConfigVersions).toHaveLength(0);
        expect(persist).not.toHaveBeenCalled();
      } finally {
        persist.mockRestore();
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
  });
});
