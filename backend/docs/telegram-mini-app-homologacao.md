# Homologação — vínculo, Mini App, OCR e Quality360

## Deploy
- Backend: mantenha TELEGRAM_BOT_TOKEN, TELEGRAM_ENV=teste e PUBLIC_API_URL com a origem HTTPS pública da própria API (sem caminho, query ou credenciais).
- TELEGRAM_BOT_USERNAME=ArckatechHomologBot (opcional em teste; use o usuário verdadeiro do bot de produção ao migrar).
- TELEGRAM_MINI_APP_ENABLED=true (em teste, botão disponível por padrão se PUBLIC_API_URL for HTTPS; produção exige true).
- TELEGRAM_OCR_ENABLED=true para leitura local de PDFs escaneados. O build do backend inclui Poppler/Tesseract e idiomas português/inglês. Mantenha falso enquanto não homologar ou se a máquina tiver recursos limitados.
- Um único serviço/instância da API deve administrar o polling e os vínculos: os rascunhos e códigos dependem da instância viva e do armazenamento já configurado. Não compartilhe token, códigos ou chaves em prints.

## Telegram para todos
1. Envie "olá" ou qualquer texto inicial. Usuário sem contato ainda precisa compartilhar seu próprio número.
2. Contato autorizado e chat previamente verificado retornam ao menu, inclusive após a sessão expirar.
3. Durante campo/consulta em andamento, mensagem é interpretada como dado da jornada; botões Cancelar/Menu permitem sair sem envio.
4. Transportador não usa código de gestão. O ADM aprova no Portal do Segurado → Usuários e Telegram.
5. Corretora/seguradora: Configurações → Telegram → Gerar link de vínculo → Vincular meu Telegram. Compartilhe o próprio contato, aguarde a autorização. O código tem dez minutos; gerar outro invalida o anterior. O modo manual continua disponível como alternativa.
6. Um link válido apenas propõe o vínculo. Não concede acesso; o ADM com permissão de edição de usuários aprova ou recusa. Não é permitido acessar outra empresa nem ambiente.

## Mini App
No menu de transportador autorizado, abra **Averbação manual**. Preencha chave fiscal, valor, data e hora reais da emissão. Revise tipo, emitente, número/série, valor e empresas/apólices compatíveis; selecione destinos e confirme. Retorno na ficha e no chat como melhor esforço. A jornada guiada por mensagens continua acessível por /manual e /consultar.
O botão separado **Consultar averbação** abre diretamente os filtros. A consulta usa empresa, data/hora ou identificadores; acima de cinco resultados, refine. O servidor valida assinatura Telegram e validade de initData, vínculo e regras vivas, e emite uma ficha temporária de cinco minutos de uso único. Nenhum dado do navegador substitui a autorização. Ficha manual não emite documento fiscal nem comprova autorização SEFAZ. 
Documentação oficial: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app

## Gestão de carteira — fichas no Telegram
1. No bot, abra Gestão e selecione o vínculo ativo de seguradora/corretora.
2. Escolha Novo cadastro. Envie o PDF na conversa e abra **Revisar ficha preenchida**, ou **Abrir ficha de cadastro** para preenchimento sem anexo.
3. A ficha mostra seguradora, corretora líder, segurado, apólice, campos extraídos, pendências e alertas. Valores identificados como LMI exigem conferência; LMG não é convertido automaticamente em LMI. É possível baixar o original quando o cliente Telegram permite.
4. Selecione as opções existentes de ramo, operação e corretora líder, revise e confirme. A corretora encaminha novos cadastros para a seguradora; somente a seguradora efetiva após as validações obrigatórias. É possível salvar e reabrir rascunhos.
5. Alterações cadastrais, alterações de apólice e inclusão/alteração de cobertura também têm ficha. A seguradora pode revisar/efetivar ou recusar solicitações pendentes. Os mesmos serviços, permissões, escopo, ambiente e regras de delegação do bot são utilizados. Uma versão obsoleta não pode sobrescrever um rascunho alterado.
6. Sessão Mini App expirada: feche e reabra pelo bot. As jornadas guiadas por mensagens permanecem como alternativa.

