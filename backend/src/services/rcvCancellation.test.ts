import { CancelamentoService } from './cancelamento';
import { dbStore } from './dbStore';

function cteCancelXml(key: string) {
  return `<procEventoCTe>
    <eventoCTe><infEvento>
      <tpEvento>110111</tpEvento><chCTe>${key}</chCTe>
      <dhEvento>2026-12-16T00:00:00-03:00</dhEvento>
      <detEvento><evCancCTe><xJust>Cancelamento de teste RC-V</xJust></evCancCTe></detEvento>
    </infEvento></eventoCTe>
    <retEventoCTe><infEvento><nProt>135260000001111</nProt></infEvento></retEventoCTe>
  </procEventoCTe>`;
}

function mdfeCancelXml(key: string) {
  return `<procEventoMDFe>
    <eventoMDFe><infEvento>
      <tpEvento>110111</tpEvento><chMDFe>${key}</chMDFe>
      <dhEvento>2026-12-16T00:00:00-03:00</dhEvento>
      <detEvento><evCancMDFe><xJust>Cancelamento de manifesto RC-V</xJust></evCancMDFe></detEvento>
    </infEvento></eventoMDFe>
    <retEventoMDFe><infEvento><nProt>135260000002222</nProt></infEvento></retEventoMDFe>
  </procEventoMDFe>`;
}

