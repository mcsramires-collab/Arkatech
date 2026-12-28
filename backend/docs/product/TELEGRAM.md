# Averbação por Telegram na Arckatech

Desenho funcional e plano de homologação • 26/12/2026 • Produto, operação e engenharia

O transportador envia o XML no privado. Quando há um único destino compatível, o bot processa automaticamente. Quando há mais de um, o remetente decide. O bot também consulta registros feitos por outros canais. Atendimento e suporte ficam fora desta etapa.

## Cadastro e autorização

```text
Seguradora ou corretora solicita cadastro e informa e-mail
                        ↓
Transportador recebe convite e ativa a conta no portal
                        ↓
ADM abre Usuários → Números autorizados
   ├─ Inclui nome e telefone → pré-autorizado nessa empresa
   └─ Mantém pessoa sem número → sem permissão pelo bot

Conversa privada → Compartilhar meu número
                        ↓
O contato pertence ao remetente do Telegram?
   ├─ Não → pedir o próprio contato, sem mostrar dados
   └─ Sim → procurar vínculos por telefone e identidade
           ├─ Pré-autorizado → liberar empresa
           └─ Novo vínculo → pedir CNPJ → mostrar razão social
                 ├─ Não → corrigir CNPJ
                 └─ Sim → pedido pendente no portal
                           ├─ Recusar → comunicar decisão
                           └─ Aprovar → avisar e liberar
```

A ativação por convite continua no fluxo atual. O bot não cria empresas nem dá acesso ao portal. A pessoa pode solicitar outra empresa sem perder os vínculos anteriores. Filiais com conta própria usam o respectivo CNPJ. Em homologação, CNPJ sem cadastro único disponível permite solicitar análise. O ADM interno decide no laboratório após regularizar o cadastro; se houver duplicidade, escolhe explicitamente a transportadora correta. Em produção, a regularização permanece com seguradora/corretora ou ADM. A identificação informada pelo Telegram não comprova vínculo empregatício. O ADM deve conferir a pessoa antes de aprovar e revogar o número quando ela sair ou trocar de linha.

## Menu e fila de análises

Os botões Enviar XML, Consultar averbação, Meus CNPJs e Vincular outro CNPJ correspondem a /enviar, /consultar, /empresas e /empresa. Cada vínculo é independente. A análise de CNPJ é persistida em separado, com aviso de aprovação ou recusa. A análise aprovada exige transportadora ativa, conta ativada e canal permitido no mesmo ambiente. Consulte o [roteiro de homologação](LAB_APROVAR_NUMEROS.md).

## Envio e resposta

```text
XML → vínculos ativos → canal permitido → regras do documento
                                         ↓
                   ┌─────────────────────┼──────────────────┐
              Sem destino            Um destino         Vários destinos
              Orientar sem           Automático         Uma, várias
              expor terceiros            │               ou todas
                                         └─────────┬────────┘
                                                   ↓
                              Revalidar acesso e destinos escolhidos
                                                   ↓
                              Motor de averbação por empresa e ramo
                                                   ↓
                              Resumo com resultados individuais
```

O roteamento considera CNPJ, papel no documento, tipo fiscal, vigência, apólice e exceções configuradas. O motor decide limites, pendências, recusa e duplicidade. Uma candidata pode ser recusada ao processar. A opção Todas abrange só a lista apresentada. Se a autorização mudar antes da escolha, o bot deve interromper o envio para o destino afetado.

Exemplo ilustrativo de resposta

> CT-e 451 • enviado por Ana  
> Matriz • RCTRC • SUCESSO • protocolo P123 • averbação A456 • 26/12/2026 14:35  
> Filial • RCDC • PENDENTE_ENVIO • protocolo P124 • aguarda seguradora

Pendente, duplicado e homologação não comprovam cobertura. O protocolo interno permite localizar o registro. Em produção, aguarde o aceite da seguradora e confira o status atualizado. Uma consulta pelo bot informa o registro encontrado e não constitui parecer de cobertura.

