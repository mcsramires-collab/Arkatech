export type TenantEnvironment = 'teste' | 'producao';
export type TenantStatus = 'ATIVO' | 'INATIVO';
export type TenantOperationType = 'TRANSPORTADOR' | 'EMBARCADOR' | 'AMBOS';
export type UserRole = 'ADMIN' | 'SEGURADORA' | 'CORRETORA' | 'TRANSPORTADOR';
export type RamoApolice = 'RCTRC' | 'RCDC' | 'RCV';
export type TipoDocumento = 'CTE' | 'NFE' | 'NFSE' | 'MDFE';
export type DocumentIngestionSource = 'API' | 'PORTAL' | 'SEFAZ' | 'TMS' | 'WHATSAPP' | 'TELEGRAM' | 'INTERNAL';
export type FiscalCaptureMode = 'DISTRIBUTION' | 'OUTBOUND' | 'MANUAL' | 'INTEGRATION';
export type FiscalDocumentStatus =
  | 'RECEBIDO'
  | 'PROCESSANDO'
  | 'AVERBADO'
  | 'PENDENTE'
  | 'RECUSADO'
  | 'IGNORADO'
  | 'DUPLICADO'
  | 'ERRO';
export type InternalUserRole = 'ADM' | 'AGENTE';
// 'TRANSPORTADOR' — item 6.6.2 do relatório técnico de 20/09 (compartilhado pelo usuário):
// segurado que é o transportador de uma NF-e sem ser quem a emite. Extraído do grupo
// transp/transporta/CNPJ da NF-e (ver XMLParserService.cnpjTransportador) — distinto de EMISSOR,
// que no CT-e já é sempre o próprio transportador (por isso essa função só faz sentido pra NF-e).
export type FuncaoDocumento =
  | 'EMISSOR'
  | 'DESTINATARIO'
  | 'REMETENTE'
  | 'TOMADOR'
  | 'EXPEDIDOR'
  | 'RECEBEDOR'
  | 'TRANSPORTADOR';
export type DelegationAction =
  | 'CRIAR_CLIENTE'
  | 'EDITAR_CLIENTE'
  | 'CRIAR_APOLICE'
  | 'EDITAR_APOLICE'
  | 'CRIAR_COBERTURA_ADICIONAL'
  | 'EDITAR_COBERTURA_ADICIONAL';

export interface Tenant {
  id: string;
  cnpj: string;
  razao_social: string;
  status: TenantStatus;
  ambiente: TenantEnvironment;
  client_id: string;
  client_secret_hash: string;
  role: UserRole;
  /**
   * Perfil operacional do segurado. Não é papel de autenticação: transportadores e embarcadores
   * usam o mesmo Portal do Segurado, mas o produto precisa distinguir suas jornadas/regras.
   * Opcional para compatibilidade com cadastros antigos; ausência equivale a TRANSPORTADOR.
   */
  tipo_operacao?: TenantOperationType;
  token_duration_hours: number;
  /**
   * Teto (em horas) até onde a própria seguradora/corretora pode ajustar seu
   * `token_duration_hours` via `PUT /admin/tenants/me/session-duration` — Fase 5 do item "Login
   * real + RBAC" (Backlog, seção 4). Só a administração Arckatech pode alterar este campo (ver
   * `PUT /admin/tenants/:id`). Opcional: quando ausente, vale `DEFAULT_TOKEN_DURATION_MAX_HOURS`
   * (ver `routes/admin.ts`) — evitou precisar tocar em todo tenant já semeado.
   */
  token_duration_max_hours?: number;
  /**
   * Inativação agendada (pacote de 27/09, compartilhado pelo usuário) — a seguradora pode marcar
   * `status: 'INATIVO'` para uma data futura em vez de imediata. Presente = existe um
   * agendamento pendente; a efetivação real (status vira 'INATIVO' de verdade, com a mesma
   * cascata para CNPJs adicionais já usada na inativação imediata) só acontece quando essa data
   * chega — calculado de forma preguiçosa (sem job/cron), via
   * `efetivarInativacaoProgramadaSeNecessaria` (services/tenantLifecycle.ts), chamado tanto na
   * leitura (GET /admin/tenants) quanto no motor de averbação, para o bloqueio valer mesmo sem
   * ninguém ter aberto a tela. Uma reativação explícita, ou uma nova inativação (imediata ou
   * agendada para outra data), sempre cancela/substitui o agendamento anterior.
   */
  inativacao_programada_para?: string;
  created_at: string;
  // Contato do cliente (usado no cadastro pela seguradora)
  contato_nome?: string;
  contato_email?: string;
  contato_telefone_fixo?: string;
  contato_celular?: string;
  // Nome fantasia e endereço (coletados no wizard "Novo Cadastro" da seguradora — antes eram
  // preenchidos na tela e descartados no envio, nunca chegavam a ser persistidos aqui).
  nome_fantasia?: string;
  logradouro?: string;
  numero_endereco?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
  // Ativação de conta (Termo de Uso) — só relevante para role = TRANSPORTADOR
  conta_ativada?: boolean;
  // Registro do administrador inicial; impede que reparos legados desfaçam alterações posteriores.
  initial_account_admin_id?: string;
}

export interface Insurer {
  id: string;
  tenant_id?: string; // vínculo com o tenant (role=SEGURADORA) dono deste perfil
  cnpj: string;
  nome: string; // mantido por compatibilidade; preferir razao_social/nome_fantasia
  razao_social?: string;
  nome_fantasia?: string;
  created_at: string;
}

export type BrokerPartnerType = 'CORRETORA' | 'ASSESSORIA' | 'AMBOS';

export interface Broker {
  id: string;
  tenant_id?: string; // vínculo com o tenant (role=CORRETORA) dono deste perfil
  cnpj: string;
  /** Tipo da empresa parceira. Cocorretora é um papel da apólice, não um tipo separado. */
  partner_type?: BrokerPartnerType;
  nome: string; // mantido por compatibilidade; preferir razao_social/nome_fantasia
  razao_social?: string;
  nome_fantasia?: string;
  corretor_responsavel_nome?: string;
  corretor_responsavel_email?: string;
  corretor_responsavel_telefone_fixo?: string;
  corretor_responsavel_celular?: string;
  created_at: string;
}

