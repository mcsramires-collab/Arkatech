# Arckatech Quality 360 — operação de homologação

Serviço independente em `quality360/`, com catálogo de jornadas, execução assíncrona, relatório, painel, fila persistente e controle privado no Telegram. Não substitui o laboratório existente. Não altera a API de produção quando as flags Quality 360 estão desligadas.

## O que é exercitado
- API/health e atestado do alvo; tela de login por Chromium.
- Cadastro pelo endpoint real da seguradora, convite real por e-mail, busca IMAP pelo destinatário/remetente, URL de ativação validada, navegador clica e define senha e entra, autenticação do segurado e apólice visível.
- RCTR-C (54), RCDC (55), RC-V, 54+55 separados, autenticação M2M dedicada, consulta do protocolo e viagem.
- CNPJ incompatível, duplicidade, LMI, apólice suspensa/reativada, bloqueio/liberação de canal API, importação multipart, cancelamento fiscal, carteira da seguradora, isolamento de segunda empresa.
- Telegram real por MTProto: compartilha contato da conta exclusiva, solicita vínculo, ADM do transportador aprova por HTTP, espera notificação, envia XML, consulta, revoga e verifica que outro documento não foi aceito.
- Painel permite selecionar casos, montar plano por expressões em português, visualizar esperado x observado, passo a passo, captura do portal, duração, exportar CSV, interromper entre casos. Bot de controle separado exige confirmação privada de curta duração.

Os cenários de negócio usam endpoints públicos/autenticados e os casos de UI indicados usam o navegador real. Há cenários adicionais de navegador para o cadastro e a carteira da seguradora (seção 8), além dos cenários de contrato HTTP originais. O planejador é determinístico, sem IA paga e sem interpretação arbitrária; só escolhe cenários conhecidos. Não afirmamos que todos passam. Não há emissão fiscal, envio real para seguradoras/SEFAZ, WhatsApp, robô/TMS, extensão, migração, carta de correção, relatório Excel ou atuação de IA livre nesta versão. A validação de 54+55 é propositalmente uma asserção da regra exigida, não uma garantia de implementação.

## 1. Infraestrutura (configuração manual)
Use **API e portal próprios de homologação**, banco e volume exclusivos, bot de averbação de homologação e credenciais distintas. Nunca clone a base de produção. Não habilite gateways de despacho, conectores SEFAZ ou WhatsApp reais no alvo. O alvo precisa estar atualizado com esta PR.

Na API de homologação:
```dotenv
QUALITY360_HOMOLOGATION=true
QUALITY360_TARGET_KEY=<segredo aleatório de 32 ou mais caracteres>
TELEGRAM_ENV=teste
PUBLIC_APP_URL=https://<portal-segurado-hml>
```
Configure normalmente a conexão com **banco exclusivo** e armazenamento exclusivo; mantenha os segredos de produção fora da instância. Use Resend com remetente e domínio válidos para seu e-mail de teste. O portal homologação deve apontar exclusivamente para a API homologação (inclusive chamadas server-side). Não configure o marcador na API de produção. O marcador não prova isolamento físico: é uma declaração operacional, mais validação de que todos os transportadores são de teste.

A inicialização padrão do backend cria um cadastro de exemplo com id `tenant_prod_real` marcado produção. Em uma **base nova exclusiva** de homologação, localize o exemplo no painel administrativo e altere seu ambiente para teste (ou use PUT /api/v1/admin/tenants/tenant_prod_real com sessão ADM e corpo {"ambiente":"teste"}). Não faça isso no banco atual ou em cadastro real. Se houver qualquer transportador que não seja teste, a API atesta 404 e o executor não envia mutações. Não desabilite a validação para contornar o erro. A rota de criação da seguradora só cria segurados ambiente teste com a flag e validação ativas.

Crie no Easypanel um novo serviço:
- Nome: `quality360`. Repositório: o mesmo backend Arckatech (PR única); branch main depois de aprovada/mergeada.
- Build: Dockerfile. Contexto: `quality360`, Dockerfile: `Dockerfile` dentro desse contexto. Porta interna: 3000.
- Um único contêiner/replica. Volume persistente: `/data` (gravável pelo usuário pwuser da imagem). Banco SQLite local exclusivo; não compartilhe o banco da API. Sem segundo worker concorrente. Antes de atualizar, aguarde o fim da rodada.
- Domínio HTTPS privado para o painel. Restringir acesso à equipe (rede privada/VPN ou camada de acesso adicional). Credencial de painel de pelo menos 32 caracteres, não reutilizar senha do ADM.
- Inicialmente estime 2 vCPU / 4 GB para um Chromium, sujeito a medição. Não use a VM de produção se houver disputa de CPU/RAM.
- Browser Chromium vem na imagem Playwright. Executa como usuário não-root e com sandbox habilitada. Se o host bloquear namespace/seccomp, ajuste o perfil para Chromium com isolamento apropriado ou deixe o cenário bloqueado; não desligue o sandbox nem rode privilegiado. A imagem precisa permitir escrita em /data.
- Copie as variáveis de .env.example nos segredos do serviço, **não** commite valores reais; não inclua segredos em logs do deploy.

