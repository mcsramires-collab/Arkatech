import { v4 as uuidv4 } from 'uuid';
import { dbStore } from './dbStore';
import { parseCanonicalBoarding } from './rcvMethodB';
import { validRcvUf } from './rcvInputService';
import { captureRcvPublications } from './rcvPublicationService';
import { XMLParserService, ParsedDocumentData } from './xmlParser';
import {
  Averbacao,
  RCVJanelaNormalizada,
  RCVPolicyConfigVersion,
  RCVReferenceSource,
  RCVRouteClass,
  RCVTipoTransporte,
  RCVTrip,
  RCVTripDocumentLink,
  RCVTripEvent,
  TipoDocumento
} from '../types';

export type RCVTripDecisionReason =
  | 'CREATED'
  | 'LINKED'
  | 'ALREADY_LINKED'
  | 'NOT_RCV_POLICY'
  | 'AVERBACAO_NOT_CONFIRMED'
  | 'CONFIG_MISSING'
  | 'DOCUMENT_NOT_CONFIGURED'
  | 'DOCUMENT_TYPE_UNSUPPORTED'
  | 'MDFE_RECONCILED'
  | 'MDFE_REFERENCES_LINKED'
  | 'METHOD_B_BLOCKED_C30'
  | 'METHOD_B_BOARDING_MISSING'
  | 'PRIMARY_TIME_MISSING'
  | 'ROUTE_UF_MISSING'
  | 'RAW_DOCUMENT_MISSING';

export interface RCVTripDecision {
  status: 'CREATED' | 'LINKED' | 'SKIPPED' | 'UNCHANGED';
  reason: RCVTripDecisionReason;
  trip?: RCVTrip;
  link?: RCVTripDocumentLink;
  trips?: RCVTrip[];
  links?: RCVTripDocumentLink[];
}

interface CandidateEvaluation {
  trip: RCVTrip;
  config: RCVPolicyConfigVersion;
  document: ParsedTripDocument;
  eligible: boolean;
  principalAmplitudeSeconds?: number;
  principalWindowSeconds?: number;
  averbacaoAmplitudeSeconds?: number;
  averbacaoWindowSeconds?: number;
  principalDistanceMs?: number;
  averbacaoDistanceMs?: number;
  plateIntersection?: string[];
  driverIntersection?: string[];
  routeClasses: RCVRouteClass[];
}

interface ParsedTripDocument {
  parsed: ParsedDocumentData;
  acceptedAt: string;
  acceptedAtMs: number;
  principalTimestamp: string;
  principalMs: number;
  boardingTimestamp?: string;
  boardingRaw?: string;
  plates: string[];
  drivers: string[];
  transportType?: RCVTipoTransporte;
  referenceSource: RCVReferenceSource;
  routeClass: RCVRouteClass;
  originUf: string;
  destinationUf: string;
  originMunicipality?: string;
  destinationMunicipality?: string;
}

function finiteDate(value: string | undefined): { iso: string; ms: number } | undefined {
  if (!value) return undefined;
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) return undefined;
  return { iso: new Date(ms).toISOString(), ms };
}

