# Dependências travadas pelo package-lock.json. Uma instalação compartilhada pelo build e runtime.
FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
# O runtime também precisa das ferramentas de migração e validação (devDependencies).
RUN npm ci --include=dev --no-audit --no-fund --fetch-retries=3 \
    && npm cache clean --force

FROM dependencies AS builder
COPY . .
RUN npm run build

# Reutiliza a camada de dependências da mesma imagem Alpine/Node; não acessa o npm novamente.
FROM dependencies AS runner
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src ./src
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/migrations ./migrations
COPY --from=builder /app/tsconfig.json ./tsconfig.json
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "dist/server.js"]