Configure QUALITY_API_URL e QUALITY_PORTAL_URL com as origens HTTPS exatas. QUALITY360_TARGET_KEY precisa ser a mesma chave da API de homologação. QUALITY_TARGET_ENABLED=true apenas após verificar o alvo. QUALITY_INSURER_EMAIL/PASSWORD são do usuário de **seguradora de teste** e QUALITY_INSURER_ID/BROKER_ID os IDs correspondentes cadastrados. Não use chave interna para fingir um papel de seguradora. Certifique-se de que a seguradora possa cadastrar o segurado e alterar suas apólices.

## 2. E-mail
Use uma caixa IMAP controlada pela Arckatech (TLS porta 993, INBOX) e alias/catch-all exclusivo de teste. QUALITY_EMAIL_TEMPLATE deve conter literalmente `{id}`, por exemplo `qa+{id}@seu-dominio-de-teste`; cada execução gera endereço único. Confirme entrega de aliases com seu provedor. QUALITY_EMAIL_FROM é o endereço exato do remetente Resend. A caixa só é lida; não consome mensagens nem grava o token de convite em evidências. Aguarda até dois minutos. Não usa token da resposta da API como atalho. Um domínio sem aliases ou IMAP bloqueado produz falha/bloqueio, nunca PASS.

## 3. Telegram
Conta pessoal **exclusiva de teste**, número brasileiro e usuário autorizado a testar o bot de averbação, sem vínculos em empresas reais. Crie API ID/hash em my.telegram.org para essa conta. Obtenha a sessão localmente em um terminal de confiança:
```sh
cd quality360
npm ci
# exporte QUALITY_TELEGRAM_API_ID e QUALITY_TELEGRAM_API_HASH em segredo
npm run telegram:login
```
Forneça o número, código e 2FA apenas no terminal local privado. O arquivo quality.session será criado com permissão 0600 (não entra no git); copie seu conteúdo para QUALITY_TELEGRAM_SESSION no Easypanel e apague o arquivo após salvar. Não envie sessão, código nem senha por chat. O executor não realiza login interativo no servidor. QUALITY_TELEGRAM_TARGET é o username exato do bot de averbação homologação. Não utilize a mesma sessão em dois executores. Não acesse a conta de terceiros.

Bot de controle: crie **outro bot** no BotFather, configure QUALITY_CONTROL_BOT_TOKEN e QUALITY_CONTROL_CHAT_IDS (IDs numéricos de usuários autorizados, separados por vírgula). Só opera em chat privado com usuário allowlisted. Envie /start, depois "testar Telegram, LMI e recusa por CNPJ errado". O bot propõe uma seleção e código /confirmar; só após confirmação enfileira, /status exibe os últimos resultados. As expectativas ficam fixas no catálogo. Se o username for igual ao de averbação, o polling de controle não inicia. Não configure webhook desse bot; apenas uma réplica. O bot de averbação permanece em sua API, sem getUpdates pelo Quality 360.

## 4. Credencial de integração
Opcional: configure QUALITY_M2M_CLIENT_ID/SECRET/CNPJ de uma conta sintética pré-ativada de homologação com uma apólice RCTR-C vigente. A validação exige token marcado teste e CNPJ correspondente. Não passe a senha do Portal como client_secret.

## 5. Acesso e operação
Após deploy, abra o domínio HTTPS atribuído manualmente no Easypanel, teste /health, entre no painel com QUALITY_DASHBOARD_TOKEN. Conexões "configuradas" são somente presença das variáveis, não atestado de funcionamento.
1. Smoke: health/isolamento e formulário login. Inicie e veja a execução.
2. Selecione "Cadastro → e-mail → ativação → login". Valide cada passo e a captura pós-login.
3. Depois, Telegram e regras; por último regressão completa. Não execute em paralelo.
4. PASS = todos os critérios daquele caso observados. FAIL = discrepância ou erro operacional. BLOCKED = dependência não configurada/atestado não aceito ou cadastro prévio falhou. INTERRUPTED = recuperação após reinício, não repete mutações. CANCELLED = interrupção entre casos. INFO = IDs de fixtures para auditoria. O gate geral só é PASS se os casos selecionados efetivamente passaram.
5. Exporte CSV, compare a expectativa e o que ocorreu. Evidências são privadas (autenticadas), por 30 dias; sem raw HTTP, senha, sessão de Telegram, código OTP ou token do e-mail. Capturas mascaram campos de input. Não há trace bruta para evitar persistência de credenciais.
6. Os dados criados ficam na base de homologação para inspeção. IDs são registrados. Faça limpeza por cadastros de teste em manutenção controlada; não use expurgo contra produção. Espaço em /data e tamanho da base precisam de monitoramento.

