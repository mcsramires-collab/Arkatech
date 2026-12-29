# Dependências travadas pelo package-lock.json. Uma instalação compartilhada pelo build e runtime.
FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
# O runtime também precisa das ferramentas de migração e validação (devDependencies).
# Reduz conexões simultâneas e reaproveita os pacotes baixados entre tentativas.
# ECONNRESET durante a transferência pode exigir repetir o ci inteiro.
RUN set -eu; \
    for attempt in 1 2 3; do \
      if npm ci --include=dev --no-audit --no-fund --prefer-offline \
          --maxsockets=5 --fetch-retries=3 --fetch-retry-mintimeout=10000 --fetch-retry-maxtimeout=30000; then \
        npm cache clean --force; \
        exit 0; \
      fi; \
      if [ "$attempt" -eq 3 ]; then exit 1; fi; \
      echo "[npm] Instalação falhou; nova tentativa em $((attempt * 10))s (tentativa $((attempt + 1))/3)."; \
      sleep "$((attempt * 10))"; \
    done

FROM dependencies AS builder
COPY . .
RUN npm run build

# Reutiliza a camada de dependências da mesma imagem Alpine/Node; não acessa o npm novamente.
FROM dependencies AS runner
# OCR local de PDFs digitalizados. Ativação explícita por TELEGRAM_OCR_ENABLED.
RUN set -eu; for attempt in 1 2 3; do \
      if apk add --no-cache poppler-utils tesseract-ocr tesseract-ocr-data-por tesseract-ocr-data-eng; then exit 0; fi; \
      if [ "$attempt" -eq 3 ]; then exit 1; fi; sleep "$((attempt * 5))"; \
    done
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src ./src
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/migrations ./migrations
COPY --from=builder /app/tsconfig.json ./tsconfig.json
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "dist/server.js"]

