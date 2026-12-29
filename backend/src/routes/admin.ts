import { normalizeRamo } from '../utils/ramo';
import { normalizeCnpj, isCnpjFormatValid } from '../utils/cnpj';
import { createClientCredentials, generateClientSecret, hashClientSecret } from '../utils/clientCredentials';
import { Router, Response } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { dbStore } from '../services/dbStore';
import { ResponseTemplate, Tenant, Policy, PolicyRule, DocumentRule, TipoDocumento, InsurerCoverage, RbacProfile, TenantUser, BusinessRuleRequest, PolicyBusinessSettings, PolicySublimite, TipoCondicaoSublimite, Broker, DelegationException, DelegationExceptionLevel, PolicyCoverageValue, TenantCnpjAdicional, PolicyPartnerHistory, LiberationCode, Averbacao } from '../types';
import { MockGeneratorService } from '../services/mockGenerator';
import { BatchRunnerService } from '../services/batchRunner';
import { getTestLabCatalog } from '../services/testLabCatalog';
import { TestLabRunnerService } from '../services/testLabRunner';
import { TestLabSafetyService } from '../services/testLabSafety';
import { TestLabStudioService } from '../services/testLabStudio';
import { TestLabCatalogAuditService } from '../services/testLabCatalogAudit';
import { PurgeService } from '../services/purgeService';
import { AverbacaoService } from '../services/averbacao';
import { sendActivationInviteEmail } from '../services/emailService';
import { aplicarAcaoDelegada, validatePolicyParties } from '../services/delegatedActions';
import { BackofficeAuthenticatedRequest } from '../middleware/authMiddleware';
import { requirePermission } from '../middleware/rbacMiddleware';
import pacote2109Router, { calcularStatusCadastro, seedPartnerHistory } from './adminPacote2109';
import { efetivarInativacaoProgramadaSeNecessaria, sincronizarStatusCadastroSeNecessario } from '../services/tenantLifecycle';
import { resolveInsurerId, policyPertenceAoAtor, apenasInternalUser } from './adminHelpers';
import adminSeguradora1Router from './adminSeguradora1';
import adminSeguradora2Router from './adminSeguradora2';
import partnerNotificationsRouter from './partnerNotifications';
import supportAdminRouter from './supportAdmin';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
router.use(supportAdminRouter);

/**
 * Fase 4 do item "Login real + RBAC" (Backlog, seção 4) para admin.ts — ao contrário de
 * broker.ts (Fase 4 anterior: sem tráfego real hoje, migração completa de uma vez), estas rotas
 * JÁ são consumidas em produção pelo BFF do Portal da Seguradora (arckatechseguradora), que hoje
 * envia `insurer_id` fixo (`SEED_INSURER_ID` — ver claude/Backlog_Proximos_Passos.md no Project)
 * em ~30 pontos. A migração cobre exatamente essas rotas nesta rodada — mantendo 100%
 * compatibilidade para a administração Arckatech (login real ADM ou a chave interna, tratada
 * como ADM sintético), que continua podendo informar `insurer_id` livremente para dar suporte a
 * qualquer seguradora. Rotas que hoje não têm nenhum consumidor de frontend (gestão interna:
 * tenants POST/PUT, policy-rules, document-rules, templates, mock/generate, importar-lote,
 * simulador, expurgo, relatorio, docs, dashboard-stats global, rbac-profiles, tenant-users,
 * regras-solicitacoes, policies/bulk-update) foram restritas a `actor_type === 'INTERNAL_USER'`
 * (ver `apenasInternalUser` abaixo) — fecha o acesso de uma SEGURADORA/CORRETORA autenticada a
 * ferramentas de administração que nunca foram pensadas para esse público, sem risco de quebrar
 * nada (nenhum tráfego real passava por ali com outro ator).
 */