export interface Policy {
  id: string;
  numero_apolice: string;
  ramo: RamoApolice;
  tenant_id: string; // Transportador / Embarcador vinculado
  insurer_id: string;
  broker_id: string; // Corretora líder — obrigatória
  co_broker_id?: string; // Co-corretora — opcional
  assessoria_id?: string; // Assessoria — opcional, mesma visibilidade/funções de Broker
  status: 'ATIVA' | 'INATIVA' | 'VENCIDA';
  permitir_inativo_vencido: boolean;
  vigencia_inicio: string;
  vigencia_fim: string;
  lmi?: number; // Limite Máximo da Apólice
  /** @deprecated usar PolicyTitularityRule com funcao='DESTINATARIO'. Mantido por compatibilidade. */
  aceita_averbacao_como_destinatario: boolean;
  /**
   * Código Interno da Seguradora (item 3.5 do relatório técnico de 13/09, compartilhado pelo
   * usuário) — usado para conciliação com os sistemas próprios da seguradora. Texto livre,
   * opcional, válido para qualquer ramo (movido de "Configurações do RC-V" para Dados Gerais da
   * Apólice no frontend em v4.17, mas nunca chegava a ser enviado à API até esta rodada).
   */
  codigo_interno_seguradora?: string;
  /**
   * Suspensão de Apólice (relatório de negócios de 20/09) — período em que a apólice fica
   * suspensa sem precisar cancelar o cadastro inteiro. `suspensa_desde` presente = existe um
   * registro de suspensão; ausência de `suspensa_ate` = prazo indeterminado. "Está suspensa
   * agora" é sempre calculado (`agora >= desde && (sem ate || agora <= ate)`), nunca lido de um
   * boolean solto — evita ficar `true` para sempre depois que o prazo já passou. Reativar
   * (`DELETE /admin/policies/:id/suspensao`) limpa os dois campos, encerrando a suspensão na
   * hora — não preserva histórico de suspensões passadas nesta primeira versão.
   */
  suspensa_desde?: string;
  suspensa_ate?: string;
}

/**
 * Regra A da Titularidade v2 — define em quais funções do documento fiscal o CNPJ do
 * segurado pode aparecer para a averbação ser aceita (além de EMISSOR, que é sempre aceito).
 */
export interface PolicyTitularityRule {
  id: string;
  policy_id: string;
  funcao: FuncaoDocumento;
  habilitada: boolean;
}

/**
 * Regra B da Titularidade v2 — bypass: aceita a averbação mesmo sem o CNPJ do segurado
 * aparecer em nenhuma função do documento, desde que a rota e/ou o produto predominante
 * batam com o configurado. Pelo menos um dos três campos precisa estar preenchido.
 */
export interface PolicyBypassRule {
  id: string;
  policy_id: string;
  rota_uf_origem?: string;
  rota_uf_destino?: string;
  produto_predominante?: string;
}

/**
 * Variável de negócio específica de uma APÓLICE (definida pela seguradora/corretora
 * para aquela cobertura, ex: "Container", "Valor Declarado"). NÃO confundir com
 * DocumentRule, que é a obrigatoriedade de tags do PADRÃO SEFAZ por tipo de documento.
 */
export interface PolicyRule {
  id: string;
  policy_id: string;
  tipo_doc: TipoDocumento | 'TODOS';
  tag_path: string; // Ex: "infCte.vPrest.vRec" ou "infCpl" ou "xObs"
  nome_variavel: string;
  obrigatoria: boolean;
  exemplo_preenchimento?: string; // Valor de exemplo usado ao gerar XML MOCK com esta variável
  instrucao_recuperacao?: string;
}

/**
 * Regra de obrigatoriedade de TAG por TIPO DE DOCUMENTO (CTE, NFE, NFSE, MDFE),
 * independente de qual apólice/seguradora está sendo usada. As tags nativas do
 * padrão Sefaz já nascem cadastradas (origem = 'SEFAZ_PADRAO'), mas podem ser
 * editadas, ter a obrigatoriedade alternada, ou removidas pelo administrador.
 * Novas tags customizadas podem ser incluídas (origem = 'CUSTOM').
 */
export interface DocumentRule {
  id: string;
  tipo_documento: TipoDocumento;
  tag_path: string;
  nome_variavel: string;
  obrigatoria: boolean;
  origem: 'SEFAZ_PADRAO' | 'CUSTOM';
  observacao?: string;
  created_at: string;
}

export interface ResponseTemplate {
  id: string;
  codigo: string;
  tipo: 'sucesso' | 'erro' | 'aviso';
  categoria: 'AUTENTICACAO' | 'CADASTRO' | 'APOLICE' | 'REGRA_XML' | 'SISTEMA';
  texto_padrao: string;
  texto_customizado: string;
  placeholders: string[];
  explicacao_nao_tecnica?: string; // texto simples, sem jargão de XML/tag — usado na visão do transportador
  orientacao_correcao?: string; // o que o usuário deve fazer para resolver (só relevante para tipo='erro')
  updated_at: string;
}

export interface RawXMLStore {
  id: string;
  /** Opcional para compatibilidade com blobs legados; todo novo documento informa o tenant. */
  tenant_id?: string;
  content_xml: string;
  hash_sha256: string;
  encrypted_aes256: boolean;
  created_at: string;
}

/**
 * Registro canônico de todo documento fiscal recebido pela Arckatech, independentemente da origem.
 * Ele existe ANTES da averbação: um documento pode ser recebido e depois ser averbado, recusado,
 * ficar pendente, ser identificado como duplicado ou falhar no processamento.
 *
 * O conteúdo bruto continua armazenado em RawXMLStore/Averbacao; aqui ficam metadados operacionais
 * para rastreabilidade, conector SEFAZ e futuros canais (TMS/WhatsApp/PDF/XLS/TXT).
 */
export interface FiscalDocument {
  id: string;
  tenant_id: string;
  source: DocumentIngestionSource;
  capture_mode: FiscalCaptureMode;
  status: FiscalDocumentStatus;
  content_hash_sha256: string;
  raw_xml_id?: string;
  duplicate_of_id?: string;
  rcv_input_context?: RCVInputContextDTO;
  original_filename?: string;
  tipo_documento?: TipoDocumento;
  chave_documento?: string;
  numero_documento?: string;
  serie_documento?: string;
  cnpj_emissor?: string;
  protocolo_aceitacao_sefaz?: string;
  nsu?: string;
  connector_id?: string;
  external_id?: string;
  policy_ids_attempted: string[];
  averbacao_ids: string[];
  codigo_resultado?: string;
  mensagem_resultado?: string;
  received_at: string;
  processed_at?: string;
}

export type ConnectorStatus = 'ATIVO' | 'REVOGADO';
export type ConnectorCertificateStatus = 'NAO_CONFIGURADO' | 'VALID' | 'EXPIRING' | 'EXPIRED' | 'ERROR';
export type ConnectorSefazStatus = 'UNKNOWN' | 'ONLINE' | 'DEGRADED' | 'OFFLINE';

export interface Connector {
  id: string;
  tenant_id: string;
  device_id: string;
  device_name: string;
  version: string;
  os: string;
  capabilities: string[];
  status: ConnectorStatus;
  device_token_hash: string;
  sefaz_status: ConnectorSefazStatus;
  last_heartbeat_at?: string;
  last_sync_at?: string;
  certificate_status: ConnectorCertificateStatus;
  certificate_cnpj?: string;
  certificate_type?: 'A1' | 'A3';
  certificate_issuer?: string;
  certificate_serial_hash?: string;
  certificate_valid_from?: string;
  certificate_valid_until?: string;
  created_at: string;
  revoked_at?: string;
}

