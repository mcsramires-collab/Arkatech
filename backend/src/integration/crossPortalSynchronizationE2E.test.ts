import crypto from 'crypto';
import type { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import app from '../server';
import { dbStore } from '../services/dbStore';
import { MOCK_DOCUMENTS } from '../mockSefaz/fixtures';

const RCV_CONFIG = {
  'rcv:documentos-aceitos': ['CT-e'],
  'rcv:transporte-aceitos': ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
  'rcv:replicacao-automatica': true,
  'rcv:exigir-tag': false,
  'rcv:exigir-tag-transporte': false,
  'regras:cancelamento-sem-limite': true,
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

function cancellationXml(key: string) {
  return `<procEventoCTe>
    <eventoCTe><infEvento>
      <tpEvento>110111</tpEvento>
      <chCTe>${key}</chCTe>
      <dhEvento>2026-12-16T00:10:00-03:00</dhEvento>
      <detEvento><evCancCTe><xJust>Cancelamento E2E portais</xJust></evCancCTe></detEvento>
    </infEvento></eventoCTe>
    <retEventoCTe><infEvento><nProt>135260000009999</nProt></infEvento></retEventoCTe>
  </procEventoCTe>`;
}

describe('E2E cross-portal synchronization', () => {
  const jwtSecret = crypto.randomBytes(32).toString('hex');
  const internalKey = crypto.randomBytes(32).toString('hex');
  const previousJwt = process.env.JWT_SECRET;
  const previousInternal = process.env.INTERNAL_API_KEY;

  beforeAll(() => {
    process.env.JWT_SECRET = jwtSecret;
    process.env.INTERNAL_API_KEY = internalKey;
  });

  afterAll(() => {
    if (previousJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwt;

    if (previousInternal === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = previousInternal;
  });

  function tenantToken() {
    return jwt.sign(
      {
        tenant_id: 'tenant-cross-e2e',
        cnpj: '12345678000190',
        razao_social: 'Transportadora Cross Portal',
        ambiente: 'teste',
        role: 'TRANSPORTADOR'
      },
      jwtSecret,
      { expiresIn: '1h' }
    );
  }

  function seed() {
    dbStore.tenants = [{
      id: 'tenant-cross-e2e',
      cnpj: '12345678000190',
      razao_social: 'Transportadora Cross Portal',
      status: 'ATIVO',
      ambiente: 'teste',
      client_id: 'client-cross-e2e',
      client_secret_hash: 'hash-cross-e2e',
      role: 'TRANSPORTADOR',
      token_duration_hours: 8,
      conta_ativada: true,
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;

    dbStore.insurers = [{
      id: 'insurer-cross-e2e',
      cnpj: '99887766000155',
      nome: 'Seguradora Cross Portal',
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;

    dbStore.brokers = [{
      id: 'broker-cross-e2e',
      cnpj: '11223344000188',
      nome: 'Corretora Cross Portal',
      partner_type: 'CORRETORA',
      created_at: '2026-01-01T00:00:00.000Z'
    }] as any;

    dbStore.policies = [{
      id: 'policy-cross-e2e',
      numero_apolice: 'RCV-CROSS-001',
      ramo: 'RCV',
      tenant_id: 'tenant-cross-e2e',
      insurer_id: 'insurer-cross-e2e',
      broker_id: 'broker-cross-e2e',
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

  it('mantém Seguradora, Backend e Segurado sincronizados da configuração ao cancelamento', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();

      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const tenantHeaders = {
        authorization: `Bearer ${tenantToken()}`
      };
      const adminHeaders = {
        'content-type': 'application/json',
        'x-internal-api-key': internalKey
      };

      try {
        // 1) A Seguradora salva a configuração que o motor deve realmente consumir.
        const settingsResponse = await fetch(base + '/api/v1/admin/policy-business-settings', {
          method: 'PUT',
          headers: adminHeaders,
          body: JSON.stringify({
            policy_id: 'policy-cross-e2e',
            config: RCV_CONFIG
          })
        });
        expect(settingsResponse.status).toBe(200);
        const settingsBody = await settingsResponse.json() as any;
        expect(settingsBody.status).toBe('sucesso');
        expect(settingsBody.rcv_config_version).toMatchObject({
          version: 1,
          policy_id: 'policy-cross-e2e',
          modo: 'automatico',
          referencia: 'emissao'
        });
        expect(settingsBody.rcv_config_version_created).toBe(true);

        // 2) O Segurado envia pela mesma rota multipart usada pelo portal.
        const form = new FormData();
        form.append(
          'arquivos',
          new Blob([MOCK_DOCUMENTS.CTE[0]!.xml], { type: 'application/xml' }),
          'cte-cross-e2e.xml'
        );
        form.append('policy_ids', 'policy-cross-e2e');

        const importResponse = await fetch(base + '/api/v1/tenant/importar-lote', {
          method: 'POST',
          headers: tenantHeaders,
          body: form
        });
        expect(importResponse.status).toBe(200);
        const importBody = await importResponse.json() as any;
        expect(importBody.status).toBe('sucesso');
        expect(importBody.total_sucesso).toBe(1);
        expect(importBody.total_erro).toBe(0);

        // 3) As duas superfícies precisam enxergar a MESMA averbação.
        const tenantAverbacoesResponse = await fetch(
          base + '/api/v1/tenant/averbacoes?page=1&page_size=20',
          { headers: tenantHeaders }
        );
        expect(tenantAverbacoesResponse.status).toBe(200);
        const tenantAverbacoes = await tenantAverbacoesResponse.json() as any;
        expect(tenantAverbacoes.averbacoes).toHaveLength(1);

        const insurerAverbacoesResponse = await fetch(
          base + '/api/v1/admin/insurer-averbacoes?insurer_id=insurer-cross-e2e&page=1&page_size=20',
          { headers: { 'x-internal-api-key': internalKey } }
        );
        expect(insurerAverbacoesResponse.status).toBe(200);
        const insurerAverbacoes = await insurerAverbacoesResponse.json() as any;
        expect(insurerAverbacoes.averbacoes).toHaveLength(1);

        const tenantAverbacao = tenantAverbacoes.averbacoes[0];
        const insurerAverbacao = insurerAverbacoes.averbacoes[0];

        expect(tenantAverbacao).toMatchObject({
          status: 'SUCESSO',
          policy_id: 'policy-cross-e2e',
          ramo: 'RCV'
        });
        expect(insurerAverbacao).toMatchObject({
          id: tenantAverbacao.id,
          status: tenantAverbacao.status,
          chave_documento: tenantAverbacao.chave_documento,
          policy_id: 'policy-cross-e2e',
          tenant_id: 'tenant-cross-e2e',
          numero_apolice: 'RCV-CROSS-001',
          segurado_nome: 'Transportadora Cross Portal'
        });

        // 4) O hook RC-V precisa ter composto UMA viagem e ambas as visões devem ter o mesmo ID/versão.
        const tenantTripsResponse = await fetch(
          base + '/api/v1/tenant/rcv-trips?page=1&page_size=20',
          { headers: tenantHeaders }
        );
        expect(tenantTripsResponse.status).toBe(200);
        const tenantTrips = await tenantTripsResponse.json() as any;
        expect(tenantTrips.viagens).toHaveLength(1);

        const insurerTripsResponse = await fetch(
          base + '/api/v1/admin/insurer-rcv-trips?insurer_id=insurer-cross-e2e&page=1&page_size=20',
          { headers: { 'x-internal-api-key': internalKey } }
        );
        expect(insurerTripsResponse.status).toBe(200);
        const insurerTrips = await insurerTripsResponse.json() as any;
        expect(insurerTrips.viagens).toHaveLength(1);

        const tenantTrip = tenantTrips.viagens[0];
        const insurerTrip = insurerTrips.viagens[0];
        expect(tenantTrip).toMatchObject({
          policy_id: 'policy-cross-e2e',
          tenant_id: 'tenant-cross-e2e',
          source: 'INFERRED',
          status: 'ABERTA',
          version: 1,
          numero_apolice: 'RCV-CROSS-001',
          documentos_vigentes: 1
        });
        expect(insurerTrip).toMatchObject({
          id: tenantTrip.id,
          numero_viagem: tenantTrip.numero_viagem,
          status: tenantTrip.status,
          source: tenantTrip.source,
          version: tenantTrip.version,
          documentos_vigentes: tenantTrip.documentos_vigentes,
          valor_carga_vigente: tenantTrip.valor_carga_vigente
        });

        const [tenantDetailResponse, insurerDetailResponse] = await Promise.all([
          fetch(base + `/api/v1/tenant/rcv-trips/${encodeURIComponent(tenantTrip.id)}`, {
            headers: tenantHeaders
          }),
          fetch(
            base +
              `/api/v1/admin/insurer-rcv-trips/${encodeURIComponent(tenantTrip.id)}?insurer_id=insurer-cross-e2e`,
            { headers: { 'x-internal-api-key': internalKey } }
          )
        ]);
        expect(tenantDetailResponse.status).toBe(200);
        expect(insurerDetailResponse.status).toBe(200);
        const tenantDetail = await tenantDetailResponse.json() as any;
        const insurerDetail = await insurerDetailResponse.json() as any;

        expect(tenantDetail.trip.id).toBe(insurerDetail.trip.id);
        expect(tenantDetail.trip.version).toBe(insurerDetail.trip.version);
        expect(tenantDetail.documentos.map((item: any) => item.id)).toEqual(
          insurerDetail.documentos.map((item: any) => item.id)
        );
        expect(tenantDetail.eventos.map((item: any) => item.event_type)).toEqual(
          insurerDetail.eventos.map((item: any) => item.event_type)
        );
        expect(tenantDetail.configuracao).toMatchObject({
          version: 1,
          modo: 'automatico',
          referencia: 'emissao'
        });

        // 5) O Segurado cancela com evento fiscal real. A transição deve aparecer dos dois lados.
        const cancelResponse = await fetch(
          base + `/api/v1/tenant/averbacoes/${encodeURIComponent(tenantAverbacao.id)}/cancelar`,
          {
            method: 'POST',
            headers: {
              ...tenantHeaders,
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              xml_evento_cancelamento: cancellationXml(tenantAverbacao.chave_documento)
            })
          }
        );
        expect(cancelResponse.status).toBe(200);
        const cancelBody = await cancelResponse.json() as any;
        expect(cancelBody.status).toBe('sucesso');
        expect(cancelBody.averbacao).toMatchObject({
          id: tenantAverbacao.id,
          status: 'CANCELADO',
          cancelado_por: 'SEGURADO',
          protocolo_cancelamento_sefaz: '135260000009999'
        });

        const [tenantAfterResponse, insurerAfterResponse, tenantTripAfterResponse, insurerTripAfterResponse] =
          await Promise.all([
            fetch(base + '/api/v1/tenant/averbacoes?page=1&page_size=20', {
              headers: tenantHeaders
            }),
            fetch(
              base + '/api/v1/admin/insurer-averbacoes?insurer_id=insurer-cross-e2e&page=1&page_size=20',
              { headers: { 'x-internal-api-key': internalKey } }
            ),
            fetch(base + '/api/v1/tenant/rcv-trips?page=1&page_size=20', {
              headers: tenantHeaders
            }),
            fetch(
              base + '/api/v1/admin/insurer-rcv-trips?insurer_id=insurer-cross-e2e&page=1&page_size=20',
              { headers: { 'x-internal-api-key': internalKey } }
            )
          ]);

        const tenantAfter = await tenantAfterResponse.json() as any;
        const insurerAfter = await insurerAfterResponse.json() as any;
        const tenantTripAfter = await tenantTripAfterResponse.json() as any;
        const insurerTripAfter = await insurerTripAfterResponse.json() as any;

        expect(tenantAfter.averbacoes[0].status).toBe('CANCELADO');
        expect(insurerAfter.averbacoes[0]).toMatchObject({
          id: tenantAverbacao.id,
          status: 'CANCELADO',
          cancelado_por: 'SEGURADO'
        });

        expect(tenantTripAfter.viagens[0]).toMatchObject({
          id: tenantTrip.id,
          status: 'CANCELADA',
          documentos_vigentes: 0
        });
        expect(insurerTripAfter.viagens[0]).toMatchObject({
          id: tenantTrip.id,
          status: 'CANCELADA',
          documentos_vigentes: 0
        });

        const [tenantDetailAfterResponse, insurerDetailAfterResponse] = await Promise.all([
          fetch(base + `/api/v1/tenant/rcv-trips/${encodeURIComponent(tenantTrip.id)}`, {
            headers: tenantHeaders
          }),
          fetch(
            base +
              `/api/v1/admin/insurer-rcv-trips/${encodeURIComponent(tenantTrip.id)}?insurer_id=insurer-cross-e2e`,
            { headers: { 'x-internal-api-key': internalKey } }
          )
        ]);
        const tenantDetailAfter = await tenantDetailAfterResponse.json() as any;
        const insurerDetailAfter = await insurerDetailAfterResponse.json() as any;

        expect(tenantDetailAfter.documentos[0]).toMatchObject({
          averbacao_id: tenantAverbacao.id,
          status: 'DESVINCULADO'
        });
        expect(insurerDetailAfter.documentos[0]).toMatchObject({
          averbacao_id: tenantAverbacao.id,
          status: 'DESVINCULADO'
        });

        const tenantEvents = tenantDetailAfter.eventos.map((item: any) => item.event_type);
        const insurerEvents = insurerDetailAfter.eventos.map((item: any) => item.event_type);
        expect(tenantEvents).toEqual(insurerEvents);
        expect(tenantEvents).toContain('DOCUMENT_UNLINKED');
        expect(tenantEvents).toContain('TRIP_CANCELLED');
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    });
  });
});
