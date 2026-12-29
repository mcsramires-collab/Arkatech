import { dbStore } from './dbStore';
import { ensureDefaultBackofficeProfile, initializeFirstAccountAdmin, repairLegacyFirstAdmin } from './backofficeProfileService';

describe('ensureDefaultBackofficeProfile', () => {
  beforeEach(() => {
    dbStore.rbacProfiles = [];
    dbStore.insurers = [];
    dbStore.brokers = [];
    jest.spyOn(dbStore, 'persist').mockImplementation(() => undefined);
  });

  afterEach(() => {
    dbStore.rbacProfiles = [];
    dbStore.insurers = [];
    dbStore.brokers = [];
    jest.restoreAllMocks();
  });

  it('cria perfil administrador para corretora vinculada ao tenant', () => {
    dbStore.brokers = [{
      id: 'broker-1',
      tenant_id: 'tenant-broker',
      cnpj: '12ABC34501DE35',
      nome: 'Parceiro',
      partner_type: 'ASSESSORIA',
      created_at: new Date().toISOString()
    }] as any;

    const tenant = {
      id: 'tenant-broker',
      cnpj: '12ABC34501DE35',
      razao_social: 'Parceiro',
      status: 'ATIVO',
      ambiente: 'producao',
      client_id: 'client',
      client_secret_hash: 'hash',
      role: 'CORRETORA',
      token_duration_hours: 8,
      created_at: new Date().toISOString()
    } as any;

    const profile = ensureDefaultBackofficeProfile(tenant);

    expect(profile).toMatchObject({
      owner_type: 'CORRETORA',
      owner_id: 'broker-1',
      nome_perfil: 'Administrador da Corretora'
    });
    expect(profile?.permissions).toMatchObject({
      clientes: 'editar',
      apolices: 'editar',
      coberturas: 'editar',
      relatorios: 'ver',
      delegacao_corretora: 'sem_acesso'
    });
  });

  it('não herda perfil de analista nem altera permissões compartilhadas', () => {
    dbStore.brokers = [{
      id: 'broker-1',
      tenant_id: 'tenant-broker',
      cnpj: '12345678000195',
      nome: 'Corretora',
      created_at: new Date().toISOString()
    }] as any;
    dbStore.rbacProfiles = [{
      id: 'profile-existing',
      owner_type: 'CORRETORA',
      owner_id: 'broker-1',
      nome_perfil: 'Perfil existente',
      permissions: {
        apolices: 'ver',
        clientes: 'ver',
        coberturas: 'ver',
        relatorios: 'ver',
        usuarios: 'sem_acesso',
        delegacao_corretora: 'sem_acesso'
      },
      created_at: new Date().toISOString()
    }] as any;

    const tenant = {
      id: 'tenant-broker',
      role: 'CORRETORA'
    } as any;

    const admin=ensureDefaultBackofficeProfile(tenant);
    expect(admin?.id).not.toBe('profile-existing');
    expect(admin?.permissions.usuarios).toBe('editar');
    expect(dbStore.rbacProfiles[0].permissions.usuarios).toBe('sem_acesso');
    expect(ensureDefaultBackofficeProfile(tenant)?.id).toBe(admin?.id);
    expect(dbStore.rbacProfiles).toHaveLength(2);
  });
});


describe('administrador inicial por empresa',()=>{
  beforeEach(()=>{
    dbStore.tenantUsers=[];dbStore.rbacProfiles=[];dbStore.insurers=[{id:'i',tenant_id:'i'}] as any;
    dbStore.brokers=[{id:'b',tenant_id:'b'}] as any;
    jest.spyOn(dbStore,'persist').mockImplementation(()=>undefined);
  });
  afterEach(()=>{jest.restoreAllMocks();dbStore.tenantUsers=[];});
  const tenant=(role:string,id:string,ambiente='teste')=>({role,id,ambiente,status:'ATIVO'} as any);
  const user=(id:string,t:string,date='2026-01-01')=>({id,tenant_id:t,status:'ATIVO',created_at:date,is_admin_da_conta:false} as any);
  it.each([['CORRETORA','b'],['SEGURADORA','i'],['TRANSPORTADOR','t']])('primeiro usuário de %s é administrador também em produção',(role,id)=>{
    const t=tenant(role,id,'producao'),first=user('u',id),second=user('v',id);
    expect(initializeFirstAccountAdmin(t,first)).toBe(true);
    expect(first.is_admin_da_conta).toBe(true);
    expect(t.initial_account_admin_id).toBe('u');
    if(role!=='TRANSPORTADOR') expect(dbStore.rbacProfiles.find(p=>p.id===first.rbac_profile_id)?.permissions.usuarios).toBe('editar');
    dbStore.tenantUsers.push(first);
    expect(initializeFirstAccountAdmin(t,second)).toBe(false);
    expect(second.is_admin_da_conta).toBe(false);
  });
  it('regulariza só o primeiro histórico da corretora, sem promover o segundo ou repetir após alteração',()=>{
    const t=tenant('CORRETORA','b'),first=user('u','b'),second=user('v','b','2026-02-01');
    dbStore.tenantUsers=[second,first];
    expect(repairLegacyFirstAdmin(t,second)).toBe(false);
    expect(repairLegacyFirstAdmin(t,first)).toBe(true);
    expect(first.is_admin_da_conta).toBe(true);
    expect(second.is_admin_da_conta).toBe(false);
    first.is_admin_da_conta=false;
    expect(repairLegacyFirstAdmin(t,first)).toBe(false);
  });
  it('não promove conta ambígua, inativa, de produção legada ou com outro administrador',()=>{
    const t=tenant('SEGURADORA','i'),first=user('u','i'),second=user('v','i');
    dbStore.tenantUsers=[first,second];
    expect(repairLegacyFirstAdmin(t,first)).toBe(false);
    second.created_at='2026-02-01';second.is_admin_da_conta=true;
    expect(repairLegacyFirstAdmin(t,first)).toBe(false);
    second.is_admin_da_conta=false;first.status='INATIVO';
    expect(repairLegacyFirstAdmin(t,first)).toBe(false);
    expect(repairLegacyFirstAdmin(t,second)).toBe(false);
    first.status='ATIVO';t.ambiente='producao';
    expect(repairLegacyFirstAdmin(t,first)).toBe(false);
  });
});
