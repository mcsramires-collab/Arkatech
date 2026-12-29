# Gestão interna de usuários por empresa
## Acesso
- Front interno → **Usuários por empresa** ou **Clientes & Perfis** → **Usuários** na linha do cadastro; no Cadastro do Ecossistema, use **Usuários** na linha do parceiro vinculado.
- Autentique-se com a conta pessoal de ADM da Arckatech. A sessão não é uma conta do transportador, seguradora ou corretora.
- Filtre por razão social/CNPJ, tipo e ambiente. O padrão é homologação. Confirme explicitamente cada gravação em produção.

## Cadastrar
1. Selecione o cadastro correto pelo CNPJ e ambiente; confira o tipo e situação.
2. Clique em **Cadastrar usuário**, informe nome e e-mail. O primeiro usuário é administrador da conta e recebe o perfil correspondente à empresa. Os seguintes são operacionais por padrão; selecione o papel explicitamente.
3. Para perfis operacionais de gestão, escolha um perfil válido da própria empresa ou a opção padrão de consulta.
4. Clique em **Criar acesso**. Copie a senha inicial exibida uma única vez, entregue-a pelo meio seguro definido pela operação e descarte-a. Este fluxo interno não envia e-mail automaticamente nem impõe vencimento à senha inicial. Para o primeiro convite oficial, use o fluxo de ativação já existente. Criar usuário não ativa o cadastro da empresa.

## Alterar
- Abra **Editar** na linha do usuário. Alterações ficam restritas ao cadastro selecionado. Mudar para administrador atribui o perfil RBAC de gestão próprio, sem modificar o perfil compartilhado por outros usuários.
- Inativar ou reativar preserva o histórico e não apaga o cadastro. O último administrador ativo não pode ser inativado ou convertido em operacional neste fluxo.
- Alterar e-mail gera uma nova senha inicial e invalida convites/reset pendentes do usuário. Alterações administrativas invalidam sessões pessoais anteriores; o usuário deverá entrar novamente. A vinculação Telegram é preservada; o estado de usuário ativo e as permissões vigentes são conferidos no acesso de gestão.
- As operações novas são auditadas pelo usuário ADM interno; dados de senha não são gravados na auditoria nem retornados nas listagens.

## API
- `GET /api/v1/admin/account-users` — lista de empresas sem credenciais.
- `GET /api/v1/admin/account-users/:tenantId` — usuários e perfis do cadastro.
- `POST /api/v1/admin/account-users/:tenantId` — cadastro de usuário.
- `PUT /api/v1/admin/account-users/:tenantId/:userId` — nome, e-mail, papel, perfil, situação. Envie `expected_revision` exatamente como retornado na consulta.
- Gravações exigem `ambiente` e, para produção, `confirmacao_producao: true`.
- Todas as rotas exigem Bearer pessoal ADM. A chave compartilhada do BFF não autoriza gestão de usuários ou perfis; as rotas legadas `/admin/tenant-users` e `/admin/rbac-profiles` também passam a exigir sessão pessoal ADM. Integrações administrativas legadas por chave devem autenticar o operador.

## Publicação
Backend e frontend interno no mesmo PR; não há nova variável de ambiente. Faça merge após o CI e publique `apiarcka` e `frontarcka`, preservando o volume persistente. Não é necessário alterar o deploy dos portais Lovable.
