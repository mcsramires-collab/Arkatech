# Acesso interno da Arckatech

## Publicação manual no Easypanel

1. Integre a alteração à branch do deploy. No serviço da API (apiarcka), preserve as variáveis já cadastradas, incluindo JWT_SECRET, INTERNAL_API_KEY e as do Telegram. A chave interna deve coincidir com a do proxy do frontend.
2. Confira se DATA_DIR aponta para o diretório do volume persistente que contém data_store.json. Sem isso, os usuários podem desaparecer no próximo deploy. Se o arquivo atual estiver no contêiner sem volume, faça backup e migre o arquivo antes de recriar o serviço. Não aponte para uma pasta vazia se já houver dados.
3. Configure as variáveis abaixo no backend. Substitua os exemplos antes de salvar. Não copie credenciais para o frontend, o GitHub ou o chat.

| Variável | Configuração |
| --- | --- |
| ARCKATECH_ADMIN_EMAIL | E-mail pessoal de trabalho que recebe a recuperação |
| ARCKATECH_ADMIN_PASSWORD | Senha exclusiva do primeiro ADM, com pelo menos 12 caracteres e até 72 bytes |
| INTERNAL_PANEL_URL | https://arckatech-frontarcka.ck5f84.easypanel.host |
| RESEND_API_KEY | Segredo do Resend para recuperação de senha |
| RESEND_FROM_EMAIL | Remetente autorizado no Resend. Padrão convites@arckatech.com.br |

4. Salve e publique o backend. Procure [ADM] nos logs. Na primeira configuração, o sistema aproveita o cadastro inicial fictício ou cria o ADM. Se já houver um ADM com senha válida, o sistema preserva a senha. Alterar as variáveis não redefine senhas.
5. Publique o frontend interno. No [painel](https://arckatech-frontarcka.ck5f84.easypanel.host/), abra **Visão Empresa (ADM)** e entre. Em **Laboratório de Testes → Aprovar números**, a fila deve abrir sem novo login. Use **Sair** ao terminar. Atualizar a página encerra a sessão local.
6. Confirme o acesso e o armazenamento persistente. Remova ARCKATECH_ADMIN_PASSWORD e ARCKATECH_ADMIN_EMAIL do backend, salve e publique novamente. Confirme se o login permanece funcional. Preserve as variáveis de recuperação.

## Operação

- Em **Visão Empresa (ADM) → Usuários Internos ARCKATECH**, informe nome, e-mail e papel. Clique em **Criar Usuário**. A senha aparece uma vez. Entregue-a ao titular por meio seguro. Ela expira em 24 horas. No primeiro acesso, informe a senha temporária e defina outra. Somente ADM pode aprovar números.
- Use **Alterar senha** na lateral para trocar a senha atual. Para recuperar, use **Esqueci minha senha** no login. O último link é de uso único, expira em 15 minutos e funciona apenas no painel configurado. Uma nova senha invalida as sessões anteriores.
- O primeiro acesso por variáveis funciona sem Resend. Teste a entrega do e-mail antes de depender da recuperação. Se já existir um ADM com senha configurada, use a recuperação no e-mail dessa conta.

## Se o login falhar após o deploy

Filtre os logs por **[ADM]**. A configuração informa separadamente se o e-mail ou a senha estão ausentes ou não atendem aos limites, sem registrar os valores. Use um endereço de e-mail completo e uma senha de 12 caracteres úteis ou mais (até 72 bytes). Salve antes do Deploy.

Se já houver um ADM ativo configurado e você quiser redefinir o acesso sem depender de e-mail, configure no **backend**:

```env
ARCKATECH_ADMIN_EMAIL=SEU_EMAIL_COMPLETO
ARCKATECH_ADMIN_PASSWORD=SUA_NOVA_SENHA
ARCKATECH_ADMIN_RECOVERY_ID=recuperacao-01
```

Escolha um novo identificador a cada operação (8 a 80 letras, números, hífen ou sublinhado). Ele não é uma senha. A operação agrega ou atualiza o ADM do e-mail indicado, aproveitando o cadastro inicial fictício quando aplicável. Recusa e-mails de agentes, contas inativas e duplicadas. O identificador é registrado na conta para impedir a repetição da mesma redefinição em novos deploys. As sessões anteriores da conta redefinida e links antigos são invalidados. Confira a persistência do volume, valide o login e remova as três variáveis, salve e publique novamente.

Se a recuperação por e-mail não chegar, filtre por [ADM] e [portalIdentityEmail]. Sem conta ativa com senha válida, não haverá envio. Se o provedor recusar o envio, confira o código HTTP no log, a chave e o remetente verificado no Resend. A resposta pública é neutra para não revelar quem tem conta. Após a aceitação do provedor, a entrega real ainda depende do serviço de e-mail e da caixa de destino; verifique spam e o painel do Resend. Em caso de falha, aguarde um minuto antes de repetir.