function normalizeText(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function routeClass(
  originUf: string,
  destinationUf: string,
  originMunicipality?: string,
  destinationMunicipality?: string
): RCVRouteClass {
  if (originUf !== destinationUf) return 'interestadual';
  if (
    originMunicipality &&
    destinationMunicipality &&
    originMunicipality.localeCompare(destinationMunicipality, 'pt-BR', { sensitivity: 'base' }) === 0
  ) {
    return 'municipal';
  }
  return 'intraestadual';
}

function documentLabel(type: TipoDocumento): RCVPolicyConfigVersion['documentos_aceitos'][number] | undefined {
  if (type === 'CTE') return 'CT-e';
  if (type === 'NFE') return 'NF-e';
  if (type === 'MDFE') return 'MDF-e';
  return undefined;
}

function activeWindow(
  config: RCVPolicyConfigVersion,
  window: RCVJanelaNormalizada,
  classes: RCVRouteClass[]
): number | undefined {
  if (!config.por_trajeto) return window.padrao;
  const values = classes
    .map((item) => window[item])
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return values.length ? Math.min(...values) : undefined;
}

function amplitudeSeconds(valuesMs: number[]): number {
  if (valuesMs.length <= 1) return 0;
  return (Math.max(...valuesMs) - Math.min(...valuesMs)) / 1000;
}

function intersectAll(values: string[][]): string[] {
  if (!values.length) return [];
  const first = new Set(values[0]);
  return [...first].filter((value) =>
    values.slice(1).every((items) => new Set(items).has(value))
  );
}

function minDistanceMs(value: number, existing: number[]): number {
  return Math.min(...existing.map((item) => Math.abs(value - item)));
}

function tripNumber(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `RCV-${date}-${uuidv4().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

function billingCompetenceSaoPaulo(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return year && month ? `${year}-${month}` : undefined;
}

function finiteTimestampValues(values: Array<string | undefined>): number[] {
  return values
    .map((value) => value ? new Date(value).getTime() : Number.NaN)
    .filter((value) => Number.isFinite(value));
}

export class RCVTripService {
  private static currentConfig(policyId: string): RCVPolicyConfigVersion | undefined {
    return dbStore.rcvPolicyConfigVersions
      .filter((item) => item.policy_id === policyId)
      .sort((a, b) => b.version - a.version)[0];
  }

  private static configById(configVersionId: string): RCVPolicyConfigVersion | undefined {
    return dbStore.rcvPolicyConfigVersions.find((item) => item.id === configVersionId);
  }

  private static activeLinks(tripId: string): RCVTripDocumentLink[] {
    return dbStore.rcvTripDocumentLinks.filter(
      (item) => item.trip_id === tripId && item.status === 'VIGENTE'
    );
  }


  private static recomputeInferredReference(trip: RCVTrip): {
    previous?: string;
    current?: string;
    competenceChanged: boolean;
  } {
    const previous = trip.reference_at;
    const previousCompetence = trip.billing_competence;
    const config = this.configById(trip.config_version_id);
    const active = this.activeLinks(trip.id).filter((item) => item.source === 'INFERRED');
    const referenceValues = finiteTimestampValues(
      active.map((item) =>
        config?.modo === 'embarque' ? item.boarding_timestamp : item.principal_timestamp
      )
    );
    if (!referenceValues.length) {
      trip.reference_at = undefined;
      trip.billing_competence = undefined;
      trip.reference_source = undefined;
      return { previous, current: undefined, competenceChanged: previousCompetence !== undefined };
    }
    const current = new Date(Math.min(...referenceValues)).toISOString();
    const competence = billingCompetenceSaoPaulo(current);
    trip.reference_at = current;
    trip.billing_competence = competence;
    trip.reference_source =
      config?.modo === 'embarque' ? 'INFERRED_MIN_BOARDING' : 'INFERRED_MIN_PRINCIPAL';
    return {
      previous,
      current,
      competenceChanged: previousCompetence !== competence
    };
  }

  private static appendEvent(params: Omit<RCVTripEvent, 'id'>): RCVTripEvent {
    const event: RCVTripEvent = { id: uuidv4(), ...params };
    dbStore.rcvTripEvents.push(event);
    return event;
  }

  /**
   * A viagem fecha somente quando t > limite. No instante exato do limite ela continua ABERTA.
   * O fechamento inicial não incrementa versão: a versão 1 é a primeira publicação; somente
   * alterações posteriores ao fechamento criam V2+.
   */
  private static refreshPublication(trip: RCVTrip, at: string): void {
    if (trip.status !== 'ABERTA' || !trip.publication_due_at) return;
    const atMs = new Date(at).getTime();
    const dueMs = new Date(trip.publication_due_at).getTime();
    if (!Number.isFinite(atMs) || !Number.isFinite(dueMs) || atMs <= dueMs) return;

    trip.status = 'FECHADA';
    trip.initial_published_at = at;
    trip.updated_at = at;
    this.appendEvent({
      trip_id: trip.id,
      tenant_id: trip.tenant_id,
      policy_id: trip.policy_id,
      event_type: 'TRIP_CLOSED',
      trip_version: trip.version,
      occurred_at: at,
      config_version_id: trip.config_version_id,
      details: {
        publication_due_at: trip.publication_due_at,
        rule: 'close_only_when_t_gt_due'
      }
    });
    captureRcvPublications(dbStore, trip);
  }

  private static parseRawDocument(averbacao: Averbacao): ParsedDocumentData | undefined {
    const raw = dbStore.rawXmlStore.find((item) => item.id === averbacao.raw_xml_id);
    if (!raw) return undefined;
    try {
      return XMLParserService.parse(raw.content_xml);
    } catch {
      return undefined;
    }
  }

  private static parseTripDocument(
    averbacao: Averbacao,
    config: RCVPolicyConfigVersion,
    acceptedAt: string
  ): ParsedTripDocument | RCVTripDecision {
    const parsed = this.parseRawDocument(averbacao);
    if (!parsed) return { status: 'SKIPPED', reason: 'RAW_DOCUMENT_MISSING' };

    const accepted = finiteDate(acceptedAt);
    if (!accepted) return { status: 'SKIPPED', reason: 'PRIMARY_TIME_MISSING' };

    const emission = finiteDate(parsed.dataEmissao ? parseCanonicalBoarding(parsed.dataEmissao)?.instant_utc : undefined);
    const authorization = finiteDate(parsed.dataAutorizacaoSefaz ? parseCanonicalBoarding(parsed.dataAutorizacaoSefaz)?.instant_utc : undefined);
    let principal: { iso: string; ms: number } | undefined;
    let referenceSource: RCVReferenceSource;
    let boardingTimestamp: string | undefined;
    let boardingRaw: string | undefined;

    if (config.modo === 'embarque') {
      const boarding = finiteDate(averbacao.rcv_context?.boarding?.instant_utc);
      if (!boarding) {
        return { status: 'SKIPPED', reason: 'METHOD_B_BOARDING_MISSING' };
      }
      principal = boarding;
      referenceSource = 'EMBARQUE';
      boardingTimestamp = boarding.iso;
      boardingRaw = averbacao.rcv_context?.boarding?.raw;
    } else if (config.referencia === 'sefaz') {
      if (authorization) {
        principal = authorization;
        referenceSource = 'AUTORIZACAO_SEFAZ';
      } else {
        principal = emission;
        referenceSource = 'EMISSAO_FALLBACK_SEFAZ';
      }
    } else {
      principal = emission;
      referenceSource = 'EMISSAO';
    }

    if (!principal) return { status: 'SKIPPED', reason: 'PRIMARY_TIME_MISSING' };

    const originUf = normalizeText(parsed.ufOrigem)?.toUpperCase();
    const destinationUf = normalizeText(parsed.ufDestino)?.toUpperCase();
    if (!originUf || !destinationUf || !validRcvUf(originUf) || !validRcvUf(destinationUf)) {
      // RF-RCV-049: ausência de UF impede composição, mas não invalida a averbação individual.
      return { status: 'SKIPPED', reason: 'ROUTE_UF_MISSING' };
    }

    const originMunicipality = normalizeText(parsed.municipioOrigem);
    const destinationMunicipality = normalizeText(parsed.municipioDestino);

    return {
      parsed,
      acceptedAt: accepted.iso,
      acceptedAtMs: accepted.ms,
      principalTimestamp: principal.iso,
      principalMs: principal.ms,
      boardingTimestamp,
      boardingRaw,
      plates: averbacao.rcv_context?.plates ?? [],
      drivers: averbacao.rcv_context?.drivers ?? [],
      transportType: averbacao.rcv_context?.transport_type,
      referenceSource,
      routeClass: routeClass(originUf, destinationUf, originMunicipality, destinationMunicipality),
      originUf,
      destinationUf,
      originMunicipality,
      destinationMunicipality
    };
  }

  private static evaluateCandidate(
    trip: RCVTrip,
    document: ParsedTripDocument,
    config: RCVPolicyConfigVersion
  ): CandidateEvaluation {
    const links = this.activeLinks(trip.id);
    const routeClasses = [
      ...links
        .map((item) => item.route_class)
        .filter((item): item is RCVRouteClass => item !== undefined),
      document.routeClass
    ];
    const principalWindowSeconds = activeWindow(
      config,
      config.modo === 'embarque'
        ? config.janela_embarque_segundos
        : config.janela_principal_segundos,
      routeClasses
    );
    const principalValues = [
      ...finiteTimestampValues(links.map((item) => item.principal_timestamp)),
      document.principalMs
    ];
    const principalAmplitudeSeconds = amplitudeSeconds(principalValues);

    let eligible =
      trip.origin_uf === document.originUf &&
      trip.destination_uf === document.destinationUf &&
      typeof principalWindowSeconds === 'number' &&
      principalAmplitudeSeconds <= principalWindowSeconds + 1e-9;

    let averbacaoAmplitudeSeconds: number | undefined;
    let averbacaoWindowSeconds: number | undefined;
    let plateIntersection: string[] | undefined;
    let driverIntersection: string[] | undefined;

    if (eligible && config.modo === 'embarque' && config.exigir_placa) {
      plateIntersection = intersectAll([
        ...links.map((item) => item.plates ?? []),
        document.plates
      ]);
      eligible = plateIntersection.length > 0;
    }

    if (eligible && config.modo === 'embarque' && config.exigir_motorista) {
      driverIntersection = intersectAll([
        ...links.map((item) => item.drivers ?? []),
        document.drivers
      ]);
      eligible = driverIntersection.length > 0;
    }

    if (eligible && config.modo === 'automatico' && config.adicional) {
      averbacaoWindowSeconds = activeWindow(
        config,
        config.janela_averbacao_segundos,
        routeClasses
      );
      const acceptedValues = [
        ...links.map((item) => new Date(item.accepted_at).getTime()),
        document.acceptedAtMs
      ];
      averbacaoAmplitudeSeconds = amplitudeSeconds(acceptedValues);
      eligible =
        typeof averbacaoWindowSeconds === 'number' &&
        averbacaoAmplitudeSeconds <= averbacaoWindowSeconds + 1e-9;
    }

    const existingPrincipal = finiteTimestampValues(links.map((item) => item.principal_timestamp));
    const existingAcceptance = links.map((item) => new Date(item.accepted_at).getTime());

    return {
      trip,
      config,
      document,
      eligible,
      principalAmplitudeSeconds,
      principalWindowSeconds,
      averbacaoAmplitudeSeconds,
      averbacaoWindowSeconds,
      principalDistanceMs: existingPrincipal.length
        ? minDistanceMs(document.principalMs, existingPrincipal)
        : Number.POSITIVE_INFINITY,
      averbacaoDistanceMs: existingAcceptance.length
        ? minDistanceMs(document.acceptedAtMs, existingAcceptance)
        : Number.POSITIVE_INFINITY,
      plateIntersection,
      driverIntersection,
      routeClasses
    };
  }

  private static chooseCandidate(
    candidates: CandidateEvaluation[]
  ): CandidateEvaluation | undefined {
    const eligible = candidates.filter((item) => item.eligible);
    if (!eligible.length) return undefined;

    return eligible.sort((a, b) => {
      const principal = (a.principalDistanceMs ?? Infinity) - (b.principalDistanceMs ?? Infinity);
      if (principal !== 0) return principal;

      // RF-RCV-018: a distância de averbação só existe como segundo desempate quando
      // a janela adicional está habilitada. Configurações históricas distintas não
      // podem fazer uma candidata "ganhar" um critério que a outra nem possui.
      if (
        a.config.modo === 'automatico' &&
        b.config.modo === 'automatico' &&
        a.config.adicional &&
        b.config.adicional
      ) {
        const acceptance = (a.averbacaoDistanceMs ?? Infinity) - (b.averbacaoDistanceMs ?? Infinity);
        if (acceptance !== 0) return acceptance;
      }

      const created = new Date(a.trip.created_at).getTime() - new Date(b.trip.created_at).getTime();
      if (created !== 0) return created;
      return a.trip.id.localeCompare(b.trip.id);
    })[0];
  }

  private static createLink(
    trip: RCVTrip,
    averbacao: Averbacao,
    document: ParsedTripDocument,
    config: RCVPolicyConfigVersion,
    acceptedAt: string
  ): RCVTripDocumentLink {
    const link: RCVTripDocumentLink = {
      id: uuidv4(),
      trip_id: trip.id,
      tenant_id: trip.tenant_id,
      policy_id: trip.policy_id,
      averbacao_id: averbacao.id,
      document_type: averbacao.tipo_documento,
      document_key: averbacao.chave_documento,
      status: 'VIGENTE',
      source: 'INFERRED',
      accepted_at: acceptedAt,
      principal_timestamp: document.principalTimestamp,
      ...(document.boardingTimestamp ? { boarding_timestamp: document.boardingTimestamp } : {}),
      ...(document.boardingRaw ? { boarding_raw: document.boardingRaw } : {}),
      ...(document.plates.length ? { plates: document.plates } : {}),
      ...(document.drivers.length ? { drivers: document.drivers } : {}),
      ...(document.transportType ? { transport_type: document.transportType } : {}),
      reference_source: document.referenceSource,
      route_class: document.routeClass,
      origin_uf: document.originUf,
      destination_uf: document.destinationUf,
      origin_municipality: document.originMunicipality,
      destination_municipality: document.destinationMunicipality,
      config_version_id: config.id,
      linked_at: acceptedAt
    };
    dbStore.rcvTripDocumentLinks.push(link);
    return link;
  }

  private static createTrip(
    averbacao: Averbacao,
    document: ParsedTripDocument,
    config: RCVPolicyConfigVersion,
    acceptedAt: string
  ): { trip: RCVTrip; link: RCVTripDocumentLink } {
    const publicationDue =
      typeof config.publicacao_segundos === 'number'
        ? new Date(document.acceptedAtMs + config.publicacao_segundos * 1000).toISOString()
        : undefined;

    const trip: RCVTrip = {
      id: uuidv4(),
      numero_viagem: tripNumber(),
      tenant_id: averbacao.tenant_id,
      policy_id: averbacao.policy_id,
      source: 'INFERRED',
      status: 'ABERTA',
      version: 1,
      origin_uf: document.originUf,
      destination_uf: document.destinationUf,
      reference_at: document.principalTimestamp,
      billing_competence: billingCompetenceSaoPaulo(document.principalTimestamp),
      reference_source:
        config.modo === 'embarque' ? 'INFERRED_MIN_BOARDING' : 'INFERRED_MIN_PRINCIPAL',
      config_version_id: config.id,
      config_version: config.version,
      first_acceptance_at: acceptedAt,
      publication_due_at: publicationDue,
      updated_after_close_count: 0,
      created_at: acceptedAt,
      updated_at: acceptedAt
    };
    dbStore.rcvTrips.push(trip);

    const link = this.createLink(trip, averbacao, document, config, acceptedAt);
    this.appendEvent({
      trip_id: trip.id,
      tenant_id: trip.tenant_id,
      policy_id: trip.policy_id,
      event_type: 'TRIP_CREATED',
      trip_version: 1,
      occurred_at: acceptedAt,
      averbacao_id: averbacao.id,
      config_version_id: config.id,
      details: {
        source: 'INFERRED',
        principal_timestamp: document.principalTimestamp,
        boarding_timestamp: document.boardingTimestamp,
        plates: document.plates,
        drivers: document.drivers,
        transport_type: document.transportType,
        composition_basis: config.modo === 'embarque' ? 'EMBARQUE' : 'PRINCIPAL_METHOD_A',
        reference_source: document.referenceSource,
        route_class: document.routeClass,
        publication_due_at: publicationDue
      }
    });
    this.appendEvent({
      trip_id: trip.id,
      tenant_id: trip.tenant_id,
      policy_id: trip.policy_id,
      event_type: 'DOCUMENT_LINKED',
      trip_version: 1,
      occurred_at: acceptedAt,
      averbacao_id: averbacao.id,
      config_version_id: config.id,
      details: {
        link_id: link.id,
        decision: 'new_trip',
        plates: document.plates,
        drivers: document.drivers,
        transport_type: document.transportType
      }
    });
    return { trip, link };
  }

  private static createMdfeTrip(
    averbacao: Averbacao,
    parsed: ParsedDocumentData,
    config: RCVPolicyConfigVersion,
    acceptedAt: string
  ): { trip: RCVTrip; created: boolean } | RCVTripDecision {
    const existing = dbStore.rcvTrips.find(
      (trip) => trip.source === 'MDFE' && trip.manifest_averbacao_id === averbacao.id
    );
    if (existing) return { trip: existing, created: false };

    const accepted = finiteDate(acceptedAt);
    if (!accepted) return { status: 'SKIPPED', reason: 'PRIMARY_TIME_MISSING' };

    const originUf = normalizeText(parsed.ufOrigem)?.toUpperCase();
    const destinationUf = normalizeText(parsed.ufDestino)?.toUpperCase();
    if (!originUf || !destinationUf || !validRcvUf(originUf) || !validRcvUf(destinationUf)) {
      return { status: 'SKIPPED', reason: 'ROUTE_UF_MISSING' };
    }

    const publicationDue =
      typeof config.publicacao_segundos === 'number'
        ? new Date(accepted.ms + config.publicacao_segundos * 1000).toISOString()
        : undefined;

    const mdfeBoarding = averbacao.rcv_context?.boarding?.instant_utc ??
      (parsed.mdfeBoardingDatetime ? parseCanonicalBoarding(parsed.mdfeBoardingDatetime)?.instant_utc : undefined);
    const trip: RCVTrip = {
      id: uuidv4(),
      numero_viagem: tripNumber(),
      tenant_id: averbacao.tenant_id,
      policy_id: averbacao.policy_id,
      source: 'MDFE',
      status: 'ABERTA',
      version: 1,
      origin_uf: originUf,
      destination_uf: destinationUf,
      reference_at: mdfeBoarding,
      billing_competence: billingCompetenceSaoPaulo(mdfeBoarding),
      reference_source: mdfeBoarding ? 'MDFE_BOARDING' : undefined,
      manifest_averbacao_id: averbacao.id,
      manifest_document_key: averbacao.chave_documento,
      config_version_id: config.id,
      config_version: config.version,
      first_acceptance_at: accepted.iso,
      publication_due_at: publicationDue,
      updated_after_close_count: 0,
      created_at: accepted.iso,
      updated_at: accepted.iso
    };
    dbStore.rcvTrips.push(trip);
    this.appendEvent({
      trip_id: trip.id,
      tenant_id: trip.tenant_id,
      policy_id: trip.policy_id,
      event_type: 'TRIP_CREATED',
      trip_version: 1,
      occurred_at: accepted.iso,
      averbacao_id: averbacao.id,
      config_version_id: config.id,
      details: {
        source: 'MDFE',
        manifest_document_key: averbacao.chave_documento,
        publication_due_at: publicationDue,
        reference_at: mdfeBoarding,
        reference_source: mdfeBoarding ? 'MDFE_BOARDING' : undefined,
        billing_competence: trip.billing_competence
      }
    });
    return { trip, created: true };
  }

  private static ensureMdfeReferences(
    trip: RCVTrip,
    averbacao: Averbacao,
    parsed: ParsedDocumentData,
    acceptedAt: string
  ): { created: number } {
    let created = 0;
    const references: Array<{ type: 'CTE' | 'NFE'; key: string }> = [
      ...(parsed.referencedCteKeys || []).map((key) => ({ type: 'CTE' as const, key })),
      ...(parsed.referencedNfeKeys || []).map((key) => ({ type: 'NFE' as const, key }))
    ];

    for (const reference of references) {
      const key = reference.key.trim();
      if (!key) continue;
      const existing = dbStore.rcvMdfeReferences.find(
        (item) =>
          item.mdfe_averbacao_id === averbacao.id &&
          item.referenced_document_type === reference.type &&
          item.referenced_document_key === key
      );
      if (existing) continue;
      dbStore.rcvMdfeReferences.push({
        id: uuidv4(),
        tenant_id: averbacao.tenant_id,
        policy_id: averbacao.policy_id,
        mdfe_averbacao_id: averbacao.id,
        mdfe_trip_id: trip.id,
        mdfe_document_key: averbacao.chave_documento,
        referenced_document_type: reference.type,
        referenced_document_key: key,
        created_at: acceptedAt
      });
      created += 1;
    }
    return { created };
  }

  private static detachInferredLinksForMdfe(
    averbacaoIds: Set<string>,
    mdfeTrip: RCVTrip,
    mdfeAverbacao: Averbacao,
    at: string
  ): { detached: number; previousByAverbacao: Map<string, RCVTripDocumentLink> } {
    const links = dbStore.rcvTripDocumentLinks.filter(
      (link) =>
        link.status === 'VIGENTE' &&
        link.source === 'INFERRED' &&
        averbacaoIds.has(link.averbacao_id)
    );
    const previousByAverbacao = new Map<string, RCVTripDocumentLink>();
    const byTrip = new Map<string, RCVTripDocumentLink[]>();
    for (const link of links) {
      previousByAverbacao.set(link.averbacao_id, link);
      const group = byTrip.get(link.trip_id) || [];
      group.push(link);
      byTrip.set(link.trip_id, group);
    }

    for (const [tripId, tripLinks] of byTrip) {
      const trip = dbStore.rcvTrips.find((item) => item.id === tripId);
      if (!trip) continue;
      this.refreshPublication(trip, at);
      const wasClosed = trip.status === 'FECHADA';
      if (wasClosed) {
        trip.version += 1;
        trip.updated_after_close_count += 1;
        trip.last_updated_after_close_at = at;
      }

      for (const link of tripLinks) {
        link.status = 'SUBSTITUIDO';
        link.unlinked_at = at;
        link.unlink_reason = `MDFE_REFERENCE:${mdfeAverbacao.chave_documento}`;
        this.appendEvent({
          trip_id: trip.id,
          tenant_id: trip.tenant_id,
          policy_id: trip.policy_id,
          event_type: 'DOCUMENT_UNLINKED',
          trip_version: trip.version,
          occurred_at: at,
          averbacao_id: link.averbacao_id,
          config_version_id: trip.config_version_id,
          details: {
            link_id: link.id,
            previous_status: 'VIGENTE',
            new_status: 'SUBSTITUIDO',
            cause: 'MDFE_REFERENCE',
            mdfe_averbacao_id: mdfeAverbacao.id,
            mdfe_document_key: mdfeAverbacao.chave_documento,
            mdfe_trip_id: mdfeTrip.id,
            updated_after_close: wasClosed
          }
        });
      }

      const referenceChange = this.recomputeInferredReference(trip);
      const remaining = this.activeLinks(trip.id).filter((link) => link.source === 'INFERRED');
      if (remaining.length === 0) {
        trip.status = 'SUBSTITUIDA';
        this.appendEvent({
          trip_id: trip.id,
          tenant_id: trip.tenant_id,
          policy_id: trip.policy_id,
          event_type: 'TRIP_SUBSTITUTED',
          trip_version: trip.version,
          occurred_at: at,
          config_version_id: trip.config_version_id,
          details: {
            cause: 'MDFE_REFERENCE',
            mdfe_trip_id: mdfeTrip.id,
            mdfe_document_key: mdfeAverbacao.chave_documento,
            reference_at_before: referenceChange.previous,
            reference_at_after: referenceChange.current
          }
        });
      }
      trip.updated_at = at;
    }

    return { detached: links.length, previousByAverbacao };
  }

  private static fieldsForMdfeLink(
    averbacao: Averbacao,
    tripConfig: RCVPolicyConfigVersion,
    acceptedAt: string,
    previous?: RCVTripDocumentLink
  ): Partial<RCVTripDocumentLink> {
    if (previous) {
      return {
        principal_timestamp: previous.principal_timestamp,
        boarding_timestamp: previous.boarding_timestamp,
        boarding_raw: previous.boarding_raw,
        plates: previous.plates,
        drivers: previous.drivers,
        transport_type: previous.transport_type,
        reference_source: previous.reference_source,
        route_class: previous.route_class,
        origin_uf: previous.origin_uf,
        destination_uf: previous.destination_uf,
        origin_municipality: previous.origin_municipality,
        destination_municipality: previous.destination_municipality
      };
    }
    const parsed = this.parseTripDocument(averbacao, tripConfig, acceptedAt);
    if (!('status' in parsed)) {
      return {
        principal_timestamp: parsed.principalTimestamp,
        ...(parsed.boardingTimestamp ? { boarding_timestamp: parsed.boardingTimestamp } : {}),
        ...(parsed.boardingRaw ? { boarding_raw: parsed.boardingRaw } : {}),
        ...(parsed.plates.length ? { plates: parsed.plates } : {}),
        ...(parsed.drivers.length ? { drivers: parsed.drivers } : {}),
        ...(parsed.transportType ? { transport_type: parsed.transportType } : {}),
        reference_source: parsed.referenceSource,
        route_class: parsed.routeClass,
        origin_uf: parsed.originUf,
        destination_uf: parsed.destinationUf,
        origin_municipality: parsed.originMunicipality,
        destination_municipality: parsed.destinationMunicipality
      };
    }

    const raw = this.parseRawDocument(averbacao);
    const originUf = normalizeText(raw?.ufOrigem)?.toUpperCase();
    const destinationUf = normalizeText(raw?.ufDestino)?.toUpperCase();
    const originMunicipality = normalizeText(raw?.municipioOrigem);
    const destinationMunicipality = normalizeText(raw?.municipioDestino);
    return {
      origin_uf: originUf,
      destination_uf: destinationUf,
      origin_municipality: originMunicipality,
      destination_municipality: destinationMunicipality,
      route_class:
        originUf && destinationUf
          ? routeClass(originUf, destinationUf, originMunicipality, destinationMunicipality)
          : undefined
    };
  }

  private static ensureMdfeDocumentLink(
    mdfeTrip: RCVTrip,
    averbacao: Averbacao,
    at: string,
    previous?: RCVTripDocumentLink
  ): { link: RCVTripDocumentLink; created: boolean } | undefined {
    const existing = dbStore.rcvTripDocumentLinks.find(
      (link) =>
        link.trip_id === mdfeTrip.id &&
        link.averbacao_id === averbacao.id &&
        link.source === 'MDFE' &&
        link.status === 'VIGENTE'
    );
    if (existing) return { link: existing, created: false };

    const config = this.configById(mdfeTrip.config_version_id);
    if (!config) return undefined;

    this.refreshPublication(mdfeTrip, at);
    const wasClosed = mdfeTrip.status === 'FECHADA';
    if (wasClosed) {
      mdfeTrip.version += 1;
      mdfeTrip.updated_after_close_count += 1;
      mdfeTrip.last_updated_after_close_at = at;
    }

    const acceptedAt = finiteDate(averbacao.timestamp ?? averbacao.created_at)?.iso ?? at;
    const fields = this.fieldsForMdfeLink(averbacao, config, acceptedAt, previous);
    const link: RCVTripDocumentLink = {
      id: uuidv4(),
      trip_id: mdfeTrip.id,
      tenant_id: mdfeTrip.tenant_id,
      policy_id: mdfeTrip.policy_id,
      averbacao_id: averbacao.id,
      document_type: averbacao.tipo_documento,
      document_key: averbacao.chave_documento,
      status: 'VIGENTE',
      source: 'MDFE',
      accepted_at: acceptedAt,
      config_version_id: mdfeTrip.config_version_id,
      linked_at: at,
      ...fields
    };
    dbStore.rcvTripDocumentLinks.push(link);
    mdfeTrip.updated_at = at;
    this.appendEvent({
      trip_id: mdfeTrip.id,
      tenant_id: mdfeTrip.tenant_id,
      policy_id: mdfeTrip.policy_id,
      event_type: wasClosed ? 'DOCUMENT_LINKED_AFTER_CLOSE' : 'DOCUMENT_LINKED',
      trip_version: mdfeTrip.version,
      occurred_at: at,
      averbacao_id: averbacao.id,
      config_version_id: mdfeTrip.config_version_id,
      details: {
        link_id: link.id,
        source: 'MDFE',
        manifest_averbacao_id: mdfeTrip.manifest_averbacao_id,
        manifest_document_key: mdfeTrip.manifest_document_key,
        updated_after_close: wasClosed
      }
    });
    return { link, created: true };
  }

  private static acceptedReferencedAverbacao(
    policyId: string,
    type: 'CTE' | 'NFE',
    key: string
  ): Averbacao | undefined {
    return dbStore.averbacoes.find(
      (item) =>
        item.policy_id === policyId &&
        item.status === 'SUCESSO' &&
        item.tipo_documento === type &&
        item.chave_documento === key
    );
  }

  private static linkDocumentToExistingMdfeReferences(
    averbacao: Averbacao,
    at: string
  ): RCVTripDecision | null {
    const references = dbStore.rcvMdfeReferences.filter(
      (reference) =>
        reference.policy_id === averbacao.policy_id &&
        reference.referenced_document_type === averbacao.tipo_documento &&
        reference.referenced_document_key === averbacao.chave_documento
    );
    if (!references.length) return null;

    const activeReferences = references
      .map((reference) => ({
        reference,
        trip: dbStore.rcvTrips.find(
          (trip) => trip.id === reference.mdfe_trip_id && trip.status !== 'CANCELADA'
        )
      }))
      .filter((item): item is { reference: (typeof references)[number]; trip: RCVTrip } =>
        Boolean(item.trip)
      );
    if (!activeReferences.length) return null;

    const triggerManifest = dbStore.averbacoes.find(
      (item) => item.id === activeReferences[0].reference.mdfe_averbacao_id
    );
    const previous = triggerManifest
      ? this.detachInferredLinksForMdfe(
          new Set([averbacao.id]),
          activeReferences[0].trip,
          triggerManifest,
          at
        ).previousByAverbacao.get(averbacao.id)
      : undefined;

    const links: RCVTripDocumentLink[] = [];
    let created = 0;
    for (const { reference, trip } of activeReferences) {
      const result = this.ensureMdfeDocumentLink(trip, averbacao, at, previous);
      if (!result) continue;
      links.push(result.link);
      if (result.created) created += 1;
      if (!reference.linked_averbacao_id) {
        reference.linked_averbacao_id = averbacao.id;
        reference.linked_at = at;
      }
      if (result.created) {
        this.appendEvent({
          trip_id: trip.id,
          tenant_id: trip.tenant_id,
          policy_id: trip.policy_id,
          event_type: 'MDFE_RECONCILIATION',
          trip_version: trip.version,
          occurred_at: at,
          averbacao_id: averbacao.id,
          config_version_id: trip.config_version_id,
          details: {
            mode: 'DOCUMENT_ARRIVED_AFTER_MDFE',
            referenced_document_key: averbacao.chave_documento,
            referenced_document_type: averbacao.tipo_documento
          }
        });
      }
    }

    if (created > 0) {
      dbStore.persist();
      return {
        status: 'LINKED',
        reason: 'MDFE_REFERENCES_LINKED',
        trip: activeReferences[0]?.trip,
        link: links[0],
        trips: activeReferences.map((item) => item.trip),
        links
      };
    }

    const existing = links[0];
    return existing
      ? {
          status: 'UNCHANGED',
          reason: 'ALREADY_LINKED',
          trip: activeReferences[0]?.trip,
          link: existing,
          trips: activeReferences.map((item) => item.trip),
          links
        }
      : null;
  }

  private static reconcileMdfe(
    averbacao: Averbacao,
    config: RCVPolicyConfigVersion,
    acceptedAt: string
  ): RCVTripDecision {
    const parsed = this.parseRawDocument(averbacao);
    if (!parsed) return { status: 'SKIPPED', reason: 'RAW_DOCUMENT_MISSING' };

    const createdTrip = this.createMdfeTrip(averbacao, parsed, config, acceptedAt);
    if ('status' in createdTrip) return createdTrip;
    const { trip } = createdTrip;
    const referencesResult = this.ensureMdfeReferences(trip, averbacao, parsed, acceptedAt);
    const references = dbStore.rcvMdfeReferences.filter(
      (reference) => reference.mdfe_averbacao_id === averbacao.id
    );
    const resolved = references
      .map((reference) => ({
        reference,
        averbacao: this.acceptedReferencedAverbacao(
          reference.policy_id,
          reference.referenced_document_type,
          reference.referenced_document_key
        )
      }))
      .filter((item): item is { reference: (typeof references)[number]; averbacao: Averbacao } =>
        Boolean(item.averbacao)
      );

    const ids = new Set(resolved.map((item) => item.averbacao.id));
    const detached = this.detachInferredLinksForMdfe(ids, trip, averbacao, acceptedAt);
    const links: RCVTripDocumentLink[] = [];
    let createdLinks = 0;
    for (const item of resolved) {
      const result = this.ensureMdfeDocumentLink(
        trip,
        item.averbacao,
        acceptedAt,
        detached.previousByAverbacao.get(item.averbacao.id)
      );
      if (!result) continue;
      links.push(result.link);
      if (result.created) createdLinks += 1;
      if (!item.reference.linked_averbacao_id) {
        item.reference.linked_averbacao_id = item.averbacao.id;
        item.reference.linked_at = acceptedAt;
      }
    }

    const changed =
      createdTrip.created ||
      referencesResult.created > 0 ||
      detached.detached > 0 ||
      createdLinks > 0;
    if (changed) {
      this.appendEvent({
        trip_id: trip.id,
        tenant_id: trip.tenant_id,
        policy_id: trip.policy_id,
        event_type: 'MDFE_RECONCILIATION',
        trip_version: trip.version,
        occurred_at: acceptedAt,
        averbacao_id: averbacao.id,
        config_version_id: trip.config_version_id,
        details: {
          mode: 'MDFE_ACCEPTED',
          references_created: referencesResult.created,
          references_total: references.length,
          resolved_documents: resolved.length,
          inferred_links_substituted: detached.detached,
          mdfe_links_created: createdLinks
        }
      });
      dbStore.persist();
    }

    return {
      status: createdTrip.created ? 'CREATED' : createdLinks > 0 ? 'LINKED' : 'UNCHANGED',
      reason: 'MDFE_RECONCILED',
      trip,
      link: links[0],
      trips: [trip],
      links
    };
  }

  static confirmAcceptedAverbacao(
    averbacaoId: string,
    acceptedAtOverride?: string
  ): RCVTripDecision {
    const averbacao = dbStore.averbacoes.find((item) => item.id === averbacaoId);
    if (!averbacao) return { status: 'SKIPPED', reason: 'AVERBACAO_NOT_CONFIRMED' };
    if (averbacao.status !== 'SUCESSO') {
      return { status: 'SKIPPED', reason: 'AVERBACAO_NOT_CONFIRMED' };
    }

    const policy = dbStore.policies.find((item) => item.id === averbacao.policy_id);
    if (!policy || policy.ramo !== 'RCV') {
      return { status: 'SKIPPED', reason: 'NOT_RCV_POLICY' };
    }

    const config = averbacao.rcv_config_version_id ? this.configById(averbacao.rcv_config_version_id) : this.currentConfig(policy.id);
    if (!config) return { status: 'SKIPPED', reason: 'CONFIG_MISSING' };

    const label = documentLabel(averbacao.tipo_documento);
    if (!label) return { status: 'SKIPPED', reason: 'DOCUMENT_TYPE_UNSUPPORTED' };
    if (!config.documentos_aceitos.includes(label)) {
      return { status: 'SKIPPED', reason: 'DOCUMENT_NOT_CONFIGURED' };
    }
    const acceptedAt = acceptedAtOverride ?? averbacao.rcv_accepted_at ?? averbacao.timestamp ?? averbacao.created_at;

    if (averbacao.tipo_documento === 'MDFE') {
      const result = this.reconcileMdfe(averbacao, config, acceptedAt);
      for(const event of dbStore.fiscalEvents.filter(e=>e.tenant_id===averbacao.tenant_id && e.tipo_evento==='110112' &&
        e.status==='IGNORADO' && e.chave_documento===averbacao.chave_documento)) {
        const raw=dbStore.rawXmlStore.find(r=>r.id===event.raw_xml_id && r.tenant_id===averbacao.tenant_id);
        if(!raw) continue;
        try {
          const parsed=XMLParserService.parseEventoCancelamento(raw.content_xml);
          const at=parsed.eventRegistrationAt && parseCanonicalBoarding(parsed.eventRegistrationAt)?.instant_utc;
          if(parsed.mdfeEvent && ['134','135'].includes(parsed.eventStatus??'') && parsed.eventRegistrationProtocol && at &&
            parsed.eventReturnKey===averbacao.chave_documento && parsed.eventReturnType==='110112' && parsed.eventEnvironment===averbacao.tp_amb_sefaz) {
            const ids=this.applyMdfeFiscalClosure(averbacao.tenant_id,averbacao.chave_documento,parsed.eventRegistrationProtocol,at,parsed.eventEnvironment);
            if(ids.length) {event.averbacao_ids=ids;event.status='PROCESSADO';dbStore.persist();}
          }
        } catch { /* invalid event never changes fiscal state */ }
      }
      return result;
    }
    // RF-RCV-051: referências MDF-e persistem para sempre. Se o manifesto chegou antes,
    // o documento aceito entra diretamente em todas as viagens que o referenciam e não
    // cria uma viagem inferida intermediária.
    const mdfeReferenced = this.linkDocumentToExistingMdfeReferences(averbacao, acceptedAt);
    if (mdfeReferenced) return mdfeReferenced;

    const existing = dbStore.rcvTripDocumentLinks.find(
      (item) =>
        item.averbacao_id === averbacao.id &&
        item.status === 'VIGENTE' &&
        item.source === 'INFERRED'
    );
    if (existing) {
      return {
        status: 'UNCHANGED',
        reason: 'ALREADY_LINKED',
        link: existing,
        trip: dbStore.rcvTrips.find((item) => item.id === existing.trip_id)
      };
    }

    // A configuração atual governa a aceitação da nova averbação e a criação de uma nova
    // viagem. Cada viagem já existente, porém, é avaliada com o snapshot que a criou
    // (RF-RCV-044/RF-RCV-053), inclusive para documentos que chegam depois.
    const currentDocument = this.parseTripDocument(averbacao, config, acceptedAt);
    if ('status' in currentDocument) return currentDocument;

    const candidates = dbStore.rcvTrips.filter(
      (trip) =>
        trip.policy_id === policy.id &&
        trip.source === 'INFERRED' &&
        trip.status !== 'SUBSTITUIDA' &&
        trip.status !== 'CANCELADA'
    );

    for (const trip of candidates) {
      this.refreshPublication(trip, currentDocument.acceptedAt);
    }

    const evaluations: CandidateEvaluation[] = [];
    for (const trip of candidates) {
      const tripConfig = this.configById(trip.config_version_id);
      if (!tripConfig) continue;
      const documentForTrip = this.parseTripDocument(averbacao, tripConfig, acceptedAt);
      if ('status' in documentForTrip) continue;
      evaluations.push(this.evaluateCandidate(trip, documentForTrip, tripConfig));
    }
    const chosen = this.chooseCandidate(evaluations);

    if (!chosen) {
      const created = this.createTrip(averbacao, currentDocument, config, currentDocument.acceptedAt);
      dbStore.persist();
      return { status: 'CREATED', reason: 'CREATED', ...created };
    }

    const trip = chosen.trip;
    const appliedConfig = chosen.config;
    const appliedDocument = chosen.document;
    const wasClosed = trip.status === 'FECHADA';
    if (wasClosed) {
      trip.version += 1;
      trip.updated_after_close_count += 1;
      trip.last_updated_after_close_at = appliedDocument.acceptedAt;
    }
    trip.updated_at = appliedDocument.acceptedAt;

    const link = this.createLink(
      trip,
      averbacao,
      appliedDocument,
      appliedConfig,
      appliedDocument.acceptedAt
    );
    const referenceChange = this.recomputeInferredReference(trip);
    this.appendEvent({
      trip_id: trip.id,
      tenant_id: trip.tenant_id,
      policy_id: trip.policy_id,
      event_type: wasClosed ? 'DOCUMENT_LINKED_AFTER_CLOSE' : 'DOCUMENT_LINKED',
      trip_version: trip.version,
      occurred_at: appliedDocument.acceptedAt,
      averbacao_id: averbacao.id,
      config_version_id: appliedConfig.id,
      details: {
        link_id: link.id,
        principal_amplitude_seconds: chosen.principalAmplitudeSeconds,
        principal_window_seconds: chosen.principalWindowSeconds,
        averbacao_amplitude_seconds: chosen.averbacaoAmplitudeSeconds,
        averbacao_window_seconds: chosen.averbacaoWindowSeconds,
        principal_distance_ms: chosen.principalDistanceMs,
        averbacao_distance_ms:
          appliedConfig.modo === 'automatico' && appliedConfig.adicional
            ? chosen.averbacaoDistanceMs
            : undefined,
        plate_intersection:
          appliedConfig.modo === 'embarque' && appliedConfig.exigir_placa
            ? chosen.plateIntersection
            : undefined,
        driver_intersection:
          appliedConfig.modo === 'embarque' && appliedConfig.exigir_motorista
            ? chosen.driverIntersection
            : undefined,
        transport_type: appliedDocument.transportType,
        route_classes: chosen.routeClasses,
        reference_source: appliedDocument.referenceSource,
        applied_trip_config_version: appliedConfig.version,
        reference_at_before: referenceChange.previous,
        reference_at_after: referenceChange.current,
        billing_competence: trip.billing_competence,
        competence_changed: referenceChange.competenceChanged,
        updated_after_close: wasClosed
      }
    });

    dbStore.persist();
    return { status: 'LINKED', reason: 'LINKED', trip, link };
  }

  /**
   * Aplica o reflexo de um cancelamento fiscal já validado no domínio RC-V.
   * Não persiste sozinho: CancelamentoService grava averbação + viagem de forma conjunta.
   */
  static applyCancellation(
    averbacaoId: string,
    cancelledAt = new Date().toISOString()
  ): {
    affected_trips: number;
    unlinked_documents: number;
    cancelled_trips: number;
  } {
    const averbacao = dbStore.averbacoes.find((item) => item.id === averbacaoId);
    if (!averbacao) {
      return { affected_trips: 0, unlinked_documents: 0, cancelled_trips: 0 };
    }
    const policy = dbStore.policies.find((item) => item.id === averbacao.policy_id);
    if (!policy || policy.ramo !== 'RCV') {
      return { affected_trips: 0, unlinked_documents: 0, cancelled_trips: 0 };
    }

    let affectedTrips = 0;
    let unlinkedDocuments = 0;
    let cancelledTrips = 0;

    if (averbacao.tipo_documento === 'MDFE') {
      const trips = dbStore.rcvTrips.filter(
        (trip) =>
          trip.policy_id === averbacao.policy_id &&
          trip.source === 'MDFE' &&
          trip.manifest_averbacao_id === averbacao.id &&
          trip.status !== 'CANCELADA'
      );

      for (const trip of trips) {
        affectedTrips += 1;
        const wasClosed = trip.status === 'FECHADA';
        if (wasClosed) {
          trip.version += 1;
          trip.updated_after_close_count += 1;
          trip.last_updated_after_close_at = cancelledAt;
        }

        const links = this.activeLinks(trip.id);
        for (const link of links) {
          link.status = 'DESVINCULADO';
          link.unlinked_at = cancelledAt;
          link.unlink_reason = `MDFE_CANCELLED:${averbacao.chave_documento}`;
          unlinkedDocuments += 1;
          this.appendEvent({
            trip_id: trip.id,
            tenant_id: trip.tenant_id,
            policy_id: trip.policy_id,
            event_type: 'DOCUMENT_UNLINKED',
            trip_version: trip.version,
            occurred_at: cancelledAt,
            averbacao_id: link.averbacao_id,
            config_version_id: trip.config_version_id,
            details: {
              link_id: link.id,
              previous_status: 'VIGENTE',
              new_status: 'DESVINCULADO',
              cause: 'MDFE_CANCELLED',
              mdfe_averbacao_id: averbacao.id,
              mdfe_document_key: averbacao.chave_documento,
              history_resurrected: false
            }
          });
        }

        trip.status = 'CANCELADA';
        trip.updated_at = cancelledAt;
        cancelledTrips += 1;
        this.appendEvent({
          trip_id: trip.id,
          tenant_id: trip.tenant_id,
          policy_id: trip.policy_id,
          event_type: 'TRIP_CANCELLED',
          trip_version: trip.version,
          occurred_at: cancelledAt,
          averbacao_id: averbacao.id,
          config_version_id: trip.config_version_id,
          details: {
            cause: 'MDFE_CANCELLED',
            manifest_document_key: averbacao.chave_documento,
            unlinked_documents: links.length,
            inferred_links_restored: 0
          }
        });
      }

      return {
        affected_trips: affectedTrips,
        unlinked_documents: unlinkedDocuments,
        cancelled_trips: cancelledTrips
      };
    }

    const activeLinks = dbStore.rcvTripDocumentLinks.filter(
      (link) => link.averbacao_id === averbacao.id && link.status === 'VIGENTE'
    );
    const grouped = new Map<string, RCVTripDocumentLink[]>();
    for (const link of activeLinks) {
      const group = grouped.get(link.trip_id) ?? [];
      group.push(link);
      grouped.set(link.trip_id, group);
    }

    for (const [tripId, links] of grouped) {
      const trip = dbStore.rcvTrips.find((item) => item.id === tripId);
      if (!trip || trip.status === 'CANCELADA') continue;
      affectedTrips += 1;
      const wasClosed = trip.status === 'FECHADA';
      if (wasClosed) {
        trip.version += 1;
        trip.updated_after_close_count += 1;
        trip.last_updated_after_close_at = cancelledAt;
      }

      for (const link of links) {
        link.status = 'DESVINCULADO';
        link.unlinked_at = cancelledAt;
        link.unlink_reason = `DOCUMENT_CANCELLED:${averbacao.chave_documento}`;
        unlinkedDocuments += 1;
        this.appendEvent({
          trip_id: trip.id,
          tenant_id: trip.tenant_id,
          policy_id: trip.policy_id,
          event_type: 'DOCUMENT_UNLINKED',
          trip_version: trip.version,
          occurred_at: cancelledAt,
          averbacao_id: averbacao.id,
          config_version_id: trip.config_version_id,
          details: {
            link_id: link.id,
            previous_status: 'VIGENTE',
            new_status: 'DESVINCULADO',
            cause: 'DOCUMENT_CANCELLED',
            document_key: averbacao.chave_documento,
            trip_source: trip.source
          }
        });
      }

      if (trip.source === 'INFERRED') {
        const referenceChange = this.recomputeInferredReference(trip);
        const remaining = this.activeLinks(trip.id).filter((link) => link.source === 'INFERRED');
        if (remaining.length === 0) {
          trip.status = 'CANCELADA';
          cancelledTrips += 1;
          this.appendEvent({
            trip_id: trip.id,
            tenant_id: trip.tenant_id,
            policy_id: trip.policy_id,
            event_type: 'TRIP_CANCELLED',
            trip_version: trip.version,
            occurred_at: cancelledAt,
            averbacao_id: averbacao.id,
            config_version_id: trip.config_version_id,
            details: {
              cause: 'LAST_DOCUMENT_CANCELLED',
              reference_at_before: referenceChange.previous,
              reference_at_after: referenceChange.current
            }
          });
        }
      }

      trip.updated_at = cancelledAt;
    }

    return {
      affected_trips: affectedTrips,
      unlinked_documents: unlinkedDocuments,
      cancelled_trips: cancelledTrips
    };
  }

  static recoverAcceptedTrips(limit=20): number {
    const pending=dbStore.averbacoes.filter(a=>a.status==='SUCESSO' && a.rcv_config_version_id &&
      (a.ambiente!=='producao'||a.tp_amb_sefaz===2||Boolean(a.protocolo_seguradora&&a.rcv_accepted_at)) &&
      !dbStore.rcvTripDocumentLinks.some(l=>l.averbacao_id===a.id) &&
      !dbStore.rcvTrips.some(t=>t.manifest_averbacao_id===a.id)).slice(0,limit);
    let recovered=0;
    for(const a of pending) {
      try {const result=this.confirmAcceptedAverbacao(a.id); if(result.status==='CREATED'||result.status==='LINKED') recovered++;}
      catch { /* keep eligible for next worker cycle */ }
    }
    return recovered;
  }

  static applyMdfeFiscalClosure(tenantId: string, documentKey: string, protocol: string, registeredAt: string, tpAmb?: number): string[] {
    const manifestIds = dbStore.averbacoes.filter(a => a.tenant_id === tenantId &&
      a.tipo_documento === 'MDFE' && a.status === 'SUCESSO' &&
      a.chave_documento.toUpperCase() === documentKey.toUpperCase() &&
      (tpAmb === undefined || a.tp_amb_sefaz === tpAmb)).map(a=>a.id);
    const targets = dbStore.rcvTrips.filter(t=>t.tenant_id === tenantId && t.source === 'MDFE' &&
      manifestIds.includes(t.manifest_averbacao_id ?? '') && t.status !== 'CANCELADA');
    for (const trip of targets) {
      if (trip.manifest_fiscal_status === 'ENCERRADO') continue;
      trip.manifest_fiscal_status = 'ENCERRADO';
      trip.manifest_fiscal_closed_at = registeredAt;
      trip.manifest_fiscal_closure_protocol = protocol;
      trip.updated_at = new Date().toISOString();
      this.appendEvent({ trip_id: trip.id, tenant_id: trip.tenant_id, policy_id: trip.policy_id,
        event_type: 'MDFE_FISCALLY_CLOSED', trip_version: trip.version, occurred_at: registeredAt,
        config_version_id: trip.config_version_id, averbacao_id: trip.manifest_averbacao_id,
        details: { protocol, document_key: documentKey, operational_status_preserved: true } });
    }
    if (targets.length) dbStore.persist();
    return targets.map(t=>t.manifest_averbacao_id!);
  }

  static refreshPublicationForPolicy(policyId: string, at: string): RCVTrip[] {
    const trips = dbStore.rcvTrips.filter(
      (trip) => trip.policy_id === policyId && trip.status === 'ABERTA'
    );
    let changed = false;
    for (const trip of trips) {
      const before = trip.status;
      this.refreshPublication(trip, at);
      if (trip.status !== before) changed = true;
    }
    if (changed) dbStore.persist();
    return trips;
  }

  static refreshAllPublication(at = new Date().toISOString()): {
    checked: number;
    closed: number;
  } {
    const instant = finiteDate(at);
    if (!instant) throw new Error('Instante inválido para atualização de publicação RC-V.');

    const openTrips = dbStore.rcvTrips.filter((trip) => trip.status === 'ABERTA');
    let closed = 0;
    for (const trip of openTrips) {
      const before = trip.status;
      this.refreshPublication(trip, instant.iso);
      if (before === 'ABERTA' && trip.status === 'FECHADA') closed += 1;
    }
    if (closed > 0) dbStore.persist();
    return { checked: openTrips.length, closed };
  }
}

