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
No menu de transportador autorizado, abra **Abrir ficha e consulta**. Preencha chave fiscal, valor, data e hora reais da emissão. Revise tipo, emitente, número/série, valor e empresas/apólices compatíveis; selecione destinos e confirme. Retorno na ficha e no chat como melhor esforço. O botão guiado por mensagens continua disponível.
A consulta usa empresa, data/hora ou identificadores; acima de cinco resultados, refine. O servidor valida assinatura Telegram e validade de initData, vínculo e regras vivas, e emite uma ficha temporária de cinco minutos de uso único. Nenhum dado do navegador substitui a autorização. Ficha manual não emite documento fiscal nem comprova autorização SEFAZ. Cadastros de gestão corporativa permanecem com ficha guiada nesta versão.
Documentação oficial: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app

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
