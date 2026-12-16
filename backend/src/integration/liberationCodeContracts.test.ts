import crypto from 'crypto';
import type { AddressInfo } from 'net';
import app from '../server';
import { dbStore } from '../services/dbStore';
import type { Policy } from '../types';

const internalKey = crypto.randomBytes(32).toString('hex');
const savedInternalKey = process.env.INTERNAL_API_KEY;

describe('LiberationCode HTTP contract', () => {
  beforeAll(() => {
    process.env.INTERNAL_API_KEY = internalKey;
  });

  afterAll(() => {
    if (savedInternalKey === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = savedInternalKey;
  });

  it('gera código no servidor quando o cliente não informa segredo', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      dbStore.policies = [{
        id: 'policy-lib',
        numero_apolice: 'RCTRC-LIB',
        ramo: 'RCTRC',
        tenant_id: 'tenant-lib',
        insurer_id: 'insurer-lib',
        broker_id: 'broker-lib',
        status: 'ATIVA',
        permitir_inativo_vencido: false,
        aceita_averbacao_como_destinatario: false,
        vigencia_inicio: '2026-01-01',
        vigencia_fim: '2027-01-01'
      } as Policy];
      dbStore.liberationCodes = [];

      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin`;
      const headers = {
        'content-type': 'application/json',
        'x-internal-api-key': internalKey
      };

      try {
        const response = await fetch(`${base}/policy-liberation-codes`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            policy_id: 'policy-lib',
            validade: '2027-01-31',
            usos_maximos: 2,
            valor_carga_liberado: 250000
          })
        });
        const body = await response.json() as any;

        expect(response.status).toBe(200);
        expect(body.status).toBe('sucesso');
        expect(body.codigo_liberacao.codigo).toMatch(/^LIB-[A-F0-9]{20}$/);
        expect(body.codigo_liberacao.usos_realizados).toBe(0);
        expect(body.codigo_liberacao.valor_carga_liberado).toBe(250000);
        expect(dbStore.liberationCodes).toHaveLength(1);
        expect(dbStore.liberationCodes[0].codigo).toBe(body.codigo_liberacao.codigo);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => error ? reject(error) : resolve())
        );
      }
    });
  });

  it('normaliza código manual e rejeita limites inválidos', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      dbStore.policies = [{
        id: 'policy-lib',
        numero_apolice: 'RCTRC-LIB',
        ramo: 'RCTRC',
        tenant_id: 'tenant-lib',
        insurer_id: 'insurer-lib',
        broker_id: 'broker-lib',
        status: 'ATIVA',
        permitir_inativo_vencido: false,
        aceita_averbacao_como_destinatario: false,
        vigencia_inicio: '2026-01-01',
        vigencia_fim: '2027-01-01'
      } as Policy];
      dbStore.liberationCodes = [];

      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin`;
      const headers = {
        'content-type': 'application/json',
        'x-internal-api-key': internalKey
      };

      try {
        const valid = await fetch(`${base}/policy-liberation-codes`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            policy_id: 'policy-lib',
            codigo: '  abc-123  ',
            validade: '2027-01-31',
            usos_maximos: 1
          })
        });
        const validBody = await valid.json() as any;
        expect(valid.status).toBe(200);
        expect(validBody.codigo_liberacao.codigo).toBe('ABC-123');

        const invalid = await fetch(`${base}/policy-liberation-codes`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            policy_id: 'policy-lib',
            validade: '2027-01-31',
            usos_maximos: 0
          })
        });
        const invalidBody = await invalid.json() as any;
        expect(invalid.status).toBe(400);
        expect(invalidBody.mensagem).toContain('usos_maximos');
        expect(dbStore.liberationCodes).toHaveLength(1);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => error ? reject(error) : resolve())
        );
      }
    });
  });
});