/**
 * "requirePermission() por módulo", item 2 da lista de próximos passos combinada com o usuário
 * (Backlog, seção 4) — até aqui, `resolveInsurerId`/`policyPertenceAoAtor`/`apenasInternalUser`
 * (Fase 4, acima) resolviam só IDENTIDADE (quem é o ator, o que ele pode enxergar por
 * carteira/apólice) — nunca NÍVEL de permissão. Um usuário de SEGURADORA com um RbacProfile
 * "só visualização" conseguia fazer POST/PUT/DELETE normalmente, contanto que a apólice/seguradora
 * fosse a dele. `requirePermission(modulo, nivel)` (já existia pronto desde a Fase 1, nunca ligado
 * a nenhuma rota) fecha essa lacuna.
 *
 * Onde foi ligado nesta rodada — rotas com consumidor real hoje no Portal da Seguradora/Corretora
 * (as mesmas que já usam `resolveInsurerId`/`policyPertenceAoAtor` acima), mapeadas para os 6
 * módulos de `RbacProfile.permissions` (ver rbacMiddleware.ts): `/policies` e as sub-rotas
 * escopadas por `policy_id` que não são valor-de-cobertura → `apolices`; `/insurer-coverages` e
 * `/policy-coverage-values` → `coberturas`; `/tenants` (GET) e `/insurer-clients` → `clientes`;
 * `/insurer-dashboard-stats` e `/insurer-averbacoes` → `relatorios`; `/delegation-permissions`,
 * `/delegation-exceptions` e `/approval-requests` → `delegacao_corretora`; `/tenant-users` →
 * `usuarios` (além do `apenasInternalUser` que já tinha).
 *
 * Onde NÃO foi ligado, de propósito: `/rbac-profiles` (gerenciar os próprios perfis de permissão
 * é mais sensível que qualquer nível de "usuarios" existente — fica exclusivo de ADM/AGENTE via
 * `apenasInternalUser`, sem mapeamento de módulo novo, até existir uma decisão explícita sobre
 * isso); `/brokers` (POST/PUT/DELETE — decisão de escopo já em aberto no Backlog, ver seção 2:
 * `Broker` é uma entidade global sem `insurer_id`, então nenhum dos 6 módulos existentes cobre
 * "gerenciar corretoras globalmente" de forma correta); `/tenants/me`,
 * `/tenants/me/session-duration`, `/tenants/lookup` (autoatendimento/consulta pública, não são
 * recursos de um "módulo" no sentido de RbacProfile); e as demais rotas já exclusivas de
 * `apenasInternalUser` sem consumidor real no frontend (`/policy-rules`, `/document-rules`,
 * `/templates`, `/mock/generate`, `/importar-lote`, `/simulador`, `/expurgo`, `/relatorio`,
 * `/docs`, `/dashboard-stats` global, `/regras-solicitacoes`) — continuam ADM/AGENTE-only como já
 * estavam; não têm um módulo de RbacProfile que faça sentido para elas hoje.
 *
 * `requirePermission` é aplicado como middleware de rota (roda ANTES do handler, e portanto antes
 * de `resolveInsurerId`/`policyPertenceAoAtor` dentro dele) — ADM sempre passa (bypass já
 * embutido no helper); AGENTE/SEGURADORA/CORRETORA precisam do nível mínimo no módulo. Isso é uma
 * mudança de comportamento real para o usuário de teste AGENTE (`perfilAgenteSuporte`, seed): ele
 * já tinha só "ver" nesses módulos por desenho do perfil, mas como nada checava o RbacProfile até
 * agora, ele conseguia editar/excluir livremente por ser INTERNAL_USER — agora fica de fato restrito
 * a leitura, como o perfil sempre disse que deveria ser.
 */

/**
 * Fase 5 do item "Login real + RBAC" (Backlog, seção 4) — teto padrão de `token_duration_hours`
 * para tenants que nunca tiveram `token_duration_max_hours` customizado por um ADM (ver
 * `Tenant.token_duration_max_hours` em types/index.ts). Usado por `PUT
 * /tenants/me/session-duration` abaixo.
 */
const DEFAULT_TOKEN_DURATION_MAX_HOURS = 24;

// Fase 0-4 do pacote de 21/09 (compartilhado pelo usuário) — rotas novas extraídas para
// adminPacote2109.ts (arquivo próprio só por tamanho — este arquivo já estava muito grande
// para publicar de uma vez; nenhuma mudança de comportamento, mesmo prefixo /api/v1/admin).
router.use('/', pacote2109Router);
router.use('/', adminSeguradora1Router);
router.use('/', adminSeguradora2Router);
router.use('/', partnerNotificationsRouter);

// --- 1. GESTÃO DE CLIENTES / TENANTS (com flag ambiente: teste vs producao) ---
// GET fica aberto para SEGURADORA (filtrado à carteira dela, via as apólices que a vinculam a um
// tenant — Tenant não tem insurer_id direto) além de ADM — é o que back listarSegurados() no
// Portal da Seguradora consome. POST/PUT (acima) seguem exclusivos de ADM.
router.get('/tenants', requirePermission('clientes', 'ver'), (req: BackofficeAuthenticatedRequest, res) => {
  const ator = req.backoffice;
  // Efetiva qualquer inativação agendada cuja data já passou, antes de montar a resposta — sem
  // isso a tela mostraria "Ativo" num cadastro que já deveria estar inativo (ver
  // services/tenantLifecycle.ts).
  dbStore.tenants.forEach(efetivarInativacaoProgramadaSeNecessaria);
  // Inativação Automática por Ausência de Apólice Vigente (pacote de 27/09, confirmado pelo
  // usuário): o cadastro vira INATIVO de verdade assim que não sobra nenhuma apólice vigente —
  // calculado aqui, antes de montar a resposta, pelo mesmo motivo acima.
  dbStore.tenants.forEach((t) =>
    sincronizarStatusCadastroSeNecessario(t, dbStore.policies.filter((p) => p.tenant_id === t.id))
  );
  const comStatusCadastro = (tenants: Tenant[]) =>
    tenants.map((t) => ({
      ...t,
      status_cadastro: calcularStatusCadastro(t, dbStore.policies.filter((p) => p.tenant_id === t.id)),
      cnpjs_adicionais: dbStore.tenantCnpjsAdicionais.filter((c) => c.tenant_id === t.id)
    }));
  if (ator?.actor_type === 'SEGURADORA') {
    if (!ator.insurer_id) {
      return res.status(403).json({ status: 'erro', mensagem: 'Seu usuário não está vinculado a nenhuma seguradora — sem acesso a esta área.' });
    }
    const tenantIds = new Set(dbStore.policies.filter((p) => p.insurer_id === ator.insurer_id).map((p) => p.tenant_id));
    return res.json({ status: 'sucesso', tenants: comStatusCadastro(dbStore.tenants.filter((t) => tenantIds.has(t.id))) });
  }
  if (ator?.actor_type !== 'INTERNAL_USER') {
    return res.status(403).json({ status: 'erro', mensagem: 'Esta área é exclusiva de seguradoras e da administração Arckatech.' });
  }
  return res.json({ status: 'sucesso', tenants: comStatusCadastro(dbStore.tenants) });
});


