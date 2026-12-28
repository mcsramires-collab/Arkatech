import { resolveRcvInput, validateRcvInput } from '../services/rcvInputService';
import { XMLParserService } from '../services/xmlParser';
import { normalizeCnpj } from '../utils/cnpj';
import { Router, Response } from 'express';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { dbStore } from '../services/dbStore';
import { Tenant, Policy, TenantCnpjAdicional, PolicyPartnerHistory, LiberationCode } from '../types';
import { BackofficeAuthenticatedRequest } from '../middleware/authMiddleware';
import { requirePermission } from '../middleware/rbacMiddleware';
import { policyPertenceAoAtor, tenantPertenceAoAtor } from './adminHelpers';
import { criarNotificacaoSeRetroativa } from './partnerNotifications';
import { CancelamentoService } from '../services/cancelamento';
import { InsurerDispatchService } from '../services/insurerDispatchService';
import { RCVReplicationService } from '../services/rcvReplicationService';
import { RCVTripService } from '../services/rcvTripService';
import { parseSuspensionDate } from '../utils/suspensionDate';

/**
 * Fase 0 a 4 do pacote de 21/09 (compartilhado pelo usuário — validação técnica + implementação
 * combinada) — rotas novas do Portal da Seguradora, extraídas para este arquivo próprio só por
 * tamanho (admin.ts já estava com ~99KB, grande demais para publicar de uma vez com mais estas
 * adições). Continuam no mesmo prefixo /api/v1/admin — ver `router.use('/', pacote2109Router)`
 * em admin.ts. Reaproveita `policyPertenceAoAtor` de adminHelpers.ts (mesmo helper usado no
 * resto do arquivo original).
 */
const router = Router();

function gerarCodigoLiberacaoSeguro(policyId: string): string {
  // 80 bits de aleatoriedade por tentativa. O prefixo ajuda suporte/auditoria sem carregar
  // nenhum significado de negócio no segredo. A unicidade é garantida também contra o store.
  for (let tentativa = 0; tentativa < 10; tentativa += 1) {
    const codigo = `LIB-${crypto.randomBytes(10).toString('hex').toUpperCase()}`;
    const existe = dbStore.liberationCodes.some(
      (item) =>
        item.policy_id === policyId &&
        item.codigo.trim().toUpperCase() === codigo
    );
    if (!existe) return codigo;
  }
  throw new Error('Não foi possível gerar um código de liberação único.');
}

/**
 * Fase 0 do pacote de 21/09 (compartilhado pelo usuário) — status do cadastro (Ativo/Ativo
 * parcial/Sem apólices vigentes/Inativo), calculado uma única vez aqui em vez de recalculado de
 * formas ligeiramente diferentes em cada tela (Consultar Segurados, Ficha, resumo da carteira) —
 * risco de divergência apontado no documento de validação técnica. Regra confirmada no relatório
 * de negócios de 20/09: `Tenant.status === 'INATIVO'` tem prioridade sobre qualquer situação de
 * apólice; senão, considera "vigente" uma apólice `ATIVA` com `vigencia_fim` no futuro e sem
 * suspensão em vigor no momento (mesmo cálculo de `isPolicySuspensa` do motor de averbação).
 * Exportada — usada por `GET /admin/tenants` em admin.ts.
 */
export function calcularStatusCadastro(
  tenant: Tenant,
  apolicesDoTenant: Policy[]
): 'ATIVO' | 'ATIVO_PARCIAL' | 'SEM_APOLICES_VIGENTES' | 'INATIVO' {
  if (tenant.status === 'INATIVO') return 'INATIVO';
  const agora = Date.now();
  const estaVigente = (p: Policy) => {
    const suspensa =
      Boolean(p.suspensa_desde) &&
      new Date(p.suspensa_desde!).getTime() <= agora &&
      (!p.suspensa_ate || new Date(p.suspensa_ate).getTime() >= agora);
    return p.status === 'ATIVA' && !suspensa && new Date(p.vigencia_fim).getTime() >= agora;
  };
  if (apolicesDoTenant.length === 0) return 'SEM_APOLICES_VIGENTES';
  const vigentes = apolicesDoTenant.filter(estaVigente).length;
  if (vigentes === 0) return 'SEM_APOLICES_VIGENTES';
  if (vigentes === apolicesDoTenant.length) return 'ATIVO';
  return 'ATIVO_PARCIAL';
}

