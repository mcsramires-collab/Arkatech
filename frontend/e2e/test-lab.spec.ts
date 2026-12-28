import { expect, test } from '@playwright/test';

const catalog = {
  version: '1.0.0',
  environment_guard: 'TEST_ONLY',
  summary: { total_flags: 4, active: 2, invariants: 2, planned: 0, groups: 2, suites: 2 },
  extension_contract: {
    description: 'Nova flag entra no catálogo e aparece automaticamente.',
    required_fields: []
  },
  groups: [
    { key: 'policy', label: 'Apólice', description: 'Regras de apólice', order: 10 },
    { key: 'access', label: 'Segurança', description: 'Isolamento', order: 20 }
  ],
  flags: [
    {
      key: 'policy.status',
      group: 'policy',
      label: 'Status da apólice',
      description: 'Status operacional',
      value_type: 'ENUM',
      engine_status: 'ACTIVE',
      generation: 'ENUM_ALL',
      source: { kind: 'POLICY_FIELD', path: 'Policy.status' },
      tags: ['p0']
    },
    {
      key: 'access.insurer_policy_isolation',
      group: 'access',
      label: 'Isolamento entre seguradoras',
      description: 'Averbação segue a apólice da seguradora',
      value_type: 'INVARIANT',
      engine_status: 'INVARIANT',
      generation: 'INVARIANT_MATRIX',
      source: { kind: 'ACCESS', path: 'Policy.insurer_id' },
      tags: ['p0', 'security']
    }
  ],
  suites: [
    {
      key: 'p0-policy-engine',
      label: 'P0 — Motor de apólice',
      description: 'Motor principal',
      priority: 'P0',
      flag_keys: ['policy.status']
    },
    {
      key: 'p1-required-data',
      label: 'P1 — Dados obrigatórios',
      description: 'Regras complementares',
      priority: 'P1',
      flag_keys: []
    }
  ]
};

const completedRun = {
  id: 'LAB-E2E-001',
  mode: 'STANDARD',
  suite_keys: ['p0-policy-engine'],
  status: 'COMPLETED',
  environment: 'teste',
  total_planned: 1,
  total_executed: 1,
  passed: 1,
  failed: 0,
  gaps: 0,
  duration_ms: 12,
  created_at: '2026-09-28T20:00:00.000Z',
  completed_at: '2026-09-28T20:00:00.012Z',
  scenario_results: [
    {
      id: 'P0-POLICY-ACTIVE-SUCCESS',
      suite_key: 'p0-policy-engine',
      priority: 'P0',
      title: 'Apólice ativa dentro da vigência',
      description: 'Documento autorizado deve passar.',
      tags: ['policy'],
      covers_flag_keys: ['policy.status'],
      status: 'PASS',
      duration_ms: 5,
      assertions: [
        { key: 'status', label: 'Status do motor', expected: 'sucesso', actual: 'sucesso', pass: true }
      ]
    }
  ]
};

const studioCapabilities = {
  version: 'studio-v2',
  max_cases: 250,
  default_reference_date: '2026-09-29T12:00:00.000-03:00',
  interactive_count: 3,
  official_only_count: 1,
  capabilities: [
    {
      key: 'policy.status',
      label: 'Status da apólice',
      group: 'policy',
      description: 'Status operacional',
      engine_status: 'ACTIVE',
      value_type: 'ENUM',
      generation: 'ENUM_ALL',
      interactive: true,
      control: 'ENUM',
      options: [
        { value: 'ATIVA', label: 'Ativa' },
        { value: 'INATIVA', label: 'Inativa' }
      ],
      suggested_values: ['ATIVA', 'INATIVA']
    },
    {
      key: 'document.tipo',
      label: 'Tipo de documento',
      group: 'policy',
      description: 'Documento fiscal',
      engine_status: 'ACTIVE',
      value_type: 'ENUM',
      generation: 'ENUM_ALL',
      interactive: true,
      control: 'ENUM',
      options: [{ value: 'CTE', label: 'CT-e' }],
      suggested_values: ['CTE']
    },
    {
      key: 'document.valor_carga',
      label: 'Valor da carga',
      group: 'policy',
      description: 'Valor para o motor',
      engine_status: 'ACTIVE',
      value_type: 'NUMBER',
      generation: 'NUMERIC_BOUNDARIES',
      interactive: true,
      control: 'NUMBER',
      suggested_values: [999, 1000, 1001]
    },
    {
      key: 'access.insurer_policy_isolation',
      label: 'Isolamento entre seguradoras',
      group: 'access',
      description: 'Invariante oficial',
      engine_status: 'INVARIANT',
      value_type: 'INVARIANT',
      generation: 'INVARIANT_MATRIX',
      interactive: false,
      control: 'OFFICIAL_ONLY',
      reason: 'Coberta pela regressão oficial.'
    }
  ]
};