router.post('/tenants', async (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const {
    cnpj,
    razao_social,
    ambiente,
    status,
    role,
    tipo_operacao,
    token_duration_hours,
    token_duration_max_hours
  } = req.body;

  if(process.env.QUALITY360_HOMOLOGATION==='true'&&ambiente==='producao')return res.status(409).json({status:'erro',mensagem:'Esta instância é dedicada à homologação. Selecione teste.'});

  if (!cnpj || !razao_social) {
    return res.status(400).json({ status: 'erro', mensagem: 'CNPJ e Razão Social são obrigatórios.' });
  }

  const cleanCnpj = normalizeCnpj(cnpj);
  if (!isCnpjFormatValid(cleanCnpj)) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'CNPJ inválido. Use 14 posições: 12 caracteres alfanuméricos e 2 dígitos verificadores numéricos.'
    });
  }

  const tiposOperacao = ['TRANSPORTADOR', 'EMBARCADOR', 'AMBOS'] as const;
  const tipoOperacao = String(tipo_operacao || 'TRANSPORTADOR').toUpperCase() as
    (typeof tiposOperacao)[number];
  if (!tiposOperacao.includes(tipoOperacao)) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'tipo_operacao deve ser TRANSPORTADOR, EMBARCADOR ou AMBOS.'
    });
  }

  const integrationCredentials = await createClientCredentials(
    ambiente === 'producao' ? 'prod' : 'teste'
  );

  const newTenant: Tenant = {
    id: `tenant_${cleanCnpj}_${Date.now()}`,
    cnpj,
    razao_social,
    status: status || 'ATIVO',
    ambiente: ambiente === 'producao' ? 'producao' : 'teste',
    client_id: integrationCredentials.client_id,
    client_secret_hash: integrationCredentials.client_secret_hash,
    role: role || 'TRANSPORTADOR',
    tipo_operacao: tipoOperacao,
    token_duration_hours: Number(token_duration_hours || 8),
    ...(token_duration_max_hours ? { token_duration_max_hours: Number(token_duration_max_hours) } : {}),
    created_at: new Date().toISOString()
  };

  dbStore.tenants.unshift(newTenant);
  dbStore.persist();

  return res.json({ status: 'sucesso', tenant: newTenant });
});

router.put('/tenants/:id', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { id } = req.params;
  const tenant = dbStore.tenants.find((t) => t.id === id);

  if (!tenant) {
    return res.status(404).json({ status: 'erro', mensagem: 'Cliente não localizado.' });
  }

  const {
    status,
    ambiente,
    razao_social,
    tipo_operacao,
    token_duration_hours,
    token_duration_max_hours,
    nome_fantasia,
    logradouro,
    numero_endereco,
    bairro,
    cidade,
    uf,
    cep
  } = req.body;
  if (status) {
    // Inativação Agendada (pacote de 27/09, compartilhado pelo usuário) — `efetiva_em` futura
    // adia a inativação de verdade: o cadastro fica ATIVO até essa data, com o agendamento
    // pendente registrado em `inativacao_programada_para` (efetivado por
    // `efetivarInativacaoProgramadaSeNecessaria`, chamado de forma preguiçosa em GET
    // /admin/tenants e no motor de averbação). Sem `efetiva_em`, ou com uma data já passada,
    // continua o comportamento imediato de sempre.
    const efetivaEm = req.body.efetiva_em as string | undefined;
    const agendarParaFuturo = status === 'INATIVO' && efetivaEm && new Date(efetivaEm).getTime() > Date.now();

    if (agendarParaFuturo) {
      tenant.inativacao_programada_para = efetivaEm;
      // Não mexe em tenant.status nem nos CNPJs adicionais ainda — só na efetivação real.
    } else {
      tenant.status = status;
      // Qualquer efetivação explícita (inativação imediata ou reativação) cancela um
      // agendamento pendente que porventura existisse — nunca deixa os dois coexistindo.
      tenant.inativacao_programada_para = undefined;

      // Cascata de CNPJ (pacote de 23/09, confirmado pelo usuário): inativar o CNPJ principal
      // (= inativar o Tenant, já que o principal não tem status próprio — ver comentário em
      // TenantCnpjAdicional em types/index.ts) inativa também todos os CNPJs adicionais/filiais.
      // Só nesta direção — reativar o Tenant NÃO reativa os adicionais automaticamente (a
      // seguradora reativa cada um manualmente se fizer sentido; inativar um adicional isolado
      // continua sem efeito no cadastro, como já era antes).
      if (status === 'INATIVO') {
        dbStore.tenantCnpjsAdicionais
          .filter((c) => c.tenant_id === id && c.status === 'ATIVO')
          .forEach((c) => {
            c.status = 'INATIVO';
          });
      }
    }
  }
  if (ambiente) tenant.ambiente = ambiente;
  if (razao_social) tenant.razao_social = razao_social;
  if (tipo_operacao !== undefined) {
    const normalizedTipo = String(tipo_operacao).toUpperCase();
    if (!['TRANSPORTADOR', 'EMBARCADOR', 'AMBOS'].includes(normalizedTipo)) {
      return res.status(400).json({
        status: 'erro',
        mensagem: 'tipo_operacao deve ser TRANSPORTADOR, EMBARCADOR ou AMBOS.'
      });
    }
    tenant.tipo_operacao = normalizedTipo as Tenant['tipo_operacao'];
  }
  if (token_duration_hours) tenant.token_duration_hours = Number(token_duration_hours);
  // Fase 5 do item "Login real + RBAC" (Backlog, seção 4) — só ADM pode alterar o teto (ver
  // POST/PUT abaixo, /tenants/me/session-duration, para o autoatendimento da própria
  // seguradora/corretora). Se o novo teto ficar abaixo da duração atual, a duração é reduzida
  // junto — nunca deixamos `token_duration_hours` > `token_duration_max_hours`.
  if (token_duration_max_hours) {
    tenant.token_duration_max_hours = Number(token_duration_max_hours);
    if (tenant.token_duration_hours > tenant.token_duration_max_hours) {
      tenant.token_duration_hours = tenant.token_duration_max_hours;
    }
  }
  if (nome_fantasia !== undefined) tenant.nome_fantasia = nome_fantasia;
  if (logradouro !== undefined) tenant.logradouro = logradouro;
  if (numero_endereco !== undefined) tenant.numero_endereco = numero_endereco;
  if (bairro !== undefined) tenant.bairro = bairro;
  if (cidade !== undefined) tenant.cidade = cidade;
  if (uf !== undefined) tenant.uf = uf;
  if (cep !== undefined) tenant.cep = cep;

  dbStore.persist();
  return res.json({ status: 'sucesso', tenant });
});

