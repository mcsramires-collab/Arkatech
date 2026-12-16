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

describe('E2E produção: dispatch externo e ACK da seguradora', () => {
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

  function tenantToken() {
    return jwt.sign(
      {
        tenant_id: 'tenant-prod-ack-e2e',
        cnpj: '12345678000190',
        razao_social: 'Transportadora Produção ACK',
        ambiente: 'producao',
        role: 'TRANSPORTADOR'
      },
      jwtSecret,
      { expiresIn: '1h' }
    );
  }

  function seed() {
    dbStore.tenants = [{
      id: 'tenant-prod-ack-e2e',
      cnpj: '12345678000190',
      razao_social: 'Transportadora Produção ACK',
      status: 'ATIVO',
      ambiente: 'producao',
      client_id: 'client-prod-ack-e2e',
      client_secret_hash: 'hash-prod-ack-e2e',
      role: 'TRANSPORTADOR',
      token_duration_hours: 8,
      conta_ativada: true,
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;

    dbStore.insurers = [{
      id: 'insurer-prod-ack-e2e',
      cnpj: '99887766000155',
      nome: 'Seguradora Produção ACK',
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;

    dbStore.brokers = [{
      id: 'broker-prod-ack-e2e',
      cnpj: '11223344000188',
      nome: 'Corretora Produção ACK',
      partner_type: 'CORRETORA',
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;

    dbStore.policies = [{
      id: 'policy-prod-ack-e2e',
      numero_apolice: 'RCV-PROD-ACK-001',
      ramo: 'RCV',
      tenant_id: 'tenant-prod-ack-e2e',
      insurer_id: 'insurer-prod-ack-e2e',
      broker_id: 'broker-prod-ack-e2e',
      status: 'ATIVA',
      permitir_inativo_vencido: false,
      vigencia_inicio: '2026-01-01T00:00:00.000Z',
      vigencia_fim: '2027-12-31T23:59:59.000Z',
      aceita_averbacao_como_destinatario: false
    }] as any;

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
  }

  it('mantém PENDENTE_ENVIO até ACK real e só então cria SUCESSO + viagem RC-V', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();

      const adapterRequests: Array<{
        headers: Record<string, string | string[] | undefined>;
        body: any;
      }> = [];

      const adapter = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        req.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          adapterRequests.push({
            headers: req.headers,
            body: raw ? JSON.parse(raw) : null
          });

          res.statusCode = 200;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({
            accepted: true,
            status: 'sucesso',
            codigo: 'SEG-2000',
            mensagem: 'Averbação confirmada no ambiente externo E2E.',
            numero_averbacao: 'SEG-PROD-RCV-0001',
            protocolo: 'PROTO-PROD-RCV-0001'
          }));
        });
      });

      const appServer = app.listen(0);
      await new Promise<void>((resolve) => appServer.once('listening', resolve));
      const appBase = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
      const adapterPort = await listen(adapter);
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arckatech-prod-ack-e2e-'));

      process.env.DATA_DIR = dataDir;
      process.env.INSURER_ADAPTER_URL = `http://127.0.0.1:${adapterPort}/averbar`;
      process.env.INSURER_ADAPTER_TOKEN = 'adapter-e2e-secret';

      const tenantHeaders = {
        authorization: `Bearer ${tenantToken()}`
      };
      const adminHeaders = {
        'content-type': 'application/json',
        'x-internal-api-key': internalKey
      };

      try {
        const settingsResponse = await fetch(appBase + '/api/v1/admin/policy-business-settings', {
          method: 'PUT',
          headers: adminHeaders,
          body: JSON.stringify({
            policy_id: 'policy-prod-ack-e2e',
            config: RCV_CONFIG
          })
        });
        expect(settingsResponse.status).toBe(200);

        const originalXml = MOCK_DOCUMENTS.CTE[0]!.xml;
        const productionXml = originalXml.replace(/<tpAmb>2<\/tpAmb>/g, '<tpAmb>1</tpAmb>');
        expect(productionXml).not.toBe(originalXml);
        expect(productionXml).toContain('<tpAmb>1</tpAmb>');

        const form = new FormData();
        form.append(
          'arquivos',
          new Blob([productionXml], { type: 'application/xml' }),
          'cte-producao-ack.xml'
        );
        form.append('policy_ids', 'policy-prod-ack-e2e');

        const importResponse = await fetch(appBase + '/api/v1/tenant/importar-lote', {
          method: 'POST',
          headers: tenantHeaders,
          body: form
        });
        expect(importResponse.status).toBe(200);
        const importBody = await importResponse.json() as any;

        expect(importBody).toMatchObject({
          status: 'sucesso',
          total_sucesso: 1,
          total_erro: 0
        });
        expect(importBody.resultados).toHaveLength(1);
        expect(importBody.resultados[0].tentativas).toHaveLength(1);
        expect(importBody.resultados[0].tentativas[0]).toMatchObject({
          policy_id: 'policy-prod-ack-e2e',
          ramo: 'RCV',
          status: 'pendente',
          codigo: 'PENDING_INSURER_DISPATCH'
        });
        expect(importBody.resultados[0].tentativas[0].numero_averbacao).toBeUndefined();

        // Antes do ACK: os dois portais veem o mesmo PENDENTE_ENVIO e nenhuma viagem existe.
        const [tenantAverbacoesResponse, insurerAverbacoesResponse, tenantTripsResponse, insurerTripsResponse] =
          await Promise.all([
            fetch(appBase + '/api/v1/tenant/averbacoes?page=1&page_size=20', {
              headers: tenantHeaders
            }),
            fetch(
              appBase +
                '/api/v1/admin/insurer-averbacoes?insurer_id=insurer-prod-ack-e2e&page=1&page_size=20',
              { headers: { 'x-internal-api-key': internalKey } }
            ),
            fetch(appBase + '/api/v1/tenant/rcv-trips?page=1&page_size=20', {
              headers: tenantHeaders
            }),
            fetch(
              appBase +
                '/api/v1/admin/insurer-rcv-trips?insurer_id=insurer-prod-ack-e2e&page=1&page_size=20',
              { headers: { 'x-internal-api-key': internalKey } }
            )
          ]);

        expect(tenantAverbacoesResponse.status).toBe(200);
        expect(insurerAverbacoesResponse.status).toBe(200);
        const tenantAverbacoes = await tenantAverbacoesResponse.json() as any;
        const insurerAverbacoes = await insurerAverbacoesResponse.json() as any;
        const tenantTrips = await tenantTripsResponse.json() as any;
        const insurerTrips = await insurerTripsResponse.json() as any;

        expect(tenantAverbacoes.averbacoes).toHaveLength(1);
        expect(insurerAverbacoes.averbacoes).toHaveLength(1);
        const pending = tenantAverbacoes.averbacoes[0];

        expect(pending).toMatchObject({
          status: 'PENDENTE_ENVIO',
          policy_id: 'policy-prod-ack-e2e',
          ramo: 'RCV',
          codigo_resposta: 'PENDING_INSURER_DISPATCH'
        });
        expect(pending.numero_averbacao).toBeUndefined();
        expect(pending.protocolo_seguradora).toBeUndefined();
        expect(pending.insurer_dispatch_id).toEqual(expect.any(String));
        expect(insurerAverbacoes.averbacoes[0]).toMatchObject({
          id: pending.id,
          status: 'PENDENTE_ENVIO',
          insurer_dispatch_id: pending.insurer_dispatch_id
        });

        expect(tenantTrips.viagens).toHaveLength(0);
        expect(insurerTrips.viagens).toHaveLength(0);
        expect(dbStore.rcvTrips).toHaveLength(0);
        expect(dbStore.fiscalDocuments[0]?.status).toBe('PENDENTE');

        const queued = InsurerDispatchService.list();
        expect(queued).toHaveLength(1);
        expect(queued[0]).toMatchObject({
          averbacao_id: pending.id,
          status: 'PENDING',
          attempt_count: 0
        });

        // Worker boundary: processa o outbox e exige prova externa real.
        const dispatchResult = await InsurerDispatchService.processDue(10);
        expect(dispatchResult).toMatchObject({
          processed: 1,
          confirmed: 1,
          retried: 0,
          failed: 0,
          blocked: 0
        });

        expect(adapterRequests).toHaveLength(1);
        expect(adapterRequests[0]?.headers.authorization).toBe('Bearer adapter-e2e-secret');
        expect(adapterRequests[0]?.headers['idempotency-key']).toBe(queued[0]?.idempotency_key);
        expect(adapterRequests[0]?.body).toMatchObject({
          schema_version: '1.0',
          dispatch_id: queued[0]?.id,
          idempotency_key: queued[0]?.idempotency_key,
          tenant: { id: 'tenant-prod-ack-e2e', cnpj: '12345678000190' },
          policy: {
            id: 'policy-prod-ack-e2e',
            numero_apolice: 'RCV-PROD-ACK-001',
            ramo: 'RCV'
          },
          averbacao: {
            id: pending.id,
            tipo_documento: 'CTE',
            chave_documento: pending.chave_documento
          }
        });
        expect(adapterRequests[0]?.body.raw_xml).toContain('<tpAmb>1</tpAmb>');

        // Depois do ACK: ambos veem o mesmo número/protocolo externo e a viagem nasce.
        const [
          tenantAfterResponse,
          insurerAfterResponse,
          tenantTripsAfterResponse,
          insurerTripsAfterResponse
        ] = await Promise.all([
          fetch(appBase + '/api/v1/tenant/averbacoes?page=1&page_size=20', {
            headers: tenantHeaders
          }),
          fetch(
            appBase +
              '/api/v1/admin/insurer-averbacoes?insurer_id=insurer-prod-ack-e2e&page=1&page_size=20',
            { headers: { 'x-internal-api-key': internalKey } }
          ),
          fetch(appBase + '/api/v1/tenant/rcv-trips?page=1&page_size=20', {
            headers: tenantHeaders
          }),
          fetch(
            appBase +
              '/api/v1/admin/insurer-rcv-trips?insurer_id=insurer-prod-ack-e2e&page=1&page_size=20',
            { headers: { 'x-internal-api-key': internalKey } }
          )
        ]);

        const tenantAfter = await tenantAfterResponse.json() as any;
        const insurerAfter = await insurerAfterResponse.json() as any;
        const tenantTripsAfter = await tenantTripsAfterResponse.json() as any;
        const insurerTripsAfter = await insurerTripsAfterResponse.json() as any;

        expect(tenantAfter.averbacoes[0]).toMatchObject({
          id: pending.id,
          status: 'SUCESSO',
          numero_averbacao: 'SEG-PROD-RCV-0001',
          protocolo_seguradora: 'PROTO-PROD-RCV-0001',
          insurer_dispatch_id: pending.insurer_dispatch_id
        });
        expect(insurerAfter.averbacoes[0]).toMatchObject({
          id: pending.id,
          status: 'SUCESSO',
          numero_averbacao: 'SEG-PROD-RCV-0001',
          protocolo_seguradora: 'PROTO-PROD-RCV-0001',
          insurer_dispatch_id: pending.insurer_dispatch_id
        });

        expect(dbStore.fiscalDocuments[0]).toMatchObject({
          status: 'AVERBADO',
          codigo_resultado: 'SEG-2000'
        });

        expect(tenantTripsAfter.viagens).toHaveLength(1);
        expect(insurerTripsAfter.viagens).toHaveLength(1);
        expect(tenantTripsAfter.viagens[0]).toMatchObject({
          policy_id: 'policy-prod-ack-e2e',
          tenant_id: 'tenant-prod-ack-e2e',
          source: 'INFERRED',
          status: 'ABERTA',
          version: 1,
          documentos_vigentes: 1
        });
        expect(insurerTripsAfter.viagens[0]).toMatchObject({
          id: tenantTripsAfter.viagens[0].id,
          numero_viagem: tenantTripsAfter.viagens[0].numero_viagem,
          version: tenantTripsAfter.viagens[0].version,
          documentos_vigentes: 1
        });

        const confirmed = InsurerDispatchService.list('CONFIRMED');
        expect(confirmed).toHaveLength(1);
        expect(confirmed[0]).toMatchObject({
          id: queued[0]?.id,
          averbacao_id: pending.id,
          external_number: 'SEG-PROD-RCV-0001',
          external_reference: 'PROTO-PROD-RCV-0001',
          attempt_count: 1
        });

        // Idempotência operacional: dispatch confirmado não é reenviado.
        const secondPass = await InsurerDispatchService.processDue(10);
        expect(secondPass.processed).toBe(0);
        expect(adapterRequests).toHaveLength(1);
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
    });
  });
});
