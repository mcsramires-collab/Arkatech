import {backofficeAuthMiddleware,BackofficeAuthenticatedRequest} from '../middleware/authMiddleware';
import {emailOf,validEmail} from '../services/internalAccess';
import { normalizeCnpj, isCnpjFormatValid } from '../utils/cnpj';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { dbStore } from '../services/dbStore';
import { createBackofficeInvitation } from '../services/backofficeInvitationService';
import { createClientCredentials } from '../utils/clientCredentials';
import { Tenant, Insurer, InternalUser } from '../types';

const router = Router();

function gerarSenhaTemporaria(): string {
  return crypto.randomBytes(18).toString('base64url');
}

/**
 * Rotas de uso exclusivo da equipe ARCKATECH (ADM/Agente) — acesso irrestrito,
 * sem as limitações de carteira que Seguradora/Corretora/Transportador têm.
 */

// --- Visão Irrestrita de Todos os Tenants ---
router.get('/tenants', (req, res) => {
  return res.json({ status: 'sucesso', tenants: dbStore.tenants });
});

// --- Provisionamento de Seguradoras (onboarding manual, feito pelo time comercial/ADM) ---
router.get('/insurers', (req, res) => {
  return res.json({ status: 'sucesso', insurers: dbStore.insurers });
});

router.post('/insurers', async (req, res) => {
  const { cnpj, razao_social, nome_fantasia, admin_nome, admin_email } = req.body;
  if (!cnpj || !razao_social) {
    return res.status(400).json({ status: 'erro', mensagem: 'cnpj e razao_social são obrigatórios.' });
  }

  const cnpjLimpo = normalizeCnpj(cnpj);
  if (!isCnpjFormatValid(cnpjLimpo)) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'CNPJ inválido. São aceitos CNPJs numéricos e alfanuméricos com 14 posições.'
    });
  }
  const jaExiste = dbStore.insurers.find((item) => normalizeCnpj(item.cnpj) === cnpjLimpo);
  if (jaExiste) {
    return res.status(409).json({
      status: 'erro',
      mensagem: 'Já existe uma seguradora cadastrada com este CNPJ.',
      insurer_id: jaExiste.id
    });
  }

  const integrationCredentials = await createClientCredentials(process.env.QUALITY360_HOMOLOGATION==='true'?'teste_seguradora':'prod_seguradora');

  const newTenant: Tenant = {
    id: `tenant_seguradora_${cnpjLimpo}_${Date.now()}`,
    cnpj,
    razao_social,
    status: 'ATIVO',
    ambiente: process.env.QUALITY360_HOMOLOGATION==='true'?'teste':'producao',
    client_id: integrationCredentials.client_id,
    client_secret_hash: integrationCredentials.client_secret_hash,
    role: 'SEGURADORA',
    token_duration_hours: 8,
    created_at: new Date().toISOString(),
    conta_ativada: admin_email ? false : true
  };
  dbStore.tenants.push(newTenant);

  const newInsurer: Insurer = {
    id: `ins_${cnpjLimpo}_${Date.now()}`,
    tenant_id: newTenant.id,
    cnpj,
    nome: razao_social,
    razao_social,
    nome_fantasia,
    created_at: new Date().toISOString()
  };
  dbStore.insurers.push(newInsurer);

  dbStore.persist();

  const convite = admin_email
    ? await createBackofficeInvitation(newTenant, admin_nome || razao_social, admin_email)
    : undefined;

  return res.json({
    status: 'sucesso',
    tenant: newTenant,
    insurer: newInsurer,
    convite
  });
});