/**
 * Fase 3 do pacote de 21/09 — cria o(s) registro(s) inicial(is) de PolicyPartnerHistory no
 * momento em que a apólice é criada, para "Histórico de Parcerias" aparecer sempre (item 8 da
 * lista de ajustes pontuais do relatório de 20/09), mesmo sem nenhuma troca ainda. Um registro
 * por papel presente (líder sempre existe; cocorretora/assessoria só se informados). Exportada —
 * usada por `POST /admin/policies` e `POST /admin/insurer-clients` em admin.ts.
 */
export function seedPartnerHistory(policy: Policy): void {
  const vigenciaInicio = policy.vigencia_inicio;
  const papeis: { papel: PolicyPartnerHistory['papel']; broker_id?: string }[] = [
    { papel: 'lider', broker_id: policy.broker_id },
    { papel: 'cocorretora', broker_id: policy.co_broker_id },
    { papel: 'assessoria', broker_id: policy.assessoria_id }
  ];
  for (const { papel, broker_id } of papeis) {
    if (!broker_id) continue;
    dbStore.policyPartnerHistory.push({
      id: uuidv4(),
      policy_id: policy.id,
      papel,
      broker_id,
      vigencia_inicio: vigenciaInicio,
      created_at: new Date().toISOString()
    });
  }
}

// --- CNPJs Adicionais / Filiais (Fase 1 do pacote de 21/09) — ver TenantCnpjAdicional em
// types/index.ts para o escopo desta versão (sem cascata automática para Tenant.status). ---
router.get('/tenants/:id/cnpjs-adicionais', requirePermission('clientes', 'ver'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  if (!tenantPertenceAoAtor(req, res, id)) return;
  return res.json({
    status: 'sucesso',
    cnpjs: dbStore.tenantCnpjsAdicionais.filter((c) => c.tenant_id === id)
  });
});

router.post('/tenants/:id/cnpjs-adicionais', requirePermission('clientes', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  if (!tenantPertenceAoAtor(req, res, id)) return;
  const tenant = dbStore.tenants.find((t) => t.id === id);
  if (!tenant) {
    return res.status(404).json({ status: 'erro', mensagem: 'Cliente não encontrado.' });
  }
  const { cnpj, tipo, razao_social } = req.body;
  if (!cnpj || (tipo !== 'filial' && tipo !== 'adicional')) {
    return res.status(400).json({ status: 'erro', mensagem: "cnpj e tipo ('filial' ou 'adicional') são obrigatórios." });
  }
  const cnpjLimpo = normalizeCnpj(cnpj);
  const jaExiste = dbStore.tenantCnpjsAdicionais.some(
    (c) => c.tenant_id === id && normalizeCnpj(c.cnpj) === cnpjLimpo
  );
  if (jaExiste) {
    return res.status(409).json({ status: 'erro', mensagem: 'Este CNPJ já está cadastrado para este cliente.' });
  }
  const novo: TenantCnpjAdicional = {
    id: uuidv4(),
    tenant_id: id,
    cnpj,
    razao_social: razao_social || undefined,
    tipo,
    status: 'ATIVO',
    created_at: new Date().toISOString()
  };
  dbStore.tenantCnpjsAdicionais.push(novo);
  dbStore.persist();
  return res.json({ status: 'sucesso', cnpj_adicional: novo });
});

// Imutabilidade de CNPJ (confirmada no relatório de 13/09): só `status` pode mudar aqui —
// inativar/reativar, nunca editar o número nem excluir fisicamente.
router.put('/tenants/:id/cnpjs-adicionais/:cnpjId', requirePermission('clientes', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  if (!tenantPertenceAoAtor(req, res, req.params.id)) return;
  const { cnpjId } = req.params;
  const registro = dbStore.tenantCnpjsAdicionais.find((c) => c.id === cnpjId && c.tenant_id === req.params.id);
  if (!registro) {
    return res.status(404).json({ status: 'erro', mensagem: 'CNPJ adicional não encontrado para este cliente.' });
  }
  const { status } = req.body;
  if (status !== 'ATIVO' && status !== 'INATIVO') {
    return res.status(400).json({ status: 'erro', mensagem: "status deve ser 'ATIVO' ou 'INATIVO'." });
  }
  registro.status = status;
  dbStore.persist();
  return res.json({ status: 'sucesso', cnpj_adicional: registro });
});

