import { resolveRcvInput } from './rcvInputService';
import type { RCVInputContextDTO } from '../types';
import {
  Connector,
  FiscalCaptureMode,
  FiscalSyncProvider,
  Policy,
  RamoApolice,
  TipoDocumento
} from '../types';
import { validatePolicyDocumentDate } from './policyValidity';
import { dbStore } from './dbStore';
import { XMLParserService } from './xmlParser';
import {
  BatchIngestionResult,
  DocumentIngestionService,
  PolicyTarget
} from './ingestion/documentIngestion';

export interface ConnectorFiscalDocumentInput {
  nsu?: string;
  external_id?: string;
  xml: string;
  rcv_context?: RCVInputContextDTO;
}

export interface ConnectorFiscalDocumentResult {
  nsu?: string;
  duplicate: boolean;
  fiscal_document_id: string;
  status?: string;
  ingestion?: BatchIngestionResult;
}

const RAMOS: RamoApolice[] = ['RCTRC', 'RCDC', 'RCV'];

function normalizeDocumentLabel(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function policyAcceptsDocument(policyId: string, tipoDocumento: TipoDocumento): boolean {
  const settings = dbStore.policyBusinessSettings.find((item) => item.policy_id === policyId);
  const configured = settings?.config?.['regras:documentos-aceitos'];

  // Mesmo default do Portal da Seguradora: quando nunca configurado, CT-e é o documento aceito.
  const accepted = Array.isArray(configured) && configured.length > 0 ? configured : ['CT-e'];
  return accepted.some((item) => normalizeDocumentLabel(item) === tipoDocumento);
}

export class ConnectorFiscalService {
  static requiredCapability(provider: FiscalSyncProvider): string {
    return `${provider}_DFE`;
  }

  static supportsProvider(connector: Connector, provider: FiscalSyncProvider): boolean {
    return connector.capabilities.includes(this.requiredCapability(provider));
  }

  /**
   * Seleciona no máximo uma apólice por ramo E somente quando a configuração da apólice
   * aceita o tipo do documento. Isso formaliza a regra documento → ramo/apólice em vez de
   * simplesmente tentar RCTR-C, RC-DC e RC-V para todo XML recebido.
   */
  static resolveAutomaticPolicies(tenantId: string, tipoDocumento: TipoDocumento, documentDate?: unknown, rcvContext?: RCVInputContextDTO): PolicyTarget[] {
    const policies = dbStore.policies.filter(
      (policy) => {
        if (policy.tenant_id !== tenantId) return false;
        const config = policy.ramo==='RCV' ? dbStore.rcvPolicyConfigVersions.filter(c=>c.policy_id===policy.id).sort((a,b)=>b.version-a.version)[0] : undefined;
        if (!config) return policyAcceptsDocument(policy.id,tipoDocumento);
        // MDF-e chega diretamente. Outros documentos entram pela réplica após o aceite
        // da origem OU pela tag explícita; não há envio 59 automático sem intenção.
        if (tipoDocumento==='MDFE') return config.documentos_aceitos.includes('MDF-e');
        return config.exigir_tag_rcv && rcvContext?.rcv_tag===true;
      }
    );

    return RAMOS.flatMap((ramo) => {
      const candidates = policies.filter((policy) => policy.ramo === ramo);
      if (candidates.length === 0) return [];

      const eligible = candidates.filter((policy) => validatePolicyDocumentDate(policy, documentDate).valid);
      // Uma única candidata ainda passa pelo motor para registrar a pendência temporal.
      const pool = eligible.length ? eligible : candidates.length === 1 ? candidates : [];
      if (pool.length !== 1) return [];

      // Segurança P0: se o mesmo segurado chegar a ter mais de uma seguradora candidata
      // para o MESMO ramo (estado que pode surgir por migração/importação mesmo que o cadastro
      // normal tente impedir), nunca escolher "a primeira". Sem um insurer_id explícito não existe
      // informação suficiente para decidir a quem pertence a averbação.
      const insurerIds = new Set(pool.map((policy) => policy.insurer_id));
      if (insurerIds.size > 1) return [];

      const selected: Policy = pool[0]!;
      return [{
        id: selected.id,
        numero_apolice: selected.numero_apolice,
        ramo: selected.ramo
      }];
    });
  }

  static ingestBatch(params: {
    connector: Connector;
    provider: FiscalSyncProvider;
    capture_mode: FiscalCaptureMode;
    documents: ConnectorFiscalDocumentInput[];
    app_base_url: string;
  }): ConnectorFiscalDocumentResult[] {
    const results: ConnectorFiscalDocumentResult[] = [];
    const allTenantPolicies = dbStore.policies.filter(
      (policy) => policy.tenant_id === params.connector.tenant_id
    );

    for (const document of params.documents) {
      let parsedDocument: ReturnType<typeof XMLParserService.parse> | undefined;
      let tipoDocumento: TipoDocumento | undefined;
      try {
        parsedDocument = XMLParserService.parse(document.xml);
        tipoDocumento = parsedDocument.tipoDocumento;
      } catch {
        // O pipeline central vai registrar o XML bruto e classificá-lo como ERRO.
      }

      const expectedDocumentType: TipoDocumento = params.provider;
      const providerMismatch =
        Boolean(tipoDocumento) && tipoDocumento !== expectedDocumentType;
      const outboundNotAuthorized =
        params.capture_mode === 'OUTBOUND' &&
        Boolean(parsedDocument) &&
        (!parsedDocument?.protocoloAceitacaoSefaz ||
          !['100', '150'].includes(parsedDocument.cStatAutorizacaoSefaz ?? ''));

      const policies =
        tipoDocumento && !providerMismatch && !outboundNotAuthorized
          ? this.resolveAutomaticPolicies(params.connector.tenant_id, tipoDocumento, parsedDocument?.dataEmissao, parsedDocument ? resolveRcvInput(parsedDocument,document.rcv_context) : undefined)
          : [];

      const reference = document.nsu ?? document.external_id ?? 'outbound';
      const externalId =
        document.external_id ??
        (document.nsu
          ? `${params.capture_mode}:${params.provider}:${document.nsu}`
          : undefined);

      const noPolicyBecauseNotConfigured =
        Boolean(tipoDocumento) &&
        !providerMismatch &&
        !outboundNotAuthorized &&
        allTenantPolicies.length > 0 &&
        policies.length === 0;

      const [ingestion] = DocumentIngestionService.processXmlBatch({
        tenant_id: params.connector.tenant_id,
        source: 'SEFAZ',
        app_base_url: params.app_base_url,
        files: [{
          filename: `${params.provider}-${reference}.xml`,
          xml_content: document.xml,
          rcv_context: document.rcv_context,
          capture_mode: params.capture_mode,
          nsu: document.nsu,
          connector_id: params.connector.id,
          external_id: externalId
        }],
        policies,
        no_policy_status:
          providerMismatch || outboundNotAuthorized || noPolicyBecauseNotConfigured
            ? 'IGNORADO'
            : 'RECUSADO',
        no_policy_code: providerMismatch
          ? 'PROVIDER_DOCUMENT_MISMATCH'
          : outboundNotAuthorized
            ? 'SEFAZ_NOT_AUTHORIZED'
            : noPolicyBecauseNotConfigured
              ? 'DOCUMENT_TYPE_NOT_CONFIGURED'
              : 'NO_POLICY_CANDIDATE',
        no_policy_message: providerMismatch
          ? `O provider ${params.provider} não corresponde ao tipo ${tipoDocumento} do XML recebido.`
          : outboundNotAuthorized
            ? 'Documento OUTBOUND armazenado, mas não averbado porque o retorno não comprova autorização do SEFAZ (protocolo/cStat 100 ou 150).'
            : noPolicyBecauseNotConfigured
              ? `O documento ${tipoDocumento} foi capturado, mas nenhuma apólice do cadastro está configurada para averbar esse tipo.`
              : 'Documento capturado, mas nenhuma apólice candidata existe para este cadastro.'
      });

      if (!ingestion) {
        throw new Error('INGESTION_RESULT_MISSING');
      }

      const fiscalDocument = dbStore.fiscalDocuments.find(
        (item) => item.id === ingestion.fiscal_document_id
      );

      results.push({
        nsu: document.nsu,
        duplicate: Boolean(ingestion.duplicate),
        fiscal_document_id: ingestion.fiscal_document_id,
        status: fiscalDocument?.status,
        ingestion
      });
    }

    return results;
  }
}