export type FiscalSyncProvider = 'NFE' | 'CTE' | 'MDFE';
export type FiscalSyncStatus = 'NEVER_SYNCED' | 'OK' | 'NO_DOCUMENTS' | 'RATE_LIMITED' | 'ERROR';

export interface FiscalSyncState {
  id: string;
  tenant_id: string;
  connector_id: string;
  provider: FiscalSyncProvider;
  status: FiscalSyncStatus;
  ult_nsu?: string;
  max_nsu?: string;
  last_cstat?: number;
  last_message?: string;
  last_document_count: number;
  last_sync_at?: string;
  next_sync_after?: string;
  created_at: string;
  updated_at: string;
}

export type FiscalEventStatus = 'PROCESSADO' | 'IGNORADO' | 'DUPLICADO' | 'ERRO';

export interface FiscalEvent {
  id: string;
  tenant_id: string;
  connector_id: string;
  provider: FiscalSyncProvider;
  nsu?: string;
  tipo_evento?: string;
  chave_documento?: string;
  status: FiscalEventStatus;
  content_hash_sha256: string;
  raw_xml_id: string;
  averbacao_ids: string[];
  mensagem?: string;
  received_at: string;
  processed_at?: string;
}

export interface Averbacao {
  id: string;
  /** Ausente em registros status='ERRO' — só é gerado quando a averbação é aceita. */
  numero_averbacao?: string;
  protocolo_interno_averbacao: string; // identificador interno nosso, independente do formato "de mercado" do nAver
  tenant_id: string;
  policy_id: string;
  /**
   * Fase 4 do pacote de 21/09 (compartilhado pelo usuário — relatórios de Tratamento de Recusas
   * e o arquivo documentos-pendentes-campos-api.md, os dois pedindo essencialmente a mesma coisa
   * de lados diferentes): antes só existiam SUCESSO/ERRO, definitivos. Agora:
   * - PENDENTE_APROVACAO: o motor encontrou um motivo de recusa que a apólice configurou para
   *   esperar decisão humana em vez de recusar na hora (cadastro/apólice inativa, vigência
   *   vencida, apólice suspensa, limite/sublimite excedido conforme a estratégia de Tratamento
   *   de Recusas, ou qualquer outro motivo quando a "fila genérica" do Bloco 2 está ligada).
   *   Resolvido por POST /admin/averbacoes/:id/decidir.
   * - CANCELADO_NAO_AVERBADO: documento pendente cancelado sem nunca ter sido averbado — status
   *   novo e distinto do "Cancelado" (que no vocabulário do produto significa "foi averbado e
   *   depois cancelado", conceito que ainda não existe no motor). Só alcançável a partir de
   *   PENDENTE_APROVACAO, via POST /admin/averbacoes/:id/cancelar.
   * - PENDENTE_ENVIO: validação interna concluída em produção, mas a seguradora externa ainda
   *   não confirmou a averbação. Não existe número de averbação externo neste estado; a transição
   *   para SUCESSO só acontece após ACK real do adapter (InsurerDispatchService).
   * Fase 4b (pacote de 23/09, compartilhado pelo usuário) — motor de Cancelamento pós-averbação:
   * - CANCELADO: documento que JÁ FOI averbado com sucesso e depois foi cancelado de verdade,
   *   via evento de cancelamento real do Sefaz (tpEvento 110111) — distinto de
   *   CANCELADO_NAO_AVERBADO acima. Só alcançável a partir de SUCESSO, via
   *   `POST /tenant/averbacoes/:id/cancelar` (segurado, dentro do prazo configurado na apólice —
   *   ver PolicyBusinessSettings.config['regras:prazo-cancelamento-valor']) ou
   *   `POST /admin/averbacoes/:id/cancelar-averbado` (seguradora/ADM, sem restrição de prazo). Os
   *   dois exigem o XML real do evento de cancelamento do Sefaz — ver
   *   `XMLParserService.parseEventoCancelamento` e `CancelamentoService`.
   * Variável obrigatória faltante (ERR-4004) e XML malformado (ERR-4005) continuam fora dessa
   * fila — não fazem sentido como "aguardando decisão humana" (o primeiro já tem seu próprio
   * fluxo de recuperação; o segundo não tem o que esperar sem um arquivo novo).
   */
  status:
    | 'SUCESSO'
    | 'ERRO'
    | 'PENDENTE_APROVACAO'
    | 'PENDENTE_ENVIO'
    | 'CANCELADO_NAO_AVERBADO'
    | 'CANCELADO';
  codigo_resposta: string;
  mensagem_resposta: string;
  /**
   * Preenchido só quando status='PENDENTE_APROVACAO' (e mantido depois de decidido, para
   * histórico) — motivo que levou à fila, no mesmo vocabulário de codigo_resposta (ex.:
   * 'ERR-4010', 'ERR-4017'). Existe separado de codigo_resposta porque, ao decidir, o código de
   * resposta final muda (SUC-2000 se aprovado, o código original se recusado) mas o motivo de
   * por que esperou continua relevante para auditoria.
   */
  motivo_pendencia?: string;
  /**
   * Snapshot do LMI da apólice e do sublimite (quando algum foi comparado) no momento do envio —
   * sugestão de melhoria registrada no documento de validação técnica: sem isso, consultar uma
   * averbação antiga depois que a seguradora mudou o limite mostraria um limite que não é o que
   * valia na hora. Ausentes quando nenhum dos dois chegou a ser comparado.
   */
  lmi_no_momento_envio?: number;
  sublimite_no_momento_envio?: number;
  /** Preenchido quando um código de liberação (Averbação Esporádica) foi usado para liberar este documento. */
  codigo_liberacao_utilizado?: string;
  /** Quem decidiu um PENDENTE_APROVACAO (aprovar/recusar) — auditoria simples; não referencia RBAC. */
  decidido_por?: string;
  decidido_em?: string;
  /** Preenchidos só quando status='CANCELADO' — ver CancelamentoService. */
  protocolo_cancelamento_sefaz?: string;
  justificativa_cancelamento?: string;
  cancelado_em?: string;
  /** 'SEGURADO' quando cancelado via self-service dentro do prazo; 'SEGURADORA' via /admin. */
  cancelado_por?: 'SEGURADO' | 'SEGURADORA' | 'SEFAZ';
  valor_carga: number; // valor bruto extraído do documento (vCarga/vProd/etc.)
  valor_considerado_averbacao: number; // valor_carga + coberturas adicionais monetárias somadas
  regras_internas_aplicadas: string[]; // ex: "Cobertura 'Container' somada (R$ 25.000,00)", "Bypass de apólice vencida aplicado"
  tp_amb_sefaz?: 1 | 2; // 1=produção, 2=homologação — extraído do XML, independente do tenant.ambiente
  tipo_documento: TipoDocumento;
  chave_documento: string;
  numero_documento?: string; // número "de mercado" do próprio documento (nCT/nNF/nMDF), não o número da averbação
  serie_documento?: string; // ide.serie do CT-e/NF-e/MDF-e
  cnpj_emissor?: string; // emit.CNPJ do documento — já extraído pelo XMLParser (usado na checagem de titularidade), só não era persistido até 05/09
  cnpj_remetente?: string;
  cnpj_destinatario?: string;
  cnpj_tomador?: string;
  protocolo_aceitacao_sefaz?: string; // nProt do protXXX/infProt do XML, usado na deduplicação
  raw_xml_id: string;
  recovery_token?: string;
  /**
   * Contexto canônico recebido na origem. Em 54/55 é preservado sem aplicar regras RC-V para
   * permitir uma réplica 59 posterior ao ACK/aprovação sem depender do request original.
   */
  rcv_input_context?: RCVInputContextDTO;
  /** Contexto RC-V normalizado e auditável usado pelo Método B na própria apólice 59. */
  rcv_context?: RCVNormalizedInputContext;
  rcv_config_version_id?: string;
  rcv_accepted_at?: string;
  rcv_replication_retry_at?: string;
  rcv_replication_error?: string;
  /** Proveniência imutável da réplica 54/55 → 59. Ausente em averbações enviadas diretamente. */
  replicated_from_averbacao_id?: string;
  replicated_from_policy_id?: string;
  replicated_from_ramo?: 'RCTRC' | 'RCDC';
  replicated_from_protocolo_interno?: string;
  replicated_at?: string;
  replication_config_version_id?: string;
  replication_config_version?: number;
  ambiente: TenantEnvironment;
  timestamp: string;
  created_at: string;
}

