import { v4 as uuidv4 } from 'uuid';
import { dbStore } from './dbStore';
import { AverbacaoService, type AverbacaoResponseDTO } from './averbacao';
import { XMLParserService } from './xmlParser';
import { InsurerDispatchService } from './insurerDispatchService';
import { validatePolicyDocumentDate } from './policyValidity';
import { normalizeAlphanumeric } from '../utils/cnpj';
import type {
  Averbacao,
  Policy,
  RCVPolicyConfigVersion,
  RCVTipoDocumentoAceito,
  TipoDocumento
} from '../types';

export type RCVReplicationStatus =
  | 'CREATED'
  | 'REUSED_EXISTING'
  | 'SKIPPED_SOURCE_NOT_ACCEPTED'
  | 'SKIPPED_SOURCE_BRANCH'
  | 'SKIPPED_NO_TARGET_POLICY'
  | 'SKIPPED_AMBIGUOUS_TARGET'
  | 'SKIPPED_NO_CONFIG'
  | 'SKIPPED_REPLICATION_DISABLED'
  | 'SKIPPED_DOCUMENT_TYPE_NOT_ACCEPTED';

export interface RCVReplicationResult {
  status: RCVReplicationStatus;
  source_averbacao_id: string;
  target_policy_id?: string;
  target_averbacao_id?: string;
  target_response?: AverbacaoResponseDTO;
  config_version_id?: string;
  config_version?: number;
  reused_existing?: boolean;
}

function latestConfig(policyId: string): RCVPolicyConfigVersion | undefined {
  return dbStore.rcvPolicyConfigVersions
    .filter((item) => item.policy_id === policyId)
    .sort((a, b) => b.version - a.version)[0];
}

function sameFiscalDocument(a: Averbacao, b: Averbacao): boolean {
  return (
    normalizeAlphanumeric(a.chave_documento) === normalizeAlphanumeric(b.chave_documento)
  );
}

function chooseTargetPolicy(source: Averbacao): {
  policy?: Policy;
  ambiguous?: boolean;
} {
  const candidates = dbStore.policies.filter(
    (policy) => policy.tenant_id === source.tenant_id && policy.ramo === 'RCV'
  );
  if (candidates.length === 0) return {};
  if (candidates.length === 1) return { policy: candidates[0] };

  const raw = dbStore.rawXmlStore.find((item) => item.id === source.raw_xml_id);
  let documentDate: string | undefined;
  if (raw) {
    try {
      const parsed = XMLParserService.parse(raw.content_xml);
      documentDate = parsed.dataEmissao || parsed.tagsMap['dhEmi'];
    } catch {
      documentDate = undefined;
    }
  }

  if (!documentDate) return { ambiguous: true };

  const valid = candidates.filter((policy) => validatePolicyDocumentDate(policy, documentDate).valid);
  if (valid.length === 1) return { policy: valid[0] };
  if (valid.length > 1) return { ambiguous: true };

  // Mesma semântica do AverbacaoService: com múltiplas apólices e nenhuma na vigência,
  // não escolhemos uma arbitrariamente.
  return { ambiguous: true };
}

function syntheticRejectedAverbacao(params: {
  source: Averbacao;
  targetPolicy: Policy;
  config: RCVPolicyConfigVersion;
  response: AverbacaoResponseDTO;
}): Averbacao {
  const { source, targetPolicy, config, response } = params;
  const now = new Date().toISOString();
  const record: Averbacao = {
    id: uuidv4(),
    protocolo_interno_averbacao: `PI-${uuidv4()}`,
    tenant_id: source.tenant_id,
    policy_id: targetPolicy.id,
    status: 'ERRO',
    codigo_resposta: response.codigo,
    mensagem_resposta: response.mensagem,
    valor_carga: source.valor_carga,
    valor_considerado_averbacao: source.valor_carga,
    regras_internas_aplicadas: [
      `RC-V replicado automaticamente de ${source.replicated_from_ramo ?? dbStore.policies.find((p) => p.id === source.policy_id)?.ramo ?? '54/55'}.`,
      'A validação 59 foi independente e não alterou o aceite da averbação de origem.'
    ],
    tp_amb_sefaz: source.tp_amb_sefaz,
    tipo_documento: source.tipo_documento,
    chave_documento: source.chave_documento,
    numero_documento: source.numero_documento,
    serie_documento: source.serie_documento,
    cnpj_emissor: source.cnpj_emissor,
    cnpj_remetente: source.cnpj_remetente,
    cnpj_destinatario: source.cnpj_destinatario,
    cnpj_tomador: source.cnpj_tomador,
    protocolo_aceitacao_sefaz: source.protocolo_aceitacao_sefaz,
    raw_xml_id: source.raw_xml_id,
    rcv_input_context: source.rcv_input_context,
    replicated_from_averbacao_id: source.id,
    replicated_from_policy_id: source.policy_id,
    replicated_from_ramo: dbStore.policies.find((p) => p.id === source.policy_id)?.ramo as
      | 'RCTRC'
      | 'RCDC',
    replicated_from_protocolo_interno: source.protocolo_interno_averbacao,
    replicated_at: now,
    replication_config_version_id: config.id,
    replication_config_version: config.version,
    ambiente: source.ambiente,
    timestamp: now,
    created_at: now
  };
  dbStore.averbacoes.unshift(record);
  return record;
}