/**
 * GET /tenants/me — a própria seguradora/corretora consulta o registro do seu Tenant (inclui
 * `token_duration_hours`/`token_duration_max_hours`) — Fase 5 do item "Login real + RBAC"
 * (Backlog, seção 4). Distinto de `GET /tenants`, que lista os TENANTS CLIENTE (Transportador)
 * vinculados à carteira — o Tenant da própria seguradora/corretora nunca aparece ali.
 */
router.get('/tenants/me', (req: BackofficeAuthenticatedRequest, res) => {
  const ator = req.backoffice;
  if (ator?.actor_type !== 'SEGURADORA' && ator?.actor_type !== 'CORRETORA') {
    return res.status(403).json({
      status: 'erro',
      mensagem: 'Esta área é exclusiva de seguradoras e corretoras autenticadas por login real.'
    });
  }
  if (!ator.tenant_id) {
    return res.status(403).json({ status: 'erro', mensagem: 'Seu usuário não está vinculado a nenhuma empresa.' });
  }
  const tenant = dbStore.tenants.find((t) => t.id === ator.tenant_id);
  if (!tenant) {
    return res.status(404).json({ status: 'erro', mensagem: 'Empresa não localizada.' });
  }
  return res.json({
    status: 'sucesso',
    tenant: {
      ...tenant,
      token_duration_max_hours: tenant.token_duration_max_hours ?? DEFAULT_TOKEN_DURATION_MAX_HOURS
    }
  });
});

/**
 * PUT /tenants/me/session-duration — autoatendimento: a própria seguradora/corretora ajusta a
 * duração da SUA sessão (`token_duration_hours`), respeitando o teto que a administração
 * Arckatech definiu (`token_duration_max_hours`, default `DEFAULT_TOKEN_DURATION_MAX_HOURS`
 * quando nunca customizado). Fase 5 do item "Login real + RBAC" (Backlog, seção 4) — decisão do
 * usuário: "ADM define um teto, cada um ajusta dentro dele". Só afeta logins futuros — não existe
 * hoje nenhum mecanismo para encurtar/estender uma sessão já emitida (JWT stateless, sem estado
 * de sessão no servidor — ver discussão de revogação na mesma seção do Backlog).
 */
router.put('/tenants/me/session-duration', (req: BackofficeAuthenticatedRequest, res) => {
  const ator = req.backoffice;
  if (ator?.actor_type !== 'SEGURADORA' && ator?.actor_type !== 'CORRETORA') {
    return res.status(403).json({
      status: 'erro',
      mensagem: 'Esta área é exclusiva de seguradoras e corretoras autenticadas por login real.'
    });
  }
  if (!ator.tenant_id) {
    return res.status(403).json({ status: 'erro', mensagem: 'Seu usuário não está vinculado a nenhuma empresa.' });
  }
  const tenant = dbStore.tenants.find((t) => t.id === ator.tenant_id);
  if (!tenant) {
    return res.status(404).json({ status: 'erro', mensagem: 'Empresa não localizada.' });
  }

  const { token_duration_hours } = req.body;
  const horas = Number(token_duration_hours);
  const teto = tenant.token_duration_max_hours ?? DEFAULT_TOKEN_DURATION_MAX_HOURS;
  if (!token_duration_hours || !Number.isFinite(horas) || horas <= 0) {
    return res.status(400).json({ status: 'erro', mensagem: 'token_duration_hours é obrigatório e precisa ser um número maior que zero.' });
  }
  if (horas > teto) {
    return res.status(400).json({
      status: 'erro',
      mensagem: `A duração máxima permitida para sua empresa é de ${teto}h. Fale com a administração Arckatech para aumentar esse limite.`
    });
  }

  tenant.token_duration_hours = horas;
  dbStore.persist();
  return res.json({ status: 'sucesso', tenant: { ...tenant, token_duration_max_hours: teto } });
});

/**
 * POST /admin/tenants/me/integration-credentials/rotate
 * Autoatendimento de credencial M2M para Seguradora/Corretora autenticada.
 */
