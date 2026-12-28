# RC-V — consolidação P0 (28/12/2026)
Fonte funcional: especificação v2 do Leonardo Miguel, RF-RCV-002/023/031/033/039/048/049/052/054/058/059, e plano E2E do portal seguradora. A regra de C-09 está resolvida: tipo não habilitado implica recusa independente do 59, inclusive na replicação.

## Contrato técnico TM-02
API: POST /api/v1/averbar (Bearer, ramo RCV, xml_content). Opcional `rcv_context`:
```json
{"boarding_datetime":"2027-01-20T10:30:00-03:00","transport_type":"ETC","plates":["ABC1D23"],"drivers":["52998224725"],"rcv_tag":true}
```
O indicador é obrigatório somente na configuração de chegada por tag e para não-MDF-e. No TMS, enviar por documento (`documents[].rcv_context`) ou colunas equivalentes na entrada estruturada. Tipos de transporte ETC, TAC, CTC, Transporte Próprio. Embarque ISO data + hora; sem offset, São Paulo. Listas de placas e motoristas, ou campos tabulares separados por pipe. CSV/Excel/TXT tabular: `data_emissao`, `data_autorizacao_sefaz`, `uf_origem`, `uf_destino`, `municipio_origem`, `municipio_destino`, `boarding_datetime`, `transport_type`, `plates`, `drivers`, `rcv_tag` (1 ou booleano true).
Para XML CT-e/NF-e, contrato **Arckatech**, não tag fiscal: usar campos de observação já permitidos pelo leiaute (obsCont/infCpl) na origem, nomes `ARCKATECH_RCV=1`, `ARCKATECH_EMBARQUE`, `ARCKATECH_TRANSPORTE`, `ARCKATECH_PLACAS`, `ARCKATECH_MOTORISTAS`. Não modificar XML autorizado; quando ausente no documento usar metadados da API/TMS. Bots, SEFAZ, robô e extensão utilizam o pipeline; não inferem informação ausente. Canal e titularidade continuam sendo verificados. Configuração por replicação só envia 59 automaticamente depois do aceite de 54/55; envio explícito via API/portal continua independente.

MDF-e: MOC oficial https://moc.sped.fazenda.pr.gov.br/MDFe/Leiaute.html (ide/dhIniViagem: horário previsto, ide/tpEmit=2 carga própria, ide/tpTransp 1 ETC, 2 TAC, 3 CTC). Sem data nativa válida, recusa RC-V, mesmo sem trava de prazo; não se presume horário de emissão. Dado fiscal nativo prevalece. Encerramento: https://moc.sped.fazenda.pr.gov.br/MDFe/EventosEspecificos.html, evento 110112 com retorno e protocolo correspondentes, sem alterar vínculos e estado operacional. Não há polling de SEFAZ; o conector é fonte do evento.

## TM-03/TM-04 — transporte e competência
Em produção real, aceite individual do 59 exige ACK de seguradora; não retorna número sintético antes do ACK. Ao fechar viagem, snapshot imutável do estado e competência entra na fila; alterações posteriores incrementam versão. Entrega HTTP POST por seguradora, fora do adapter de averbação individual. Configuração manual no Easypanel:
- RCV_TRIP_ADAPTER_URL_<ID_SEGURADORA_NORMALIZADO>
- RCV_TRIP_ADAPTER_TOKEN_<ID_SEGURADORA_NORMALIZADO>

ID normalizado: maiúsculas, caracteres fora de A–Z/0–9 substituídos por _. Chave `Idempotency-Key: rcv-trip:<trip_id>:<version>`, payload schema 1.0; ACK JSON `{"accepted":true,"event_id":"rcv-trip:<id>:<version>","version":1}` (versão correspondente). HTTP 2xx sozinho não é ACK. Uma versão não ultrapassa anterior não confirmada; retry com a mesma chave. Sem configuração fica BLOCKED_CONFIG. Não enviar massa teste/SEFAZ tpAmb=2. O payload inclui competência anterior e atual, situação e documentos/vínculos, sem editar fatura fechada nem presumir taxas. Contrato é canônico interno; cada seguradora necessita homologar adapter/de-para e sua política financeira. Não ativar automaticamente env de produção. C-32 (envio opcional de encerramento) continua backlog, não incrementa a versão só por encerramento fiscal.

Worker existente chama POST /api/v1/internal/rcv-trips/process-deliveries (chave interna). GET /api/v1/internal/rcv-trips/deliveries mostra estados, sem payload. Aceite/replicação recuperáveis e fila de versões persistem no datastore. Escrita de snapshot por rename atômico; serviço síncrono serializa alterações no processo **único** da API. Postgres ainda é espelho: não rodar múltiplas réplicas gravando o arquivo. Migração transacional autoritativa e teste de crash de infraestrutura precisam de etapa de homologação/arquitetura para operação horizontal.

## Roteiro de homologação (não executado contra ambiente publicado)
1. Criar apólices 54, 55 e 59 com parâmetros válidos; verificar público/privado e escopos.
2. Enviar CT-e/NF-e em Método A, B (com/sem embarque, placa/motorista, UF inválida), tipo não aceito e tag ligada/desligada. Confirmar protocolo independente e motivo da recusa.
3. Enviar MDF-e nativo, antes/igual/depois do prazo, em virada de mês; validar referência, competência, múltiplos manifestos, substituições e eventos cancelamento/encerramento.
4. Submeter pelos canais habilitados (API/Postman, TMS, importação, Telegram e WhatsApp configurado, extensão/conector SEFAZ, robô/e-mail quando operacionais); conferir o mesmo resultado. Sem metadados exigidos, recusa explícita em vez de inventar informações.
5. Validar via endpoints/portais de seguradora e segurado, CSV e XLSX; confirmar que 54/55 e 59 são independentes.
6. Usar adapter de homologação da seguradora, simular atraso 429/5xx/ACK inválido/retry/reinício e mensagens duplicadas, confirmação de versão e mudança de competência. Conferir que v2 não ultrapassa v1 e faturas fechadas não sofrem alteração automática.
7. Rodar suite automatizada, P0/P1 e smoke pós-deploy. Só marcar homologação com evidências fiscais e ACK real.

Limites ainda abertos: não fiscal genérico não possui tipo canônico separado no parser atual (NFS-e é futuro, não tratá-la como não fiscal); jornada para digitar metadados em PDF/bots/portais, canais não publicados, de-paras particulares e proteção transacional multi-instância não são comprovados por esta PR. Dados de teste não constituem cobertura.