router.post('/insurers/:id/reenviar-convite', async (req, res) => {
  const insurer = dbStore.insurers.find((item) => item.id === req.params.id);
  if (!insurer) {
    return res.status(404).json({ status: 'erro', mensagem: 'Seguradora não encontrada.' });
  }

  const tenant = insurer.tenant_id
    ? dbStore.tenants.find((item) => item.id === insurer.tenant_id)
    : undefined;
  if (!tenant) {
    return res.status(409).json({
      status: 'erro',
      mensagem: 'A seguradora não possui um Tenant de acesso ao portal vinculado.'
    });
  }

  const email = String(req.body.admin_email || tenant.contato_email || '').trim().toLowerCase();
  const nome = String(req.body.admin_nome || tenant.contato_nome || tenant.razao_social).trim();

  if (!email) {
    return res.status(400).json({
      status: 'erro',
      mensagem: 'admin_email é obrigatório quando não existe e-mail de contato cadastrado.'
    });
  }

  tenant.contato_email = email;
  tenant.contato_nome = nome;
  const convite = await createBackofficeInvitation(tenant, nome, email);

  return res.json({
    status: 'sucesso',
    insurer_id: insurer.id,
    tenant_id: tenant.id,
    convite
  });
});

router.put('/insurers/:id', (req, res) => {
  const { id } = req.params;
  const insurer = dbStore.insurers.find((i) => i.id === id);
  if (!insurer) {
    return res.status(404).json({ status: 'erro', mensagem: 'Seguradora não encontrada.' });
  }
  const { razao_social, nome_fantasia } = req.body;
  if (razao_social !== undefined) insurer.razao_social = razao_social;
  if (nome_fantasia !== undefined) insurer.nome_fantasia = nome_fantasia;

  const tenant = dbStore.tenants.find((t) => t.id === insurer.tenant_id);
  if (tenant && razao_social !== undefined) tenant.razao_social = razao_social;

  dbStore.persist();
  return res.json({ status: 'sucesso', insurer });
});

router.delete('/insurers/:id', (req, res) => {
  const { id } = req.params;
  const insurer = dbStore.insurers.find((i) => i.id === id);
  if (!insurer) {
    return res.status(404).json({ status: 'erro', mensagem: 'Seguradora não encontrada.' });
  }
  // Desativa em vez de excluir de fato — preserva o histórico de apólices/averbações já vinculado.
  const tenant = dbStore.tenants.find((t) => t.id === insurer.tenant_id);
  if (tenant) tenant.status = 'INATIVO';

  dbStore.persist();
  return res.json({ status: 'sucesso', mensagem: 'Seguradora desativada (histórico preservado).' });
});

// --- Gestão de ADM / Agentes ARCKATECH ---
router.use('/users',backofficeAuthMiddleware,(req:BackofficeAuthenticatedRequest,res,next)=>{
  res.set('Cache-Control','no-store');
  if(req.backoffice?.actor_type!=='INTERNAL_USER'||req.backoffice.role!=='ADM'){
    return res.status(403).json({status:'erro',mensagem:'Apenas ADM interno.'});
  }
  next();
});
function profile({id,nome,email,role,rbac_profile_id,status,created_at}:InternalUser){
  return {id,nome,email,role,rbac_profile_id,status,created_at};
}
router.get('/users', (req, res) => {
  return res.json({ status: 'sucesso', users: dbStore.internalUsers.map(profile) });
});

router.post('/users', async (req, res) => {
  const { nome, role } = req.body;
  const rbac_profile_id=role==='AGENTE'?dbStore.rbacProfiles.find(p=>p.owner_type==='ARCKATECH' &&
    (req.body.rbac_profile_id?p.id===req.body.rbac_profile_id:p.nome_perfil==='Agente de Suporte'))?.id:undefined;
  const email=emailOf(req.body.email);
  if (typeof nome!=='string' || !nome.trim() || !validEmail(email) || !['ADM','AGENTE'].includes(role)) {
    return res.status(400).json({ status: 'erro', mensagem: 'nome, email e role (ADM ou AGENTE) são obrigatórios.' });
  }
  if (role === 'AGENTE' && !rbac_profile_id) {
    return res.status(400).json({ status: 'erro', mensagem: 'rbac_profile_id é obrigatório para usuários do tipo AGENTE.' });
  }

  const senhaTemporaria = gerarSenhaTemporaria();
  const passwordHash = await bcrypt.hash(senhaTemporaria, 10);

  if(dbStore.internalUsers.some(u=>emailOf(u.email)===email))return res.status(409).json({status:'erro',mensagem:'E-mail interno já cadastrado.'});
  const newUser: InternalUser = {
    temporary_until: Date.now()+86400000,
    credential_version: uuidv4(),
    id: uuidv4(),
    nome,
    email,
    password_hash: passwordHash,
    role,
    rbac_profile_id: role === 'AGENTE' ? rbac_profile_id : undefined,
    status: 'ATIVO',
    created_at: new Date().toISOString()
  };
  dbStore.internalUsers.push(newUser);
  dbStore.persist();
  return res.json({ status: 'sucesso', user: profile(newUser), senha_temporaria: senhaTemporaria });
});