function attachToFiscalDocuments(source: Averbacao, target: Averbacao): void {
  for (const document of dbStore.fiscalDocuments) {
    const related =
      document.averbacao_ids.includes(source.id) ||
      (document.raw_xml_id !== undefined && document.raw_xml_id === source.raw_xml_id);
    if (!related) continue;
    if (!document.averbacao_ids.includes(target.id)) document.averbacao_ids.push(target.id);
    if (!document.policy_ids_attempted.includes(target.policy_id)) {
      document.policy_ids_attempted.push(target.policy_id);
    }
  }
}

function responseFromExisting(existing: Averbacao): AverbacaoResponseDTO {
  const status =
    existing.status === 'SUCESSO'
      ? 'sucesso'
      : existing.status === 'PENDENTE_ENVIO' || existing.status === 'PENDENTE_APROVACAO'
        ? 'pendente'
        : 'erro';
  return {
    status,
    codigo: existing.codigo_resposta,
    mensagem: existing.mensagem_resposta,
    averbacao_id: existing.id,
    numero_averbacao: existing.numero_averbacao,
    protocolo_interno_averbacao: existing.protocolo_interno_averbacao,
    valor_considerado_averbacao: existing.valor_considerado_averbacao,
    regras_internas_aplicadas: existing.regras_internas_aplicadas,
    timestamp: existing.timestamp
  };
}

export class RCVReplicationService {
  /**
   * RF-RCV-032/046/047/059.
   *
   * Só é chamado depois que a origem 54/55 está efetivamente SUCESSO.
   * Qualquer resultado do 59 é independente: este método nunca altera status, número,
   * protocolo ou timestamp da averbação de origem.
   */
  static replicateSafely(sourceId: string): RCVReplicationResult | undefined {
    const source = dbStore.averbacoes.find(a => a.id === sourceId);
    if (!source || source.status !== 'SUCESSO') return;
    const tenant = dbStore.tenants.find(t=>t.id===source.tenant_id);
    if (tenant?.ambiente === 'producao' && source.tp_amb_sefaz !== 2 && !source.protocolo_seguradora) return;
    source.rcv_replication_retry_at = new Date().toISOString();
    dbStore.persist();
    try {
      const result = this.replicateFromAccepted(sourceId);
      if (result.target_averbacao_id) {
        const target = dbStore.averbacoes.find(a=>a.id===result.target_averbacao_id);
        if (target && !target.protocolo_seguradora && ['SUCESSO','PENDENTE_ENVIO'].includes(target.status)) {
          InsurerDispatchService.queueValidatedAverbacao(target.id);
        }
      }
      if (result.status === 'CREATED' && !result.target_averbacao_id) throw new Error('Tentativa RC-V sem registro persistido.');
      if (result.status === 'SKIPPED_SOURCE_NOT_ACCEPTED') throw new Error('Dados de origem indisponíveis.');
      delete source.rcv_replication_retry_at;
      delete source.rcv_replication_error;
      dbStore.persist();
      return result;
    } catch {
      source.rcv_replication_error = 'Falha técnica de replicação RC-V; reprocessamento idempotente pendente.';
      source.rcv_replication_retry_at = new Date(Date.now()+60_000).toISOString();
      dbStore.persist();
    }
  }

  static recoverDue(limit=20): number {
    const due = dbStore.averbacoes.filter(a=>a.status==='SUCESSO' && a.rcv_replication_retry_at &&
      Date.parse(a.rcv_replication_retry_at)<=Date.now()).slice(0,Math.max(1,Math.min(100,limit)));
    for(const a of due) this.replicateSafely(a.id);
    return due.length;
  }

