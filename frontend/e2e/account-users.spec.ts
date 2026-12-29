import {test,expect} from '@playwright/test';

test('ADM gerencia usuários por empresa, primeiro administrador e confirmação de produção',async({page})=>{
  const companies=[
    {id:'broker',cnpj:'12.345.678/0001-90',razao_social:'Corretora de Teste',role:'CORRETORA',ambiente:'teste',status:'ATIVO',conta_ativada:true,total_usuarios:0,administradores_ativos:0,primeiro_cadastro:true},
    {id:'prod',cnpj:'88.888.888/0001-88',razao_social:'Empresa Produção',role:'TRANSPORTADOR',ambiente:'producao',status:'ATIVO',conta_ativada:true,total_usuarios:0,administradores_ativos:0,primeiro_cadastro:true}
  ];
  const users:Record<string,any[]>={broker:[],prod:[]};
  const writes:{method:string;tenant:string;body:any}[]=[];
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method();
    if(path.endsWith('/auth/backoffice-login')) return route.fulfill({json:{status:'sucesso',access_token:'adm-test',expires_in:3600,usuario:{tipo:'ARCKATECH',papel:'ADM'}}});
    if(path.endsWith('/admin/tenants'))return route.fulfill({json:{status:'sucesso',tenants:companies.map(c=>({...c,client_id:'id',client_secret_hash:'hidden'}))}});
    if(path.includes('/admin/account-users')){
      expect(route.request().headers().authorization).toBe('Bearer adm-test');
      const [tenant,id]=path.split('/admin/account-users')[1].split('/').filter(Boolean);
      const c=companies.find(c=>c.id===tenant);
      if(!tenant)return route.fulfill({json:{status:'sucesso',companies}});
      if(!c)return route.fulfill({status:404,json:{status:'erro',mensagem:'Empresa não localizada'}});
      if(method==='GET')return route.fulfill({json:{status:'sucesso',company:c,users:users[tenant],profiles:[{id:'analyst',nome_perfil:'Analista de teste',permissions:{usuarios:'sem_acesso',delegacao_corretora:'sem_acesso'}}]}});
      const body=route.request().postDataJSON();writes.push({method,tenant,body});
      expect(body.ambiente).toBe(c.ambiente);
      if(c.ambiente==='producao')expect(body.confirmacao_producao).toBe(true);
      const next={id:id||'user-'+(users[tenant].length+1),nome:body.nome,email:body.email,status:body.status,
        is_admin_da_conta:body.papel==='ADMIN',can_manage_users:body.papel==='ADMIN',rbac_profile_id:body.rbac_profile_id,nome_perfil:body.papel==='ADMIN'?'Administrador da Corretora':'Analista de teste',
        perfil_valido:true,access_revision:'revision-'+writes.length,created_at:'2026-01-01'};
      if(id)users[tenant]=users[tenant].map(u=>u.id===id?next:u);else users[tenant].push(next);
      c.total_usuarios=users[tenant].length;c.administradores_ativos=users[tenant].filter(u=>u.can_manage_users&&u.status==='ATIVO').length;c.primeiro_cadastro=!c.total_usuarios;
      return route.fulfill({status:id?200:201,json:{status:'sucesso',user:next,...(!id?{senha_inicial:'synthetic-initial-credential'}:{})}});
    }
    return route.fulfill({json:{status:'erro',mensagem:'Não utilizado pelo cenário'}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Clientes & Perfis'}).click();
  await page.getByRole('row').filter({hasText:'Corretora de Teste'}).getByRole('button',{name:'Usuários',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Acesso interno Arckatech'})).toBeVisible();
  await page.getByLabel('E-mail interno').fill('adm@example.test');
  await page.getByLabel('Senha',{exact:true}).fill('synthetic-login');
  await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Usuários por empresa'})).toBeVisible();
  await expect(page.getByLabel('Cadastro para gerenciar')).toHaveValue('broker');
  await page.getByRole('button',{name:'Cadastrar usuário'}).click();
  await expect(page.getByLabel('Papel do usuário')).toBeDisabled();
  await expect(page.getByLabel('Papel do usuário')).toHaveValue('ADMIN');
  await page.getByLabel('Nome',{exact:true}).fill('Administrador inicial');
  await page.getByLabel('E-mail',{exact:true}).fill('admin@empresa.test');
  await page.getByRole('button',{name:'Criar acesso'}).click();
  await expect(page.getByText('synthetic-initial-credential',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ocultar senha inicial'}).click();
  await expect(page.getByText('synthetic-initial-credential',{exact:true})).toHaveCount(0);
  expect(writes[0].body.papel).toBe('ADMIN');

  await page.getByRole('button',{name:'Cadastrar usuário'}).click();
  await expect(page.getByLabel('Papel do usuário')).toBeEnabled();
  await page.getByLabel('Nome',{exact:true}).fill('Analista');
  await page.getByLabel('E-mail',{exact:true}).fill('analista@empresa.test');
  await page.getByLabel('Perfil operacional').selectOption('analyst');
  await page.getByRole('button',{name:'Criar acesso'}).click();
  await expect(page.getByRole('row').filter({hasText:'analista@empresa.test'})).toBeVisible();
  await page.getByRole('button',{name:'Ocultar senha inicial'}).click();
  await page.getByRole('button',{name:'Editar Analista'}).click();
  await page.getByLabel('Papel do usuário').selectOption('ADMIN');
  await page.getByRole('button',{name:'Salvar alterações'}).click();
  await expect(page.getByRole('row').filter({hasText:'analista@empresa.test'}).getByText('Administrador',{exact:true})).toBeVisible();
  expect(writes[2]).toMatchObject({method:'PUT',tenant:'broker',body:{papel:'ADMIN',expected_revision:'revision-2'}});

  await page.getByLabel('Ambiente',{exact:true}).selectOption('producao');
  await page.getByLabel('Cadastro para gerenciar').selectOption('prod');
  await page.getByRole('button',{name:'Cadastrar usuário'}).click();
  await page.getByLabel('Nome',{exact:true}).fill('Gestor produção');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@empresa.test');
  await expect(page.getByRole('button',{name:'Criar acesso'})).toBeDisabled();
  await page.getByLabel('Confirmo a alteração de usuário no ambiente de produção desta empresa.').check();
  await page.getByRole('button',{name:'Criar acesso'}).click();
  await expect(page.getByRole('row').filter({hasText:'gestor@empresa.test'})).toBeVisible();
  expect(writes[3]).toMatchObject({method:'POST',tenant:'prod',body:{papel:'ADMIN',confirmacao_producao:true,ambiente:'producao'}});
});