## OCR
Envie DANFE/DACTE/DAMDFE escaneado (PDF), até 5 MiB e até duas páginas, sem senha. OCR local aceita apenas campos inequívocos e chave numérica com dígito verificador correto. Limite de um PDF escaneado por anexo/ZIP, processamento individual. Leia a prévia da chave, emitente, data e valor antes de confirmar; se errados ou ambíguos, cancele e envie XML ou use ficha manual. Não há garantia de leitura de documentos complexos, manuscritos ou ilegíveis. Regras de RCV continuam exigindo dados completos quando aplicáveis.

## Quality360 — bloqueio do atestado
Variáveis da API: QUALITY360_HOMOLOGATION=true, TELEGRAM_ENV=teste, QUALITY360_TARGET_KEY=<seu segredo com pelo menos 32 caracteres>.
Variáveis do Quality360: QUALITY_API_URL=<origem HTTPS da API>, QUALITY_TARGET_ENABLED=true, QUALITY360_TARGET_KEY=<mesmo valor secreto da API>.
Mantenha as outras variáveis de portal, IMAP e Chromium já homologadas.
Após deploy de ambos, execute **API — disponibilidade e isolamento** antes da jornada de cadastro.
- Endpoint de atestado retornando 404: confira deploy, URL e igualdade exata da chave; não envie a chave no chat.
- HOMOLOGATION_DISABLED: habilite a instância de API exclusiva de homologação.
- TELEGRAM_ENV_NOT_TEST: confira configuração da API.
- NON_TEST_TRANSPORTERS: há registros de transportador não classificados em teste. Revise na administração com backup; se houver dados reais, use base dedicada. Não apague nem reclassifique automaticamente os registros existentes.
O backend não atesta base mista. Novos cadastros legados em instância dedicada são criados em teste; seeds novos não incluem o exemplo de produção. O atestado permanece fechado para histórico incompatível.


## Quality360 — ativação
Publique também o Cargo Portal atualizado. A automação espera a hidratação da ficha, confirma o resultado visual ou rejeição e faz login; a API comprova o aceite do convite sintético. Se a etapa falhar, não repete o envio e consulta o estado do convite; a captura mascara credenciais e alertas. Atualize o Quality360 e o worker Chromium para receber a nova evidência. Execute primeiro disponibilidade/isolamento e depois a jornada cadastro visual → convite → Cargo Portal.

## Envio de documentos — Mini App de lote
- Na conversa privada, **Enviar documentos** abre a ficha; **Anexar pelo chat** permite usar o clipe tradicional. Um lote iniciado pelo chat pode ser conferido na mesma ficha, sem importar novamente os arquivos. Não há averbação antes de confirmar.
- Selecione XML, PDF, TXT, CSV ou ZIP (até 5 MiB por arquivo, 25 documentos e 10 MiB de conteúdo analisado por lote). Arquivos são analisados um a um. Ótimo para documentos em Downloads/Arquivos; para documentos já no chat, anexe por lá.
- Prévia: prontos, revisar OCR/selecionar empresas, sem destino e arquivos não interpretados. Apenas os documentos com destino escolhido serão enviados. OCR exige confirmação dos dados na ficha. A versão da ficha, o vínculo e os destinos são revalidados pelo backend antes da confirmação; uma confirmação consumida não pode ser repetida.
- Resultado: averbados, parciais, pendentes, recusados, duplicados, inconclusivos e não enviados. Grupos são por documento, com tentativas de cada empresa/ramo expandidas individualmente; a ficha não afirma cobertura real em homologação. O retorno no chat é um resumo, com atalho para o detalhamento.
- Reabra a ficha para conferir o último lote enquanto a sessão temporária estiver ativa (15 minutos de inatividade); não reenvie somente porque perdeu a conexão. A averbação e o documento ingerido permanecem no motor/portal; a ficha temporária e arquivos sem destino não constituem um histórico persistente de lotes.
- Para homologar, use o lote com 18 documentos. Confira os 18 identificados (17 se OCR estiver indisponível), sem assumir que todos têm apólice compatível. Compare cada resultado com as consultas no portal e no bot. Sem nova variável de ambiente; exige Mini App habilitada, PUBLIC_API_URL HTTPS e TELEGRAM_OCR_ENABLED=true para escaneados.

