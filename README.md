# Gabarize Reports

Plataforma web de relatórios formatados (estilo JasperReports/iReport): TI cadastra datasets e desenha relatórios por bandas; demais setores executam informando parâmetros. Sem LLM.

- Plano e marcos: [docs/PLANO_MVP.md](docs/PLANO_MVP.md)
- `packages/engine`: motor (schema do template, expressões, grupos/variáveis, paginação, PDF/XLSX/HTML)
- `packages/datasources`: conectores Postgres/MySQL/MSSQL/Oracle (binds, somente leitura, streaming, timeout, limites, introspecção, concorrência por conexão)

- `apps/api`: API REST (auth, usuários, conexões, datasets, relatórios versionados, permissões, execução)
- `apps/web`: interface (designer visual de relatórios, cadastro de conexões/datasets, pré-visualização)

```bash
npm install
npm test          # testes
npm run typecheck
npm run demo      # gera packages/engine/out/vendas.{pdf,xlsx,html}
```

## Desenvolvimento local

```bash
docker compose -f deploy/docker-compose.dev.yml up -d --wait     # Postgres de metadados (porta 55433)
export DATABASE_URL=postgres://gz:gz_pass@127.0.0.1:55433/gz
export GZ_SECRET_KEY=$(openssl rand -base64 32) GZ_JWT_SECRET=$(openssl rand -hex 32)
export GZ_ADMIN_EMAIL=admin@example.com GZ_ADMIN_PASSWORD='troque-esta-senha'   # cria o primeiro admin
npm run start -w apps/api         # API em :3000 (com worker embutido)
npm run dev -w apps/web           # interface em http://127.0.0.1:5173 (proxy /api -> :3000)
```