router.post(
  '/tenants/me/integration-credentials/rotate',
  async (req: BackofficeAuthenticatedRequest, res) => {
    const ator = req.backoffice;
    if (ator?.actor_type !== 'SEGURADORA' && ator?.actor_type !== 'CORRETORA') {
      return res.status(403).json({
        status: 'erro',
        mensagem: 'Esta ação é exclusiva da própria seguradora/corretora autenticada.'
      });
    }
    if (!ator.tenant_id) {
      return res.status(403).json({ status: 'erro', mensagem: 'Usuário sem empresa vinculada.' });
    }

    const tenant = dbStore.tenants.find((item) => item.id === ator.tenant_id);
    if (!tenant) {
      return res.status(404).json({ status: 'erro', mensagem: 'Empresa não localizada.' });
    }

    const clientSecret = generateClientSecret();
    tenant.client_secret_hash = await hashClientSecret(clientSecret);
    dbStore.persist();

    return res.json({
      status: 'sucesso',
      client_id: tenant.client_id,
      client_secret: clientSecret,
      aviso: 'Copie o client_secret agora. Ele não poderá ser consultado novamente.'
    });
  }
);

// --- 2. GESTÃO DE SEGURADORAS & CORRETORAS ---
router.get('/insurers', (req, res) => res.json({ status: 'sucesso', insurers: dbStore.insurers }));
router.get('/brokers', (req, res) => res.json({ status: 'sucesso', brokers: dbStore.brokers }));

// --- 3. GESTÃO DE APÓLICES (CRUD completo: criar, editar, excluir) ---
// Antes desta rodada, GET/POST/PUT/DELETE aqui não tinham NENHUM filtro por insurer_id — era o
// maior gap de isolamento entre seguradoras do sistema (uma SEGURADORA autenticada enxergava e
// editava apólices de qualquer outra). Ver claude/Backlog_Proximos_Passos.md no Project.
router.get('/policies', requirePermission('apolices', 'ver'), (req: BackofficeAuthenticatedRequest, res) => {
  const ator = req.backoffice;
  if (ator?.actor_type === 'SEGURADORA') {
    if (!ator.insurer_id) {
      return res.status(403).json({ status: 'erro', mensagem: 'Seu usuário não está vinculado a nenhuma seguradora — sem acesso a esta área.' });
    }
    return res.json({ status: 'sucesso', policies: dbStore.policies.filter((p) => p.insurer_id === ator.insurer_id) });
  }
  if (ator?.actor_type !== 'INTERNAL_USER') {
    return res.status(403).json({ status: 'erro', mensagem: 'Esta área é exclusiva de seguradoras e da administração Arckatech.' });
  }
  return res.json({ status: 'sucesso', policies: dbStore.policies });
});

router.post('/policies', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { numero_apolice, ramo, tenant_id, broker_id, co_broker_id, assessoria_id, permitir_inativo_vencido, status, vigencia_inicio, vigencia_fim, lmi, aceita_averbacao_como_destinatario, codigo_interno_seguradora } = req.body;
  const insurer_id = resolveInsurerId(req, res, req.body.insurer_id);
  if (!insurer_id) return;

  if (!numero_apolice || !ramo || !tenant_id || !broker_id) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'numero_apolice, ramo, tenant_id e broker_id são obrigatórios.'
    });
  }
  const ramoNormalizado = normalizeRamo(ramo);
  if (!ramoNormalizado) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'ramo inválido. Use RCTRC, RCDC ou RCV.'
    });
  }

  const invalidParties=validatePolicyParties(insurer_id,broker_id);
  if(invalidParties)return res.status(400).json({status:'erro',mensagem:invalidParties});

  const newPolicy: Policy = {
    id: `pol_${ramoNormalizado.toLowerCase()}_${Date.now()}`,
    numero_apolice,
    ramo: ramoNormalizado,
    tenant_id,
    insurer_id,
    broker_id,
    co_broker_id,
    assessoria_id,
    status: status || 'ATIVA',
    permitir_inativo_vencido: Boolean(permitir_inativo_vencido),
    vigencia_inicio: vigencia_inicio || new Date().toISOString(),
    vigencia_fim: vigencia_fim || new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    lmi: lmi !== undefined ? Number(lmi) : undefined,
    aceita_averbacao_como_destinatario: Boolean(aceita_averbacao_como_destinatario),
    codigo_interno_seguradora: codigo_interno_seguradora || undefined
  };

  dbStore.policies.unshift(newPolicy);
  seedPartnerHistory(newPolicy);
  dbStore.persist();
  return res.json({ status: 'sucesso', policy: newPolicy });
});

