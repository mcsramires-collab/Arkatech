# ARCKATECH

Backend e ecossistema de averbação de seguros de carga para RCTRC, RCDC e RCV.

## Estado do repositório

Este repositório **não é mais um esqueleto**. O backend possui motor de averbação, multitenancy, regras por apólice, ingestão multicanal, conectores fiscais, recuperação de pendências, auditoria, suporte, Test Lab e despacho para seguradora externa.

O foco atual é completar os blocos que ficaram posteriores ao núcleo já entregue: motor real de viagens RC-V, persistência transacional definitiva, homologação SEFAZ/seguradora externa e novos contratos operacionais de pendências.

Veja:

- `backend/docs/product/BACKEND_CURRENT_STATE.md`
- `backend/docs/product/BACKEND_GAP_MATRIX.md`
- `backend/docs/product/PORTAL_CONTRACTS.md`
- `backend/docs/product/RCV_REQUIREMENTS.md`

## Gate de qualidade

O CI valida backend, frontend, Test Lab e smoke/E2E configurados no workflow. Evoluções do motor não devem reduzir o gate atual; novos domínios devem adicionar regressões próprias.

## Rodando localmente

```bash
cp .env.example .env
# configure somente credenciais de desenvolvimento/homologação
docker compose up --build
```

- API: http://localhost:3000/health
- Portal interno: http://localhost:5173

## Estrutura principal

```text
ARCKATECH/
├── backend/              # API, domínio, serviços, workers e Test Lab
├── frontend/             # portal interno/laboratório
├── nginx/
├── .github/workflows/
├── docker-compose.yml
└── docker-compose.prod.yml
```

## Segurança

Segredos reais não devem ser versionados. Integrações externas de produção devem usar configuração de ambiente e contratos server-side.