export interface RecoverySession {
  token: string;
  tenant_id: string;
  policy_id: string;
  tipo_documento: TipoDocumento;
  raw_xml_content: string;
  rcv_context?: RCVInputContextDTO;
  variaveis_faltantes: string[];
  expira_em: string;
  utilizada: boolean;
  created_at: string;
}

export interface BatchTestRun {
  id: string;
  total_docs: number;
  distribuicao: 'ROUND_ROBIN' | 'CUSTOM';
  status: 'PENDENTE' | 'PROCESSANDO' | 'CONCLUIDO';
  configuracao_clientes: { tenant_id: string; quantidade: number }[];
  metricas_globais: {
    total: number;
    sucessos: number;
    erros: number;
    tempo_total_ms: number;
    throughput_docs_sec: number;
  };
  metricas_por_cliente: {
    [tenant_id: string]: {
      cnpj: string;
      razao_social: string;
      total: number;
      sucessos: number;
      erros: number;
      tempo_medio_ms: number;
    };
  };
  created_at: string;
}

export type TestLabMode = 'QUICK' | 'STANDARD' | 'EXHAUSTIVE';
export type TestLabScenarioStatus = 'PASS' | 'FAIL' | 'GAP';
export type TestLabPriority = 'P0' | 'P1' | 'P2';

export interface TestLabAssertionResult {
  key: string;
  label: string;
  expected: unknown;
  actual: unknown;
  pass: boolean;
  detail?: string;
}

export interface TestLabScenarioResult {
  id: string;
  suite_key: string;
  priority: TestLabPriority;
  title: string;
  description: string;
  tags: string[];
  covers_flag_keys: string[];
  status: TestLabScenarioStatus;
  duration_ms: number;
  assertions: TestLabAssertionResult[];
  evidence?: Record<string, unknown>;
  error?: string;
}

export interface TestLabRun {
  id: string;
  mode: TestLabMode;
  suite_keys: string[];
  selected_flag_keys?: string[];
  status: 'PLANNED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  environment: 'teste';
  total_planned: number;
  total_executed: number;
  passed: number;
  failed: number;
  gaps: number;
  duration_ms: number;
  scenario_results: TestLabScenarioResult[];
  rerun_of?: string;
  created_at: string;
  completed_at?: string;
}

// ===================== VISÃO EMPRESA (ADM / AGENTE) =====================

export interface InternalUser {
  credential_version?: string;
  admin_recovery_ids?: string[];
  password_reset_requested_at?: number;
  temporary_until?: number;
  password_reset?: { digest:string; expires:number; requested:number };
  id: string;
  nome: string;
  email: string;
  password_hash: string;
  role: InternalUserRole;
  rbac_profile_id?: string; // só relevante para AGENTE
  status: 'ATIVO' | 'INATIVO';
  created_at: string;
}

// ===================== RBAC (Perfis de Acesso) =====================

export type RbacPermissionLevel = 'ver' | 'editar' | 'sem_acesso';

export interface RbacProfile {
  id: string;
  owner_type: 'SEGURADORA' | 'CORRETORA' | 'ARCKATECH';
  owner_id?: string; // nulo quando owner_type = ARCKATECH
  nome_perfil: string;
  permissions: {
    apolices: RbacPermissionLevel;
    clientes: RbacPermissionLevel;
    coberturas: RbacPermissionLevel;
    relatorios: RbacPermissionLevel;
    usuarios: RbacPermissionLevel;
    delegacao_corretora: RbacPermissionLevel;
  };
  created_at: string;
}

export interface TenantUser {
  id: string;
  tenant_id: string;
  nome: string;
  email: string;
  password_hash: string;
  rbac_profile_id?: string; // opcional para TRANSPORTADOR (ver is_admin_da_conta)
  access_revision?: string; // invalida sessões pessoais anteriores a alterações administrativas
  is_admin_da_conta?: boolean; // administrador explícito da conta; backoffice também usa no onboarding e na gestão de vínculos Telegram
  status: 'ATIVO' | 'INATIVO';
  created_at: string;
}

// ===================== COBERTURAS ADICIONAIS (nível Seguradora) =====================

export interface InsurerCoverageTemplate {
  id: string;
  titulo: string;
  ativo: boolean;
  created_at: string;
}

export interface InsurerCoverage {
  id: string;
  insurer_id: string;
  ramo?: RamoApolice; // nulo = aplica a todos os ramos daquela seguradora
  titulo: string;
  exemplo_preenchimento?: string;
  obrigatoria: boolean;
  aplicar_todos_clientes: boolean;
  tenant_id?: string; // obrigatório se aplicar_todos_clientes = false
  tipo_valor: 'monetario' | 'informativo'; // monetário soma ao valor final da averbação; informativo não
  created_at: string;
}

// ===================== DELEGAÇÃO SEGURADORA → CORRETORA =====================

export interface DelegationPermission {
  id: string;
  insurer_id: string;
  broker_id: string;
  action: DelegationAction;
  requires_approval: boolean;
}

export interface ApprovalRequest {
  id: string;
  insurer_id: string;
  broker_id: string;
  action: DelegationAction;
  payload: Record<string, any>;
  status: 'PENDENTE' | 'APROVADO' | 'REJEITADO';
  created_at: string;
  resolved_at?: string;
  resolved_by?: string;
}