## Consulta

1. Escolha Consultar. Veja a última averbação com sucesso entre as empresas autorizadas.
2. Para continuar, selecione uma empresa ou todas. Se só existir uma, use essa empresa.
3. Informe protocolo interno, número de averbação ou data no formato DD/MM/AAAA com horário opcional HH:mm de São Paulo.
4. Até cinco resultados, confira empresa, status, protocolo, número e horário. Acima disso, informe a quantidade e peça um filtro mais específico. Para outro documento, recomece a consulta.

## Controle dos canais

A proposta permite todos os canais por padrão. Seguradora e corretora vinculadas podem restringir o envio no cadastro do transportador. Cada entidade controla sua própria restrição. Um bloqueio prevalece sobre a liberação de outra entidade. A restrição deve valer no servidor, mesmo quando a interface não estiver aberta. O bloqueio do Telegram também suspende a consulta pelo bot como medida de privacidade. A configuração não ativa integrações externas.

O primeiro adaptador recebe mensagens do Telegram. Para WhatsApp, substituir a recepção, prova de identidade, download e resposta. Manter autorização por empresa, seleção, processamento e consulta. Não transferir automaticamente a identidade de uma plataforma para outra.

## Roteiro de aceite antes da publicação

| Ensaio | Resultado que deve ser observado |
|---|---|
| Conta inativa, grupo ou contato alheio | Nenhum documento processado ou dado de empresa revelado |
| Telefone incluído pelo ADM | Compartilhar o próprio contato libera a empresa sem novo pedido |
| Número novo | CNPJ, confirmação, pedido único, decisão e aviso |
| Duas empresas | Selecionar uma, várias e todas em rodadas com documentos distintos |
| Revogar entre prévia e escolha | Empresa revogada não recebe documento |
| Seguradora bloqueia e corretora libera | Bloqueio continua até a seguradora retirá-lo |
| Reentrega da mesma mensagem | Sem segunda averbação |
| Resultado misto | Mostrar cada ramo e separar sucesso de pendência ou erro |
| Consulta de outro canal e seis ocorrências | Mostrar última com sucesso e pedir refinamento sem listar as seis |
| Empresas com usuários diferentes | Nenhuma leitura cruzada ou aprovação por usuário comum |
| Conta de teste e documento de homologação | Identificar simulação e não declarar carga segurada |

Para homologar, use contas e XMLs sintéticos. Registre data, empresa de teste, cenário, retorno, protocolo e resultado esperado. Exclua tokens, arquivos fiscais e telefones completos das evidências compartilhadas. O quadro descreve critérios de aceite, não resultados já obtidos.

## Operação do piloto

Publicar primeiro o backend em homologação com um único processo da API e DATA_DIR persistente. Criar um bot exclusivo no BotFather, sem webhook ativo. Configurar TELEGRAM_BOT_TOKEN no gerenciador de segredos e PUBLIC_API_URL com a origem HTTPS da API. TELEGRAM_ENV assume teste. Apenas o valor producao seleciona contas de produção. Usar bots e bases separados por ambiente. Reiniciar o serviço e enviar /start no privado. Sem token o consumidor permanece desligado.

O piloto usa getUpdates, XML de até 5 MiB e sessão em memória por 15 minutos. Ao expirar, compartilhar novamente o contato. /empresa inicia novo vínculo. /consultar abre busca. /cancelar descarta a escolha. O administrador de conta usa Usuários. Seguradora e corretora líder com apólice ativa usam Canais de envio no cadastro. O bloqueio é global para a empresa no processamento de XML pelo serviço de ingestão. Revisar fluxos legados diretos antes de ampliar o controle para todos os meios.

Antes de produção, validar permissões finas dos operadores, reentrega de respostas após indisponibilidade, retenção de dados, múltiplas instâncias, migrações agendadas e atualização após confirmação externa. O piloto responde com o estado da rodada. A consulta permite acompanhar o processamento posterior. O WhatsApp existente não passa automaticamente pelo novo fluxo.