QUALITY_SCHEDULE=true ativa rodada P0 às 03h America/Sao_Paulo de segunda a sábado (exclui Telegram e criação de segunda conta para limitar dependências), completa domingo. O agendador só roda enquanto o serviço está ativo, não repete o mesmo dia; após indisponibilidade não há recuperação retroativa. Desligado por padrão. CI valida o serviço e o contêiner, não acessa a API de homologação sem configuração. A API do executor aceita Bearer do painel e POST /api/runs {"ids":["health","portal"]} para disparar smoke pós-deploy, GET /api/runs/:id para acompanhar. Credencial deve ficar em segredo da automação. Nunca use token administrativo da API como credencial do painel.

## 6. Limitações e próximos testes
Os testes locais são do executor e integração de contrato do backend, não prova do e-mail, Telegram ou portais publicados. Dependem de implantação e sessão de teste. O catálogo não cobre todas as combinações de flags, nem a jornada gráfica de todos os perfis. Esta primeira versão usa uma fila e banco SQLite dedicado para simplicidade e uma única réplica; evoluir para PostgreSQL/worker distribuído quando houver necessidade. O robô usa dados sintéticos, não a SEFAZ real. Casos de canais ainda não implementados, extrações/gestão complexa, IA com schema e confirmação, telemetria e regressão visual completa são evolução.

## 7. Chromium em serviço Compose separado (Easypanel)