/**
 * Override da matriz de delegação (DelegationPermission) para um segurado específico dentro da
 * carteira de uma corretora — aba "Exceções por segurado" em Permissões e Autonomia. Ao contrário
 * de DelegationPermission (que é por ação), a exceção é um único nível que vale para TODAS as
 * ações daquele segurado, e tem prioridade sobre a matriz geral quando existe:
 * - AUTONOMO: nunca exige aprovação para esse segurado, mesmo que a ação exija na matriz geral.
 * - MEDIANTE_APROVACAO: sempre exige aprovação para esse segurado, mesmo que a ação seja
 *   autônoma na matriz geral.
 * - BLOQUEADA: a corretora não pode executar nenhuma ação delegada para esse segurado (nem
 *   direto, nem via aprovação) — usado para suspender a autonomia de um cliente específico.
 */
export type DelegationExceptionLevel = 'AUTONOMO' | 'MEDIANTE_APROVACAO' | 'BLOQUEADA';

export interface DelegationException {
  id: string;
  insurer_id: string;
  broker_id: string;
  tenant_id: string;
  nivel: DelegationExceptionLevel;
  created_at: string;
  updated_at: string;
}

/**
 * Valor real de uma Cobertura Adicional (InsurerCoverage) dentro de uma apólice específica.
 * InsurerCoverage é só a *definição* da cobertura (título, tipo monetário/informativo,
 * obrigatoriedade, escopo) — não tem valor nenhum atribuído. PolicyCoverageValue é o registro de
 * "esta cobertura X está ativada nesta apólice Y, com valor R$ Z". `desconta_lmi` indica se esse
 * valor deve ser descontado do LMI da apólice no cálculo de limite de averbação — por decisão de
 * escopo, este campo é apenas persistido nesta rodada e AINDA NÃO é lido pelo AverbacaoService
 * (mesma decisão já tomada para os demais filtros da Regra B): mudar o motor de cálculo de limite
 * financeiro exige validação de produto antes de entrar em produção.
 */
export interface PolicyCoverageValue {
  id: string;
  policy_id: string;
  insurer_coverage_id: string;
  valor: number;
  desconta_lmi: boolean;
  created_at: string;
  updated_at: string;
}

// ===================== ATIVAÇÃO DE CONTA (TRANSPORTADOR) =====================

export interface ActivationToken {
  id: string;
  tenant_id: string;
  token: string;
  termo_versao: string;
  aceite: boolean;
  aceite_em?: string;
  expira_em: string;
  created_at: string;
  // Convite unificado (Termo de Uso + primeira senha, ver POST /tenant/activation/:token/definir-senha) —
  // nome/e-mail da pessoa convidada, usados para criar o TenantUser inicial no momento do aceite e para
  // montar o e-mail de convite enviado via Resend (ver services/emailService.ts). Sem esses dois campos
  // preenchidos, o token ainda funciona no fluxo antigo (POST /activation/:token/aceitar, só Termo de Uso).
  convite_nome?: string;
  convite_email?: string;
}

// ===================== PREFERÊNCIAS DE NOTIFICAÇÃO =====================

export interface NotificationPreference {
  id: string;
  tenant_user_id: string;
  canal: 'EMAIL' | 'PORTAL' | 'SMS';
  ativo: boolean;
}

export type OperationalNotificationType =
  | 'AVERBACAO_PENDENTE'
  | 'AVERBACAO_RECUSADA'
  | 'AVERBACAO_CANCELADA'
  | 'CERTIFICADO_EXPIRANDO'
  | 'CERTIFICADO_EXPIRADO'
  | 'SINCRONIZACAO_SEFAZ'
  | 'SUPORTE';

export interface OperationalNotification {
  id: string;
  tenant_id: string;
  tenant_user_id?: string;
  type: OperationalNotificationType;
  severity: 'INFO' | 'WARNING' | 'ERROR';
  title: string;
  message: string;
  context?: Record<string, any>;
  read_at?: string;
  created_at: string;
}

// ===================== REGRAS DE NEGÓCIO (SOLICITAÇÃO DO TRANSPORTADOR) =====================

/**
 * Solicitação de uma nova regra de negócio (ex: condição por valor de carga, papel do CNPJ
 * na averbação) feita pelo transportador/embarcador à seguradora, via Portal do Segurado.
 * MVP: só o lado do transportador (criar/consultar). A aprovação/rejeição pela seguradora é
 * feita por quem administra o painel interno (via /admin), ainda sem tela dedicada no Portal
 * da Seguradora — só a API.
 */
export interface BusinessRuleRequest {
  id: string;
  tenant_id: string;
  tipo: string; // ex: "Papel do CNPJ na averbação", "Condição por valor de carga"
  descricao?: string;
  status: 'PENDENTE' | 'APROVADA' | 'REJEITADA';
  solicitante_nome: string;
  comentario_seguradora?: string;
  created_at: string;
  resolved_at?: string;
}

/**
 * Chamado de suporte aberto pelo transportador/embarcador via Portal do Segurado. Achado da
 * auditoria de 27/08: a tela de Suporte só disparava um toast de sucesso no cliente, sem nenhuma
 * chamada de API — nada era persistido. MVP no mesmo espírito de `BusinessRuleRequest`: o tenant
 * cria e consulta os próprios chamados; sem fluxo de resposta/atendimento do lado da seguradora
 * ainda (fica para quando existir uma tela de suporte interna de verdade).
 */
export type SupportTicketStatus =
  | 'ABERTO'
  | 'EM_ATENDIMENTO'
  | 'AGUARDANDO_CLIENTE'
  | 'RESOLVIDO'
  | 'FECHADO';

export type SupportChannel = 'PORTAL' | 'CHAT' | 'WHATSAPP' | 'TELEFONE';

export interface SupportTicket {
  id: string;
  tenant_id: string;
  assunto: string;
  categoria: string;
  descricao: string;
  status: SupportTicketStatus;
  prioridade: 'BAIXA' | 'NORMAL' | 'ALTA' | 'CRITICA';
  canal_origem: SupportChannel;
  solicitante_nome: string;
  tenant_user_id?: string;
  assigned_to?: string;
  updated_at: string;
  resolved_at?: string;
  closed_at?: string;
  created_at: string;
}

export interface SupportMessage {
  id: string;
  ticket_id: string;
  tenant_id: string;
  author_type: 'TENANT_USER' | 'ARCKATECH' | 'SYSTEM';
  author_id?: string;
  author_name: string;
  channel: SupportChannel;
  message: string;
  created_at: string;
}

export type WhatsappMessageDirection = 'INBOUND' | 'OUTBOUND';
export type WhatsappMessageKind = 'TEXT' | 'DOCUMENT' | 'NOTIFICATION';
export type WhatsappMessageStatus =
  | 'RECEIVED'
  | 'PROCESSED'
  | 'PENDING'
  | 'PROCESSING'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED';

export interface WhatsappMessage {
  id: string;
  tenant_id: string;
  tenant_user_id?: string;
  provider: string;
  provider_message_id?: string;
  direction: WhatsappMessageDirection;
  kind: WhatsappMessageKind;
  phone: string;
  text?: string;
  document_name?: string;
  document_mime_type?: string;
  content_hash_sha256?: string;
  status: WhatsappMessageStatus;
  support_ticket_id?: string;
  fiscal_document_ids: string[];
  error_message?: string;
  claimed_by?: string;
  claim_token?: string;
  claim_expires_at?: string;
  attempt_count?: number;
  created_at: string;
  processed_at?: string;
  updated_at: string;
}