## Consulta — carrossel e exportação
1. No bot, abra **Consultar averbação**, selecione a empresa ou todas autorizadas e faça a consulta por data/hora, número do documento, protocolo ou número da averbação.
2. Confira a quantidade total de registros. Deslize lateralmente os cartões ou use as setas; cada cartão é um registro por empresa/apólice, com situação, aviso de homologação, carga, IS considerada e identificadores. O mesmo documento pode aparecer em mais de um ramo. A consulta carrega 12 registros por página; use as setas para atravessar páginas. As buscas não ficam limitadas a cinco resultados.
3. Clique **Exportar CSV** ou **Exportar Excel (.xlsx)**. O servidor reexecuta os mesmos filtros e permissões na hora de exportar (portanto alterações ocorridas depois da consulta podem mudar o conteúdo). Exporta todos os registros filtrados, não só o cartão/página atual, até 5.000; acima do limite, refine empresa/data/hora. Não há truncamento silencioso. O arquivo é entregue na conversa privada do bot e pode ser baixado pelo cliente; não há URL pública de download. Para preservar chaves fiscais e zeros à esquerda ao abrir no Excel, prefira .xlsx.
4. Teste mais de 12 resultados, uma recusa, um cancelamento, o mesmo documento em dois ramos e o bloqueio/revogação do canal. Verifique a quantidade e os dados de cada linha nos dois formatos. O CSV usa ponto e vírgula, UTF-8 com BOM, decimais brasileiros e neutralização de fórmulas; o Excel usa células de texto para os identificadores e numéricas para valores. O relatório identifica o ambiente e a simulação.
5. Basta atualizar o backend; não há variáveis adicionais. O resumo de consulta pelo chat permanece separado da Mini App.

## Reaprovação de vínculos de gestão — seguradora e corretora
- O administrador explícito da conta (`TenantUser.is_admin_da_conta`, registrado no onboarding ou pela administração interna) **ou** um perfil RBAC com `usuarios: editar` pode gerir os vínculos Telegram da sua própria empresa. Essa autorização é específica para vínculos e não altera permissões de apólices, clientes, usuários ou gestão de carteira. Operadores comuns continuam sem poder se autoaprovar. Se não houver administrador apto, a administração interna deve regularizar o perfil; não existe aprovação automática por estar em homologação.
- Em Configurações → Telegram, o novo botão **Aprovar** abre confirmação dentro da própria página (sem `window.confirm`, que pode ser bloqueado em iframe). Clique **Confirmar aprovação** e confira o estado Autorizado e a mensagem. Se houver conflito/erro de perfil, o portal mostra o motivo junto aos controles; atualize a situação. O servidor confirma a decisão antes de o portal mostrar sucesso.
- Se o próprio vínculo estiver Revogado ou Recusado, clique **Vincular novamente**. O servidor preserva o histórico, emite um novo código de 10 minutos, invalida os códigos ainda não usados da mesma conta/empresa/ambiente e associa o novo pedido ao anterior. Abra o link, compartilhe o próprio contato e aguarde uma nova aprovação. Uma conta ativa ou pendente precisa revogar o vínculo anterior antes de emitir outro. Não é possível gerar códigos em nome de terceiros.
- Homologar com contas de corretora e seguradora: administrador explícito com perfil legado, gestor com RBAC de usuários, operador sem edição, conta de outra empresa, canal bloqueado, código usado/expirado/substituído, revogação e re-vínculo no mesmo telefone, e multiempresa. A notificação no bot é enviada pelo polling; a liberação ocorre na decisão persistida.
- Publicar o backend e o portal compartilhado de seguradora/corretora (Lovable). Não exige variáveis adicionais. Se na produção `TELEGRAM_BACKOFFICE_PRODUCTION` estiver desabilitado, permanece indisponível.