async function mockApi(page: import('@playwright/test').Page, runs: unknown[] = []) {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();

    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path.endsWith('/admin/test-lab/catalog')) {
      return json({ status: 'sucesso', catalog });
    }
    if (path.endsWith('/admin/test-lab/catalog-audit')) {
      return json({
        status: 'sucesso',
        audit: {
          detected_business_keys: ['regras:placa'],
          catalogued_keys: ['regras:placa'],
          uncatalogued_business_keys: [],
          catalogued_not_detected_in_backend: [],
          ok: true
        }
      });
    }
    if (path.endsWith('/admin/test-lab/studio/capabilities')) {
      return json({ status: 'sucesso', studio: studioCapabilities });
    }
    if (path.endsWith('/admin/test-lab/studio/preview') && method === 'POST') {
      return json({
        status: 'sucesso',
        preview: {
          name: 'Cenário de negócio',
          strategy: 'PAIRWISE',
          reference_date: '2026-09-29T12:00:00.000-03:00',
          cartesian_estimate: 1,
          cases: 1,
          preview: [{ 'policy.status': 'ATIVA', 'document.tipo': 'CTE' }],
          truncated_preview: false
        }
      });
    }
    if (path.endsWith('/admin/test-lab/studio/execute') && method === 'POST') {
      return json({
        status: 'sucesso',
        run: {
          id: 'STUDIO-E2E-001',
          name: 'Cenário de negócio',
          strategy: 'PAIRWISE',
          reference_date: '2026-09-29T12:00:00.000-03:00',
          cases: 1,
          passed: 0,
          failed: 0,
          unvalidated: 1,
          duration_ms: 8,
          results: [{
            index: 0,
            assignment: { 'policy.status': 'ATIVA', 'document.tipo': 'CTE' },
            status: 'UNVALIDATED',
            duration_ms: 8,
            expected: {},
            actual: {
              status: 'sucesso',
              codigo: 'SUC-2000',
              matched_policy: 'PRIMARY',
              mensagem: 'Averbação de teste realizada.'
            },
            assertions: []
          }]
        }
      });
    }
    if (path.endsWith('/admin/test-lab/plan') && method === 'POST') {
      return json({
        status: 'sucesso',
        plan: {
          mode: 'STANDARD',
          suite_keys: ['p0-policy-engine'],
          selected_flag_keys: ['policy.status'],
          total_scenarios: 1,
          p0: 1,
          p1: 0,
          estimated_cartesian_cases: 3,
          estimated_pairwise_cases: 3,
          scenarios: [
            {
              id: 'P0-POLICY-ACTIVE-SUCCESS',
              suite_key: 'p0-policy-engine',
              priority: 'P0',
              title: 'Apólice ativa dentro da vigência',
              description: 'Documento autorizado deve passar.',
              covers_flag_keys: ['policy.status']
            }
          ]
        }
      });
    }
    if (path.endsWith('/admin/test-lab/execute') && method === 'POST') {
      return json({ status: 'sucesso', run: completedRun });
    }
    if (path.endsWith('/admin/test-lab/runs')) {
      return json({ status: 'sucesso', runs });
    }

    if (path.endsWith('/admin/dashboard-stats')) {
      return json({ status: 'sucesso', stats: {} });
    }
    if (path.endsWith('/admin/tenants')) return json({ status: 'sucesso', tenants: [] });
    if (path.endsWith('/admin/policies')) return json({ status: 'sucesso', policies: [] });
    if (path.endsWith('/admin/policy-rules')) return json({ status: 'sucesso', rules: [] });
    if (path.endsWith('/admin/templates')) return json({ status: 'sucesso', templates: [] });
    if (path.endsWith('/admin/document-rules')) return json({ status: 'sucesso', rules: [] });
    if (path.endsWith('/admin/insurers')) return json({ status: 'sucesso', insurers: [] });
    if (path.endsWith('/admin/brokers')) return json({ status: 'sucesso', brokers: [] });
    if (path.endsWith('/admin/insurer-coverages')) return json({ status: 'sucesso', coverages: [] });

    return json({ status: 'sucesso' });
  });
}

