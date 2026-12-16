import type { AddressInfo } from 'net';
import app from '../server';
import portalContract from '../contracts/portal-contract.v1.json';

describe('Shared portal contract v1', () => {
  it('mantém os enums críticos alinhados ao domínio atual', () => {
    expect(portalContract.contract).toBe('arckatech-portals');
    expect(portalContract.version).toBe('2026-12-16.6');
    expect(portalContract.enums.averbacao_status).toEqual([
      'SUCESSO',
      'ERRO',
      'PENDENTE_APROVACAO',
      'PENDENTE_ENVIO',
      'CANCELADO_NAO_AVERBADO',
      'CANCELADO'
    ]);
    expect(portalContract.enums.averbacao_result_status).toEqual([
      'sucesso',
      'erro',
      'aviso',
      'pendente'
    ]);
    expect(portalContract.enums.rcv_trip_status).toEqual([
      'ABERTA',
      'FECHADA',
      'SUBSTITUIDA',
      'CANCELADA'
    ]);
    expect(portalContract.enums.rcv_trip_source).toEqual(['INFERRED', 'MDFE']);
    expect(portalContract.enums.rcv_reference_source).toEqual([
      'EMISSAO',
      'AUTORIZACAO_SEFAZ',
      'EMISSAO_FALLBACK_SEFAZ',
      'EMBARQUE'
    ]);
    expect(portalContract.enums.rcv_trip_reference_source).toEqual([
      'INFERRED_MIN_PRINCIPAL',
      'INFERRED_MIN_BOARDING',
      'MDFE_BOARDING'
    ]);
    expect(portalContract.enums.rcv_trip_link_status).toEqual([
      'VIGENTE',
      'SUBSTITUIDO',
      'DESVINCULADO'
    ]);
    expect(portalContract.schemas.RcvTripDocument.optional).toEqual(
      expect.arrayContaining(['plates', 'drivers'])
    );
    expect(portalContract.schemas.RCVNormalizedInputContext.optional).toEqual(
      expect.arrayContaining(['plates_invalid', 'drivers_invalid'])
    );
    expect(portalContract.schemas.RcvTripDocument.optional).toEqual(
      expect.arrayContaining(['transport_type'])
    );
    expect(portalContract.schemas.RCVNormalizedInputContext.optional).toEqual(
      expect.arrayContaining(['transport_validation_error'])
    );
    expect(portalContract.schemas.Averbacao.optional).toEqual(
      expect.arrayContaining([
        'rcv_input_context',
        'replicated_from_averbacao_id',
        'replicated_from_policy_id',
        'replicated_from_ramo',
        'replicated_from_protocolo_interno',
        'replicated_at',
        'replication_config_version_id',
        'replication_config_version'
      ])
    );
    expect(portalContract.enums.migration_request_status).toEqual([
      'SOLICITADA',
      'DOCUMENTACAO_EM_ANALISE',
      'PROGRAMADA',
      'EFETIVADA',
      'RECUSADA'
    ]);
  });

  it('não possui métodos+paths duplicados dentro de cada superfície', () => {
    for (const surface of Object.values(portalContract.routes)) {
      const keys = surface.map((route) => `${route.method} ${route.path}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('inclui os contratos recém-convergidos entre backend e portais', () => {
    const insurer = portalContract.routes.insurer_portal.map(
      (route) => `${route.method} ${route.path}`
    );
    const insured = portalContract.routes.insured_portal.map(
      (route) => `${route.method} ${route.path}`
    );

    expect(insurer).toContain('GET /api/v1/admin/insurer-averbacoes');
    expect(insurer).toContain('GET /api/v1/admin/insurer-rcv-trips');
    expect(insurer).toContain('PUT /api/v1/admin/insured-profile/:tenantId');
    expect(insurer).toContain(
      'POST /api/v1/admin/onboarding/migration-requests/:id/target-policies'
    );
    expect(insurer).toContain('POST /api/v1/admin/policy-liberation-codes');
    expect(insured).toContain('GET /api/v1/tenant/rcv-trips');
    expect(insured).toContain('GET /api/v1/tenant/rcv-trips/:id');
  });

  it('expõe exatamente o mesmo snapshot por HTTP', async () => {
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/contracts/portal-v1`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(portalContract);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => error ? reject(error) : resolve())
      );
    }
  });
});