// --- Suspensão de Apólice (Fase 2 do pacote de 21/09) — ver Policy.suspensa_desde/suspensa_ate
// em types/index.ts para o cálculo de "está suspensa agora". Reativar limpa os dois campos —
// não preserva histórico de suspensões passadas nesta primeira versão. ---
router.post('/policies/:id/suspensao', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const policy = dbStore.policies.find((p) => p.id === id);
  if (!policy) {
    return res.status(404).json({ status: 'erro', mensagem: 'Apólice não localizada.' });
  }
  if (!policyPertenceAoAtor(req, res, id)) return;

  const { desde, ate } = req.body ?? {};
  if (desde === undefined || desde === null || desde === '') {
    return res.status(400).json({ status: 'erro', mensagem: 'desde é obrigatório (data de início da suspensão).' });
  }
  const inicio = parseSuspensionDate(desde);
  if (inicio === null) {
    return res.status(400).json({ status: 'erro', mensagem: 'desde deve ser uma data válida (YYYY-MM-DD) ou timestamp ISO com fuso horário.' });
  }
  // Preserve optional/empty end dates as indefinite; false, zero and other types
  // are invalid rather than silently removing an existing suspension end.
  const semFim = ate === undefined || ate === null || ate === '';
  const fim = semFim ? null : parseSuspensionDate(ate);
  if (!semFim && fim === null) {
    return res.status(400).json({ status: 'erro', mensagem: 'ate deve ser uma data válida (YYYY-MM-DD) ou timestamp ISO com fuso horário.' });
  }
  if (fim !== null && fim < inicio) {
    return res.status(400).json({ status: 'erro', mensagem: 'ate deve ser igual ou posterior a desde.' });
  }
  policy.suspensa_desde = desde;
  policy.suspensa_ate = semFim ? undefined : ate;
  dbStore.persist();
  return res.json({ status: 'sucesso', policy });
});

router.delete('/policies/:id/suspensao', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const policy = dbStore.policies.find((p) => p.id === id);
  if (!policy) {
    return res.status(404).json({ status: 'erro', mensagem: 'Apólice não localizada.' });
  }
  if (!policyPertenceAoAtor(req, res, id)) return;
  policy.suspensa_desde = undefined;
  policy.suspensa_ate = undefined;
  dbStore.persist();
  return res.json({ status: 'sucesso', policy });
});

// --- Histórico de Vínculos (Fase 3 do pacote de 21/09) — ver PolicyPartnerHistory em
// types/index.ts. "Trocar Parceria" fecha o registro aberto daquele papel (vigencia_fim =
// vigencia_inicio da troca menos 1 dia) e abre um novo, atualizando também o campo-cache
// correspondente em Policy (broker_id/co_broker_id/assessoria_id) para não quebrar nenhum lugar
// que já lê esses três campos diretamente. Notificação de embarques retroativos: implementada no
// pacote de 23/09 — ver criarNotificacaoSeRetroativa (partnerNotifications.ts), chamada abaixo. ---
router.get('/policies/:id/historico-parcerias', requirePermission('apolices', 'ver'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  if (!policyPertenceAoAtor(req, res, id)) return;
  const historico = dbStore.policyPartnerHistory
    .filter((h) => h.policy_id === id)
    .sort((a, b) => b.vigencia_inicio.localeCompare(a.vigencia_inicio));
  return res.json({ status: 'sucesso', historico });
});

