# Telegram — lote, manual e carteira (homologação)

## Antes de testar
- Configure o bot e os cadastros no mesmo ambiente de teste. Não altere o bot para produção para localizar um CNPJ.
- O administrador do transportador aprova em **Usuários e Telegram → Números autorizados**.
- Seguradora/corretora usa **Configurações → Telegram — acessos e aprovações**; exige permissão de edição de usuários.
- Vínculos por CNPJ adicional ativo são aceitos. Empresas duplicadas elegíveis são apresentadas para seleção explícita; a aprovação continua obrigatória.

## Envio
1. No menu do transportador, selecione Enviar lote; anexe XML, PDF textual, TXT, CSV ou ZIP. Para uma pasta local, compacte-a em ZIP ou selecione vários arquivos e envie-os separadamente antes de confirmar.
2. Confira todos os documentos e destinos exibidos, inclusive itens inválidos. Confirme destinos únicos, uma empresa ou todas as empresas compatíveis. As autorizações são conferidas novamente antes de executar.
3. Limites: 5 MiB por arquivo/ZIP; até 25 documentos, 10 MiB de conteúdo fiscal por lote, 15 MiB descompactados por ZIP. O rascunho é temporário. Não são aceitos ZIPs aninhados, criptografados ou com caminhos inseguros.
4. Consulte os retornos por documento e ramo. O XML individual mantém a jornada anterior.
5. Averbação manual: escolha o menu, informe chave de acesso, valor e data/hora de emissão; revise a ficha e confirme. Não há emissão fiscal, verificação independente de autorização SEFAZ nem fabricação de protocolo. O motor de averbação permanece responsável pelas regras e flags.
6. PDF DANFE/DACTE/DAMDFE somente com dados textuais inequívocos; PDF escaneado, falta de campos ou ambiguidade precisa de XML ou entrada manual. RCV exige os dados específicos da operação, inclusive hora de emissão quando exigida; entrada reduzida não substitui o documento completo.

## Carteira
Em /gestao, selecione um segurado, abra consultas e use Recentes. A consulta retorna dados por documento/ramo e a visão dos últimos 30 dias. O portal apresenta os totais do último relatório exportado com os filtros escolhidos. IS = soma do valor considerado das averbações com sucesso, por registro/ramo. Contagens são por documento fiscal distinto e segurado em cada situação atual; o mesmo documento pode estar em mais de uma situação quando os ramos divergem. Não confundir IS somada com prêmio.

## Homologação
- CNPJ inexistente, não elegível, filial adicional e duplicidade.
- Usuário sem aprovação, revogação entre prévia e confirmação; não acessar outra empresa/ambiente.
- Lote com dois XMLs distintos; rejeitar arquivo inválido, ZIP corrompido e limite excedido; validar duplicidades pelo motor de averbação.
- DANFE/DACTE textual inequívoco, PDF sem valor ou escaneado, TXT compatível e manual.
- Consultar Recentes e conferir IS, sucesso, cancelados, recusados e pendentes com portal/CSV.
- Quality360: repetir seguradora → cadastro visual → convite → Cargo Portal; se falhar, abrir evidência da etapa precisa de identificação do segurado.
- Formulário nativo WebApp (Telegram Mini App) é evolução: esta entrega oferece ficha guiada por mensagens e botões. A futura Mini App exige autenticação validada no servidor, escopo do vínculo e revalidação de autorização antes do envio.