// ===================== CONFIGURAÇÕES DA FICHA DO SEGURADO (PORTAL DA SEGURADORA) =====================

/**
 * Configurações de negócio de uma APÓLICE que ainda não ganharam modelagem normalizada
 * própria — Métodos de Averbação, Subcontratação, Veículo e Motorista, Prazos e Datas,
 * Região Metropolitana, Valor da Averbação e Averbação Esporádica (todas sub-seções da
 * aba "Regras de Negócio" da Ficha do Segurado, ver arckatechseguradora/src/components/
 * portal/regras-negocio.tsx). Guardadas como um único blob JSON por apólice em vez de uma
 * tabela por sub-seção — essas telas ainda mudam com frequência junto com o produto, e uma
 * tabela rígida por campo travaria a entrega. NÃO inclui Identificação do Segurado
 * (Regra A / Regra B): essas já têm modelagem própria e imposição real no motor de regras
 * (ver PolicyTitularityRule / PolicyBypassRule) — o campo `config.identificacaoRegraB` aqui
 * guarda só os detalhes extras de exibição do construtor de condições da Regra B (CNPJ,
 * produto, valor de corte, CFOP etc.) que o motor de regras ainda NÃO aplica hoje; o que o
 * motor realmente impõe no bypass continua sendo só rota_uf_origem / rota_uf_destino /
 * produto_predominante em PolicyBypassRule.
 */
export interface PolicyBusinessSettings {
  id: string;
  policy_id: string;
  config: Record<string, any>;
  updated_at: string;
}

export type RCVTempoUnidade = 'Minutos' | 'Horas';
export type RCVPrazoRegra = 'antes' | 'dia' | 'apos' | 'nunca';
export type RCVModoComposicao = 'automatico' | 'embarque';
export type RCVReferenciaHorario = 'emissao' | 'sefaz';
export type RCVTipoDocumentoAceito = 'MDF-e' | 'CT-e' | 'NF-e' | 'Documentos não fiscais';
export type RCVTipoTransporte = 'ETC' | 'CTC' | 'TAC' | 'Transporte Próprio';

export interface RCVInputContextDTO {
  /**
   * Contexto canônico do motor, independente do layout de origem.
   * Formato aceito nesta camada: ISO local ou offset-aware com DATA + HORA.
   * Ex.: 2026-11-10T10:30, 2026-11-10T10:30:45.123-03:00.
   * Sem offset explícito, o literal é interpretado em America/Sao_Paulo.
   */
  boarding_datetime?: string;
  /** Indicador de intenção RC-V, contrato Arckatech (não é tag fiscal SEFAZ). */
  rcv_tag?: boolean;
  transport_type?: RCVTipoTransporte;
  plates?: string[];
  drivers?: string[];
}

export interface RCVBoardingAudit {
  raw: string;
  instant_utc: string;
  timezone: 'America/Sao_Paulo';
  interpretation: 'EXPLICIT_OFFSET' | 'AMERICA_SAO_PAULO_DEFAULT';
  original_offset: string;
  local_sao_paulo: string;
}

export interface RCVNormalizedInputContext {
  boarding?: RCVBoardingAudit;
  boarding_input_raw?: string;
  boarding_validation_error?: 'MISSING' | 'INVALID' | 'DEADLINE_EXCEEDED';
  transport_type?: RCVTipoTransporte;
  transport_validation_error?: 'MISSING' | 'INVALID' | 'NOT_ALLOWED';
  /** Valores válidos normalizados; inválidos adicionais ficam separados para auditoria. */
  plates?: string[];
  plates_invalid?: string[];
  drivers?: string[];
  drivers_invalid?: string[];
}

export interface RCVPrazoNormalizado {
  regra: RCVPrazoRegra;
  dias?: number;
}

export interface RCVJanelaNormalizada {
  padrao?: number;
  municipal?: number;
  intraestadual?: number;
  interestadual?: number;
}

/**
 * Snapshot canônico da configuração RC-V. Os intervalos são normalizados para segundos para que
 * o futuro motor de viagens não dependa de unidade/texto do frontend. O source_config preserva
 * exatamente o payload funcional que originou a versão para auditoria.
 */
export interface RCVPolicyConfigVersion {
  id: string;
  policy_id: string;
  version: number;
  schema_version: 2;
  documentos_aceitos: RCVTipoDocumentoAceito[];
  transportes_aceitos: RCVTipoTransporte[];
  exigir_tag_transporte: boolean;
  replicacao_automatica: boolean;
  exigir_tag_rcv: boolean;
  modo: RCVModoComposicao;
  referencia: RCVReferenciaHorario;
  adicional: boolean;
  por_trajeto: boolean;
  exigir_placa: boolean;
  exigir_motorista: boolean;
  janela_principal_segundos: RCVJanelaNormalizada;
  janela_averbacao_segundos: RCVJanelaNormalizada;
  janela_embarque_segundos: RCVJanelaNormalizada;
  publicacao_segundos?: number;
  prazo_mdfe: RCVPrazoNormalizado;
  prazo_outros: RCVPrazoNormalizado;
  config_hash: string;
  source_config: Record<string, any>;
  created_at: string;
  created_by?: string;
}


export type RCVTripStatus = 'ABERTA' | 'FECHADA' | 'SUBSTITUIDA' | 'CANCELADA';
export type RCVTripReferenceSource =
  | 'INFERRED_MIN_PRINCIPAL'
  | 'INFERRED_MIN_BOARDING'
  | 'MDFE_BOARDING';
export type RCVTripSource = 'INFERRED' | 'MDFE';
export type RCVTripLinkStatus = 'VIGENTE' | 'SUBSTITUIDO' | 'DESVINCULADO';
export type RCVRouteClass = 'municipal' | 'intraestadual' | 'interestadual';
export type RCVReferenceSource =
  | 'EMISSAO'
  | 'AUTORIZACAO_SEFAZ'
  | 'EMISSAO_FALLBACK_SEFAZ'
  | 'EMBARQUE';
export type RCVTripEventType =
  | 'TRIP_CREATED'
  | 'TRIP_CLOSED'
  | 'DOCUMENT_LINKED'
  | 'DOCUMENT_LINKED_AFTER_CLOSE'
  | 'DOCUMENT_UNLINKED'
  | 'TRIP_SUBSTITUTED'
  | 'TRIP_CANCELLED'
  | 'MDFE_RECONCILIATION'
  | 'MDFE_FISCALLY_CLOSED';

/**
 * Viagem RC-V canônica. Nesta primeira etapa o source INFERRED é produzido pelo Método A;
 * MDF-e e Método B entram em pacotes posteriores. Fechada não significa imutável.
 */
