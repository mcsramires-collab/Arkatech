import crypto from 'crypto';
import type { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import app from '../server';
import { dbStore } from '../services/dbStore';

describe('RC-V read API contracts', () => {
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

  function seed() {
    dbStore.tenants = [
      {
        id: 'tenant-a', cnpj: '11111111000111', razao_social: 'Transportadora A',
        status: 'ATIVO', ambiente: 'teste', client_id: 'ca', client_secret_hash: 'x',
        role: 'TRANSPORTADOR', token_duration_hours: 8, conta_ativada: true,
        created_at: '2026-01-01T00:00:00Z'
      },
      {
        id: 'tenant-b', cnpj: '22222222000122', razao_social: 'Transportadora B',
        status: 'ATIVO', ambiente: 'teste', client_id: 'cb', client_secret_hash: 'x',
        role: 'TRANSPORTADOR', token_duration_hours: 8, conta_ativada: true,
        created_at: '2026-01-01T00:00:00Z'
      }
    ] as any;
    dbStore.insurers = [
      { id: 'insurer-a', cnpj: '33333333000133', nome: 'Seguradora A', created_at: '2026-01-01T00:00:00Z' },
      { id: 'insurer-b', cnpj: '44444444000144', nome: 'Seguradora B', created_at: '2026-01-01T00:00:00Z' }
    ] as any;
    dbStore.policies = [
      {
        id: 'policy-a', numero_apolice: 'RCV-A', ramo: 'RCV', tenant_id: 'tenant-a',
        insurer_id: 'insurer-a', broker_id: 'broker-a', status: 'ATIVA',
        permitir_inativo_vencido: false, aceita_averbacao_como_destinatario: false,
        vigencia_inicio: '2026-01-01', vigencia_fim: '2027-01-01'
      },
      {
        id: 'policy-b', numero_apolice: 'RCV-B', ramo: 'RCV', tenant_id: 'tenant-b',
        insurer_id: 'insurer-b', broker_id: 'broker-b', status: 'ATIVA',
        permitir_inativo_vencido: false, aceita_averbacao_como_destinatario: false,
        vigencia_inicio: '2026-01-01', vigencia_fim: '2027-01-01'
      }
    ] as any;
    dbStore.rcvPolicyConfigVersions = [
      {
        id: 'cfg-a', policy_id: 'policy-a', version: 1, schema_version: 2,
        documentos_aceitos: ['MDF-e', 'CT-e'], transportes_aceitos: ['ETC'],
        exigir_tag_transporte: false, replicacao_automatica: true, exigir_tag_rcv: false,
        modo: 'automatico', referencia: 'emissao', adicional: false, por_trajeto: false,
        exigir_placa: false, exigir_motorista: false,
        janela_principal_segundos: { padrao: 3600 },
        janela_averbacao_segundos: {}, janela_embarque_segundos: {},
        publicacao_segundos: 7200, prazo_mdfe: { regra: 'nunca' }, prazo_outros: { regra: 'nunca' },
        config_hash: 'hash-a', source_config: { 'rcv:segredo-interno': 'não necessário no contrato' },
        created_at: '2026-12-01T00:00:00Z', created_by: 'internal-user'
      },
      {
        id: 'cfg-b', policy_id: 'policy-b', version: 1, schema_version: 2,
        documentos_aceitos: ['CT-e'], transportes_aceitos: ['ETC'],
        exigir_tag_transporte: false, replicacao_automatica: true, exigir_tag_rcv: false,
        modo: 'automatico', referencia: 'emissao', adicional: false, por_trajeto: false,
        exigir_placa: false, exigir_motorista: false,
        janela_principal_segundos: { padrao: 1800 },
        janela_averbacao_segundos: {}, janela_embarque_segundos: {},
        publicacao_segundos: 3600, prazo_mdfe: { regra: 'nunca' }, prazo_outros: { regra: 'nunca' },
        config_hash: 'hash-b', source_config: {},
        created_at: '2026-11-01T00:00:00Z'
      }
    ] as any;
    dbStore.rcvTrips = [
      {
        id: 'trip-a', numero_viagem: 'RCV-A-001', tenant_id: 'tenant-a', policy_id: 'policy-a',
        source: 'MDFE', status: 'ABERTA', version: 1, origin_uf: 'SP', destination_uf: 'RJ',
        billing_competence: '2026-12', manifest_averbacao_id: 'mdfe-a',
        manifest_document_key: 'MDFE-A', config_version_id: 'cfg-a', config_version: 1,
        first_acceptance_at: '2026-12-10T12:00:00Z', updated_after_close_count: 0,
        created_at: '2026-12-10T12:00:00Z', updated_at: '2026-12-10T12:00:00Z'
      },
      {
        id: 'trip-b', numero_viagem: 'RCV-B-001', tenant_id: 'tenant-b', policy_id: 'policy-b',
        source: 'INFERRED', status: 'FECHADA', version: 1, origin_uf: 'MG', destination_uf: 'SP',
        billing_competence: '2026-11', reference_at: '2026-11-20T12:00:00Z',
        reference_source: 'INFERRED_MIN_PRINCIPAL', config_version_id: 'cfg-b', config_version: 1,
        first_acceptance_at: '2026-11-20T12:00:00Z', updated_after_close_count: 0,
        created_at: '2026-11-20T12:00:00Z', updated_at: '2026-11-20T13:00:00Z'
      }
    ] as any;
    dbStore.averbacoes = [
      {
        id: 'mdfe-a', tenant_id: 'tenant-a', policy_id: 'policy-a', status: 'SUCESSO',
        tipo_documento: 'MDFE', chave_documento: 'MDFE-A', numero_documento: '900',
        numero_averbacao: 'AV-MDFE-A', protocolo_interno_averbacao: 'PI-MDFE-A',
        valor_carga: 1500, valor_considerado_averbacao: 1500,
        timestamp: '2026-12-10T11:55:00Z', created_at: '2026-12-10T11:55:00Z'
      },
      {
        id: 'ct-a', tenant_id: 'tenant-a', policy_id: 'policy-a', status: 'SUCESSO',
        tipo_documento: 'CTE', chave_documento: 'CT-A', numero_documento: '123',
        numero_averbacao: 'AV-A', protocolo_interno_averbacao: 'PI-A',
        valor_carga: 1500, valor_considerado_averbacao: 1500,
        timestamp: '2026-12-10T12:00:00Z', created_at: '2026-12-10T12:00:00Z'
      },
      {
        id: 'ct-b', tenant_id: 'tenant-b', policy_id: 'policy-b', status: 'SUCESSO',
        tipo_documento: 'CTE', chave_documento: 'CT-B', numero_averbacao: 'AV-B',
        valor_carga: 9999, valor_considerado_averbacao: 9999,
        timestamp: '2026-11-20T12:00:00Z', created_at: '2026-11-20T12:00:00Z'
      }
    ] as any;
    dbStore.rcvTripDocumentLinks = [
      {
        id: 'link-a', trip_id: 'trip-a', tenant_id: 'tenant-a', policy_id: 'policy-a',
        averbacao_id: 'ct-a', document_type: 'CTE', document_key: 'CT-A', status: 'VIGENTE',
        source: 'MDFE', accepted_at: '2026-12-10T12:00:00Z', config_version_id: 'cfg-a',
        linked_at: '2026-12-10T12:00:00Z'
      },
      {
        id: 'link-b', trip_id: 'trip-b', tenant_id: 'tenant-b', policy_id: 'policy-b',
        averbacao_id: 'ct-b', document_type: 'CTE', document_key: 'CT-B', status: 'VIGENTE',
        source: 'INFERRED', accepted_at: '2026-11-20T12:00:00Z', config_version_id: 'cfg-b',
        linked_at: '2026-11-20T12:00:00Z'
      }
    ] as any;
    dbStore.rcvTripEvents = [
      {
        id: 'event-a', trip_id: 'trip-a', tenant_id: 'tenant-a', policy_id: 'policy-a',
        event_type: 'TRIP_CREATED', trip_version: 1, occurred_at: '2026-12-10T12:00:00Z',
        config_version_id: 'cfg-a', details: { source: 'MDFE' }
      },
      {
        id: 'event-b', trip_id: 'trip-b', tenant_id: 'tenant-b', policy_id: 'policy-b',
        event_type: 'TRIP_CREATED', trip_version: 1, occurred_at: '2026-11-20T12:00:00Z',
        config_version_id: 'cfg-b', details: { source: 'INFERRED' }
      }
    ] as any;
    dbStore.rcvMdfeReferences = [
      {
        id: 'ref-a-1', tenant_id: 'tenant-a', policy_id: 'policy-a', mdfe_averbacao_id: 'mdfe-a',
        mdfe_trip_id: 'trip-a', mdfe_document_key: 'MDFE-A', referenced_document_type: 'CTE',
        referenced_document_key: 'CT-A', linked_averbacao_id: 'ct-a',
        created_at: '2026-12-10T12:00:00Z', linked_at: '2026-12-10T12:00:00Z'
      },
      {
        id: 'ref-a-2', tenant_id: 'tenant-a', policy_id: 'policy-a', mdfe_averbacao_id: 'mdfe-a',
        mdfe_trip_id: 'trip-a', mdfe_document_key: 'MDFE-A', referenced_document_type: 'NFE',
        referenced_document_key: 'NF-PENDING', created_at: '2026-12-10T12:00:00Z'
      }
    ] as any;
  }

  function tenantToken(tenantId: string, cnpj: string, razao: string) {
    return jwt.sign({
      tenant_id: tenantId,
      cnpj,
      razao_social: razao,
      ambiente: 'teste',
      role: 'TRANSPORTADOR'
    }, jwtSecret, { expiresIn: '1h' });
  }

  it('isola viagens do Portal do Segurado e entrega detalhe real sem vazar outra empresa', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const headers = {
        authorization: `Bearer ${tenantToken('tenant-a', '11111111000111', 'Transportadora A')}`
      };

      try {
        const list = await fetch(
          base + '/api/v1/tenant/rcv-trips?competencia=2026-12&tenant_id=tenant-b',
          { headers }
        );
        expect(list.status).toBe(200);
        const body = await list.json() as any;
        expect(body.viagens).toHaveLength(1);
        expect(body.viagens[0]).toMatchObject({
          id: 'trip-a',
          tenant_id: 'tenant-a',
          numero_apolice: 'RCV-A',
          segurado_nome: 'Transportadora A',
          documentos_vigentes: 1,
          valor_carga_vigente: 1500,
          referencias_mdfe: 2,
          referencias_mdfe_nao_recebidas: 1
        });
        expect(JSON.stringify(body)).not.toContain('trip-b');
        expect(JSON.stringify(body)).not.toContain('9999');

        const detail = await fetch(base + '/api/v1/tenant/rcv-trips/trip-a', { headers });
        expect(detail.status).toBe(200);
        const detailBody = await detail.json() as any;
        expect(detailBody.documentos).toHaveLength(1);
        expect(detailBody.documentos[0]).toMatchObject({
          numero_documento: '123',
          protocolo_interno_averbacao: 'PI-A',
          viagens_atuais: [{ id: 'trip-a', numero_viagem: 'RCV-A-001', source: 'MDFE', status: 'ABERTA' }]
        });
        expect(detailBody.eventos).toHaveLength(1);
        expect(detailBody.referencias_mdfe).toHaveLength(2);
        expect(detailBody.configuracao).toMatchObject({
          id: 'cfg-a',
          version: 1,
          modo: 'automatico',
          referencia: 'emissao',
          janela_principal_segundos: { padrao: 3600 },
          publicacao_segundos: 7200
        });
        expect(detailBody.configuracao).not.toHaveProperty('config_hash');
        expect(detailBody.configuracao).not.toHaveProperty('source_config');
        expect(detailBody.configuracao).not.toHaveProperty('created_by');
        expect(detailBody.manifesto).toMatchObject({
          averbacao_id: 'mdfe-a',
          numero_documento: '900',
          chave_documento: 'MDFE-A',
          protocolo_interno_averbacao: 'PI-MDFE-A'
        });
        expect(detailBody.referencias_mdfe[0].documento_recebido).toMatchObject({
          averbacao_id: 'ct-a',
          numero_documento: '123',
          numero_averbacao: 'AV-A'
        });

        const foreign = await fetch(base + '/api/v1/tenant/rcv-trips/trip-b', { headers });
        expect(foreign.status).toBe(404);
      } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
  });

  it('isola a carteira da seguradora e não aceita tenant/policy de outra seguradora como atalho', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const headers = { 'x-internal-api-key': internalKey };

      try {
        const list = await fetch(
          base + '/api/v1/admin/insurer-rcv-trips?insurer_id=insurer-a&tenant_id=tenant-b',
          { headers }
        );
        expect(list.status).toBe(200);
        const body = await list.json() as any;
        expect(body.viagens).toEqual([]);

        const valid = await fetch(
          base + '/api/v1/admin/insurer-rcv-trips?insurer_id=insurer-a&status=ABERTA',
          { headers }
        );
        expect(valid.status).toBe(200);
        const validBody = await valid.json() as any;
        expect(validBody.viagens.map((item: any) => item.id)).toEqual(['trip-a']);

        const detail = await fetch(
          base + '/api/v1/admin/insurer-rcv-trips/trip-a?insurer_id=insurer-a',
          { headers }
        );
        expect(detail.status).toBe(200);

        const foreign = await fetch(
          base + '/api/v1/admin/insurer-rcv-trips/trip-b?insurer_id=insurer-a',
          { headers }
        );
        expect(foreign.status).toBe(404);
      } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
  });

  it('exige autenticação nas duas superfícies', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      seed();
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      try {
        expect((await fetch(base + '/api/v1/tenant/rcv-trips')).status).toBe(401);
        expect((await fetch(base + '/api/v1/admin/insurer-rcv-trips?insurer_id=insurer-a')).status).toBe(401);
      } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
  });
});
