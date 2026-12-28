import { dbStore } from './dbStore';
import { RCVConfigService } from './rcvConfigService';
import { RCVTripService } from './rcvTripService';
import type { Averbacao, Policy, RCVPolicyConfigVersion, RawXMLStore } from '../types';

function businessConfig(options: {
  windowMinutes?: number;
  publicationMinutes?: number;
  porTrajeto?: boolean;
  municipal?: number;
  intraestadual?: number;
  interestadual?: number;
  referencia?: 'emissao' | 'sefaz';
  adicional?: boolean;
  averbacaoMinutes?: number;
  modo?: 'automatico' | 'embarque';
} = {}) {
  const window = options.windowMinutes ?? 40;
  const janela = {
    padrao: { valor: String(window), unidade: 'Minutos' },
    municipal: { valor: String(options.municipal ?? window), unidade: 'Minutos' },
    intraestadual: { valor: String(options.intraestadual ?? window), unidade: 'Minutos' },
    interestadual: { valor: String(options.interestadual ?? window), unidade: 'Minutos' }
  };
  const averbacao = {
    padrao: { valor: String(options.averbacaoMinutes ?? 180), unidade: 'Minutos' },
    municipal: { valor: String(options.averbacaoMinutes ?? 180), unidade: 'Minutos' },
    intraestadual: { valor: String(options.averbacaoMinutes ?? 180), unidade: 'Minutos' },
    interestadual: { valor: String(options.averbacaoMinutes ?? 180), unidade: 'Minutos' }
  };
  const maxActive = Math.max(
    options.porTrajeto
      ? Math.max(options.municipal ?? window, options.intraestadual ?? window, options.interestadual ?? window)
      : window,
    options.adicional ? (options.averbacaoMinutes ?? 180) : 0
  );
  return {
    'rcv:documentos-aceitos': ['MDF-e', 'CT-e', 'NF-e'],
    'rcv:transporte-aceitos': ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
    'rcv:exigir-tag-transporte': false,
    'rcv:replicacao-automatica': true,
    'rcv:exigir-tag': false,
    'rcv:composicao-v2': {
      modo: options.modo ?? 'automatico',
      referencia: options.referencia ?? 'emissao',
      adicional: options.adicional ?? false,
      porTrajeto: options.porTrajeto ?? false,
      placa: false,
      motorista: false,
      principal: janela,
      averbacao,
      embarque: janela,
      publicacao: {
        valor: String(Math.max(options.publicationMinutes ?? 180, maxActive)),
        unidade: 'Minutos'
      },
      prazoMdfe: { regra: 'nunca', dias: '2' },
      prazoOutros: { regra: 'nunca', dias: '2' }
    }
  };
}

function resetState(config: ReturnType<typeof businessConfig>): RCVPolicyConfigVersion {
  dbStore.policies = [{
    id: 'policy-rcv',
    numero_apolice: 'RCV-001',
    ramo: 'RCV',
    tenant_id: 'tenant-1',
    insurer_id: 'insurer-1',
    broker_id: 'broker-1',
    status: 'ATIVA',
    permitir_inativo_vencido: false,
    vigencia_inicio: '2026-01-01',
    vigencia_fim: '2027-12-31',
    aceita_averbacao_como_destinatario: false
  } as Policy];
  dbStore.averbacoes = [];
  dbStore.rawXmlStore = [];
  dbStore.rcvPolicyConfigVersions = [];
  dbStore.rcvTrips = [];
  dbStore.rcvTripDocumentLinks = [];
  dbStore.rcvTripEvents = [];
  dbStore.rcvMdfeReferences = [];
  const captured = RCVConfigService.captureFromBusinessSettings('policy-rcv', config, 'test');
  if (!captured) throw new Error('Config RC-V não capturada.');
  return captured.version;
}