router.put('/policies/:id', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const policy = dbStore.policies.find((p) => p.id === id);

  if (!policy) {
    return res.status(404).json({ status: 'erro', mensagem: 'Apólice não localizada.' });
  }
  if (!policyPertenceAoAtor(req, res, id)) return;

  const { status, permitir_inativo_vencido, numero_apolice, ramo, insurer_id, broker_id, vigencia_inicio, vigencia_fim, lmi, codigo_interno_seguradora } = req.body;
  if(broker_id!==undefined||(insurer_id!==undefined&&req.backoffice?.actor_type==='INTERNAL_USER')){
    const invalidParties=validatePolicyParties(insurer_id!==undefined&&req.backoffice?.actor_type==='INTERNAL_USER'?insurer_id:policy.insurer_id,broker_id!==undefined?broker_id:policy.broker_id);
    if(invalidParties)return res.status(400).json({status:'erro',mensagem:invalidParties});
  }
  if (status !== undefined) policy.status = status;
  if (permitir_inativo_vencido !== undefined) policy.permitir_inativo_vencido = Boolean(permitir_inativo_vencido);
  if (numero_apolice !== undefined) policy.numero_apolice = numero_apolice;
  if (ramo !== undefined) {
    const ramoNormalizado = normalizeRamo(ramo);
    if (!ramoNormalizado) {
      return res.status(400).json({
        status: 'erro',
        mensagem: 'ramo inválido. Use RCTRC, RCDC ou RCV.'
      });
    }
    policy.ramo = ramoNormalizado;
  }
  // Trocar a apólice de seguradora só é permitido para ADM — uma SEGURADORA não pode "empurrar"
  // uma apólice da própria carteira para outra seguradora.
  if (insurer_id !== undefined && req.backoffice?.actor_type === 'INTERNAL_USER') policy.insurer_id = insurer_id;
  if (broker_id !== undefined) policy.broker_id = broker_id;
  if (vigencia_inicio !== undefined) policy.vigencia_inicio = vigencia_inicio;
  if (vigencia_fim !== undefined) policy.vigencia_fim = vigencia_fim;
  if (lmi !== undefined) policy.lmi = lmi === null || lmi === '' ? undefined : Number(lmi);
  if (codigo_interno_seguradora !== undefined) policy.codigo_interno_seguradora = codigo_interno_seguradora || undefined;

  dbStore.persist();
  return res.json({ status: 'sucesso', policy });
});

router.delete('/policies/:id', requirePermission('apolices', 'editar'), (req: BackofficeAuthenticatedRequest, res) => {
  const { id } = req.params;
  const exists = dbStore.policies.some((p) => p.id === id);
  if (!exists) {
    return res.status(404).json({ status: 'erro', mensagem: 'Apólice não localizada.' });
  }
  if (!policyPertenceAoAtor(req, res, id)) return;
  dbStore.policies = dbStore.policies.filter((p) => p.id !== id);
  // Remove também as variáveis (policyRules) atreladas a essa apólice
  dbStore.policyRules = dbStore.policyRules.filter((r) => r.policy_id !== id);
  dbStore.persist();
  return res.json({ status: 'sucesso', mensagem: 'Apólice removida com sucesso.' });
});

// --- 4. VARIÁVEIS DE NEGÓCIO DA APÓLICE (PolicyRule) — CRUD completo ---
// Sem consumidor no Portal da Seguradora hoje — administração interna, exclusiva de ADM.
router.get('/policy-rules', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  return res.json({ status: 'sucesso', rules: dbStore.policyRules });
});

router.post('/policy-rules', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { policy_id, tipo_doc, tag_path, nome_variavel, obrigatoria, exemplo_preenchimento, instrucao_recuperacao } = req.body;

  if (!policy_id || !nome_variavel) {
    return res.status(400).json({ status: 'erro', mensagem: 'policy_id e nome_variavel são obrigatórios.' });
  }

  const newRule: PolicyRule = {
    id: uuidv4(),
    policy_id,
    tipo_doc: tipo_doc || 'TODOS',
    tag_path,
    nome_variavel,
    obrigatoria: obrigatoria !== undefined ? Boolean(obrigatoria) : true,
    exemplo_preenchimento,
    instrucao_recuperacao
  };

  dbStore.policyRules.push(newRule);
  dbStore.persist();
  return res.json({ status: 'sucesso', rule: newRule });
});

router.put('/policy-rules/:id', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { id } = req.params;
  const rule = dbStore.policyRules.find((r) => r.id === id);
  if (!rule) {
    return res.status(404).json({ status: 'erro', mensagem: 'Variável de apólice não localizada.' });
  }

  const { tipo_doc, tag_path, nome_variavel, obrigatoria, exemplo_preenchimento, instrucao_recuperacao } = req.body;
  if (tipo_doc !== undefined) rule.tipo_doc = tipo_doc;
  if (tag_path !== undefined) rule.tag_path = tag_path;
  if (nome_variavel !== undefined) rule.nome_variavel = nome_variavel;
  if (obrigatoria !== undefined) rule.obrigatoria = Boolean(obrigatoria);
  if (exemplo_preenchimento !== undefined) rule.exemplo_preenchimento = exemplo_preenchimento;
  if (instrucao_recuperacao !== undefined) rule.instrucao_recuperacao = instrucao_recuperacao;

  dbStore.persist();
  return res.json({ status: 'sucesso', rule });
});

router.delete('/policy-rules/:id', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { id } = req.params;
  dbStore.policyRules = dbStore.policyRules.filter((r) => r.id !== id);
  dbStore.persist();
  return res.json({ status: 'sucesso', mensagem: 'Variável removida com sucesso.' });
});

// --- 5. REGRAS DE OBRIGATORIEDADE POR TIPO DE DOCUMENTO (DocumentRule — padrão Sefaz) ---
// Sem consumidor no Portal da Seguradora hoje — administração interna, exclusiva de ADM.
router.get('/document-rules', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { tipo_documento } = req.query;
  let items = dbStore.documentRules;
  if (tipo_documento) {
    items = items.filter((r) => r.tipo_documento === (tipo_documento as string));
  }
  return res.json({ status: 'sucesso', rules: items });
});

router.post('/document-rules', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { tipo_documento, tag_path, nome_variavel, obrigatoria, observacao } = req.body;

  if (!tipo_documento || !tag_path || !nome_variavel) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'tipo_documento, tag_path e nome_variavel são obrigatórios.'
    });
  }

  const newRule: DocumentRule = {
    id: uuidv4(),
    tipo_documento,
    tag_path,
    nome_variavel,
    obrigatoria: obrigatoria !== undefined ? Boolean(obrigatoria) : true,
    origem: 'CUSTOM',
    observacao: observacao || 'Incluída manualmente',
    created_at: new Date().toISOString()
  };

  dbStore.documentRules.push(newRule);
  dbStore.persist();
  return res.json({ status: 'sucesso', rule: newRule });
});

