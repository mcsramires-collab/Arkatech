# Aprovar números no Laboratório de Testes

Use o [painel interno](https://arckatech-frontarcka.ck5f84.easypanel.host/) com a API e o frontend interno publicados a partir desta versão. Configure TELEGRAM_ENV=teste e o token do bot de homologação no serviço da API. Mantenha uma única instância lendo as mensagens desse bot.

1. Em conversa privada com [@ArckatechHomologBot](https://t.me/ArckatechHomologBot), envie /start, compartilhe o próprio contato pelo botão e confirme a transportadora de teste com Sim. Para pedir outro vínculo, envie /empresa.
2. No painel, abra **Laboratório de Testes → Aprovar números**. Entre com o e-mail e a senha de um ADM interno ativo da Arckatech. A chave do proxy sozinha não permite consultar a fila.
3. Pesquise por nome, telefone, razão social ou CNPJ. Se o pedido acabou de chegar, clique em **Atualizar**. A fila mostra pedidos pendentes de transportadoras de teste ativas com conta ativada.
4. Confira a identidade por um meio conhecido. O nome exibido vem do Telegram. Clique em **Aprovar** e confirme a empresa e o número. Um vínculo libera envio e consulta nessa empresa. Se o telefone estiver em dois CNPJs, a segunda solicitação permanece pendente.
5. Confira o aviso no Telegram e envie /start para validar o acesso. A confirmação da tela indica que o aviso entrou na fila. Um bloqueio de Telegram impede a aprovação pelo laboratório.
6. Clique em **Sair**. Para revogar um vínculo, use o Portal do Segurado da empresa, em **Usuários → Números autorizados**.

A aprovação altera a base de homologação e registra o identificador do ADM no vínculo. Não é uma simulação descartável do Studio. Para produção, use a jornada do administrador da transportadora.
