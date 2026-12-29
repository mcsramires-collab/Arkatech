# Homologação de múltiplos CNPJs pelo Telegram

## Antes de começar

- Faça merge e publique backend e frontend interno no Easypanel. Preserve os dados do volume.
- No serviço da API, mantenha `TELEGRAM_ENV=teste` e o token de @ArckatechHomologBot já configurado. Use uma única instância no polling.
- Abra [Telegram](https://t.me/ArckatechHomologBot) e [Laboratório de Testes](https://arckatech-frontarcka.ck5f84.easypanel.host/). Entre no painel com ADM interno.

## Roteiro de smoke test

1. Envie /start no privado e compartilhe o próprio contato caso solicitado. Se já autorizado, o bot mostra os vínculos e os botões. Se não houver vínculos, informa como cadastrar.
2. Clique em **Vincular outro CNPJ** (ou envie /empresa), informe o CNPJ de uma transportadora de teste e responda Sim. Abra Laboratório de Testes → Aprovar números → Atualizar. Confira identidade, nome, telefone, empresa e CNPJ. Aprove; o bot deve notificar.
3. Repita com outra empresa cadastrada. Recuse o primeiro pedido da segunda empresa e confira o aviso RECUSADO. A autorização da primeira não deve mudar. Solicite de novo e aprove. Em **Meus CNPJs** (/empresas), confira os dois autorizados.
4. Solicite um CNPJ com 14 caracteres que não esteja cadastrado, incluindo opção alfanumérica. Confirme o pedido de análise. A aba **Análises de CNPJ** deve exibir o pedido. Tentar aprovar antes de existir empresa ativa e conta ativada não libera acesso. Recuse e confira o aviso, ou providencie o cadastro pelo fluxo normal da seguradora/corretora e a ativação, clique em Atualizar e selecione o cadastro correto. A aprovação cria somente o vínculo; não cria empresa nem apólice. Em duplicidade de cadastro, escolha explicitamente o destino.
5. Envie XML com CNPJ e regras compatíveis com apenas uma empresa autorizada: o destino é automático. Envie XML compatível com mais de uma: escolha 1, 2, 1,2 ou Todas. Nada é processado antes da escolha. Confira resultado individual, ambiente, protocolo, número de averbação e horário. Reenvie para verificar duplicidade.
6. Envie XML incompatível com todos os CNPJs autorizados. O bot deve recusar sem expor terceiros e sem gerar averbação. Bloqueie ou revogue um vínculo no portal durante uma escolha; a permissão será reavaliada antes de processar.
7. Clique em **Consultar averbação**. Confira o último documento e consulte por protocolo, número ou data/hora. Verifique que resultados de um CNPJ bloqueado, pendente ou recusado não aparecem.

## Limites deliberados

O bot solicita o próprio contato novamente após 15 minutos de sessão. O menu deixa claro como solicitar novas empresas. O formato do CNPJ aceita letras nos 12 primeiros caracteres e exige dois dígitos finais, preservando CNPJs fictícios de teste. A análise não consulta Receita Federal e não substitui cadastro/ativação. A fila de análise e decisão do laboratório é restrita a homologação. Em produção, CNPJ ausente ou ambíguo deve ser regularizado pela seguradora/corretora ou ADM; autorizações normais de produção continuam pelo Portal do Segurado. Falhas de notificação ficam pendentes e são tentadas novamente após intervalo; o aceite do Telegram não prova que o usuário leu o aviso. A base JSON deve estar em volume persistente.


## Primeiro usuário e aprovação no portal de gestão

- Primeiro cadastro de seguradora, corretora/assessoria ou transportadora: administrador da própria empresa. Para seguradora e corretora, o perfil RBAC é criado/reutilizado com edição de usuários; não se altera um perfil de analista compartilhado. A delegação da seguradora continua limitando ações da corretora.
- Usuários adicionais recebem seu perfil individual e não são automaticamente administradores ao aceitar convite. Caso a empresa já possua usuários, um novo acesso deve ser criado pelo fluxo individual autorizado.
- Empresas de gestão legadas em **teste**: saia do portal e entre novamente com o primeiro usuário histórico. Se ele for identificável, estiver ativo e não houver outro administrador designado, o backend regulariza e persiste o perfil. Não recrie o vínculo pendente. Em caso de datas ambíguas, conta inativa ou outro administrador existente, solicite revisão do cadastro; não há elevação automática em produção para contas legadas.
- Acesse Telegram → acessos e aprovações. O pedido pendente existente deve apresentar **Aprovar** e **Recusar**. Ao aprovar, o bot tem uma notificação enfileirada. A autorização não se estende a outra empresa.
- Contingência de homologação: Laboratório → Aprovar números → Seguradoras e corretoras. ADM interno pode aprovar/recusar o pedido da empresa específica, com auditoria da decisão, sem mudar o perfil do solicitante. A fila não exibe vínculos de produção.
