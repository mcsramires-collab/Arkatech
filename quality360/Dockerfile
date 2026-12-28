FROM mcr.microsoft.com/playwright:v1.58.2-noble
WORKDIR /app
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund --fetch-retries=4
COPY src ./src
COPY public ./public
RUN mkdir /data && chown pwuser:pwuser /data
USER pwuser
ENV QUALITY_DATA_DIR=/data PORT=3000 NODE_ENV=production
EXPOSE 3000
CMD ["node","src/server.mjs"]
