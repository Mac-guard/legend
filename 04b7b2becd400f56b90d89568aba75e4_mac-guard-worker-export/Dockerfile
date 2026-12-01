FROM node:20-slim

WORKDIR /app

# Copia package.json e instala dependências
COPY package.json ./
RUN npm install --omit=dev

# Copia o código do Worker
COPY src/ ./src/
COPY .env ./

# Cria diretório de logs
RUN mkdir -p /app/logs

# Variáveis padrão (override via docker-compose ou env)
ENV WORKER_MODE=shadow
ENV NODE_ENV=production
ENV TZ=America/Sao_Paulo

# Healthcheck: verifica se o heartbeat foi atualizado nos últimos 3 min
HEALTHCHECK --interval=60s --timeout=10s --retries=3 --start-period=30s \
  CMD node -e "const fs=require('fs');const f='./logs/heartbeat.json';if(!fs.existsSync(f))process.exit(1);const h=JSON.parse(fs.readFileSync(f));if(Date.now()-h.ts>180000)process.exit(1)" || exit 1

CMD ["node", "src/index.js"]