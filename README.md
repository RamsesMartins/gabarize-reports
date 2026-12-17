# Gabarize Reports

Plataforma web de relatórios formatados (estilo JasperReports/iReport): TI cadastra datasets e desenha relatórios por bandas; demais setores executam informando parâmetros. Sem LLM.

- Plano e marcos: [docs/PLANO_MVP.md](docs/PLANO_MVP.md)
- Instalação em produção: [docs/INSTALACAO.md](docs/INSTALACAO.md) · Segurança: [docs/SEGURANCA.md](docs/SEGURANCA.md)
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
npm install
npm run dev        # sobe Postgres (Docker), API (:3000) e interface -> http://127.0.0.1:5173
npm run dev:down   # derruba o Postgres de desenvolvimento
```

Na primeira execução o `npm run dev` cria `apps/api/.env` com segredos aleatórios e mostra o login do admin
(`admin@example.com` + senha gerada; fica no próprio `.env`). Ctrl+C encerra a API e a interface; o Postgres continua de pé.
Requer Docker aberto (ou um Postgres já respondendo na porta 55433).