router.post('/policies/:id/trocar-parceria', requirePermission('apolices', 'editar'), async (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const policy = dbStore.policies.find((p) => p.id === id);
  if (!policy) {
    return res.status(404).json({ status: 'erro', mensagem: 'Apólice não localizada.' });
  }
  if (!policyPertenceAoAtor(req, res, id)) return;

  const { papel, broker_id, vigencia_inicio } = req.body;
  const papeisValidos = ['lider', 'cocorretora', 'assessoria'];
  if (!papeisValidos.includes(papel) || !broker_id || !vigencia_inicio) {
    return res.status(400).json({
      status: 'erro',
      mensagem: "papel ('lider'|'cocorretora'|'assessoria'), broker_id e vigencia_inicio são obrigatórios."
    });
  }

  const registroAberto = dbStore.policyPartnerHistory.find(
    (h) => h.policy_id === id && h.papel === papel && !h.vigencia_fim
  );
  if (registroAberto) {
    const fimAnterior = new Date(new Date(vigencia_inicio).getTime() - 24 * 60 * 60 * 1000).toISOString();
    registroAberto.vigencia_fim = fimAnterior;
  }

  const novoRegistro: PolicyPartnerHistory = {
    id: uuidv4(),
    policy_id: id,
    papel,
    broker_id,
    vigencia_inicio,
    created_at: new Date().toISOString()
  };
  dbStore.policyPartnerHistory.push(novoRegistro);

  if (papel === 'lider') policy.broker_id = broker_id;
  else if (papel === 'cocorretora') policy.co_broker_id = broker_id;
  else policy.assessoria_id = broker_id;

  dbStore.persist();

  // Fase "Notificação de Embarques Retroativos" (pacote de 23/09) — se a vigência é retroativa,
  // avisa a corretora nova por e-mail e abre uma janela de 2 dias úteis para ela decidir; nunca
  // bloqueia a troca em si, que já está efetivada acima independente da resposta.
  await criarNotificacaoSeRetroativa(policy, papel, broker_id, vigencia_inicio);

  return res.json({ status: 'sucesso', policy, vinculo: novoRegistro });
});

/**
 * Desfazer Troca de Parceria (pacote de 27/09, compartilhado pelo usuário) — janela de 10
 * minutos para reverter uma troca feita por engano, sem deixar rastro de uma decisão errada no
 * histórico. Só funciona no vínculo mais recente daquele papel: reabre o vínculo anterior
 * (remove o `vigencia_fim` que a troca havia fechado) e remove o registro criado pela troca,
 * revertendo também o campo-cache correspondente em `Policy`. Papel 'lider' nunca fica sem
 * vínculo (toda apólice sempre tem uma corretora líder) — cocorretora/assessoria voltam a
 * `undefined` quando não havia vínculo anterior nenhum.
 */
router.post(
  '/policies/:id/trocar-parceria/:vinculoId/desfazer',
  requirePermission('apolices', 'editar'),
  (req: BackofficeAuthenticatedRequest, res) => {
    const { id, vinculoId } = req.params;
    const policy = dbStore.policies.find((p) => p.id === id);
    if (!policy) {
      return res.status(404).json({ status: 'erro', mensagem: 'Apólice não localizada.' });
    }
    if (!policyPertenceAoAtor(req, res, id)) return;

    const registro = dbStore.policyPartnerHistory.find((h) => h.id === vinculoId && h.policy_id === id);
    if (!registro) {
      return res.status(404).json({ status: 'erro', mensagem: 'Vínculo não encontrado nesta apólice.' });
    }

    const DEZ_MINUTOS_MS = 10 * 60 * 1000;
    if (Date.now() - new Date(registro.created_at).getTime() > DEZ_MINUTOS_MS) {
      return res.status(409).json({ status: 'erro', mensagem: 'O prazo de 10 minutos para desfazer esta troca já passou.' });
    }

    const anterior = dbStore.policyPartnerHistory
      .filter((h) => h.policy_id === id && h.papel === registro.papel && h.id !== registro.id)
      .sort((a, b) => b.vigencia_inicio.localeCompare(a.vigencia_inicio))[0];

    dbStore.policyPartnerHistory = dbStore.policyPartnerHistory.filter((h) => h.id !== registro.id);

    if (anterior) {
      anterior.vigencia_fim = undefined;
    }
    const brokerIdRevertido = anterior?.broker_id;
    if (registro.papel === 'lider') {
      if (brokerIdRevertido) policy.broker_id = brokerIdRevertido;
      // 'lider' nunca fica sem valor — se não havia anterior (não deveria acontecer na prática,
      // já que toda apólice nasce com líder), mantém o broker_id atual em vez de apagar.
    } else if (registro.papel === 'cocorretora') {
      policy.co_broker_id = brokerIdRevertido;
    } else {
      policy.assessoria_id = brokerIdRevertido;
    }

    dbStore.persist();
    return res.json({ status: 'sucesso', policy });
  }
);


