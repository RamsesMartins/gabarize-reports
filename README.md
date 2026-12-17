# Gabarize Reports

Plataforma web de relatórios formatados (estilo JasperReports/iReport): TI cadastra datasets e desenha relatórios por bandas; demais setores executam informando parâmetros. Sem LLM.

- Plano e marcos: [docs/PLANO_MVP.md](docs/PLANO_MVP.md)
- `packages/engine`: motor (schema do template, expressões, grupos/variáveis, paginação, PDF/XLSX/HTML)
- `packages/datasources`: conectores Postgres/MySQL/MSSQL/Oracle (binds, somente leitura, streaming, timeout, limites, introspecção, concorrência por conexão)

- `apps/api`: API REST (auth, usuários, conexões, datasets, relatórios versionados, permissões, execução)

```bash
npm install
npm test          # testes
npm run typecheck
npm run demo      # gera packages/engine/out/vendas.{pdf,xlsx,html}
```