  static replicateFromAccepted(sourceAverbacaoId: string): RCVReplicationResult {
    const source = dbStore.averbacoes.find((item) => item.id === sourceAverbacaoId);
    if (!source || source.status !== 'SUCESSO') {
      return {
        status: 'SKIPPED_SOURCE_NOT_ACCEPTED',
        source_averbacao_id: sourceAverbacaoId
      };
    }

    const sourcePolicy = dbStore.policies.find((policy) => policy.id === source.policy_id);
    if (!sourcePolicy || (sourcePolicy.ramo !== 'RCTRC' && sourcePolicy.ramo !== 'RCDC')) {
      return {
        status: 'SKIPPED_SOURCE_BRANCH',
        source_averbacao_id: source.id
      };
    }

    const selection = chooseTargetPolicy(source);
    if (selection.ambiguous) {
      return {
        status: 'SKIPPED_AMBIGUOUS_TARGET',
        source_averbacao_id: source.id
      };
    }
    const targetPolicy = selection.policy;
    if (!targetPolicy) {
      return {
        status: 'SKIPPED_NO_TARGET_POLICY',
        source_averbacao_id: source.id
      };
    }

    const config = latestConfig(targetPolicy.id);
    if (!config) {
      return {
        status: 'SKIPPED_NO_CONFIG',
        source_averbacao_id: source.id,
        target_policy_id: targetPolicy.id
      };
    }
    if (!config.replicacao_automatica) {
      return {
        status: 'SKIPPED_REPLICATION_DISABLED',
        source_averbacao_id: source.id,
        target_policy_id: targetPolicy.id,
        config_version_id: config.id,
        config_version: config.version
      };
    }

    const alreadyReplicated = dbStore.averbacoes.find(
      (item) =>
        item.policy_id === targetPolicy.id &&
        item.replicated_from_averbacao_id === source.id
    );
    if (alreadyReplicated) {
      return {
        status: 'REUSED_EXISTING',
        source_averbacao_id: source.id,
        target_policy_id: targetPolicy.id,
        target_averbacao_id: alreadyReplicated.id,
        target_response: responseFromExisting(alreadyReplicated),
        config_version_id: alreadyReplicated.replication_config_version_id ?? config.id,
        config_version: alreadyReplicated.replication_config_version ?? config.version,
        reused_existing: true
      };
    }

    const existingAccepted = dbStore.averbacoes.find(
      (item) =>
        item.policy_id === targetPolicy.id &&
        sameFiscalDocument(item, source) &&
        ['SUCESSO', 'PENDENTE_ENVIO', 'PENDENTE_APROVACAO'].includes(item.status)
    );
    if (existingAccepted) {
      attachToFiscalDocuments(source, existingAccepted);
      dbStore.persist();
      return {
        status: 'REUSED_EXISTING',
        source_averbacao_id: source.id,
        target_policy_id: targetPolicy.id,
        target_averbacao_id: existingAccepted.id,
        target_response: responseFromExisting(existingAccepted),
        config_version_id: config.id,
        config_version: config.version,
        reused_existing: true
      };
    }

    const raw = dbStore.rawXmlStore.find((item) => item.id === source.raw_xml_id);
    if (!raw) {
      return {
        status: 'SKIPPED_SOURCE_NOT_ACCEPTED',
        source_averbacao_id: source.id,
        target_policy_id: targetPolicy.id
      };
    }

    const startedAt = Date.now();
    const response = AverbacaoService.process({
      tenant_id: source.tenant_id,
      ramo: 'RCV',
      policy_id: targetPolicy.id,
      xml_content: raw.content_xml,
      raw_xml_id: source.raw_xml_id,
      rcv_context: source.rcv_input_context
    });

    let target = response.averbacao_id
      ? dbStore.averbacoes.find((item) => item.id === response.averbacao_id)
      : undefined;

    if (!target) {
      target = dbStore.averbacoes
        .filter(
          (item) =>
            item.policy_id === targetPolicy.id &&
            item.raw_xml_id === source.raw_xml_id &&
            sameFiscalDocument(item, source) &&
            Date.parse(item.created_at) >= startedAt - 1000
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    }

    if (!target && response.status === 'erro') {
      target = syntheticRejectedAverbacao({
        source,
        targetPolicy,
        config,
        response
      });
    }

    if (target) {
      target.replicated_from_averbacao_id = source.id;
      target.replicated_from_policy_id = source.policy_id;
      target.replicated_from_ramo = sourcePolicy.ramo;
      target.replicated_from_protocolo_interno = source.protocolo_interno_averbacao;
      target.replicated_at = target.replicated_at ?? new Date().toISOString();
      target.replication_config_version_id = config.id;
      target.replication_config_version = config.version;
      target.rcv_input_context = target.rcv_input_context ?? source.rcv_input_context;
      if (
        !target.regras_internas_aplicadas.some((rule) =>
          rule.includes('Replicação automática 54/55 → 59')
        )
      ) {
        target.regras_internas_aplicadas.push(
          `Replicação automática 54/55 → 59 a partir de ${sourcePolicy.ramo}; protocolo de origem ${source.protocolo_interno_averbacao}; configVersion ${config.version}.`
        );
      }
      attachToFiscalDocuments(source, target);
      dbStore.persist();
    }

    return {
      status: 'CREATED',
      source_averbacao_id: source.id,
      target_policy_id: targetPolicy.id,
      target_averbacao_id: target?.id,
      target_response: target ? responseFromExisting(target) : response,
      config_version_id: config.id,
      config_version: config.version
    };
  }
}