## Experiência guiada (28/12/2026)

Os controles ficam junto da mensagem, sem aplicativo externo. Em `@ArckatechHomologBot` (https://t.me/ArckatechHomologBot), envie /start e compartilhe o próprio contato pelo teclado de contato do Telegram.

| Tela | Como utilizar |
|---|---|
| Menu | Toque em Enviar XML, Consultar averbação, Meus CNPJs ou Vincular outro CNPJ. |
| Solicitar vínculo | Digite o CNPJ uma vez; confira razão social, CNPJ formatado e ambiente. Confirme ou corrija pelo botão. O pedido ainda depende de aceite. |
| Meus CNPJs | Veja fichas com situação de autorização, pendência, recusa ou bloqueio. |
| Envio | Anexe XML de até 5 MiB. Um destino fiscal válido é automático; com vários, marque cada empresa ou Todas as empresas, e confirme explicitamente o envio. |
| Retorno | Cada tentativa mostra situação, empresa, CNPJ, ambiente, documento, apólice/ramo quando disponíveis, protocolo, número de averbação, data/hora de São Paulo e código. Homologação recebe aviso de simulação. Duplicidade não gera nova averbação. |
| Consulta | Veja a última averbação bem-sucedida. Escolha uma empresa ou todas e selecione o filtro. |
| Data e hora | Navegue entre meses, toque em um dia (ou Hoje/Ontem), consulte o dia inteiro ou escolha a hora. Se houver mais de cinco ocorrências na hora, escolha o minuto. Se persistir volume alto, refine pelo número de documento, averbação ou protocolo. |
| Documento / averbação / protocolo | Selecione o filtro e digite apenas o identificador; não é necessário memorizar comandos. Últimos documentos oferece até cinco registros clicáveis. |
| Outra consulta / cancelar | Retorne aos filtros ou ao menu. Comandos e respostas anteriores continuam disponíveis como alternativa. |

A navegação usa botões inline e HTML escapado. Cores nativas (verde para confirmar, vermelho para cancelar, azul para ações principais) são exibidas conforme a versão do aplicativo Telegram. O calendário e a busca são nativos ao chat; não há formulário web ou Mini App. O número de documento/protocolo ainda precisa ser informado se o item não estiver entre os recentes. O botão de anexo do Telegram continua sendo o caminho para enviar XML.

### Smoke de homologação após o deploy

1. /start: conferir menu e compartilhamento do contato.
2. Vincular outro CNPJ: conferir ficha; tocar Não e corrigir; tocar Sim com CNPJ válido. Aprovar no laboratório e conferir aviso e situação.
3. Em Meus CNPJs, verificar autorizado/bloqueado. Repetir para segunda empresa.
4. Enviar XML sintético com um único destino. Conferir ficha, protocolo, documento e aviso de simulação. Reenviar e conferir duplicidade.
5. Enviar XML compatível com dois cadastros. Marcar uma empresa: confirmar que nada foi processado antes de Confirmar envio. Repetir marcando todas. Bloquear uma antes da confirmação e conferir que não recebe averbação.
6. Consultar averbação, escolher empresa e pesquisar pelos três identificadores e pelo calendário. Conferir Hoje/Ontem, outra data, hora e minuto quando houver mais de cinco resultados.
7. Em Últimos documentos, tocar no item para ver ficha. Voltar e tocar no botão antigo: deve informar menu expirado. Revogar vínculo entre lista e ficha: não deve devolver dados revogados.
8. Confirmar que pendência e recusa jamais aparecem como sucesso e que teste jamais confirma cobertura real. Guardar evidências sem tokens ou dados fiscais pessoais.

Não há nova variável de ambiente nem alteração de schema. Os botões são descartáveis, ligados ao chat e sessão de 15 minutos; após reinício/sessão vencida, /start e contato recuperam o menu. Consulta e envio consultam novamente a autorização e não aceitam IDs de outra empresa pelo callback. Nenhuma mensagem de notificação em segundo plano altera o teclado em andamento.
