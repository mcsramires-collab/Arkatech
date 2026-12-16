# Baseline de requisitos do motor RC-V

Status: requisitos aprovados/levantados no produto; motor ainda não implementado no backend.

## Princípios

1. O aceite individual da averbação é separado da composição de viagens.
2. O ramo 59 não deve alterar silenciosamente a decisão de 54/55.
3. Documentos não-MDF-e são agrupados por um único método configurado pela apólice.
4. A janela é calculada por amplitude `max(horários) - min(horários)`, nunca por encadeamento entre pares.
5. Origem e destino por UF fazem parte da elegibilidade de composição.
6. A apólice pode exigir placa e/ou motorista no método de embarque.
7. A publicação inicial fecha a janela operacional, mas viagem fechada continua versionável.
8. MDF-e é soberano apenas para chaves expressamente referenciadas.
9. Reconciliação MDF-e nunca apaga o vínculo histórico anterior.
10. Toda decisão deve registrar versão da configuração utilizada.

## Métodos

### Automático

Referência principal configurável entre:

- emissão;
- autorização SEFAZ, com fallback documentado quando não existir horário de autorização.

Pode existir uma segunda janela de averbação.

### Embarque

Usa data/hora de embarque. Campos configurados como obrigatórios (por exemplo placa/motorista) devem ser validados no servidor.

## Entidades previstas

- `RCVPolicyConfig`
- `RCVConfigVersion`
- `RCVTrip`
- `RCVTripDocumentLink`
- `RCVTripEvent`

## Situação da viagem

- `ABERTA`
- `FECHADA`

Fechada não significa imutável. Atualizações posteriores geram nova versão/eventos e devem ser explicitamente identificáveis como atualização pós-fechamento.

## MDF-e

O motor deverá suportar:

- manifesto criando viagem;
- substituição parcial;
- substituição total;
- consolidação de documentos provenientes de viagens anteriores;
- histórico da viagem original e da atual;
- prevenção de dupla contagem/faturamento pelo mesmo vínculo vigente.

## Testes mínimos do módulo

- limite exato da janela;
- janela -1 ms e +1 ms;
- ordem diferente de chegada;
- documento tardio;
- mudança de configuração;
- concorrência/idempotência;
- MDF-e parcial e total;
- ausência de campos obrigatórios;
- timezone America/Sao_Paulo;
- crash/retry sem duplicar vínculo.

A implementação deve receber uma suíte RC-V própria, separada do P0/P1 legado.