router.put('/document-rules/:id', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { id } = req.params;
  const rule = dbStore.documentRules.find((r) => r.id === id);
  if (!rule) {
    return res.status(404).json({ status: 'erro', mensagem: 'Regra de documento não localizada.' });
  }

  const { obrigatoria, tag_path, nome_variavel, observacao } = req.body;
  if (obrigatoria !== undefined) rule.obrigatoria = Boolean(obrigatoria);
  if (tag_path !== undefined) rule.tag_path = tag_path;
  if (nome_variavel !== undefined) rule.nome_variavel = nome_variavel;
  if (observacao !== undefined) rule.observacao = observacao;

  dbStore.persist();
  return res.json({ status: 'sucesso', rule });
});

router.delete('/document-rules/:id', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { id } = req.params;
  // Permite excluir inclusive tags padrão Sefaz, caso o administrador deseje explicitamente.
  const exists = dbStore.documentRules.some((r) => r.id === id);
  if (!exists) {
    return res.status(404).json({ status: 'erro', mensagem: 'Regra de documento não localizada.' });
  }
  dbStore.documentRules = dbStore.documentRules.filter((r) => r.id !== id);
  dbStore.persist();
  return res.json({ status: 'sucesso', mensagem: 'Regra de documento removida com sucesso.' });
});

// --- 6. GESTÃO DE TEXTOS DE RETORNO EDITÁVEIS (response_templates) ---
// Sem consumidor no Portal da Seguradora hoje — administração interna, exclusiva de ADM.
router.get('/templates', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  return res.json({ status: 'sucesso', templates: dbStore.responseTemplates });
});

router.put('/templates/:id', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { id } = req.params;
  const template = dbStore.responseTemplates.find((t) => t.id === id);

  if (!template) {
    return res.status(404).json({ status: 'erro', mensagem: 'Template de resposta não encontrado.' });
  }

  const { texto_customizado } = req.body;
  if (texto_customizado !== undefined) {
    template.texto_customizado = texto_customizado;
    template.updated_at = new Date().toISOString();
  }

  dbStore.persist();
  return res.json({ status: 'sucesso', template });
});

// --- 7. GERADOR MOCK DE DOCUMENTOS FICTÍCIOS (Apenas Clientes 'teste') ---
// Sem consumidor no Portal da Seguradora hoje — ferramenta interna de testes, exclusiva de ADM.
router.post('/mock/generate', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const {
    tenant_id,
    tipo_doc,
    policy_id,
    incluir_variaveis_apolice,
    omitir_obrigatorias,
    como_destinatario,
    tp_amb_sefaz,
    omitir_grupo_seguro
  } = req.body;

  try {
    const xmlContent = MockGeneratorService.generateMockXML({
      tenantId: tenant_id,
      tipoDoc: (tipo_doc || 'CTE') as TipoDocumento,
      policyId: policy_id,
      incluirVariaveisApolice: Boolean(incluir_variaveis_apolice),
      omitirObrigatorias: omitir_obrigatorias || [],
      comoDestinatario: Boolean(como_destinatario),
      tpAmbSefaz: tp_amb_sefaz === 2 ? 2 : 1,
      omitirGrupoSeguro: Boolean(omitir_grupo_seguro)
    });
    return res.json({ status: 'sucesso', xml_content: xmlContent });
  } catch (err: any) {
    return res.status(400).json({ status: 'erro', mensagem: err.message });
  }
});

// --- 8. IMPORTAÇÃO EM LOTE DE XMLs PARA UM TRANSPORTADOR (validar averbação/recusa) ---
// Sem consumidor no Portal da Seguradora hoje — ferramenta interna de testes, exclusiva de ADM.
router.post('/importar-lote', upload.array('arquivos', 200), async (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const { tenant_id, ramo } = req.body;
  const files = req.files as Express.Multer.File[] | undefined;

  if (!tenant_id || !ramo) {
    return res.status(400).json({ status: 'erro', mensagem: 'tenant_id e ramo são obrigatórios.' });
  }
  if (!files || files.length === 0) {
    return res.status(400).json({ status: 'erro', mensagem: 'Nenhum arquivo XML foi enviado.' });
  }

  const appBaseUrl = `${req.protocol}://${req.get('host')}`;
  const resultados = files.map((file) => {
    const xmlContent = file.buffer.toString('utf-8');
    const resultado = AverbacaoService.process(
      { tenant_id, ramo, xml_content: xmlContent },
      appBaseUrl
    );
    return {
      arquivo: file.originalname,
      status: resultado.status,
      codigo: resultado.codigo,
      mensagem: resultado.mensagem,
      numero_averbacao: resultado.numero_averbacao,
      variaveis_faltantes: resultado.variaveis_faltantes
    };
  });

  const totalSucesso = resultados.filter((r) => r.status === 'sucesso' || r.status === 'aviso').length;
  const totalErro = resultados.filter((r) => r.status === 'erro').length;

  return res.json({
    status: 'sucesso',
    total: resultados.length,
    total_sucesso: totalSucesso,
    total_erro: totalErro,
    resultados
  });
});