export interface RCVTrip {
  id: string;
  numero_viagem: string;
  tenant_id: string;
  policy_id: string;
  source: RCVTripSource;
  status: RCVTripStatus;
  version: number;
  origin_uf: string;
  destination_uf: string;
  /**
   * Método A: menor horário principal (emissão/autorização).
   * Método B: menor data/hora de embarque canônica.
   * MDF-e seguirá usando o embarque nativo somente quando o layout C-30 for fechado.
   */
  reference_at?: string;
  billing_competence?: string;
  reference_source?: RCVTripReferenceSource;
  manifest_averbacao_id?: string;
  manifest_document_key?: string;
  manifest_fiscal_status?: 'ENCERRADO';
  manifest_fiscal_closed_at?: string;
  manifest_fiscal_closure_protocol?: string;
  config_version_id: string;
  config_version: number;
  first_acceptance_at: string;
  publication_due_at?: string;
  initial_published_at?: string;
  updated_after_close_count: number;
  last_updated_after_close_at?: string;
  created_at: string;
  updated_at: string;
}

/**
 * Vínculo histórico entre uma averbação RC-V confirmada e uma viagem. O vínculo nunca é apagado:
 * reconciliações futuras encerram o vigente e criam outro.
 */
export interface RCVTripDocumentLink {
  id: string;
  trip_id: string;
  tenant_id: string;
  policy_id: string;
  averbacao_id: string;
  document_type: TipoDocumento;
  document_key: string;
  status: RCVTripLinkStatus;
  source: RCVTripSource;
  accepted_at: string;
  /** Horário de composição do vínculo. No Método A é emissão/autorização; no Método B é embarque. */
  principal_timestamp?: string;
  /** Método B preserva também o embarque explicitamente para relatório/auditoria. */
  boarding_timestamp?: string;
  boarding_raw?: string;
  /** Identificadores válidos normalizados usados na composição Método B (RF-RCV-055). */
  plates?: string[];
  drivers?: string[];
  /** Tipo canônico validado no aceite 59; não é critério de agrupamento. */
  transport_type?: RCVTipoTransporte;
  reference_source?: RCVReferenceSource;
  route_class?: RCVRouteClass;
  origin_uf?: string;
  destination_uf?: string;
  origin_municipality?: string;
  destination_municipality?: string;
  config_version_id: string;
  linked_at: string;
  unlinked_at?: string;
  unlink_reason?: string;
}

/** Evento append-only usado para auditoria e reconstrução das versões da viagem. */
export interface RCVTripEvent {
  id: string;
  trip_id: string;
  tenant_id: string;
  policy_id: string;
  event_type: RCVTripEventType;
  trip_version: number;
  occurred_at: string;
  averbacao_id?: string;
  config_version_id: string;
  details: Record<string, any>;
}


/**
 * Fato fiscal persistente de referência MDF-e → CT-e/NF-e. Não possui estado "aguardando":
 * a referência existe desde o aceite do manifesto e permanece para sempre, seja o documento
 * referenciado recebido antes ou depois.
 */
export interface RCVMdfeReference {
  id: string;
  tenant_id: string;
  policy_id: string;
  mdfe_averbacao_id: string;
  mdfe_trip_id: string;
  mdfe_document_key: string;
  referenced_document_type: 'CTE' | 'NFE';
  referenced_document_key: string;
  linked_averbacao_id?: string;
  created_at: string;
  linked_at?: string;
}

/**
 * Tipo de condição de um sublimite — item D-10 do relatório técnico do wizard de cadastro
 * (31/08, compartilhado pelo usuário): antes só existia por mercadoria (tag); agora também pode
 * ser por CNPJ do tomador, ou pela combinação dos dois. Quando mais de um sublimite bate com o
 * mesmo documento, a condição mais específica prevalece — ver `RuleEngineService`/checagem em
 * `AverbacaoService.process()` (passo 9c): tomador_mercadoria > tomador > mercadoria.
 */
export type TipoCondicaoSublimite = 'mercadoria' | 'tomador' | 'tomador_mercadoria';

/**
 * Sublimite de cobertura, específico de uma apólice (aba "Sublimites" da Ficha do Segurado).
 * `tag` (palavra-chave de mercadoria) é obrigatória para `tipo_condicao` 'mercadoria' e
 * 'tomador_mercadoria', mas ausente para 'tomador' puro. `cnpj_tomador` é obrigatório para
 * 'tomador' e 'tomador_mercadoria', ausente para 'mercadoria' puro — ver validação em
 * `POST /admin/policy-sublimites`.
 */
export interface PolicySublimite {
  id: string;
  policy_id: string;
  tag?: string;
  valor: string;
  /** Ausente = 'mercadoria', para compatibilidade com sublimites cadastrados antes do D-10. */
  tipo_condicao?: TipoCondicaoSublimite;
  cnpj_tomador?: string;
  created_at: string;
}

// ===================== REVOGAÇÃO DE SESSÃO (LOGIN REAL + RBAC, FASE 5 — ITEM 3) =====================

/**
 * Registro de um token de backoffice (emitido por `POST /auth/backoffice-login`) revogado antes
 * do vencimento natural — item 3 da Fase 5 do "Login real + RBAC" (Backlog, seção 4). O sistema
 * é stateless por padrão (JWT sem nenhum registro no servidor); esta lista é o único estado do
 * lado do servidor, e existe só para os `jti` explicitamente revogados — a imensa maioria dos
 * tokens nunca aparece aqui, e cada entrada pode ser descartada com segurança assim que
 * `expires_at` passa (ver `DBStore.isTokenRevoked`/`DBStore.revokeToken`, que fazem essa limpeza
 * de forma preguiçosa a cada chamada, sem precisar de um job separado).
 *
 * Desenho escolhido (opção "a" do desenho mapeado no Backlog): lista de `jti` revogados, não uma
 * tabela completa de sessões ativas (opção "b", mais completa — permitiria listar "onde estou
 * logado" e "sair de todos os dispositivos", mas não foi pedida agora). Resolve o caso de uso
 * confirmado: logout que de fato invalida o token no servidor, não só localmente.
 */
export interface RevokedToken {
  /** Claim `jti` do JWT revogado — identificador único gerado em cada emissão (ver auth.ts). */
  jti: string;
  /** Epoch ms igual ao `exp` do próprio token — permite descartar a entrada quando o token já
   *  expiraria de qualquer forma, sem checar revogação para sempre. */
  expires_at: number;
  /** Epoch ms de quando a revogação foi registrada (auditoria/depuração). */
  revoked_at: number;
  /** `BackofficeAuthenticatedRequest['backoffice'].user_id` de quem era dono do token — auditoria;
   *  não usado para autorizar nada. */
  user_id?: string;
  /** Motivo da revogação — hoje só 'logout', mas o campo já existe para futuros motivos
   *  (ex.: desativação de usuário, "sair de todos os dispositivos" — ver Backlog). */
  motivo: string;
}

// ===================== CNPJs ADICIONAIS / FILIAIS (Fase 1, pacote de 21/09) =====================

