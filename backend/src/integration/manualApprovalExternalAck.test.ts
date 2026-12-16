import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import app from '../server';
import { AverbacaoService } from '../services/averbacao';
import { dbStore } from '../services/dbStore';
import { InsurerDispatchService } from '../services/insurerDispatchService';
import { RCVConfigService } from '../services/rcvConfigService';
import { withClock } from '../services/clock';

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

describe('Aprovação manual em produção respeita ACK e replicação RC-V', () => {
  const internalKey = crypto.randomBytes(32).toString('hex');
  const saved = {
    internalKey: process.env.INTERNAL_API_KEY,
    dataDir: process.env.DATA_DIR,
    adapterUrl: process.env.INSURER_ADAPTER_URL,
    adapterToken: process.env.INSURER_ADAPTER_TOKEN
  };

  beforeAll(() => {
    process.env.INTERNAL_API_KEY = internalKey;
  });

  afterAll(() => {
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore('INTERNAL_API_KEY', saved.internalKey);
    restore('DATA_DIR', saved.dataDir);
    restore('INSURER_ADAPTER_URL', saved.adapterUrl);
    restore('INSURER_ADAPTER_TOKEN', saved.adapterToken);
  });

  it('aprovar 54 pendente vira PENDENTE_ENVIO e só replica 59 após ACK externo', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      dbStore.tenants = [{
        id: 'tenant-manual-prod',
        cnpj: '12345678000190',
        razao_social: 'Transportadora Manual Produção',
        status: 'ATIVO',
        ambiente: 'producao',
        client_id: 'client-manual-prod',
        client_secret_hash: 'hash',
        role: 'TRANSPORTADOR',
        token_duration_hours: 8,
        conta_ativada: true,
        created_at: '2026-01-01T00:00:00.000Z'
      }] as any;
      dbStore.insurers = [{
        id: 'insurer-manual-prod',
        cnpj: '99887766000155',
        nome: 'Seguradora Manual Produção',
        created_at: '2026-01-01T00:00:00.000Z'
      }] as any;
      dbStore.brokers = [{
        id: 'broker-manual-prod',
        cnpj: '11223344000188',
        nome: 'Corretora Manual Produção',
        partner_type: 'CORRETORA',
        created_at: '2026-01-01T00:00:00.000Z'
      }] as any;
      dbStore.policies = [
        {
          id: 'policy-rctrc-manual-prod',
          numero_apolice: 'RCTRC-MANUAL-001',
          ramo: 'RCTRC',
          tenant_id: 'tenant-manual-prod',
          insurer_id: 'insurer-manual-prod',
          broker_id: 'broker-manual-prod',
          status: 'ATIVA',
          permitir_inativo_vencido: false,
          vigencia_inicio: '2026-01-01T00:00:00.000Z',
          vigencia_fim: '2026-11-01T23:59:59.000Z',
          aceita_averbacao_como_destinatario: false
        },
        {
          id: 'policy-rcv-manual-prod',
          numero_apolice: 'RCV-MANUAL-001',
          ramo: 'RCV',
          tenant_id: 'tenant-manual-prod',
          insurer_id: 'insurer-manual-prod',
          broker_id: 'broker-manual-prod',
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
        id: 'settings-manual-prod',
        policy_id: 'policy-rcv-manual-prod',
        config: RCV_CONFIG,
        updated_at: '2026-01-01T00:00:00.000Z'
      }];
      dbStore.rcvPolicyConfigVersions = [];
      dbStore.rcvTrips = [];
      dbStore.rcvTripDocumentLinks = [];
      dbStore.rcvTripEvents = [];
      dbStore.rcvMdfeReferences = [];

      RCVConfigService.captureFromBusinessSettings(
        'policy-rcv-manual-prod',
        RCV_CONFIG,
        'manual-approval-test'
      );

      const xml = JSON.stringify({
        tipoDocumento: 'CTE',
        chaveDocumento: '35261112345678000190570010000012341000077777',
        numeroDocumento: '77777',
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
        tpAmbSefaz: 1,
        protocoloAceitacaoSefaz: 'PROTO-MANUAL-PROD'
      });

      const pending = withClock(Date.parse('2026-11-10T11:00:00.000Z'), () =>
        AverbacaoService.process({
          tenant_id: 'tenant-manual-prod',
          ramo: 'RCTRC',
          policy_id: 'policy-rctrc-manual-prod',
          xml_content: xml
        })
      );
      expect(pending).toMatchObject({
        status: 'pendente',
        codigo: 'ERR-4011'
      });
      const sourceId = pending.averbacao_id!;
      expect(dbStore.averbacoes.find((item) => item.id === sourceId)?.status).toBe(
        'PENDENTE_APROVACAO'
      );

      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arckatech-manual-prod-'));
      process.env.DATA_DIR = dataDir;
      const adapter = createServer((_req, res) => {
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({
          accepted: true,
          status: 'sucesso',
          codigo: 'SEG-54-APPROVED',
          numero_averbacao: 'EXT-RCTRC-MANUAL-001',
          protocolo: 'PROTO-RCTRC-MANUAL-001'
        }));
      });
      adapter.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => adapter.once('listening', resolve));
      process.env.INSURER_ADAPTER_URL =
        `http://127.0.0.1:${(adapter.address() as AddressInfo).port}/averbar`;
      process.env.INSURER_ADAPTER_TOKEN = 'manual-prod-token';

      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      try {
        const decision = await fetch(
          `${base}/api/v1/admin/averbacoes/${sourceId}/decidir`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-internal-api-key': internalKey
            },
            body: JSON.stringify({
              decisao: 'APROVAR',
              comentario: 'Exceção aprovada para teste de produção.'
            })
          }
        );
        expect(decision.status).toBe(200);
        const decisionBody = await decision.json() as any;
        expect(decisionBody.averbacao).toMatchObject({
          id: sourceId,
          status: 'PENDENTE_ENVIO',
          codigo_resposta: 'PENDING_INSURER_DISPATCH'
        });
        expect(decisionBody.averbacao.numero_averbacao).toBeUndefined();
        expect(decisionBody.averbacao.insurer_dispatch_id).toEqual(expect.any(String));

        // Aprovação humana ainda não é ACK da seguradora: não replica antes do worker.
        expect(
          dbStore.averbacoes.some(
            (item) => item.replicated_from_averbacao_id === sourceId
          )
        ).toBe(false);
        expect(dbStore.rcvTrips).toHaveLength(0);
        expect(InsurerDispatchService.list('PENDING')).toHaveLength(1);

        const worker = await InsurerDispatchService.processDue(10);
        expect(worker.confirmed).toBe(1);

        const source = dbStore.averbacoes.find((item) => item.id === sourceId)!;
        expect(source).toMatchObject({
          status: 'SUCESSO',
          numero_averbacao: 'EXT-RCTRC-MANUAL-001',
          protocolo_seguradora: 'PROTO-RCTRC-MANUAL-001'
        });

        const target = dbStore.averbacoes.find(
          (item) => item.replicated_from_averbacao_id === sourceId
        );
        expect(target).toBeDefined();
        expect(target).toMatchObject({
          policy_id: 'policy-rcv-manual-prod',
          status: 'PENDENTE_ENVIO',
          replicated_from_ramo: 'RCTRC'
        });
        expect(dbStore.rcvTrips).toHaveLength(0);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
        await new Promise<void>((resolve, reject) =>
          adapter.close((error) => (error ? reject(error) : resolve()))
        );
        fs.rmSync(dataDir, { recursive: true, force: true });
        if (saved.dataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = saved.dataDir;
        if (saved.adapterUrl === undefined) delete process.env.INSURER_ADAPTER_URL;
        else process.env.INSURER_ADAPTER_URL = saved.adapterUrl;
        if (saved.adapterToken === undefined) delete process.env.INSURER_ADAPTER_TOKEN;
        else process.env.INSURER_ADAPTER_TOKEN = saved.adapterToken;
      }
    });
  });
});
