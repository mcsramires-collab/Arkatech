import { dbStore } from './dbStore';
import { Averbacao, RCVPolicyConfigVersion, RCVTrip } from '../types';

export interface RCVTripFilters {
  tenant_id?: string;
  policy_id?: string;
  insurer_id?: string;
  status?: string;
  source?: string;
  competencia?: string;
  data_de?: string;
  data_ate?: string;
}

function validDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function publicConfig(config: RCVPolicyConfigVersion | undefined) {
  if (!config) return null;
  return {
    id: config.id,
    version: config.version,
    schema_version: config.schema_version,
    documentos_aceitos: config.documentos_aceitos,
    transportes_aceitos: config.transportes_aceitos,
    exigir_tag_transporte: config.exigir_tag_transporte,
    replicacao_automatica: config.replicacao_automatica,
    exigir_tag_rcv: config.exigir_tag_rcv,
    modo: config.modo,
    referencia: config.referencia,
    adicional: config.adicional,
    por_trajeto: config.por_trajeto,
    exigir_placa: config.exigir_placa,
    exigir_motorista: config.exigir_motorista,
    janela_principal_segundos: config.janela_principal_segundos,
    janela_averbacao_segundos: config.janela_averbacao_segundos,
    janela_embarque_segundos: config.janela_embarque_segundos,
    publicacao_segundos: config.publicacao_segundos,
    prazo_mdfe: config.prazo_mdfe,
    prazo_outros: config.prazo_outros,
    created_at: config.created_at
  };
}

function enrichTrip(trip: RCVTrip) {
  const policy = dbStore.policies.find((item) => item.id === trip.policy_id);
  const tenant = dbStore.tenants.find((item) => item.id === trip.tenant_id);
  const insurer = policy ? dbStore.insurers.find((item) => item.id === policy.insurer_id) : undefined;
  const links = dbStore.rcvTripDocumentLinks.filter((item) => item.trip_id === trip.id);
  const activeLinks = links.filter((item) => item.status === 'VIGENTE');
  const activeAverbacoes = activeLinks
    .map((link) => dbStore.averbacoes.find((item) => item.id === link.averbacao_id))
    .filter((item): item is Averbacao => Boolean(item));
  const activeCargoValue = activeAverbacoes.reduce(
    (sum, item) => sum + Number(item.valor_considerado_averbacao ?? item.valor_carga ?? 0),
    0
  );
  const references = trip.source === 'MDFE'
    ? dbStore.rcvMdfeReferences.filter((item) => item.mdfe_trip_id === trip.id)
    : [];

  return {
    ...trip,
    numero_apolice: policy?.numero_apolice,
    segurado_nome: tenant?.razao_social,
    seguradora_nome: insurer?.nome_fantasia || insurer?.nome,
    documentos_vigentes: activeLinks.length,
    documentos_historicos: links.length,
    valor_carga_vigente: activeCargoValue,
    referencias_mdfe: references.length,
    referencias_mdfe_nao_recebidas: references.filter((item) => !item.linked_averbacao_id).length
  };
}

export class RCVTripReadService {
  static list(filters: RCVTripFilters = {}) {
    let trips = [...dbStore.rcvTrips];

    if (filters.insurer_id) {
      const policyIds = new Set(
        dbStore.policies.filter((item) => item.insurer_id === filters.insurer_id).map((item) => item.id)
      );
      trips = trips.filter((item) => policyIds.has(item.policy_id));
    }
    if (filters.tenant_id) trips = trips.filter((item) => item.tenant_id === filters.tenant_id);
    if (filters.policy_id) trips = trips.filter((item) => item.policy_id === filters.policy_id);
    if (filters.status) trips = trips.filter((item) => item.status === filters.status);
    if (filters.source) trips = trips.filter((item) => item.source === filters.source);
    if (filters.competencia) trips = trips.filter((item) => item.billing_competence === filters.competencia);

    const from = validDate(filters.data_de);
    const to = validDate(filters.data_ate);
    if (from) trips = trips.filter((item) => new Date(item.created_at) >= from);
    if (to) trips = trips.filter((item) => new Date(item.created_at) <= to);

    return trips
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map(enrichTrip);
  }