function accepted(params: {
  id: string;
  emission: string;
  acceptedAt: string;
  authorization?: string;
  type?: 'CTE' | 'NFE' | 'MDFE';
  originUf?: string;
  destinationUf?: string;
  originMunicipality?: string;
  destinationMunicipality?: string;
  key?: string;
  referencedCteKeys?: string[];
  referencedNfeKeys?: string[];
}): Averbacao {
  const type = params.type ?? 'CTE';
  const rawId = `raw-${params.id}`;
  const raw: RawXMLStore = {
    id: rawId,
    tenant_id: 'tenant-1',
    content_xml: JSON.stringify({
      tipoDocumento: type,
      chaveDocumento: params.key ?? `KEY-${params.id}`,
      numeroDocumento: params.id,
      valorCarga: 1000,
      dataEmissao: params.emission,
      ...(type === 'MDFE' ? { mdfeBoardingDatetime: params.emission, mdfeTpEmit: '1', mdfeTpTransp: '1' } : {}),
      dataAutorizacaoSefaz: params.authorization,
      ufOrigem: params.originUf ?? 'SP',
      ufDestino: params.destinationUf ?? 'SP',
      municipioOrigem: params.originMunicipality ?? 'Campinas',
      municipioDestino: params.destinationMunicipality ?? 'Campinas',
      referencedCteKeys: params.referencedCteKeys ?? [],
      referencedNfeKeys: params.referencedNfeKeys ?? [],
      tpAmbSefaz: 2
    }),
    hash_sha256: `hash-${params.id}`,
    encrypted_aes256: false,
    created_at: params.acceptedAt
  };
  dbStore.rawXmlStore.push(raw);

  const item = {
    id: params.id,
    numero_averbacao: `AVB-${params.id}`,
    protocolo_interno_averbacao: `PI-${params.id}`,
    tenant_id: 'tenant-1',
    policy_id: 'policy-rcv',
    status: 'SUCESSO',
    codigo_resposta: 'SUC-2000',
    mensagem_resposta: 'ok',
    valor_carga: 1000,
    valor_considerado_averbacao: 1000,
    regras_internas_aplicadas: [],
    tp_amb_sefaz: 2,
    tipo_documento: type,
    chave_documento: params.key ?? `KEY-${params.id}`,
    numero_documento: params.id,
    raw_xml_id: rawId,
    ambiente: 'teste',
    timestamp: params.acceptedAt,
    created_at: params.acceptedAt
  } as Averbacao;
  dbStore.averbacoes.push(item);
  return item;
}

