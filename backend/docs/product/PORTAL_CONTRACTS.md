# Contratos entre backend e portais

Este documento registra os estados e responsabilidades que os portais devem consumir. Ele não substitui OpenAPI; é o baseline até a geração de contratos tipados compartilhados.

## Averbação

Estados persistidos canônicos em `Averbacao.status`:

- `SUCESSO`: averbação confirmada no fluxo aplicável.
- `ERRO`: decisão final de recusa/erro de negócio.
- `PENDENTE_APROVACAO`: decisão humana necessária.
- `CANCELADO_NAO_AVERBADO`: pendência cancelada antes de virar averbação.
- `CANCELADO`: documento previamente averbado e depois cancelado.

O despacho para seguradora externa possui ciclo próprio de outbox. O portal não deve fabricar SUCESSO enquanto não houver confirmação requerida pelo fluxo externo.

## Recovery

Recovery de variável ausente é diferente de `PENDENTE_APROVACAO`. O portal pode apresentá-los numa experiência operacional única, mas não deve misturar seus identificadores nem ações no contrato.

## Códigos de liberação

Fonte canônica: backend.

Rotas existentes:

- `GET /api/v1/admin/policy-liberation-codes?policy_id=...`
- `POST /api/v1/admin/policy-liberation-codes`
- `PUT /api/v1/admin/policy-liberation-codes/:id`
- `DELETE /api/v1/admin/policy-liberation-codes/:id`

O Portal da Seguradora não deve gerar ou manter esses códigos apenas em localStorage.

## Ficha do segurado

O backend possui operação consolidada:

`PUT /api/v1/admin/insured-profile/:tenantId`

A interface pode manter autosaves locais durante transição, mas o fechamento da edição deve convergir para o contrato atômico.

## RC-V

Até existir o motor RC-V real, relatórios de viagem dos portais são demonstrativos e não podem ser tratados como evidência de composição backend.

Quando implementado, a situação da viagem, versão, prazo de publicação e vínculos documentais deverão vir do backend; o browser não deve inferi-los.

## Compatibilidade

Mudanças incompatíveis nesses contratos exigem:

1. versão ou janela de compatibilidade;
2. regressão backend;
3. PR companion no portal afetado;
4. documentação da migração.
