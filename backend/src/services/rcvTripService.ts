import { v4 as uuidv4 } from 'uuid';
import { dbStore } from './dbStore';
import { XMLParserService, ParsedDocumentData } from './xmlParser';
import {
  Averbacao,
  RCVJanelaNormalizada,
  RCVPolicyConfigVersion,
  RCVReferenceSource,
  RCVRouteClass,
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
  routeClasses: RCVRouteClass[];
}

interface ParsedTripDocument {
  parsed: ParsedDocumentData;
  acceptedAt: string;
  acceptedAtMs: number;
  principalTimestamp: string;
  principalMs: number;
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
    const principalValues = finiteTimestampValues(
      this.activeLinks(trip.id)
        .filter((item) => item.source === 'INFERRED')
        .map((item) => item.principal_timestamp)
    );
    if (!principalValues.length) {
      trip.reference_at = undefined;
      trip.billing_competence = undefined;
      trip.reference_source = undefined;
      return { previous, current: undefined, competenceChanged: previousCompetence !== undefined };
    }
    const current = new Date(Math.min(...principalValues)).toISOString();
    const competence = billingCompetenceSaoPaulo(current);
    trip.reference_at = current;
    trip.billing_competence = competence;
    trip.reference_source = 'INFERRED_MIN_PRINCIPAL';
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

    const emission = finiteDate(parsed.dataEmissao);
    const authorization = finiteDate(parsed.dataAutorizacaoSefaz);
    let principal: { iso: string; ms: number } | undefined;
    let referenceSource: RCVReferenceSource;

    if (config.referencia === 'sefaz') {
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
    if (!originUf || !destinationUf) {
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
      config.janela_principal_segundos,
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

    if (eligible && config.adicional) {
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
      if (a.config.adicional && b.config.adicional) {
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
      reference_source: 'INFERRED_MIN_PRINCIPAL',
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
        decision: 'new_trip'
      }
    });
    return { trip, link };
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

    const existing = dbStore.rcvTripDocumentLinks.find(
      (item) => item.averbacao_id === averbacao.id && item.status === 'VIGENTE'
    );
    if (existing) {
      return {
        status: 'UNCHANGED',
        reason: 'ALREADY_LINKED',
        link: existing,
        trip: dbStore.rcvTrips.find((item) => item.id === existing.trip_id)
      };
    }

    const config = this.currentConfig(policy.id);
    if (!config) return { status: 'SKIPPED', reason: 'CONFIG_MISSING' };

    const label = documentLabel(averbacao.tipo_documento);
    if (!label) return { status: 'SKIPPED', reason: 'DOCUMENT_TYPE_UNSUPPORTED' };
    if (!config.documentos_aceitos.includes(label)) {
      return { status: 'SKIPPED', reason: 'DOCUMENT_NOT_CONFIGURED' };
    }
    if (averbacao.tipo_documento === 'MDFE') {
      return { status: 'SKIPPED', reason: 'MDFE_DEFERRED' };
    }
    if (config.modo !== 'automatico') {
      // C-30: não inventar layout de data/hora de embarque, placa, motorista e transporte.
      return { status: 'SKIPPED', reason: 'METHOD_B_BLOCKED_C30' };
    }

    const acceptedAt = acceptedAtOverride ?? averbacao.timestamp ?? averbacao.created_at;

    // A configuração atual governa a aceitação da nova averbação e a criação de uma nova
    // viagem. Cada viagem já existente, porém, é avaliada com o snapshot que a criou
    // (RF-RCV-044/RF-RCV-053), inclusive para documentos que chegam depois.
    const currentDocument = this.parseTripDocument(averbacao, config, acceptedAt);
    if ('status' in currentDocument) return currentDocument;

    const candidates = dbStore.rcvTrips.filter(
      (trip) =>
        trip.policy_id === policy.id &&
        trip.source === 'INFERRED' &&
        trip.status !== 'SUBSTITUIDA'
    );

    for (const trip of candidates) {
      this.refreshPublication(trip, currentDocument.acceptedAt);
    }

    const evaluations: CandidateEvaluation[] = [];
    for (const trip of candidates) {
      const tripConfig = this.configById(trip.config_version_id);
      if (!tripConfig || tripConfig.modo !== 'automatico') continue;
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
        averbacao_distance_ms: appliedConfig.adicional ? chosen.averbacaoDistanceMs : undefined,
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