describe('RCVTripService — método A', () => {
  it('usa amplitude min-max e não encadeamento entre documentos', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 40 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:01:00-03:00' });
      const b = accepted({ id: 'B', emission: '2026-11-10T07:30:00-03:00', acceptedAt: '2026-11-10T08:02:00-03:00' });
      const c = accepted({ id: 'C', emission: '2026-11-10T08:15:00-03:00', acceptedAt: '2026-11-10T08:03:00-03:00' });

      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      const second = RCVTripService.confirmAcceptedAverbacao(b.id);
      const third = RCVTripService.confirmAcceptedAverbacao(c.id);

      expect(first.status).toBe('CREATED');
      expect(second.trip?.id).toBe(first.trip?.id);
      expect(third.status).toBe('CREATED');
      expect(third.trip?.id).not.toBe(first.trip?.id);
      expect(dbStore.rcvTrips).toHaveLength(2);
    });
  });

  it('aceita exatamente o limite da janela', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 40 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const b = accepted({ id: 'B', emission: '2026-11-10T08:40:00-03:00', acceptedAt: '2026-11-10T08:01:00-03:00' });

      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      const second = RCVTripService.confirmAcceptedAverbacao(b.id);

      expect(second.status).toBe('LINKED');
      expect(second.trip?.id).toBe(first.trip?.id);
      expect(dbStore.rcvTrips).toHaveLength(1);
    });
  });

  it('separa quando ultrapassa a janela por 1 ms', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 40 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00.000-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const b = accepted({ id: 'B', emission: '2026-11-10T08:40:00.001-03:00', acceptedAt: '2026-11-10T08:01:00-03:00' });

      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      const second = RCVTripService.confirmAcceptedAverbacao(b.id);

      expect(second.status).toBe('CREATED');
      expect(second.trip?.id).not.toBe(first.trip?.id);
    });
  });

  it('exige também a janela adicional de averbação quando configurada', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({
        windowMinutes: 60,
        adicional: true,
        averbacaoMinutes: 30,
        publicationMinutes: 60
      }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const b = accepted({ id: 'B', emission: '2026-11-10T08:10:00-03:00', acceptedAt: '2026-11-10T08:30:00-03:00' });
      const c = accepted({ id: 'C', emission: '2026-11-10T08:20:00-03:00', acceptedAt: '2026-11-10T08:30:00.001-03:00' });

      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      const second = RCVTripService.confirmAcceptedAverbacao(b.id);
      const third = RCVTripService.confirmAcceptedAverbacao(c.id);

      expect(second.trip?.id).toBe(first.trip?.id);
      expect(third.status).toBe('CREATED');
      expect(third.trip?.id).not.toBe(first.trip?.id);
    });
  });

  it('respeita direção da rota e cria outra viagem para UF incompatível', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 120 }));
      const a = accepted({
        id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00',
        originUf: 'SP', destinationUf: 'RJ'
      });
      const b = accepted({
        id: 'B', emission: '2026-11-10T08:10:00-03:00', acceptedAt: '2026-11-10T08:01:00-03:00',
        originUf: 'RJ', destinationUf: 'SP'
      });

      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      const second = RCVTripService.confirmAcceptedAverbacao(b.id);

      expect(second.status).toBe('CREATED');
      expect(second.trip?.id).not.toBe(first.trip?.id);
    });
  });

  it('usa a menor janela quando classificações de trajeto são mistas', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({
        porTrajeto: true,
        municipal: 30,
        intraestadual: 60,
        interestadual: 120,
        publicationMinutes: 120
      }));
      const municipal = accepted({
        id: 'M', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00',
        originMunicipality: 'Campinas', destinationMunicipality: 'Campinas'
      });
      const intra = accepted({
        id: 'I', emission: '2026-11-10T08:40:00-03:00', acceptedAt: '2026-11-10T08:01:00-03:00',
        originMunicipality: 'Campinas', destinationMunicipality: 'Jundiaí'
      });

      const first = RCVTripService.confirmAcceptedAverbacao(municipal.id);
      const second = RCVTripService.confirmAcceptedAverbacao(intra.id);

      expect(second.status).toBe('CREATED');
      expect(second.trip?.id).not.toBe(first.trip?.id);
    });
  });

  it('mantém o snapshot da criação da viagem quando a configuração é apertada depois (RF-RCV-044)', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const v1 = resetState(businessConfig({ windowMinutes: 40, publicationMinutes: 60 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      expect(first.trip?.config_version_id).toBe(v1.id);

      const captured = RCVConfigService.captureFromBusinessSettings(
        'policy-rcv',
        businessConfig({ windowMinutes: 20, publicationMinutes: 60 }),
        'config-change'
      );
      expect(captured?.version.version).toBe(2);

      const b = accepted({ id: 'B', emission: '2026-11-10T08:30:00-03:00', acceptedAt: '2026-11-10T08:05:00-03:00' });
      const second = RCVTripService.confirmAcceptedAverbacao(b.id);

      expect(second.status).toBe('LINKED');
      expect(second.trip?.id).toBe(first.trip?.id);
      expect(second.link?.config_version_id).toBe(v1.id);

      const cDoc = accepted({ id: 'C', emission: '2026-11-10T10:00:00-03:00', acceptedAt: '2026-11-10T08:06:00-03:00' });
      const third = RCVTripService.confirmAcceptedAverbacao(cDoc.id);
      expect(third.status).toBe('CREATED');
      expect(third.trip?.config_version).toBe(2);
      expect(third.trip?.config_version_id).toBe(captured?.version.id);
    });
  });

  it('não amplia viagem antiga quando a configuração nova fica mais permissiva (RF-RCV-044)', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      const v1 = resetState(businessConfig({ windowMinutes: 20, publicationMinutes: 60 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      expect(first.trip?.config_version_id).toBe(v1.id);

      const captured = RCVConfigService.captureFromBusinessSettings(
        'policy-rcv',
        businessConfig({ windowMinutes: 40, publicationMinutes: 60 }),
        'config-change'
      );

      const b = accepted({ id: 'B', emission: '2026-11-10T08:30:00-03:00', acceptedAt: '2026-11-10T08:05:00-03:00' });
      const second = RCVTripService.confirmAcceptedAverbacao(b.id);

      expect(second.status).toBe('CREATED');
      expect(second.trip?.id).not.toBe(first.trip?.id);
      expect(second.trip?.config_version_id).toBe(captured?.version.id);
      expect(dbStore.rcvTrips).toHaveLength(2);
    });
  });

  it('desempata pela menor distância ao documento vigente mais próximo', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 60, publicationMinutes: 180 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const b = accepted({ id: 'B', emission: '2026-11-10T09:30:00-03:00', acceptedAt: '2026-11-10T08:01:00-03:00' });
      const c = accepted({ id: 'C', emission: '2026-11-10T08:50:00-03:00', acceptedAt: '2026-11-10T08:02:00-03:00' });

      const tripA = RCVTripService.confirmAcceptedAverbacao(a.id).trip!;
      const tripB = RCVTripService.confirmAcceptedAverbacao(b.id).trip!;
      expect(tripA.id).not.toBe(tripB.id);

      const decision = RCVTripService.confirmAcceptedAverbacao(c.id);
      expect(decision.status).toBe('LINKED');
      expect(decision.trip?.id).toBe(tripB.id);
    });
  });

  it('usa autorização SEFAZ e registra fallback para emissão quando ela não existe', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ referencia: 'sefaz', windowMinutes: 60 }));
      const a = accepted({
        id: 'A',
        emission: '2026-11-10T08:00:00-03:00',
        authorization: '2026-11-10T08:20:00-03:00',
        acceptedAt: '2026-11-10T08:21:00-03:00'
      });
      const b = accepted({
        id: 'B',
        emission: '2026-11-10T08:30:00-03:00',
        acceptedAt: '2026-11-10T08:31:00-03:00'
      });

      RCVTripService.confirmAcceptedAverbacao(a.id);
      RCVTripService.confirmAcceptedAverbacao(b.id);

      const linkA = dbStore.rcvTripDocumentLinks.find((item) => item.averbacao_id === a.id)!;
      const linkB = dbStore.rcvTripDocumentLinks.find((item) => item.averbacao_id === b.id)!;
      expect(linkA.reference_source).toBe('AUTORIZACAO_SEFAZ');
      expect(linkA.principal_timestamp).toBe('2026-11-10T11:20:00.000Z');
      expect(linkB.reference_source).toBe('EMISSAO_FALLBACK_SEFAZ');
    });
  });

  it('recalcula data de referência e competência pela menor data principal vigente (RF-RCV-058)', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 40 }));
      const december = accepted({
        id: 'DEC',
        emission: '2026-12-01T00:10:00-03:00',
        acceptedAt: '2026-12-01T00:11:00-03:00'
      });
      const november = accepted({
        id: 'NOV',
        emission: '2026-11-30T23:50:00-03:00',
        acceptedAt: '2026-12-01T00:12:00-03:00'
      });

      const trip = RCVTripService.confirmAcceptedAverbacao(december.id).trip!;
      expect(trip.billing_competence).toBe('2026-12');

      RCVTripService.confirmAcceptedAverbacao(november.id);
      expect(trip.reference_at).toBe('2026-12-01T02:50:00.000Z');
      expect(trip.billing_competence).toBe('2026-11');
    });
  });

  it('mantém aberta no limite exato e cria nova versão quando recebe documento após fechamento', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 60, publicationMinutes: 60 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const atLimit = accepted({ id: 'B', emission: '2026-11-10T08:10:00-03:00', acceptedAt: '2026-11-10T09:00:00-03:00' });
      const late = accepted({ id: 'C', emission: '2026-11-10T08:20:00-03:00', acceptedAt: '2026-11-10T09:00:01-03:00' });

      const trip = RCVTripService.confirmAcceptedAverbacao(a.id).trip!;
      RCVTripService.confirmAcceptedAverbacao(atLimit.id);
      expect(trip.status).toBe('ABERTA');
      expect(trip.version).toBe(1);

      RCVTripService.confirmAcceptedAverbacao(late.id);
      expect(trip.status).toBe('FECHADA');
      expect(trip.version).toBe(2);
      expect(trip.updated_after_close_count).toBe(1);
      expect(dbStore.rcvTripEvents.some((event) => event.event_type === 'TRIP_CLOSED')).toBe(true);
      expect(dbStore.rcvTripEvents.some((event) => event.event_type === 'DOCUMENT_LINKED_AFTER_CLOSE')).toBe(true);
    });
  });

  it('fecha pelo worker mesmo sem novo documento, preservando a fronteira exata', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 60, publicationMinutes: 60 }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const trip = RCVTripService.confirmAcceptedAverbacao(a.id).trip!;

      const atLimit = RCVTripService.refreshAllPublication('2026-11-10T09:00:00-03:00');
      expect(atLimit.closed).toBe(0);
      expect(trip.status).toBe('ABERTA');

      const afterLimit = RCVTripService.refreshAllPublication('2026-11-10T09:00:00.001-03:00');
      expect(afterLimit.closed).toBe(1);
      expect(trip.status).toBe('FECHADA');
      expect(trip.version).toBe(1);
      expect(trip.initial_published_at).toBe('2026-11-10T12:00:00.001Z');
    });
  });

  it('é idempotente para a mesma averbação confirmada', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig());
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });

      const first = RCVTripService.confirmAcceptedAverbacao(a.id);
      const eventCount = dbStore.rcvTripEvents.length;
      const second = RCVTripService.confirmAcceptedAverbacao(a.id);

      expect(first.status).toBe('CREATED');
      expect(second.status).toBe('UNCHANGED');
      expect(second.reason).toBe('ALREADY_LINKED');
      expect(dbStore.rcvTrips).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(1);
      expect(dbStore.rcvTripEvents).toHaveLength(eventCount);
    });
  });

  it('Método B sem contexto canônico de embarque não cria viagem nem usa fallback', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ modo: 'embarque' }));
      const a = accepted({ id: 'A', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });

      const decision = RCVTripService.confirmAcceptedAverbacao(a.id);

      expect(decision).toEqual({ status: 'SKIPPED', reason: 'METHOD_B_BOARDING_MISSING' });
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('não compõe sem UF, sem recusar ou alterar a averbação individual', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig());
      const a = accepted({
        id: 'A',
        emission: '2026-11-10T08:00:00-03:00',
        acceptedAt: '2026-11-10T08:00:00-03:00',
        originUf: ''
      });

      const decision = RCVTripService.confirmAcceptedAverbacao(a.id);

      expect(decision.reason).toBe('ROUTE_UF_MISSING');
      expect(a.status).toBe('SUCESSO');
      expect(dbStore.rcvTrips).toHaveLength(0);
    });
  });

  it('MDF-e substitui parcialmente apenas a chave explicitamente referenciada', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 40 }));
      const ct1 = accepted({ id: 'CT1', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const ct2 = accepted({ id: 'CT2', emission: '2026-11-10T08:10:00-03:00', acceptedAt: '2026-11-10T08:01:00-03:00' });
      const inferred = RCVTripService.confirmAcceptedAverbacao(ct1.id).trip!;
      RCVTripService.confirmAcceptedAverbacao(ct2.id);

      const mdfe = accepted({
        id: 'MDFE-P',
        type: 'MDFE',
        emission: '2026-11-10T09:00:00-03:00',
        acceptedAt: '2026-11-10T09:00:00-03:00',
        referencedCteKeys: [ct1.chave_documento]
      });
      const result = RCVTripService.confirmAcceptedAverbacao(mdfe.id);

      expect(result.reason).toBe('MDFE_RECONCILED');
      expect(result.trip?.source).toBe('MDFE');
      expect(inferred.status).not.toBe('SUBSTITUIDA');
      const oldCt1 = dbStore.rcvTripDocumentLinks.find(
        (link) => link.trip_id === inferred.id && link.averbacao_id === ct1.id
      );
      const oldCt2 = dbStore.rcvTripDocumentLinks.find(
        (link) => link.trip_id === inferred.id && link.averbacao_id === ct2.id
      );
      expect(oldCt1?.status).toBe('SUBSTITUIDO');
      expect(oldCt2?.status).toBe('VIGENTE');
      expect(dbStore.rcvTripDocumentLinks.some(
        (link) => link.trip_id === result.trip?.id && link.averbacao_id === ct1.id && link.status === 'VIGENTE'
      )).toBe(true);
      expect(dbStore.rcvTripDocumentLinks.some((link) => link.averbacao_id === mdfe.id)).toBe(false);
    });
  });

  it('MDF-e marca viagem inferida como SUBSTITUIDA quando remove todos os vínculos vigentes', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig());
      const ct = accepted({ id: 'CT', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const inferred = RCVTripService.confirmAcceptedAverbacao(ct.id).trip!;
      const oldLinkId = dbStore.rcvTripDocumentLinks.find((link) => link.averbacao_id === ct.id)!.id;

      const mdfe = accepted({
        id: 'MDFE-T',
        type: 'MDFE',
        emission: '2026-11-10T09:00:00-03:00',
        acceptedAt: '2026-11-10T09:00:00-03:00',
        referencedCteKeys: [ct.chave_documento]
      });
      RCVTripService.confirmAcceptedAverbacao(mdfe.id);

      expect(inferred.status).toBe('SUBSTITUIDA');
      expect(dbStore.rcvTripDocumentLinks.find((link) => link.id === oldLinkId)?.status).toBe('SUBSTITUIDO');
      expect(dbStore.rcvTripEvents.some(
        (event) => event.trip_id === inferred.id && event.event_type === 'TRIP_SUBSTITUTED'
      )).toBe(true);
    });
  });

  it('MDF-e consolida documentos vindos de viagens inferidas diferentes', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig({ windowMinutes: 20 }));
      const ct1 = accepted({ id: 'CT1', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      const ct2 = accepted({ id: 'CT2', emission: '2026-11-10T09:00:00-03:00', acceptedAt: '2026-11-10T08:01:00-03:00' });
      const trip1 = RCVTripService.confirmAcceptedAverbacao(ct1.id).trip!;
      const trip2 = RCVTripService.confirmAcceptedAverbacao(ct2.id).trip!;
      expect(trip1.id).not.toBe(trip2.id);

      const mdfe = accepted({
        id: 'MDFE-C',
        type: 'MDFE',
        emission: '2026-11-10T10:00:00-03:00',
        acceptedAt: '2026-11-10T10:00:00-03:00',
        referencedCteKeys: [ct1.chave_documento, ct2.chave_documento]
      });
      const result = RCVTripService.confirmAcceptedAverbacao(mdfe.id);

      expect(trip1.status).toBe('SUBSTITUIDA');
      expect(trip2.status).toBe('SUBSTITUIDA');
      expect(result.trip?.source).toBe('MDFE');
      expect(dbStore.rcvTripDocumentLinks.filter(
        (link) => link.trip_id === result.trip?.id && link.status === 'VIGENTE'
      )).toHaveLength(2);
    });
  });

  it('preserva referência quando MDF-e chega antes e liga o CT-e futuro sem viagem inferida intermediária', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig());
      const futureKey = 'CTE-FUTURO-001';
      const mdfe = accepted({
        id: 'MDFE-FIRST',
        type: 'MDFE',
        emission: '2026-11-10T08:00:00-03:00',
        acceptedAt: '2026-11-10T08:00:00-03:00',
        referencedCteKeys: [futureKey]
      });
      const manifest = RCVTripService.confirmAcceptedAverbacao(mdfe.id);
      expect(manifest.trip?.source).toBe('MDFE');
      expect(dbStore.rcvMdfeReferences).toHaveLength(1);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(0);

      const ct = accepted({
        id: 'CT-FUTURE',
        key: futureKey,
        emission: '2026-11-10T08:20:00-03:00',
        acceptedAt: '2026-11-10T08:21:00-03:00'
      });
      const linked = RCVTripService.confirmAcceptedAverbacao(ct.id);

      expect(linked.reason).toBe('MDFE_REFERENCES_LINKED');
      expect(linked.trip?.id).toBe(manifest.trip?.id);
      expect(dbStore.rcvTrips.filter((trip) => trip.source === 'INFERRED')).toHaveLength(0);
      expect(dbStore.rcvMdfeReferences[0].linked_averbacao_id).toBe(ct.id);
    });
  });

  it('permite que dois MDF-es referenciem o mesmo CT-e sem duplicar a averbação individual', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig());
      const sharedKey = 'CTE-COMPARTILHADO';
      const m1 = accepted({
        id: 'M1', type: 'MDFE', emission: '2026-11-10T08:00:00-03:00',
        acceptedAt: '2026-11-10T08:00:00-03:00', referencedCteKeys: [sharedKey]
      });
      const m2 = accepted({
        id: 'M2', type: 'MDFE', emission: '2026-11-10T08:05:00-03:00',
        acceptedAt: '2026-11-10T08:05:00-03:00', referencedCteKeys: [sharedKey]
      });
      RCVTripService.confirmAcceptedAverbacao(m1.id);
      RCVTripService.confirmAcceptedAverbacao(m2.id);

      const ct = accepted({
        id: 'CT-SHARED', key: sharedKey,
        emission: '2026-11-10T08:10:00-03:00', acceptedAt: '2026-11-10T08:11:00-03:00'
      });
      const result = RCVTripService.confirmAcceptedAverbacao(ct.id);

      expect(result.links).toHaveLength(2);
      expect(new Set(result.links?.map((link) => link.trip_id)).size).toBe(2);
      expect(dbStore.rcvTripDocumentLinks.filter(
        (link) => link.averbacao_id === ct.id && link.source === 'MDFE' && link.status === 'VIGENTE'
      )).toHaveLength(2);
      expect(dbStore.averbacoes.filter((item) => item.id === ct.id)).toHaveLength(1);
    });
  });

  it('não usa referência de MDF-e cancelado para documento que chega depois', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig());
      const futureKey = 'CTE-DEPOIS-CANCELAMENTO';
      const mdfe = accepted({
        id: 'M-CANCELLED-FIRST',
        type: 'MDFE',
        emission: '2026-11-10T08:00:00-03:00',
        acceptedAt: '2026-11-10T08:00:00-03:00',
        referencedCteKeys: [futureKey]
      });
      const manifest = RCVTripService.confirmAcceptedAverbacao(mdfe.id);
      expect(manifest.trip?.source).toBe('MDFE');

      mdfe.status = 'CANCELADO';
      RCVTripService.applyCancellation(mdfe.id, '2026-11-10T08:05:00-03:00');
      expect(manifest.trip?.status).toBe('CANCELADA');

      const ct = accepted({
        id: 'CT-AFTER-CANCEL',
        key: futureKey,
        emission: '2026-11-10T08:20:00-03:00',
        acceptedAt: '2026-11-10T08:21:00-03:00'
      });
      const result = RCVTripService.confirmAcceptedAverbacao(ct.id);

      expect(result.status).toBe('CREATED');
      expect(result.trip?.source).toBe('INFERRED');
      expect(result.trip?.id).not.toBe(manifest.trip?.id);
      expect(dbStore.rcvTripDocumentLinks.some(
        (link) => link.trip_id === manifest.trip?.id && link.averbacao_id === ct.id && link.status === 'VIGENTE'
      )).toBe(false);
    });
  });

  it('reprocessar o mesmo MDF-e é idempotente para referências, vínculos e eventos', async () => {
    await dbStore.runTestLabEphemeral(async () => {
      resetState(businessConfig());
      const ct = accepted({ id: 'CT-I', emission: '2026-11-10T08:00:00-03:00', acceptedAt: '2026-11-10T08:00:00-03:00' });
      RCVTripService.confirmAcceptedAverbacao(ct.id);
      const mdfe = accepted({
        id: 'M-I', type: 'MDFE', emission: '2026-11-10T09:00:00-03:00',
        acceptedAt: '2026-11-10T09:00:00-03:00', referencedCteKeys: [ct.chave_documento]
      });

      RCVTripService.confirmAcceptedAverbacao(mdfe.id);
      const counts = {
        refs: dbStore.rcvMdfeReferences.length,
        links: dbStore.rcvTripDocumentLinks.length,
        events: dbStore.rcvTripEvents.length,
        trips: dbStore.rcvTrips.length
      };
      RCVTripService.confirmAcceptedAverbacao(mdfe.id);

      expect(dbStore.rcvMdfeReferences).toHaveLength(counts.refs);
      expect(dbStore.rcvTripDocumentLinks).toHaveLength(counts.links);
      expect(dbStore.rcvTripEvents).toHaveLength(counts.events);
      expect(dbStore.rcvTrips).toHaveLength(counts.trips);
    });
  });
});