/**
 * CNPJ adicional ou filial de um Tenant — achado do relatório técnico de 20/09 (compartilhado
 * pelo usuário): desde sempre, o que era preenchido nessa parte do wizard nunca chegava a ser
 * persistido de verdade (só aparecia na tela e se perdia). Esta entidade corrige isso.
 *
 * Cascata (pacote de 23/09, confirmada pelo usuário): inativar o CNPJ principal — que aqui
 * significa inativar o próprio `Tenant` via `PUT /admin/tenants/:id`, já que o principal não é
 * uma linha nesta lista, é só o campo `Tenant.cnpj` sem status próprio — cascade agora sim para
 * todos os CNPJs adicionais/filiais (ver `router.put('/tenants/:id', ...)` em `routes/admin.ts`).
 * Só nesta direção: reativar o Tenant NÃO reativa os adicionais automaticamente, e inativar um
 * adicional isolado continua sem efeito nenhum sobre `Tenant.status`.
 *
 * Imutabilidade: uma vez cadastrado, `cnpj` nunca é editado nem excluído fisicamente — só
 * inativado/reativado via `status` (regra confirmada pelo usuário no relatório de 13/09).
 */
export interface TenantCnpjAdicional {
  id: string;
  tenant_id: string;
  cnpj: string;
  /** Razão social do CNPJ extra — opcional; o cadastro (wizard) já coleta isso hoje mas
   *  descartava, mesmo achado do CNPJ principal corrigido no pacote de 21/09. */
  razao_social?: string;
  tipo: 'filial' | 'adicional'; // filial = mesma raiz de 8 dígitos do principal; adicional = raiz diferente
  status: 'ATIVO' | 'INATIVO';
  created_at: string;
}

// ===================== HISTÓRICO DE VÍNCULOS (Fase 3, pacote de 21/09) =====================

/**
 * Histórico de vínculo de uma apólice com uma Corretora Líder/Cocorretora/Assessoria — relatório
 * de negócios de 20/09 (compartilhado pelo usuário): "Trocar Corretora/Cocorretora/Assessoria" é
 * tratado como nova vigência do vínculo, não uma sobrescrita — fecha o vínculo antigo (
 * `vigencia_fim = novo_vigencia_inicio - 1 dia`) e abre um novo, preservando o histórico completo.
 *
 * `Policy.broker_id`/`co_broker_id`/`assessoria_id` continuam existindo como estão hoje — são o
 * *cache* do vínculo atualmente vigente para cada papel, exatamente para não quebrar nenhum
 * lugar do sistema que já lê esses três campos diretamente. Esta tabela é a fonte de verdade por
 * trás do "Histórico de Parcerias"; toda troca atualiza os dois em conjunto (ver
 * `POST /admin/policies/:id/trocar-parceria` em `routes/admin.ts`).
 *
 * Um registro inicial (vigencia_fim ausente) é criado automaticamente para cada papel presente
 * na criação da apólice — é o que faz "Histórico de Parcerias" aparecer sempre, mesmo sem
 * nenhuma troca ainda (item 8 da lista de ajustes pontuais do relatório de 20/09).
 *
 * Fora de escopo nesta rodada, por decisão registrada no documento de validação técnica: o
 * disparo de notificação para a corretora nova decidir sobre embarques retroativos (não existe
 * canal de notificação real hoje) — a troca retroativa é permitida e registrada normalmente, só
 * sem nenhum aviso automático.
 */
export interface PolicyPartnerHistory {
  id: string;
  policy_id: string;
  papel: 'lider' | 'cocorretora' | 'assessoria';
  broker_id: string;
  vigencia_inicio: string;
  /** Ausente = vínculo atualmente vigente para este papel. */
  vigencia_fim?: string;
  created_at: string;
}

// ===================== CÓDIGO DE LIBERAÇÃO DE LIMITE (Fase 4, pacote de 21/09) =====================

/**
 * Motor de Código de Liberação de Limite (Averbação Esporádica real) — desenhado em sessão de
 * PRD anterior (ver relatório técnico de 13/09, seção 3.6, compartilhado pelo usuário) mas nunca
 * implementado até esta rodada. Necessário para a estratégia `'exigir-codigo'` do Bloco 1 de
 * Tratamento de Recusas (ver `AverbacaoService`) funcionar de verdade — sem isso, essa estratégia
 * (a padrão, segundo o relatório) recusaria qualquer excedente sem nenhum caminho de liberação.
 *
 * Um código é específico de uma apólice, com validade, um número máximo de usos (ausente =
 * ilimitado) e um valor liberado — para carga e, opcionalmente, para cobertura adicional. Cada
 * uso bem-sucedido incrementa `usos_realizados`; o código para de valer quando `usos_realizados
 * >= usos_maximos` OU a validade passou, o que vier primeiro.
 */
export interface LiberationCode {
  id: string;
  policy_id: string;
  codigo: string; // único dentro da apólice — normalizado (maiúsculas, sem espaço) na comparação
  validade: string; // ISO — depois desta data o código não vale mais, mesmo com usos sobrando
  usos_maximos?: number; // ausente = ilimitado (dentro da validade)
  usos_realizados: number;
  valor_carga_liberado?: number;
  valor_cobertura_adicional_liberado?: number;
  ativo: boolean; // permite desativar manualmente antes da validade, sem apagar o histórico de uso
  created_at: string;
}

// ===================== NOTIFICAÇÃO DE EMBARQUES RETROATIVOS (pacote de 23/09) =====================

/**
 * Notificação enviada à corretora nova quando `POST /admin/policies/:id/trocar-parceria` tem uma
 * `vigencia_inicio` retroativa (no passado) — pergunta se ela quer assumir a responsabilidade
 * pelos embarques daquele período, com prazo de 2 dias úteis para responder. Item decidido com o
 * usuário no pacote de 21/09 (seção "Fora de escopo") e implementado agora, no pacote de 23/09.
 *
 * A resposta (ACEITO/RECUSADO/EXPIRADO) é registrada para consentimento/auditoria — não reescreve
 * `PolicyPartnerHistory` nem o vínculo em si; "quem era a corretora numa data X" continua sendo
 * respondido só pelas datas de vigência do histórico, independente de como esta notificação foi
 * respondida. `EXPIRADO` é calculado de forma preguiçosa (mesmo padrão do resto do sistema — sem
 * job/cron — ver `expirarSeNecessario` em `routes/partnerNotifications.ts`), nunca escrito por um
 * processo em segundo plano.
 */
export interface PartnerChangeNotification {
  id: string;
  policy_id: string;
  /** Corretora nova que precisa decidir — a que passou a ocupar o papel na troca. */
  broker_id: string;
  papel: 'lider' | 'cocorretora' | 'assessoria';
  /** A data retroativa da troca que originou esta notificação. */
  vigencia_inicio: string;
  status: 'PENDENTE' | 'ACEITO' | 'RECUSADO' | 'EXPIRADO';
  /** 2 dias úteis a partir de `created_at` — ver `calcularPrazoDoisDiasUteis`. */
  prazo_limite: string;
  created_at: string;
  respondido_em?: string;
}