// --- Código de Liberação de Limite (Fase 4 do pacote de 21/09) — Averbação Esporádica real, ver
// LiberationCode em types/index.ts. Necessário para a estratégia 'exigir-codigo' do Bloco 1 de
// Tratamento de Recusas funcionar de verdade no motor (AverbacaoService.avaliarLimiteComEstrategia). ---
router.get('/policy-liberation-codes', requirePermission('apolices', 'ver'), (req: BackofficeAuthenticatedRequest, res) => {
  const { policy_id } = req.query;
  if (!policyPertenceAoAtor(req, res, policy_id)) return;
  const codes = dbStore.liberationCodes.filter((c) => c.policy_id === policy_id);
  return res.json({ status: 'sucesso', codigos: codes });
});

router.post('/policy-liberation-codes', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const {
    policy_id,
    codigo,
    validade,
    usos_maximos,
    valor_carga_liberado,
    valor_cobertura_adicional_liberado
  } = req.body;
  if (!policyPertenceAoAtor(req, res, policy_id)) return;
  if (!validade) {
    return res.status(400).json({ status: 'erro', mensagem: 'validade é obrigatória.' });
  }

  const usosMaximos =
    usos_maximos === undefined || usos_maximos === null || usos_maximos === ''
      ? undefined
      : Number(usos_maximos);
  if (
    usosMaximos !== undefined &&
    (!Number.isInteger(usosMaximos) || usosMaximos < 1)
  ) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'usos_maximos deve ser um inteiro maior ou igual a 1.'
    });
  }

  const valorCarga =
    valor_carga_liberado === undefined || valor_carga_liberado === null
      ? undefined
      : Number(valor_carga_liberado);
  if (valorCarga !== undefined && (!Number.isFinite(valorCarga) || valorCarga < 0)) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'valor_carga_liberado deve ser um número maior ou igual a zero.'
    });
  }

  const valorCobertura =
    valor_cobertura_adicional_liberado === undefined ||
    valor_cobertura_adicional_liberado === null
      ? undefined
      : Number(valor_cobertura_adicional_liberado);
  if (valorCobertura !== undefined && (!Number.isFinite(valorCobertura) || valorCobertura < 0)) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'valor_cobertura_adicional_liberado deve ser um número maior ou igual a zero.'
    });
  }

  const codigoNormalizado =
    typeof codigo === 'string' && codigo.trim()
      ? codigo.trim().toUpperCase()
      : gerarCodigoLiberacaoSeguro(String(policy_id));

  const jaExiste = dbStore.liberationCodes.some(
    (item) =>
      item.policy_id === policy_id &&
      item.codigo.trim().toUpperCase() === codigoNormalizado
  );
  if (jaExiste) {
    return res.status(409).json({
      status: 'erro',
      mensagem: 'Já existe um código de liberação com esse valor para esta apólice.'
    });
  }

  const novo: LiberationCode = {
    id: uuidv4(),
    policy_id,
    codigo: codigoNormalizado,
    validade: String(validade),
    usos_maximos: usosMaximos,
    usos_realizados: 0,
    valor_carga_liberado: valorCarga,
    valor_cobertura_adicional_liberado: valorCobertura,
    ativo: true,
    created_at: new Date().toISOString()
  };
  dbStore.liberationCodes.push(novo);
  dbStore.persist();
  return res.json({ status: 'sucesso', codigo_liberacao: novo });
});

router.put('/policy-liberation-codes/:id', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const codigo = dbStore.liberationCodes.find((c) => c.id === id);
  if (!codigo) {
    return res.status(404).json({ status: 'erro', mensagem: 'Código de liberação não encontrado.' });
  }
  if (!policyPertenceAoAtor(req, res, codigo.policy_id)) return;
  const { validade, usos_maximos, valor_carga_liberado, valor_cobertura_adicional_liberado, ativo } = req.body;
  if (validade !== undefined) codigo.validade = validade;
  if (usos_maximos !== undefined) codigo.usos_maximos = usos_maximos === null ? undefined : Number(usos_maximos);
  if (valor_carga_liberado !== undefined) codigo.valor_carga_liberado = valor_carga_liberado === null ? undefined : Number(valor_carga_liberado);
  if (valor_cobertura_adicional_liberado !== undefined) {
    codigo.valor_cobertura_adicional_liberado =
      valor_cobertura_adicional_liberado === null ? undefined : Number(valor_cobertura_adicional_liberado);
  }
  if (ativo !== undefined) codigo.ativo = Boolean(ativo);
  dbStore.persist();
  return res.json({ status: 'sucesso', codigo_liberacao: codigo });
});