  static detail(
    tripId: string,
    scope: { tenant_id?: string; insurer_id?: string } = {}
  ) {
    const trip = dbStore.rcvTrips.find((item) => item.id === tripId);
    if (!trip) return null;
    if (scope.tenant_id && trip.tenant_id !== scope.tenant_id) return null;
    if (scope.insurer_id) {
      const policy = dbStore.policies.find((item) => item.id === trip.policy_id);
      if (!policy || policy.insurer_id !== scope.insurer_id) return null;
    }

    const documentos = dbStore.rcvTripDocumentLinks
      .filter((item) => item.trip_id === trip.id)
      .sort((a, b) => new Date(a.linked_at).getTime() - new Date(b.linked_at).getTime())
      .map((link) => {
        const averbacao = dbStore.averbacoes.find((item) => item.id === link.averbacao_id);
        const currentTrips = dbStore.rcvTripDocumentLinks
          .filter(
            (candidate) =>
              candidate.averbacao_id === link.averbacao_id &&
              candidate.status === 'VIGENTE'
          )
          .map((candidate) => {
            const currentTrip = dbStore.rcvTrips.find((item) => item.id === candidate.trip_id);
            return currentTrip
              ? {
                  id: currentTrip.id,
                  numero_viagem: currentTrip.numero_viagem,
                  source: currentTrip.source,
                  status: currentTrip.status
                }
              : null;
          })
          .filter((item): item is NonNullable<typeof item> => Boolean(item));

        return {
          ...link,
          averbacao_status: averbacao?.status,
          numero_averbacao: averbacao?.numero_averbacao,
          protocolo_interno_averbacao: averbacao?.protocolo_interno_averbacao,
          numero_documento: averbacao?.numero_documento,
          timestamp_averbacao: averbacao?.timestamp,
          cancelado_em: averbacao?.cancelado_em,
          valor_carga: Number(averbacao?.valor_considerado_averbacao ?? averbacao?.valor_carga ?? 0),
          viagens_atuais: currentTrips
        };
      });

    const eventos = dbStore.rcvTripEvents
      .filter((item) => item.trip_id === trip.id)
      .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime());

    const referencias = dbStore.rcvMdfeReferences
      .filter((item) => item.mdfe_trip_id === trip.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    const config = dbStore.rcvPolicyConfigVersions.find(
      (item) => item.id === trip.config_version_id
    );
    const manifest = trip.manifest_averbacao_id
      ? dbStore.averbacoes.find((item) => item.id === trip.manifest_averbacao_id)
      : undefined;

    return {
      trip: enrichTrip(trip),
      configuracao: publicConfig(config),
      manifesto: manifest
        ? {
            averbacao_id: manifest.id,
            status: manifest.status,
            numero_averbacao: manifest.numero_averbacao,
            numero_documento: manifest.numero_documento,
            chave_documento: manifest.chave_documento,
            protocolo_interno_averbacao: manifest.protocolo_interno_averbacao,
            timestamp: manifest.timestamp,
            cancelado_em: manifest.cancelado_em
          }
        : null,
      documentos,
      eventos,
      referencias_mdfe: referencias.map((reference) => {
        const linked = reference.linked_averbacao_id
          ? dbStore.averbacoes.find((item) => item.id === reference.linked_averbacao_id)
          : undefined;
        return {
          ...reference,
          documento_recebido: linked
            ? {
                averbacao_id: linked.id,
                status: linked.status,
                numero_documento: linked.numero_documento,
                numero_averbacao: linked.numero_averbacao
              }
            : null
        };
      })
    };
  }
}