test('Laboratório planeja e executa uma regressão P0 pela interface', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  await page.getByRole('button', { name: 'Laboratório de Testes' }).click();
  await expect(page.getByRole('heading', { name: 'Laboratório de Testes V2' })).toBeVisible();
  await expect(page.getByText('TEST ONLY')).toBeVisible();
  await page.getByRole('button', { name: 'Regressão Oficial' }).click();

  await page.getByRole('button', { name: 'Só P0' }).click();
  await page.getByRole('button', { name: 'Calcular cenários' }).click();

  await expect(page.getByText('Plano calculado')).toBeVisible();
  await expect(page.getByText('3 combinações')).toBeVisible();

  await page.getByRole('button', { name: 'Executar testes' }).click();

  await expect(page.getByText('Resultado — LAB-E2E-001')).toBeVisible();
  await expect(page.getByText('Apólice ativa dentro da vigência')).toBeVisible();
  await expect(page.locator('summary').filter({ hasText: 'Apólice ativa dentro da vigência' }).getByText('PASS', { exact: true })).toBeVisible();
});

test('catálogo exibe governança e regra de isolamento', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Laboratório de Testes' }).click();
  await page.getByRole('button', { name: 'Regressão Oficial' }).click();

  await expect(page.getByText('Nenhuma chave')).toBeVisible();
  await expect(page.getByText('Isolamento entre seguradoras')).toBeVisible();
});


test('Laboratório V2 fica separado do teste de carga e abre jornada rápida', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  await page.getByRole('button', { name: 'Laboratório de Testes' }).click();
  await expect(page.getByRole('heading', { name: 'Laboratório de Testes V2' })).toBeVisible();
  await expect(page.getByText('Simulador de Carga Multi-Cliente')).not.toBeVisible();

  await page.getByRole('button', { name: 'Vigência & renovação' }).click();
  await expect(page.getByRole('heading', { name: 'Studio de Cenários' })).toBeVisible();

  await page.getByRole('button', { name: 'Teste de Carga' }).click();
  await expect(page.getByText('Simulador de Carga Multi-Cliente')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Laboratório de Testes V2' })).not.toBeVisible();
});

test('Studio V2 calcula matriz e executa um cenário interativo', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Laboratório de Testes' }).click();
  await page.getByRole('button', { name: 'Studio de Cenários' }).click();

  await expect(page.getByRole('heading', { name: 'Studio de Cenários' })).toBeVisible();
  await page.getByRole('button', { name: 'Visualizar matriz' }).click();
  await expect(page.getByText('Primeiras combinações')).toBeVisible();

  await page.getByRole('button', { name: 'Executar matriz' }).click();
  await expect(page.getByText('Execution Center — Cenário de negócio')).toBeVisible();
  await expect(page.getByText('SUC-2000', { exact: true })).toBeVisible();
  await expect(page.getByText('Executado sem validação')).toBeVisible();
  await expect(page.getByText('0 PASS', {exact:true})).toBeVisible();
});