router.delete('/policy-liberation-codes/:id', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const codigo = dbStore.liberationCodes.find((c) => c.id === id);
  if (codigo && !policyPertenceAoAtor(req, res, codigo.policy_id)) return;
  if (!codigo && req.backoffice?.actor_type !== 'INTERNAL_USER' && req.backoffice?.actor_type !== 'SEGURADORA') {
    return res.status(403).json({ status: 'erro', mensagem: 'Esta área é exclusiva de seguradoras e da administração Arckatech.' });
  }
  dbStore.liberationCodes = dbStore.liberationCodes.filter((c) => c.id !== id);
  dbStore.persist();
  return res.json({ status: 'sucesso', mensagem: 'Código de liberação removido com sucesso.' });
});

// --- Fila de Aprovação de Averbações (Fase 4 do pacote de 21/09 — "Documentos Pendentes" /
// Tratamento de Recusas Bloco 1 e 2). Decidir um PENDENTE_APROVACAO: aprovar gera um número de
// averbação de verdade (mesma lógica de sucesso do motor, sem reprocessar as regras — a decisão
// humana SUBSTITUI a regra que gerou a pendência); recusar converte para ERRO. Cancelar só é
// permitido a partir de PENDENTE_APROVACAO — vira CANCELADO_NAO_AVERBADO, distinto do "Cancelado"
// (documento averbado e depois cancelado, ver o motor de cancelamento pós-averbação abaixo). ---
router.post('/averbacoes/:id/decidir', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const averbacao = dbStore.averbacoes.find((a) => a.id === id);
  if (!averbacao) {
    return res.status(404).json({ status: 'erro', mensagem: 'Averbação não encontrada.' });
  }
  if (!policyPertenceAoAtor(req, res, averbacao.policy_id)) return;
  if (averbacao.status !== 'PENDENTE_APROVACAO') {
    return res.status(409).json({ status: 'erro', mensagem: 'Esta averbação não está mais pendente de decisão.' });
  }

  const { decisao, comentario } = req.body;
  if (decisao !== 'APROVAR' && decisao !== 'RECUSAR') {
    return res.status(400).json({ status: 'erro', mensagem: "decisao deve ser 'APROVAR' ou 'RECUSAR'." });
  }

  if (decisao === 'APROVAR') {
    const p = dbStore.policies.find(p=>p.id===averbacao.policy_id);
    if (p?.ramo === 'RCV') {
      const config=dbStore.rcvPolicyConfigVersions.filter(c=>c.policy_id===p.id).sort((a,b)=>b.version-a.version)[0];
      if (!config && averbacao.ambiente==='producao' && averbacao.tp_amb_sefaz!==2) return res.status(409).json({status:'erro',codigo:'ERR-RCV-CONFIG',mensagem:'Configure a apólice RC-V antes da aprovação.'});
      if (config) {
        const raw=dbStore.rawXmlStore.find(r=>r.id===averbacao.raw_xml_id && r.tenant_id===averbacao.tenant_id);
        if(!raw) return res.status(409).json({status:'erro',mensagem:'Documento RC-V indisponível para validar a aprovação.'});
        const parsed=XMLParserService.parse(raw.content_xml);
        const context=resolveRcvInput(parsed,averbacao.rcv_input_context);
        const validation=validateRcvInput(parsed,context,config,new Date().toISOString());
        if(!validation.ok) return res.status(409).json({status:'erro',codigo:validation.code,mensagem:'A averbação não atende às regras obrigatórias RC-V.'});
        averbacao.rcv_input_context=context; averbacao.rcv_context=validation.context; averbacao.rcv_config_version_id=config.id;
      }
    }
  }

  const ator = req.backoffice;
  averbacao.decidido_por = ator?.user_id ?? ator?.actor_type;
  averbacao.decidido_em = new Date().toISOString();
  if (comentario) averbacao.regras_internas_aplicadas.push(`Decisão da seguradora: ${comentario}`);

  if (decisao === 'RECUSAR') {
    averbacao.status = 'ERRO';
    dbStore.persist();
    return res.json({ status: 'sucesso', averbacao });
  }

  // Aprovar libera a decisão interna. Em produção real, ainda é obrigatório obter ACK externo:
  // a rota NÃO pode transformar aprovação humana em confirmação da seguradora.
  const policy = dbStore.policies.find((p) => p.id === averbacao.policy_id)!;
  const tenant = dbStore.tenants.find((t) => t.id === averbacao.tenant_id);
  const timestampISO = new Date().toISOString();
  averbacao.status = 'SUCESSO';
  averbacao.codigo_resposta = 'SUC-2000';
  averbacao.timestamp = timestampISO;

  const precisaAckExterno =
    tenant?.ambiente === 'producao' && averbacao.tp_amb_sefaz !== 2;

  if (precisaAckExterno) {
    averbacao.mensagem_resposta =
      `Averbação aprovada manualmente após pendência (${averbacao.motivo_pendencia}); aguardando confirmação externa da seguradora.`;
    dbStore.persist();
    InsurerDispatchService.queueValidatedAverbacao(averbacao.id);
    return res.json({ status: 'sucesso', averbacao });
  }

  const numeroAverbacao = `AVB-${policy.ramo}-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  averbacao.numero_averbacao = numeroAverbacao;
  averbacao.mensagem_resposta =
    `Averbação aprovada manualmente após pendência (${averbacao.motivo_pendencia}). Número: ${numeroAverbacao}.`;
  dbStore.persist();

  if (policy.ramo === 'RCV') {
    try {
      RCVTripService.confirmAcceptedAverbacao(averbacao.id, timestampISO);
    } catch (error) {
      console.error('[rcv] Falha ao compor viagem após aprovação manual.', error);
    }
  } else if (policy.ramo === 'RCTRC' || policy.ramo === 'RCDC') {
    try {
      RCVReplicationService.replicateSafely(averbacao.id);
    } catch (error) {
      console.error('[rcv] Falha ao replicar 54/55 para 59 após aprovação manual.', error);
    }
  }

  return res.json({ status: 'sucesso', averbacao });
});

router.post('/averbacoes/:id/cancelar', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const averbacao = dbStore.averbacoes.find((a) => a.id === id);
  if (!averbacao) {
    return res.status(404).json({ status: 'erro', mensagem: 'Averbação não encontrada.' });
  }
  if (!policyPertenceAoAtor(req, res, averbacao.policy_id)) return;
  if (averbacao.status !== 'PENDENTE_APROVACAO') {
    return res.status(409).json({
      status: 'erro',
      mensagem: 'Só é possível cancelar um documento ainda pendente de aprovação — este já foi decidido ou nunca esteve na fila.'
    });
  }
  averbacao.status = 'CANCELADO_NAO_AVERBADO';
  averbacao.decidido_por = req.backoffice?.user_id ?? req.backoffice?.actor_type;
  averbacao.decidido_em = new Date().toISOString();
  dbStore.persist();
  return res.json({ status: 'sucesso', averbacao });
});

// --- Motor de Cancelamento pós-averbação (pacote de 23/09) — lado da seguradora: sem restrição
// de prazo (o segurado tem o dele em POST /tenant/averbacoes/:id/cancelar, ver tenant.ts), mas
// exige o mesmo evento de cancelamento REAL do Sefaz — ver CancelamentoService. ---
router.post('/averbacoes/:id/cancelar-averbado', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const averbacao = dbStore.averbacoes.find((a) => a.id === id);
  if (!averbacao) {
    return res.status(404).json({ status: 'erro', mensagem: 'Averbação não encontrada.' });
  }
  if (!policyPertenceAoAtor(req, res, averbacao.policy_id)) return;

  const { xml_evento_cancelamento } = req.body;
  if (!xml_evento_cancelamento || typeof xml_evento_cancelamento !== 'string') {
    return res.status(400).json({ status: 'erro', mensagem: 'xml_evento_cancelamento é obrigatório.' });
  }

  const resultado = CancelamentoService.processar({
    averbacaoAnterior: averbacao,
    xmlEvento: xml_evento_cancelamento,
    requisitante: 'SEGURADORA'
  });

  const statusCode = resultado.status === 'erro' ? 400 : 200;
  return res.status(statusCode).json(resultado);
});

export default router;

