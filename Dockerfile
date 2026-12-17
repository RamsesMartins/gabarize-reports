# Gabarize Reports — imagem única: API + worker embutido + interface web.
# Build:  docker compose build        Uso: veja docker-compose.yml e README.md
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm ci
RUN npm run build -w @gabarize/web

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    GZ_WEB_DIR=/app/apps/web/dist \
    PORT=3000
# O código TypeScript roda via tsx (devDependency da raiz), por isso não há `npm prune`.
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "apps/api/src/server.ts"]