test('gate exige todos os cenários P0 do plano oficial', async ({ page }) => {
  await mockApi(page, [{...completedRun, scenario_results:[], total_executed:0}]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Laboratório de Testes' }).click();
  await expect(page.getByText('P0 não validado integralmente')).toBeVisible();
  await expect(page.getByText('P0 saudável')).toHaveCount(0);
});
test('gate aprova execução completa dos cenários planejados', async ({ page }) => {
  await mockApi(page, [completedRun]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Laboratório de Testes' }).click();
  await expect(page.getByText('P0 saudável')).toBeVisible();
});

test('Aprovar números filtra por CNPJ e confirma o vínculo correto',async({page})=>{
  await mockApi(page);
  await page.route('**/api/v1/auth/backoffice-login',r=>r.fulfill({json:{access_token:'demo'}}));
  let approved=false;
  await page.route('**/api/v1/admin/test-lab/bot-contacts',async r=>{
    expect(r.request().headers().authorization).toBe('Bearer demo');
    const body=r.request().postDataJSON();
    if(body.action==='approve'){
      expect(body).toEqual({action:'approve',id:'ca',tenant:'a',cnpj:'11111111000111'});
      approved=true;
    }
    const contacts=[{id:'ca',tenant:'a',cnpj:'11111111000111',company:'Expresso A'},
      {id:'cb',tenant:'b',cnpj:'22222222000122',company:'Expresso B'}]
      .filter(c=>!approved || c.tenant!=='a').map(c=>({...c,name:'Ana',phone:'5511999998888',enabled:true}));
    await r.fulfill({json:{status:'sucesso',contacts}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Laboratório de Testes'}).click();
  await page.getByRole('button',{name:'Aprovar números'}).click();
  await page.getByLabel('E-mail interno').fill('adm@example.test');
  await page.getByLabel('Senha',{exact:true}).fill('teste');
  await page.getByRole('button',{name:'Ver solicitações'}).click();
  await page.getByLabel('Buscar pedidos').fill('11.111.111/0001-11');
  await expect(page.getByRole('cell',{name:'Ana'})).toHaveCount(1);
  await expect(page.getByText('+5511999998888')).toBeVisible();
  page.once('dialog',async dialog=>{expect(dialog.message()).toContain('Expresso A');await dialog.accept()});
  await page.getByRole('button',{name:'Aprovar',exact:true}).click();
  await expect(page.getByText(/Número aprovado para Expresso A/)).toBeVisible();
  await page.getByLabel('Buscar pedidos').fill('');
  await expect(page.getByRole('cell',{name:'Expresso B'})).toBeVisible();
  await expect(page.getByRole('cell',{name:'Expresso A'})).toHaveCount(0);
});

test('ADM troca a senha temporária e reutiliza a sessão no laboratório',async({page})=>{
  await mockApi(page);
  let logins=0;
  await page.route('**/api/v1/auth/backoffice-login',async r=>{
    logins++;
    await r.fulfill({json:logins===1?{trocar_senha:true,mensagem:'Troque a senha'}:
      {usuario:{tipo:'ARCKATECH',papel:'ADM'},access_token:'token-teste',expires_in:600}});
  });
  await page.route('**/api/v1/auth/internal/password',r=>r.fulfill({json:{status:'sucesso',mensagem:'Senha atualizada'}}));
  await page.route('**/api/v1/admin/test-lab/bot-contacts',async r=>{
    expect(r.request().headers().authorization).toBe('Bearer token-teste');
    await r.fulfill({json:{status:'sucesso',contacts:[]}});
  });
  await page.goto('/');
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('Visão Empresa (ADM)');
  await page.getByLabel('E-mail interno').fill('usuario@example.test');
  await page.getByLabel('Senha',{exact:true}).fill('temporaria-ficticia');
  await click('Entrar');
  await expect(page.getByLabel('Nova senha',{exact:true})).toBeVisible();
  await page.getByLabel('Senha',{exact:true}).fill('temporaria-ficticia');
  await page.getByLabel('Nova senha',{exact:true}).fill('nova-senha-ficticia');
  await page.getByLabel('Confirmar nova senha').fill('nova-senha-ficticia');
  await click('Salvar senha');
  await click('Voltar ao login');
  await page.getByLabel('Senha',{exact:true}).fill('nova-senha-ficticia');
  await click('Entrar');
  await expect(page.getByText('Criar Usuário',{exact:true})).toBeVisible();
  await click('Laboratório de Testes');
  await click('Aprovar números');
  await expect(page.getByText(/Nenhum pedido pendente/)).toBeVisible();
  expect(logins).toBe(2);
  await click('Sair');
  await expect(page.getByLabel('E-mail interno')).toBeVisible();
});

test('Link de recuperação continua utilizável após recarregar até a senha ser salva',async({page})=>{
  await mockApi(page);
  const code='a'.repeat(64);
  const nova='senha-nova-ficticia';
  await page.route('**/api/v1/auth/internal/password',async r=>{
    expect(r.request().postDataJSON()).toEqual({nova,code});
    await r.fulfill({json:{status:'sucesso',mensagem:'Senha atualizada'}});
  });
  await page.goto('/#adm-reset='+code);
  await expect(page.getByRole('heading',{name:'Criar nova senha'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Criar nova senha'})).toBeVisible();
  await page.getByLabel('Nova senha',{exact:true}).fill(nova);
  await page.getByLabel('Confirmar nova senha').fill(nova);
  await page.getByRole('button',{name:'Salvar senha'}).click();
  await expect(page.getByRole('heading',{name:'Senha atualizada'})).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await page.getByRole('button',{name:'Voltar ao painel'}).click();
  await expect(page.getByRole('button',{name:'Laboratório de Testes'})).toBeVisible();
});

test('Análises de CNPJ: aguarda cadastro, escolhe destino explícito e pode recusar',async({page})=>{
  await mockApi(page);
  await page.route('**/api/v1/auth/backoffice-login',r=>r.fulfill({json:{access_token:'demo'}}));
  let provisioned=false;
  const decided=new Set<string>();
  const cnpj='12ABC345000199';
  await page.route('**/api/v1/admin/test-lab/bot-contacts',async r=>{
    const body=r.request().postDataJSON();
    if(body.action==='approve'){
      expect(body).toEqual({action:'approve',kind:'analysis',id:'ra',tenant:'t2',cnpj});
      decided.add(body.id);
    }
    if(body.action==='reject'){
      expect(body).toEqual({action:'reject',kind:'analysis',id:'rb',tenant:'',cnpj:'55555555000155'});
      decided.add(body.id);
    }
    const candidates=provisioned?[{id:'t1',company:'Cadastro A',cnpj},{id:'t2',company:'Cadastro B',cnpj}]:[];
    await r.fulfill({json:{status:'sucesso',contacts:[
      {id:'ra',kind:'analysis',tenant:'',company:'Cadastro em análise',name:'Ana',phone:'5511999998888',cnpj,enabled:provisioned,candidates},
      {id:'rb',kind:'analysis',tenant:'',company:'Cadastro em análise',name:'Bia',phone:'5511999997777',cnpj:'55555555000155',enabled:false,candidates:[]}
    ].filter(c=>!decided.has(c.id))}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Laboratório de Testes'}).click();
  await page.getByRole('button',{name:'Aprovar números'}).click();
  await page.getByLabel('E-mail interno').fill('adm@example.test');
  await page.getByLabel('Senha',{exact:true}).fill('teste');
  await page.getByRole('button',{name:'Ver solicitações'}).click();
  await page.getByRole('button',{name:'Análises de CNPJ (2)'}).click();
  const row=page.getByRole('row').filter({hasText:cnpj});
  await expect(row.getByRole('button',{name:'Aprovar'})).toBeDisabled();
  await expect(row.getByText(/Aguardando cadastro válido/)).toBeVisible();
  provisioned=true;
  await page.getByRole('button',{name:'Atualizar',exact:true}).click();
  await row.getByLabel('Transportadora para '+cnpj).selectOption('t2');
  page.once('dialog',async d=>{expect(d.message()).toContain('Cadastro B');await d.accept()});
  await row.getByRole('button',{name:'Aprovar'}).click();
  await expect(page.getByText(/Número aprovado para Cadastro B/)).toBeVisible();
  page.once('dialog',async d=>{expect(d.message()).toContain('Recusar Bia');await d.accept()});
  await page.getByRole('row').filter({hasText:'55555555000155'}).getByRole('button',{name:'Recusar'}).click();
  await expect(page.getByText(/Número recusado para/)).toBeVisible();
  await expect(page.getByText('0 pendente(s)')).toBeVisible();
});
