import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import app from '../server';
import { dbStore } from '../services/dbStore';
import { MOCK_DOCUMENTS } from '../mockSefaz/fixtures';
import { InsurerDispatchService } from '../services/insurerDispatchService';
import { RCVConfigService } from '../services/rcvConfigService';

const RCV_CONFIG = {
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

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return (server.address() as AddressInfo).port;
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
}

function sourceSnapshot(id: string) {
  const item = dbStore.averbacoes.find((record) => record.id === id)!;
  return {
    id: item.id,
    status: item.status,
    numero_averbacao: item.numero_averbacao,
    protocolo_seguradora: item.protocolo_seguradora,
    protocolo_interno_averbacao: item.protocolo_interno_averbacao,
    codigo_resposta: item.codigo_resposta,
    mensagem_resposta: item.mensagem_resposta,
    timestamp: item.timestamp,
    policy_id: item.policy_id
  };
}

describe('E2E produção: replicação 54/55 → 59 após ACK externo', () => {
  const jwtSecret = crypto.randomBytes(32).toString('hex');
  const internalKey = crypto.randomBytes(32).toString('hex');
  const previous = {
    jwt: process.env.JWT_SECRET,
    internalKey: process.env.INTERNAL_API_KEY,
    dataDir: process.env.DATA_DIR,
    adapterUrl: process.env.INSURER_ADAPTER_URL,
    adapterToken: process.env.INSURER_ADAPTER_TOKEN
  };

  beforeAll(() => {
    process.env.JWT_SECRET = jwtSecret;
    process.env.INTERNAL_API_KEY = internalKey;
  });

  afterAll(() => {
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore('JWT_SECRET', previous.jwt);
    restore('INTERNAL_API_KEY', previous.internalKey);
    restore('DATA_DIR', previous.dataDir);
    restore('INSURER_ADAPTER_URL', previous.adapterUrl);
    restore('INSURER_ADAPTER_TOKEN', previous.adapterToken);
  });

  function token() {
    return jwt.sign(
      {
        tenant_id: 'tenant-prod-repl',
        cnpj: '12345678000190',
        razao_social: 'Transportadora Produção Replicação',
        ambiente: 'producao',
        role: 'TRANSPORTADOR'
      },
      jwtSecret,
      { expiresIn: '1h' }
    );
  }

  function seed() {
    dbStore.tenants = [{
      id: 'tenant-prod-repl',
      cnpj: '12345678000190',
      razao_social: 'Transportadora Produção Replicação',
      status: 'ATIVO',
      ambiente: 'producao',
      client_id: 'client-prod-repl',
      client_secret_hash: 'hash-prod-repl',
      role: 'TRANSPORTADOR',
      token_duration_hours: 8,
      conta_ativada: true,
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;
    dbStore.insurers = [{
      id: 'insurer-prod-repl',
      cnpj: '99887766000155',
      nome: 'Seguradora Produção Replicação',
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;
    dbStore.brokers = [{
      id: 'broker-prod-repl',
      cnpj: '11223344000188',
      nome: 'Corretora Produção Replicação',
      partner_type: 'CORRETORA',
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;
    dbStore.policies = [
      {
        id: 'policy-rctrc-prod-repl',
        numero_apolice: 'RCTRC-PROD-001',
        ramo: 'RCTRC',
        tenant_id: 'tenant-prod-repl',
        insurer_id: 'insurer-prod-repl',
        broker_id: 'broker-prod-repl',
        status: 'ATIVA',
        permitir_inativo_vencido: false,
        vigencia_inicio: '2026-01-01T00:00:00.000Z',
        vigencia_fim: '2027-12-31T23:59:59.000Z',
        aceita_averbacao_como_destinatario: false
      },
      {
        id: 'policy-rcv-prod-repl',
        numero_apolice: 'RCV-PROD-001',
        ramo: 'RCV',
        tenant_id: 'tenant-prod-repl',
        insurer_id: 'insurer-prod-repl',
        broker_id: 'broker-prod-repl',
        status: 'ATIVA',
        permitir_inativo_vencido: false,
        vigencia_inicio: '2026-01-01T00:00:00.000Z',
        vigencia_fim: '2027-12-31T23:59:59.000Z',
        aceita_averbacao_como_destinatario: false
      }
    ] as any;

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
    dbStore.policyBusinessSettings = [{
      id: 'settings-rcv-prod-repl',
      policy_id: 'policy-rcv-prod-repl',
      config: RCV_CONFIG,
      updated_at: '2026-01-01T00:00:00.000Z'
    }];
    dbStore.liberationCodes = [];
    dbStore.approvalRequests = [];
    dbStore.recoverySessions = [];
    dbStore.rcvPolicyConfigVersions = [];
    dbStore.rcvTrips = [];
    dbStore.rcvTripDocumentLinks = [];
    dbStore.rcvTripEvents = [];
    dbStore.rcvMdfeReferences = [];

    RCVConfigService.captureFromBusinessSettings(
      'policy-rcv-prod-repl',
      RCV_CONFIG,
      'production-replication-e2e'
    );
  }

  async function runScenario(rejectTarget: boolean) {
    seed();
    const requests: any[] = [];
    const adapter = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        requests.push(body);
        const ramo = body.policy?.ramo;

        res.setHeader('content-type', 'application/json');
        if (ramo === 'RCV' && rejectTarget) {
          res.statusCode = 422;
          res.end(JSON.stringify({
            accepted: false,
            status: 'recusado',
            codigo: 'SEG-RCV-REJECT',
            mensagem: 'RC-V recusado pelo adapter externo.',
            retryable: false
          }));
          return;
        }

        res.statusCode = 200;
        res.end(JSON.stringify({
          accepted: true,
          status: 'sucesso',
          codigo: ramo === 'RCV' ? 'SEG-RCV-2000' : 'SEG-54-2000',
          mensagem: `${ramo} confirmado externamente.`,
          numero_averbacao: ramo === 'RCV' ? 'EXT-RCV-0001' : 'EXT-RCTRC-0001',
          protocolo: ramo === 'RCV' ? 'PROTO-RCV-0001' : 'PROTO-RCTRC-0001'
        }));
      });
    });

    const appServer = app.listen(0);
    await new Promise<void>((resolve) => appServer.once('listening', resolve));
    const base = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
    const adapterPort = await listen(adapter);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arckatech-prod-repl-e2e-'));
    process.env.DATA_DIR = dataDir;
    process.env.INSURER_ADAPTER_URL = `http://127.0.0.1:${adapterPort}/averbar`;
    process.env.INSURER_ADAPTER_TOKEN = 'replication-e2e-token';

    try {
      const productionXml = MOCK_DOCUMENTS.CTE[0]!.xml.replace(
        /<tpAmb>2<\/tpAmb>/g,
        '<tpAmb>1</tpAmb>'
      );
      const form = new FormData();
      form.append(
        'arquivos',
        new Blob([productionXml], { type: 'application/xml' }),
        'cte-rctrc-producao.xml'
      );
      form.append('policy_ids', 'policy-rctrc-prod-repl');

      const response = await fetch(base + '/api/v1/tenant/importar-lote', {
        method: 'POST',
        headers: { authorization: `Bearer ${token()}` },
        body: form
      });
      expect(response.status).toBe(200);
      const imported = await response.json() as any;
      const sourceId = imported.resultados[0].tentativas[0].averbacao_id as string;

      expect(imported.resultados[0].tentativas[0]).toMatchObject({
        ramo: 'RCTRC',
        status: 'pendente',
        codigo: 'PENDING_INSURER_DISPATCH'
      });
      expect(dbStore.averbacoes).toHaveLength(1);
      expect(dbStore.averbacoes[0]).toMatchObject({
        id: sourceId,
        policy_id: 'policy-rctrc-prod-repl',
        status: 'PENDENTE_ENVIO'
      });
      expect(
        dbStore.averbacoes.some((item) => item.policy_id === 'policy-rcv-prod-repl')
      ).toBe(false);
      expect(dbStore.rcvTrips).toHaveLength(0);

      // Primeiro ciclo: confirma somente 54. O ACK é o gatilho da réplica 59.
      const firstWorker = await InsurerDispatchService.processDue(10);
      expect(firstWorker).toMatchObject({
        processed: 1,
        confirmed: 1,
        failed: 0
      });
      expect(requests).toHaveLength(1);
      expect(requests[0].policy.ramo).toBe('RCTRC');

      const sourceAfterAck = dbStore.averbacoes.find((item) => item.id === sourceId)!;
      expect(sourceAfterAck).toMatchObject({
        status: 'SUCESSO',
        numero_averbacao: 'EXT-RCTRC-0001',
        protocolo_seguradora: 'PROTO-RCTRC-0001'
      });
      const immutableAfterSourceAck = sourceSnapshot(sourceId);

      const target = dbStore.averbacoes.find(
        (item) => item.replicated_from_averbacao_id === sourceId
      )!;
      expect(target).toBeDefined();
      expect(target).toMatchObject({
        policy_id: 'policy-rcv-prod-repl',
        status: 'PENDENTE_ENVIO',
        replicated_from_ramo: 'RCTRC',
        replicated_from_protocolo_interno: sourceAfterAck.protocolo_interno_averbacao,
        replication_config_version: 1
      });
      expect(target.numero_averbacao).toBeUndefined();
      expect(dbStore.rcvTrips).toHaveLength(0);

      const outboxAfterFirst = InsurerDispatchService.list();
      expect(outboxAfterFirst.filter((item) => item.status === 'CONFIRMED')).toHaveLength(1);
      expect(outboxAfterFirst.filter((item) => item.status === 'PENDING')).toHaveLength(1);

      // Segundo ciclo: agora processa a própria tentativa 59.
      const secondWorker = await InsurerDispatchService.processDue(10);
      expect(requests).toHaveLength(2);
      expect(requests[1].policy.ramo).toBe('RCV');

      if (rejectTarget) {
        expect(secondWorker).toMatchObject({
          processed: 1,
          confirmed: 0,
          failed: 1
        });
        expect(target).toMatchObject({
          status: 'ERRO',
          codigo_resposta: 'SEG-RCV-REJECT'
        });
        expect(dbStore.rcvTrips).toHaveLength(0);
      } else {
        expect(secondWorker).toMatchObject({
          processed: 1,
          confirmed: 1,
          failed: 0
        });
        expect(target).toMatchObject({
          status: 'SUCESSO',
          numero_averbacao: 'EXT-RCV-0001',
          protocolo_seguradora: 'PROTO-RCV-0001'
        });
        expect(dbStore.rcvTrips).toHaveLength(1);
        expect(dbStore.rcvTripDocumentLinks).toHaveLength(1);
        expect(dbStore.rcvTripDocumentLinks[0]?.averbacao_id).toBe(target.id);
      }

      // Invariante central: qualquer resultado do 59 não reescreve o aceite externo 54.
      expect(sourceSnapshot(sourceId)).toEqual(immutableAfterSourceAck);

      // Reprocessar worker não duplica nenhuma das duas chamadas já finalizadas.
      const thirdWorker = await InsurerDispatchService.processDue(10);
      expect(thirdWorker.processed).toBe(0);
      expect(requests).toHaveLength(2);

      const fiscal = dbStore.fiscalDocuments[0]!;
      expect(fiscal.averbacao_ids).toEqual(expect.arrayContaining([sourceId, target.id]));
      expect(fiscal.policy_ids_attempted).toEqual(
        expect.arrayContaining(['policy-rctrc-prod-repl', 'policy-rcv-prod-repl'])
      );
    } finally {
      await close(adapter);
      await new Promise<void>((resolve, reject) =>
        appServer.close((error) => (error ? reject(error) : resolve()))
      );
      fs.rmSync(dataDir, { recursive: true, force: true });
      if (previous.dataDir === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = previous.dataDir;
      if (previous.adapterUrl === undefined) delete process.env.INSURER_ADAPTER_URL;
      else process.env.INSURER_ADAPTER_URL = previous.adapterUrl;
      if (previous.adapterToken === undefined) delete process.env.INSURER_ADAPTER_TOKEN;
      else process.env.INSURER_ADAPTER_TOKEN = previous.adapterToken;
    }
  }

  it('confirma 54, cria 59 pendente e só cria viagem após o segundo ACK', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      await runScenario(false);
    });
  });

  it('recusa externa no 59 não altera número/protocolo/status já confirmados no 54', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      await runScenario(true);
    });
  });
});