Se o portal retornar BLOCKED por sandbox, mantenha o serviço Quality 360 existente e crie um serviço **Compose**, sem domínio/portas públicas, com:
- Git: mesmo repositório e branch main após merge; Build Path `/quality360`; arquivo Compose `docker-compose.browser.yml` (no diretório quality360).
- Habilite a criação do arquivo .env no Compose e configure somente `QUALITY_BROWSER_CONTROL_URL` (origem HTTPS do painel Quality 360), `QUALITY_BROWSER_WORKER_TOKEN` (segredo aleatório exclusivo com >=32 caracteres), `QUALITY_API_URL` e `QUALITY_PORTAL_URL` (mesmas origens exatas do Quality 360).
- No serviço Quality 360 existente, mantenha `QUALITY_BROWSER=true`, adicione `QUALITY_BROWSER_REMOTE=true` e exatamente o mesmo `QUALITY_BROWSER_WORKER_TOKEN`. Salve e faça redeploy de ambos. Não altere a API ou outras credenciais.
- Confira o log do Compose: "Conexão ao Quality 360 confirmada." Execute apenas o caso Portal — página de login. A disponibilidade do Chromium só está comprovada se o caso passar. Depois configure as demais jornadas. Para rollback use QUALITY_BROWSER_REMOTE=false; não desabilite a sandbox.
- O navegador recebe tarefas tipadas por HTTPS, por polling, com token exclusivo que não autoriza o painel, Telegram, IMAP ou API. O worker não expõe porta, não tem volume e não recebe segredos administrativos; somente dados sintéticos necessários para a tarefa. Configure acesso HTTPS ao painel compatível com essa comunicação (se houver proxy de autenticação adicional, permita o tráfego do worker). Uma réplica de cada serviço. As tarefas são transitórias, não reexecutadas automaticamente; se houver timeout após claim, verifique eventual ativação manualmente antes de repetir.
- Usa usuário não-root, sandbox Chromium, perfil seccomp baseado no oficial Playwright v1.58.2, com ajuste para permitir o syscall chroot necessário à sandbox de namespace sem conceder CAP_SYS_CHROOT ao contêiner ([fonte e licença Apache-2.0](https://github.com/microsoft/playwright/blob/v1.58.2/utils/docker/seccomp_profile.json)), sem privilégios adicionais e sem acesso ao Docker socket. Se o host ainda negar namespaces/AppArmor, mantenha BLOCKED e peça ajuste restrito ao contêiner ou um host dedicado que suporte sandbox; não desative proteção global ou use modo privilegiado.


## 8. Jornadas visuais da seguradora e segurado

Após merge e deploy da evolução do Quality 360, configure a mesma origem HTTPS nos serviços **quality360** e **quality-browser** (Compose):
```dotenv
QUALITY_INSURER_PORTAL_URL=https://arckatechseguradora.lovable.app
```
Mantenha QUALITY_PORTAL_URL apontando para o Cargo Portal e as demais variáveis da seção 7. Não crie outro serviço. A nova origem é opcional: sem ela, somente os casos da seguradora ficam BLOCKED. A URL deve apontar para o portal de homologação, cujo BFF deve apontar para a mesma API de teste atestada. Não utilize credenciais reais/de produção. QUALITY_INSURER_EMAIL/PASSWORD, QUALITY_INSURER_ID e QUALITY_BROKER_ID ficam SOMENTE no quality360; o navegador recebe a credencial do usuário de seguradora estritamente de teste em memória, por tarefa autenticada HTTPS, sem armazená-la. Não reutilize senha ADM ou token de produção. O navegador não recebe credenciais IMAP/Telegram ou chave de homologação.

Ordem recomendada:
1. Execute apenas “Seguradora — página de login corporativo” (não requer credenciais). Verifique a captura.
2. Configure credenciais e IDs da seguradora/corretora de teste, execute “Seguradora — login corporativo real”.
3. Configure IMAP e aliases da seção 2, execute “Seguradora — cadastro visual → convite → Cargo Portal”. O robô cria primeiro uma âncora sintética pela API/ativação anterior, prova que o portal encontra seu nome/CNPJ e abre seu ID exato, então usa o wizard real (sem documento), seleciona a corretora líder pelo CNPJ retornado pela API, salva RCTR-C, verifica o cadastro/apólice na API, recebe o convite, ativa e entra no Cargo Portal. São dois cadastros sintéticos para essa jornada.
4. Execute os cenários de nova apólice 55/59, bloqueio/liberação do canal API, suspensão/reativação da apólice 54, e consulta de sucesso/recusa nos dois portais. As mutações visuais são feitas em um cadastro sintético criado na rodada atual. O resultado é cruzado com os dados e regras do motor de averbação; nenhuma ação em cliente existente é permitida pelo executor. Casos da seguradora que dependam do cadastro visual podem criá-lo como pré-requisito mesmo quando só um caso é selecionado. As consultas do segurado usam credencial sintética. Evidências visuais são recortadas no elemento de sucesso, linha ou modal do cliente sintético; campos de entrada são mascarados em cinza.
5. O catálogo passa a ter 29 casos; os 18 já existentes continuam disponíveis. Os 11 novos ficam fora das rodadas agendadas por padrão, para homologação manual primeiro; após aprovação, QUALITY_UI_SCHEDULE=true pode incluí-los (se QUALITY_SCHEDULE=true). O botão Smoke antigo segue com API/Cargo; texto “smoke seguradora” seleciona API/login corporativo.

Não é necessário configurar credenciais no Compose, apenas a origem adicional. Se o portal não encontrar a âncora única ou não abrir o ID da API de teste, retorna BLOCKED; não força o destino nem seleciona cliente de outra empresa. O robô valida a credencial corporativa pela API e não usa modo demonstração. A prova de âncora é funcional, não substitui isolamento físico/operacional e configuração correta do BFF. Não repita criação após um timeout sem verificar o cadastro rastreado. Se suspensão/bloqueio tiver sido efetivado e a reversão falhar, inspecione somente a fixture indicada no painel antes de nova rodada.

A validação dos seletores foi feita contra o código fonte atual dos portais, não contra uma sessão publicada autenticada. Unit tests e smoke de CI sem alvos externos não equivalem à homologação real. O cenário de recusas exige persistência e correspondência no portal: se o backend não gravar a recusa, o resultado deve ser FAIL, não um teste fictício. A edição de regras detalhadas (LMI/exceções/grupos de flags), importação de proposta em PDF, migração, coberturas adicionais e o wizard específico de regras RC-V ficam para próximas jornadas visuais; as regras HTTP previamente existentes permanecem.

### Ativação do segurado — formulário real
O robô valida o nome e o destinatário sintéticos na tela, preenche as duas senhas, aceita o Termo de Uso somente para o cadastro de homologação criado pelo próprio robô e confirma o login. A falha é classificada por etapa (página, identidade, senhas, termo, envio ou login), sem registrar senha, URL de convite ou erro bruto do navegador. Em caso de falha no envio ou login, confirme o estado do cadastro antes de executar nova rodada. Após atualizar a versão, publique tanto o serviço principal quanto o worker Compose do navegador para que ambos reconheçam os mesmos códigos de diagnóstico.

A corretora líder deve existir na base da API de homologação, ter CNPJ válido e papel CORRETORA ou AMBOS (cadastros antigos sem tipo continuam compatíveis). Use em QUALITY_BROKER_ID o ID interno, não o CNPJ ou o nome. A pré-validação ocorre antes da criação da âncora sintética. Não será selecionada outra corretora automaticamente.