// --- LABORATÓRIO DE TESTES (catálogo declarativo) ---
// Ferramenta exclusivamente interna. A UI consome este catálogo para não precisar
// codificar checkbox/campo novo a cada flag adicionada ao motor.
router.get('/test-lab/catalog', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  return res.json({
    status: 'sucesso',
    catalog: getTestLabCatalog()
  });
});


router.get('/test-lab/catalog-audit', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  return res.json({
    status: 'sucesso',
    audit: TestLabCatalogAuditService.audit()
  });
});

router.get('/test-lab/studio/capabilities', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  return res.json({
    status: 'sucesso',
    studio: TestLabStudioService.capabilities()
  });
});

router.get('/test-lab/status', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  return res.json({
    status: 'sucesso',
    safety: TestLabSafetyService.status()
  });
});

router.post('/test-lab/studio/preview', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  try {
    return res.json({
      status: 'sucesso',
      preview: TestLabStudioService.preview(req.body ?? {})
    });
  } catch (error) {
    return res.status(400).json({
      status: 'erro',
      mensagem: error instanceof Error ? error.message : 'Falha ao calcular matriz do Studio.'
    });
  }
});

router.post('/test-lab/studio/execute', async (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  try {
    const run = await TestLabStudioService.execute(req.body ?? {});
    return res.json({ status: 'sucesso', run });
  } catch (error) {
    const codigo = error instanceof Error ? error.message : 'TEST_LAB_STUDIO_EXECUTION_FAILED';
    const blocked = codigo === 'TEST_LAB_PRODUCTION_BLOCKED' || codigo === 'TEST_LAB_DISABLED';
    return res.status(blocked ? 409 : 400).json({
      status: 'erro',
      codigo,
      mensagem:
        codigo === 'TEST_LAB_PRODUCTION_BLOCKED'
          ? 'O backend está em runtime de produção e o Laboratório não recebeu opt-in explícito. Configure TEST_LAB_ENABLED=true no serviço backend e faça um redeploy.'
          : codigo === 'TEST_LAB_DISABLED'
            ? 'O Laboratório foi desabilitado por TEST_LAB_ENABLED=false no backend.'
            : codigo
    });
  }
});

router.post('/test-lab/plan', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  try {
    return res.json({
      status: 'sucesso',
      plan: TestLabRunnerService.plan(req.body ?? {})
    });
  } catch (error) {
    return res.status(400).json({
      status: 'erro',
      mensagem: error instanceof Error ? error.message : 'Falha ao montar plano de testes.'
    });
  }
});

router.post('/test-lab/execute', async (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  try {
    const run = await TestLabRunnerService.execute(req.body ?? {});
    return res.json({ status: 'sucesso', run });
  } catch (error) {
    const codigo = error instanceof Error ? error.message : 'TEST_LAB_EXECUTION_FAILED';
    const blocked = codigo === 'TEST_LAB_PRODUCTION_BLOCKED' || codigo === 'TEST_LAB_DISABLED';
    return res.status(blocked ? 409 : 400).json({
      status: 'erro',
      codigo,
      mensagem:
        codigo === 'TEST_LAB_PRODUCTION_BLOCKED'
          ? 'O backend está em runtime de produção e o Laboratório não recebeu opt-in explícito. Configure TEST_LAB_ENABLED=true no serviço backend e faça um redeploy.'
          : codigo === 'TEST_LAB_DISABLED'
            ? 'O Laboratório foi desabilitado por TEST_LAB_ENABLED=false no backend.'
            : codigo
    });
  }
});

router.get('/test-lab/runs', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const limit = Number(req.query.limit);
  return res.json({
    status: 'sucesso',
    runs: TestLabRunnerService.history(Number.isFinite(limit) ? limit : 50)
  });
});

router.get('/test-lab/runs/:id', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  const run = TestLabRunnerService.getRun(req.params.id);
  if (!run) {
    return res.status(404).json({ status: 'erro', mensagem: 'Execução do Laboratório não encontrada.' });
  }
  return res.json({ status: 'sucesso', run });
});

router.post('/test-lab/runs/:id/rerun-failed', async (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  try {
    const run = await TestLabRunnerService.rerunFailed(req.params.id);
    return res.json({ status: 'sucesso', run });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'TEST_LAB_RERUN_FAILED';
    const status = code === 'TEST_LAB_RUN_NOT_FOUND' ? 404 : 400;
    return res.status(status).json({ status: 'erro', codigo: code, mensagem: code });
  }
});

router.get('/test-lab/runs/:id/export.csv', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  try {
    const csv = TestLabRunnerService.exportCsv(req.params.id);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="arckatech-test-lab-' + req.params.id + '.csv"');
    return res.send(csv);
  } catch (error) {
    return res.status(404).json({
      status: 'erro',
      mensagem: error instanceof Error ? error.message : 'Execução não encontrada.'
    });
  }
});

// --- 9. SIMULADOR DE CARGA EM LOTE MULTI-CLIENTE ---
// Sem consumidor no Portal da Seguradora hoje — ferramenta interna de testes, exclusiva de ADM.
router.post('/simulador/executar', async (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  try {
    const batchRun = await BatchRunnerService.executeBatch(req.body);
    return res.json({ status: 'sucesso', batchRun });
  } catch (err: any) {
    return res.status(400).json({ status: 'erro', mensagem: err.message });
  }
});

router.get('/simulador/historico', (req: BackofficeAuthenticatedRequest, res) => {
  if (!apenasInternalUser(req, res)) return;
  return res.json({ status: 'sucesso', historico: dbStore.batchTestRuns });
});

export default router;