describe('RC-V cancellation integration', () => {
  it('desvincula CT-e individualmente e cancela a viagem inferida somente quando o último documento sai', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      dbStore.policies = [{
        id: 'p-rcv-cancel', ramo: 'RCV', tenant_id: 't-cancel', insurer_id: 'i-cancel',
        broker_id: 'b-cancel', numero_apolice: 'RCV-CANCEL', status: 'ATIVA',
        permitir_inativo_vencido: false, aceita_averbacao_como_destinatario: false,
        vigencia_inicio: '2026-01-01', vigencia_fim: '2027-01-01'
      }] as any;
      dbStore.averbacoes = [
        {
          id: 'avb-ct-1', tenant_id: 't-cancel', policy_id: 'p-rcv-cancel', status: 'SUCESSO',
          tipo_documento: 'CTE', chave_documento: 'CTE-CANCEL-1', timestamp: '2026-12-16T10:00:00Z',
          created_at: '2026-12-16T10:00:00Z'
        },
        {
          id: 'avb-ct-2', tenant_id: 't-cancel', policy_id: 'p-rcv-cancel', status: 'SUCESSO',
          tipo_documento: 'CTE', chave_documento: 'CTE-CANCEL-2', timestamp: '2026-12-16T10:05:00Z',
          created_at: '2026-12-16T10:05:00Z'
        }
      ] as any;
      dbStore.rcvTrips = [{
        id: 'trip-inferred', numero_viagem: 'RCV-CANCEL-01', tenant_id: 't-cancel',
        policy_id: 'p-rcv-cancel', source: 'INFERRED', status: 'ABERTA', version: 1,
        origin_uf: 'SP', destination_uf: 'SP', reference_at: '2026-12-16T10:00:00Z',
        billing_competence: '2026-12', reference_source: 'INFERRED_MIN_PRINCIPAL',
        config_version_id: 'cfg-1', config_version: 1, first_acceptance_at: '2026-12-16T10:00:00Z',
        updated_after_close_count: 0, created_at: '2026-12-16T10:00:00Z', updated_at: '2026-12-16T10:05:00Z'
      }] as any;
      dbStore.rcvTripDocumentLinks = [
        {
          id: 'link-1', trip_id: 'trip-inferred', tenant_id: 't-cancel', policy_id: 'p-rcv-cancel',
          averbacao_id: 'avb-ct-1', document_type: 'CTE', document_key: 'CTE-CANCEL-1',
          status: 'VIGENTE', source: 'INFERRED', accepted_at: '2026-12-16T10:00:00Z',
          principal_timestamp: '2026-12-16T10:00:00Z', reference_source: 'EMISSAO',
          route_class: 'municipal', origin_uf: 'SP', destination_uf: 'SP',
          config_version_id: 'cfg-1', linked_at: '2026-12-16T10:00:00Z'
        },
        {
          id: 'link-2', trip_id: 'trip-inferred', tenant_id: 't-cancel', policy_id: 'p-rcv-cancel',
          averbacao_id: 'avb-ct-2', document_type: 'CTE', document_key: 'CTE-CANCEL-2',
          status: 'VIGENTE', source: 'INFERRED', accepted_at: '2026-12-16T10:05:00Z',
          principal_timestamp: '2026-12-16T10:05:00Z', reference_source: 'EMISSAO',
          route_class: 'municipal', origin_uf: 'SP', destination_uf: 'SP',
          config_version_id: 'cfg-1', linked_at: '2026-12-16T10:05:00Z'
        }
      ] as any;
      dbStore.rcvTripEvents = [];

      const first = CancelamentoService.processar({
        averbacaoAnterior: dbStore.averbacoes[0],
        xmlEvento: cteCancelXml('CTE-CANCEL-1'),
        requisitante: 'SEFAZ'
      });
      expect(first.status).toBe('sucesso');
      expect(dbStore.rcvTripDocumentLinks.find((item) => item.id === 'link-1')?.status).toBe('DESVINCULADO');
      expect(dbStore.rcvTripDocumentLinks.find((item) => item.id === 'link-2')?.status).toBe('VIGENTE');
      expect(dbStore.rcvTrips[0].status).toBe('ABERTA');
      expect(dbStore.rcvTrips[0].reference_at).toBe('2026-12-16T10:05:00.000Z');

      const second = CancelamentoService.processar({
        averbacaoAnterior: dbStore.averbacoes[1],
        xmlEvento: cteCancelXml('CTE-CANCEL-2'),
        requisitante: 'SEFAZ'
      });
      expect(second.status).toBe('sucesso');
      expect(dbStore.rcvTrips[0].status).toBe('CANCELADA');
      expect(dbStore.rcvTripEvents.some((event) => event.event_type === 'TRIP_CANCELLED')).toBe(true);
    });
  });

  it('cancelar MDF-e cancela sua viagem sem ressuscitar vínculos inferidos substituídos', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      dbStore.policies = [{
        id: 'p-rcv-mdfe', ramo: 'RCV', tenant_id: 't-mdfe', insurer_id: 'i-mdfe',
        broker_id: 'b-mdfe', numero_apolice: 'RCV-MDFE', status: 'ATIVA',
        permitir_inativo_vencido: false, aceita_averbacao_como_destinatario: false,
        vigencia_inicio: '2026-01-01', vigencia_fim: '2027-01-01'
      }] as any;
      dbStore.averbacoes = [
        {
          id: 'avb-mdfe', tenant_id: 't-mdfe', policy_id: 'p-rcv-mdfe', status: 'SUCESSO',
          tipo_documento: 'MDFE', chave_documento: 'MDFE-CANCEL-1',
          timestamp: '2026-12-16T10:00:00Z', created_at: '2026-12-16T10:00:00Z'
        },
        {
          id: 'avb-ct', tenant_id: 't-mdfe', policy_id: 'p-rcv-mdfe', status: 'SUCESSO',
          tipo_documento: 'CTE', chave_documento: 'CTE-HIST-1',
          timestamp: '2026-12-16T09:00:00Z', created_at: '2026-12-16T09:00:00Z'
        }
      ] as any;
      dbStore.rcvTrips = [
        {
          id: 'trip-old', numero_viagem: 'RCV-OLD', tenant_id: 't-mdfe', policy_id: 'p-rcv-mdfe',
          source: 'INFERRED', status: 'SUBSTITUIDA', version: 1, origin_uf: 'SP', destination_uf: 'RJ',
          config_version_id: 'cfg-1', config_version: 1, first_acceptance_at: '2026-12-16T09:00:00Z',
          updated_after_close_count: 0, created_at: '2026-12-16T09:00:00Z', updated_at: '2026-12-16T10:00:00Z'
        },
        {
          id: 'trip-mdfe', numero_viagem: 'RCV-MDFE', tenant_id: 't-mdfe', policy_id: 'p-rcv-mdfe',
          source: 'MDFE', status: 'ABERTA', version: 1, origin_uf: 'SP', destination_uf: 'RJ',
          manifest_averbacao_id: 'avb-mdfe', manifest_document_key: 'MDFE-CANCEL-1',
          config_version_id: 'cfg-1', config_version: 1, first_acceptance_at: '2026-12-16T10:00:00Z',
          updated_after_close_count: 0, created_at: '2026-12-16T10:00:00Z', updated_at: '2026-12-16T10:00:00Z'
        }
      ] as any;
      dbStore.rcvTripDocumentLinks = [
        {
          id: 'old-link', trip_id: 'trip-old', tenant_id: 't-mdfe', policy_id: 'p-rcv-mdfe',
          averbacao_id: 'avb-ct', document_type: 'CTE', document_key: 'CTE-HIST-1',
          status: 'SUBSTITUIDO', source: 'INFERRED', accepted_at: '2026-12-16T09:00:00Z',
          config_version_id: 'cfg-1', linked_at: '2026-12-16T09:00:00Z'
        },
        {
          id: 'mdfe-link', trip_id: 'trip-mdfe', tenant_id: 't-mdfe', policy_id: 'p-rcv-mdfe',
          averbacao_id: 'avb-ct', document_type: 'CTE', document_key: 'CTE-HIST-1',
          status: 'VIGENTE', source: 'MDFE', accepted_at: '2026-12-16T09:00:00Z',
          config_version_id: 'cfg-1', linked_at: '2026-12-16T10:00:00Z'
        }
      ] as any;
      dbStore.rcvTripEvents = [];
      dbStore.rcvMdfeReferences = [{
        id: 'ref-1', tenant_id: 't-mdfe', policy_id: 'p-rcv-mdfe', mdfe_averbacao_id: 'avb-mdfe',
        mdfe_trip_id: 'trip-mdfe', mdfe_document_key: 'MDFE-CANCEL-1',
        referenced_document_type: 'CTE', referenced_document_key: 'CTE-HIST-1',
        linked_averbacao_id: 'avb-ct', created_at: '2026-12-16T10:00:00Z',
        linked_at: '2026-12-16T10:00:00Z'
      }] as any;

      const result = CancelamentoService.processar({
        averbacaoAnterior: dbStore.averbacoes[0],
        xmlEvento: mdfeCancelXml('MDFE-CANCEL-1'),
        requisitante: 'SEFAZ'
      });

      expect(result.status).toBe('sucesso');
      expect(dbStore.rcvTrips.find((item) => item.id === 'trip-mdfe')?.status).toBe('CANCELADA');
      expect(dbStore.rcvTripDocumentLinks.find((item) => item.id === 'mdfe-link')?.status).toBe('DESVINCULADO');
      expect(dbStore.rcvTrips.find((item) => item.id === 'trip-old')?.status).toBe('SUBSTITUIDA');
      expect(dbStore.rcvTripDocumentLinks.find((item) => item.id === 'old-link')?.status).toBe('SUBSTITUIDO');
      expect(dbStore.rcvMdfeReferences).toHaveLength(1);
      expect(dbStore.rcvTripEvents.find((event) => event.event_type === 'TRIP_CANCELLED')?.details)
        .toMatchObject({ inferred_links_restored: 0 });
    });
  });
});
