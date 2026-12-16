# Matriz canônica de gaps do backend

Data de referência: 2026-12-15.

| Área | Estado | Próxima entrega backend |
|---|---|---|
| Averbação RCTRC/RCDC | FUNCIONAL | preservar regressão e homologar integrações reais |
| RCV cadastro/apólice | FUNCIONAL | manter compatibilidade |
| RCV composição de viagens | NÃO IMPLEMENTADO | domínio + configuração versionada + motor |
| MDF-e como prevalência de viagem | NÃO IMPLEMENTADO | reconciliação e histórico de vínculos |
| Publicação/versionamento de viagem | NÃO IMPLEMENTADO | eventos e versões imutáveis |
| Recusados/Pendentes operacional | PARCIAL | entidade operacional canônica com responsável e ações |
| Migração de seguradora | PARCIAL | conflito/hold sem exposição cruzada |
| Códigos de liberação | BACKEND FUNCIONAL | endurecer contrato; portal deve consumir API real |
| Salvar ficha atômica | BACKEND FUNCIONAL | portal deve consumir `PUT /admin/insured-profile/:tenantId` |
| SEFAZ | INFRA FUNCIONAL | homologação real e adapter de produção |
| Seguradora externa | INFRA FUNCIONAL | primeiro adapter real homologado |
| TMS | API GENÉRICA FUNCIONAL | homologar integrador piloto |
| PostgreSQL | ESPELHO/PARCIAL | migrar para fonte transacional |
| Outbox externa | FUNCIONAL EM JSON | mover para persistência transacional multi-worker |
| WhatsApp | PARCIAL | provedor real e continuidade de ticket |
| Local Agent | FORA DESTE REPO / NÃO IMPLEMENTADO | componente dedicado |
| Extensão | FORA DESTE REPO / NÃO IMPLEMENTADO | componente dedicado |

## Ordem de execução

1. Contratos e baseline.
2. Fundação RC-V.
3. Motor de viagens.
4. MDF-e/versionamento.
5. Fila operacional e conflitos de migração.
6. Persistência transacional.
7. Integrações reais.
8. Homologação E2E e observabilidade.

Nenhuma tela de portal deve passar a ser fonte de verdade para regra de negócio. Estado, ações permitidas, motivos e decisões pertencem ao backend.
