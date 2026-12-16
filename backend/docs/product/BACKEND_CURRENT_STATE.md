# Estado atual do backend ARCKATECH

Data de referência: 2026-12-15.
Base auditada: branch `main` após o merge da PR #69.

## O que já é funcional no backend

- Multitenancy para segurados, seguradoras, corretoras e assessorias.
- CNPJ numérico e alfanumérico.
- Apólices RCTRC, RCDC e RCV como cadastro.
- Vigência histórica por data de emissão do documento.
- Suspensão e reativação de apólice.
- Regras de titularidade e bypass por apólice.
- LMI, reservas de coberturas adicionais e sublimites por mercadoria/tomador.
- Códigos de liberação de limite (Averbação Esporádica) persistidos no backend.
- Estados de averbação: SUCESSO, ERRO, PENDENTE_APROVACAO, CANCELADO_NAO_AVERBADO e CANCELADO.
- Fluxo de recovery para variáveis ausentes.
- Cancelamento pós-averbação mediante evento SEFAZ.
- Ingestão canônica de documentos por múltiplas origens.
- CT-e, NF-e, MDF-e e NFS-e no contrato canônico.
- Conectores, estado de sincronização fiscal, NSU/cStat e simuladores SEFAZ.
- Importação XML/CSV/XLS/XLSX/PDF/TXT.
- API TMS genérica.
- Notificações operacionais e suporte.
- Auditoria append-only para fluxos administrativos críticos.
- Movimentação real da seguradora.
- Onboarding/migração e histórico de parcerias.
- Outbox/worker de despacho para seguradora externa com idempotência e ACK.
- Test Lab com suítes P0/P1 e isolamento efêmero.

## Limites conhecidos

### RC-V

O ramo RCV existe como apólice/configuração, mas o backend ainda não possui o motor de composição de viagens definido em novembro de 2026. Ainda faltam: agrupamento temporal, viagem, vínculo documento↔viagem, publicação, atualização pós-fechamento, prevalência MDF-e, versionamento e leitura canônica de viagens.

### Persistência

O `DBStore` em memória/JSON ainda é a fonte operacional principal. PostgreSQL é espelho opcional em vários fluxos e não é ainda a fonte transacional definitiva.

### Integrações externas

A infraestrutura de SEFAZ e de seguradora externa existe, porém homologação real depende de ambientes/credenciais externos. Local Agent e extensão de navegador pertencem a componentes separados e não estão implementados neste repositório.

### Portais

O backend já expõe contratos que nem sempre são consumidos pelos portais. Exemplo atual: códigos de liberação e salvamento atômico de ficha existem no backend, mas ainda precisam ser adotados integralmente pelo Portal da Seguradora.

## Gate atual de regressão

Antes de qualquer evolução de produto:

- suíte Jest completa deve passar;
- `npm run build` e `npm run typecheck` devem passar;
- Test Lab P0 não pode ganhar falhas ou gaps;
- gaps P1 novos só podem ser introduzidos quando explicitamente catalogados e justificados.

Novos módulos, principalmente RC-V, devem possuir suíte própria em vez de alterar silenciosamente as garantias das suítes atuais.
