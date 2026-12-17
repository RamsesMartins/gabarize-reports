# Gabarize Reports — imagem única (API + interface + worker embutido).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/datasources/package.json packages/datasources/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts && npm rebuild esbuild
COPY . .
RUN npm run build -w @gabarize/web

FROM node:24-slim
ENV NODE_ENV=production PORT=3000 GZ_WEB_DIR=/app/apps/web/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/datasources/package.json packages/datasources/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# tsx é dependência de runtime da API (os pacotes do workspace são TypeScript); o resto de dev fica de fora
RUN npm ci --ignore-scripts --omit=dev && npm rebuild esbuild && npm cache clean --force
COPY packages packages
COPY apps/api apps/api
COPY --from=build /app/apps/web/dist apps/web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/apps/api
CMD ["../../node_modules/.bin/tsx", "src/server.ts"]