router.put('/users/:id', (req, res) => {
  const { id } = req.params;
  const user = dbStore.internalUsers.find((u) => u.id === id);
  if (!user) {
    return res.status(404).json({ status: 'erro', mensagem: 'Usuário interno não encontrado.' });
  }
  const { nome, email, rbac_profile_id, status } = req.body;
  if(email!==undefined && emailOf(email)!==emailOf(user.email))return res.status(400).json({status:'erro',mensagem:'O e-mail de acesso não pode ser alterado aqui.'});
  if(status!==undefined && (!['ATIVO','INATIVO'].includes(status) || (status==='INATIVO' && user.id===(req as BackofficeAuthenticatedRequest).backoffice?.user_id)))return res.status(400).json({status:'erro',mensagem:'Alteração de status inválida.'});
  if(status==='INATIVO'){user.credential_version=uuidv4();delete user.password_reset}
  if (nome !== undefined) user.nome = nome;

  if (rbac_profile_id !== undefined) user.rbac_profile_id = rbac_profile_id;
  if (status !== undefined) user.status = status;

  dbStore.persist();
  return res.json({ status: 'sucesso', user:profile(user) });
});

router.delete('/users/:id', (req, res) => {
  const { id } = req.params;
  if(id===(req as BackofficeAuthenticatedRequest).backoffice?.user_id)return res.status(400).json({status:'erro',mensagem:'Não é possível remover a própria conta.'});
  dbStore.internalUsers = dbStore.internalUsers.filter((u) => u.id !== id);
  dbStore.persist();
  return res.json({ status: 'sucesso', mensagem: 'Usuário interno removido com sucesso.' });
});

// --- Relatório Global (sem limitação de carteira) ---
router.get('/relatorio', (req, res) => {
  const transportadores = dbStore.tenants.filter((t) => t.role === 'TRANSPORTADOR');

  const porCliente = transportadores.map((tenant) => {
    const averbacoesDoCliente = dbStore.averbacoes.filter((a) => a.tenant_id === tenant.id);
    const sucesso = averbacoesDoCliente.filter((a) => a.status === 'SUCESSO');
    const erro = averbacoesDoCliente.filter((a) => a.status === 'ERRO');

    return {
      tenant_id: tenant.id,
      razao_social: tenant.razao_social,
      cnpj: tenant.cnpj,
      ambiente: tenant.ambiente,
      total_averbacoes: averbacoesDoCliente.length,
      total_sucesso: sucesso.length,
      total_erro: erro.length,
      valor_total_averbado: sucesso.reduce((acc, a) => acc + (a.valor_considerado_averbacao || a.valor_carga || 0), 0)
    };
  });

  const consolidado = {
    total_seguradoras: dbStore.tenants.filter((t) => t.role === 'SEGURADORA').length,
    total_corretoras: dbStore.tenants.filter((t) => t.role === 'CORRETORA').length,
    total_transportadores: transportadores.length,
    total_averbacoes: dbStore.averbacoes.length,
    total_sucesso: dbStore.averbacoes.filter((a) => a.status === 'SUCESSO').length,
    total_erro: dbStore.averbacoes.filter((a) => a.status === 'ERRO').length,
    total_aprovacoes_pendentes: dbStore.approvalRequests.filter((a) => a.status === 'PENDENTE').length,
    total_contas_pendentes_ativacao: dbStore.tenants.filter((t) => t.role === 'TRANSPORTADOR' && !t.conta_ativada).length
  };

  return res.json({ status: 'sucesso', consolidado, por_cliente: porCliente });
});

export default router;

