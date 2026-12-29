import { v4 as uuidv4 } from 'uuid';
import { Broker, Insurer, RbacProfile, Tenant, TenantUser } from '../types';
import { dbStore } from './dbStore';

type OwnerContext =
  | { owner_type: 'SEGURADORA'; owner: Insurer }
  | { owner_type: 'CORRETORA'; owner: Broker };

function ownerForTenant(tenant: Tenant): OwnerContext | undefined {
  if (tenant.role === 'SEGURADORA') {
    const owners = dbStore.insurers.filter((item) => item.tenant_id === tenant.id);
    const owner = owners.length === 1 ? owners[0] : undefined;
    return owner ? { owner_type: 'SEGURADORA', owner } : undefined;
  }

  if (tenant.role === 'CORRETORA') {
    const owners = dbStore.brokers.filter((item) => item.tenant_id === tenant.id);
    const owner = owners.length === 1 ? owners[0] : undefined;
    return owner ? { owner_type: 'CORRETORA', owner } : undefined;
  }

  return undefined;
}

export function ensureDefaultBackofficeProfile(tenant: Tenant): RbacProfile | undefined {
  const context = ownerForTenant(tenant);
  if (!context) return undefined;

  const permissions: RbacProfile['permissions'] = {
    apolices: 'editar', clientes: 'editar', coberturas: 'editar', relatorios: 'ver',
    usuarios: 'editar', delegacao_corretora: context.owner_type === 'SEGURADORA' ? 'editar' : 'sem_acesso'
  };
  // Reutilize apenas um perfil administrativo adequado, nunca o primeiro perfil arbitrário.
  const existing = dbStore.rbacProfiles.find(p => p.owner_type === context.owner_type &&
    p.owner_id === context.owner.id &&
    (Object.keys(permissions) as (keyof RbacProfile['permissions'])[]).every(k => p.permissions[k] === permissions[k]));
  if (existing) return existing;
  const profile: RbacProfile = {
    id: uuidv4(), owner_type: context.owner_type, owner_id: context.owner.id,
    nome_perfil: context.owner_type === 'SEGURADORA' ? 'Administrador da Seguradora' : 'Administrador da Corretora',
    permissions, created_at: new Date().toISOString()
  };
  dbStore.rbacProfiles.push(profile);
  dbStore.persist();
  return profile;
}


// Valida o perfil pelo proprietário real da empresa, não pelo ID recebido do cliente.
export function validBackofficeProfile(tenant: Tenant, profileId?: string): RbacProfile | undefined {
  const context = ownerForTenant(tenant);
  return context && dbStore.rbacProfiles.find(p => p.id === profileId &&
    p.owner_type === context.owner_type && p.owner_id === context.owner.id);
}

export function isFirstAccountUser(tenant: Tenant): boolean {
  return !tenant.initial_account_admin_id && !dbStore.tenantUsers.some(u => u.tenant_id === tenant.id);
}

// Chamar de maneira síncrona imediatamente antes de inserir o primeiro usuário.
export function initializeFirstAccountAdmin(tenant: Tenant, user: TenantUser): boolean {
  if (!isFirstAccountUser(tenant) || user.tenant_id !== tenant.id) return false;
  return assignInitialAdmin(tenant, user);
}

function assignInitialAdmin(tenant: Tenant, user: TenantUser): boolean {
  if (tenant.role === 'SEGURADORA' || tenant.role === 'CORRETORA') {
    const profile = ensureDefaultBackofficeProfile(tenant);
    if (!profile) return false;
    user.rbac_profile_id = profile.id;
  } else if (tenant.role !== 'TRANSPORTADOR') return false;
  user.is_admin_da_conta = true;
  tenant.initial_account_admin_id = user.id;
  return true;
}

// Reparação de homologação apenas, depois de autenticar a credencial pessoal.
// Não é o primeiro a fazer login: identifica o primeiro cadastro histórico, incluindo inativos.
// Não escolhe em caso de empate/datas inválidas, nem sobrescreve contas com outro administrador.
export function repairLegacyFirstAdmin(tenant: Tenant, user: TenantUser): boolean {
  if (tenant.ambiente !== 'teste' || tenant.status !== 'ATIVO' || tenant.initial_account_admin_id ||
      user.tenant_id !== tenant.id || user.status !== 'ATIVO') return false;
  const users = dbStore.tenantUsers.filter(u => u.tenant_id === tenant.id);
  if (!users.includes(user)) return false;
  if (users.length > 1) {
    const dates = users.map(u => Date.parse(u.created_at));
    if (dates.some(d => !Number.isFinite(d)) || users.some(u => u !== user && Date.parse(u.created_at) <= Date.parse(user.created_at))) return false;
  }
  if (users.some(u => u !== user && (u.is_admin_da_conta === true ||
      validBackofficeProfile(tenant, u.rbac_profile_id)?.permissions.usuarios === 'editar'))) return false;
  if (!assignInitialAdmin(tenant, user)) return false;
  dbStore.persist();
  return true;
}
