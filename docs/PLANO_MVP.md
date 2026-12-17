# Gabarize Reports — Plano de implementação do MVP

## 1. Escopo do MVP

**Dentro:** conexões (MySQL, Postgres, MSSQL, Oracle) · datasets SQL parametrizados · designer visual por bandas · parâmetros (texto, número, data, booleano, lista) · execução com formulário de parâmetros · preview HTML paginado · exportação PDF e XLSX · login, perfis e permissões por relatório · execução assíncrona com histórico · instalação por empresa via Docker Compose.

**Fora (pós-MVP):** subrelatórios, crosstab, gráficos, código de barras, agendamento/e-mail, query builder visual, Docx, importação de JRXML (descartada), multi-tenant (descartado: 1 instalação por empresa).

## 2. Decisões de arquitetura

| # | Decisão | Motivo |
|---|---|---|
| D1 | Template em **JSON próprio** versionado (`schemaVersion`), validado com Zod | Sem herdar limites do JRXML; fácil de versionar e diffar |
| D2 | **Motor próprio** em 2 estágios: (1) dados → instâncias de banda; (2) paginação → documento paginado | Preview e PDF saem do mesmo modelo = mesma paginação. XLSX consome o estágio 1 |
| D3 | PDF direto do modelo paginado (`pdfkit`), **sem Chromium** | Centenas de usuários simultâneos: leve e determinístico |
| D4 | Expressões em **mini-linguagem sandboxed** (AST via `jsep`, whitelist de funções, sem `eval`) | Segurança: o designer é TI, mas o template roda no servidor |
| D5 | Parâmetros sempre como **bind variables** (`$P{nome}` traduzido por dialeto) | Elimina SQL injection vindo do consumidor |
| D6 | Fila no Postgres (`pg-boss`), sem Redis | Menos dependências na instalação on-premise |
| D7 | Node + TypeScript (monorepo npm workspaces) | Mesmo código no servidor e no designer (validação, tipos) |
| D8 | Unidade de layout: **pontos (pt)**, A4 = 595,28 × 841,89 | Mesma unidade do PDF; sem conversões |

## 3. Estrutura do monorepo

```
packages/engine        # schema, expressões, fill, paginação, renderers (HTML/PDF/XLSX)
packages/datasources   # dialetos, tradução de binds, pools, introspecção, streaming   (M2)
apps/api               # Fastify, auth, CRUD, execução, metadados                      (M3/M4)
apps/worker            # consumidor da fila que roda o engine                          (M4)
apps/web               # React: designer, catálogo, viewer                             (M5/M6)
deploy/                # docker-compose, Dockerfiles                                   (M0/M7)
```

## 4. Marcos

| Marco | Entrega | Critério de aceite |
|---|---|---|
| **M0 Fundação** | Monorepo, TS estrito, lint, CI, docker-compose (Postgres) | `npm test` e `npm run typecheck` verdes no CI |
| **M1 Engine** ✅ concluído | Schema, expressões, grupos, variáveis, stretch, paginação, HTML/PDF/XLSX, testes | Template de exemplo gera PDF/XLSX/HTML com várias páginas, subtotais e `PAGE_COUNT` corretos |
| **M2 Datasources** ✅ concluído | Conectores pg/mysql/mssql/oracle, tradução `$P{}`, read-only, timeout, limite de linhas, pool por conexão, introspecção, `AsyncIterable` de linhas | Mesma query parametrizada roda nos 4 bancos (testcontainers) |
| **M3 API e metadados** ✅ concluído | Migrações, usuários/perfis, CRUD de conexões/datasets/relatórios, credenciais criptografadas (AES-GCM), versionamento de template | CRUD coberto por testes; senha de conexão nunca volta pela API |
| **M4 Execução** | `pg-boss`, workers, limite de concorrência por conexão, histórico, download, auditoria | 200 execuções simultâneas sem estourar o pool do banco do cliente |
| **M5 Designer** | Canvas com bandas, réguas/grid/snap, paleta, propriedades, árvore de campos/parâmetros, editor de expressões, desfazer/refazer, preview com dados reais | TI monta o relatório de exemplo do zero sem editar JSON |
| **M6 Catálogo e viewer** | Lista com busca, formulário de parâmetros gerado do template, preview paginado, export | Usuário sem permissão não vê/roda o relatório |
| **M7 Hardening** | Teste de carga, revisão de segurança, backup/restore, docs de instalação | Checklist de segurança fechado; instalação em máquina limpa em < 15 min |

M5 é o maior risco de prazo e começa assim que o schema do M1 estabilizar (em paralelo com M2–M4).

## 5. Riscos conhecidos

1. **Medição de texto**: a paginação depende das métricas da fonte. No MVP usamos as fontes padrão do PDF (Helvetica); fontes customizadas exigem embutir e medir com `fontkit` no servidor *e* no navegador.
2. **Resultados muito grandes**: o MVP monta as bandas em memória (limite de linhas configurável). Para milhões de linhas é preciso paginar em *streaming* e exportar XLSX em modo stream.
3. **Elementos flutuantes**: quando um texto com `stretch` cresce, os elementos abaixo dele na mesma banda não são empurrados (limitação do MVP; Jasper tem `positionType=float`).
4. **Variáveis com reset por página** e `keepTogether` de grupos ficam para depois do MVP.
5. **Oracle/MSSQL**: dialetos de paginação, timeout e read-only diferem; cobrir com testes de integração reais.

## 6. Convenções

- TypeScript `strict`, ESM, testes com Vitest.
- Toda propriedade de template nova entra no schema Zod com teste.
- Qualquer expressão do usuário passa por `compileExpression` (validação em tempo de design) e roda só no sandbox.

## 7. Notas do M2 (datasources)

- **Proteção em camadas**: (1) usuário do banco somente leitura — a proteção real; (2) transação `READ ONLY` no Postgres, MySQL e Oracle; (3) `guardSql` aceita só uma instrução `SELECT/WITH`, sem escrita/DDL/`INTO`/`EXEC`, ignorando literais, identificadores e comentários; (4) binds nativos, valores nunca entram no SQL. **O SQL Server não tem transação somente leitura**, então lá só valem (1) e (3): exigir usuário com permissão apenas de leitura.
- **Comentários são removidos** do SQL antes de ir ao banco (inclui hints `/*+ */`).
- **Tipos**: `numeric`/`decimal` chegam como `number`; `DATE` puro chega como `'AAAA-MM-DD'` (sem fuso) em Postgres/MySQL/MSSQL; no Oracle `DATE` carrega hora e chega como `Date`. Colunas Oracle em maiúsculas são normalizadas para minúsculas (`F.nome`).
- **Concorrência**: `DatasourceManager` mantém pool + semáforo por conexão cadastrada (`maxConcurrent`, fila com tempo de espera). Mudou a configuração (inclusive a senha) → o pool antigo é fechado.
- **Oracle ORA-01466**: logo após um DDL na tabela, o snapshot read-only falha; o conector tenta de novo até 3 vezes (1,5 s) antes da primeira linha.
- **Introspecção do Oracle** cobre só o schema do próprio usuário. MySQL usa escape client-side do `mysql2` (o driver não faz stream com prepared statements).
- **`describe` no MSSQL** com `ORDER BY` sem `TOP` na consulta cai num fallback (`SET ROWCOUNT 1`).

### Testes de integração
```bash
cd packages/datasources
docker compose -f docker-compose.test.yml up -d --wait   # postgres, mysql, mssql, oracle
npm run test:integration
```
O SQL Server é amd64: em Apple Silicon roda emulado (mais lento).

## 8. Notas do M3 (API)

**Stack**: Fastify 5 + `pg` puro com migrações SQL (`apps/api/src/migrations`, aplicadas no start, com lock) — sem ORM, para reduzir dependências na instalação on-premise. Login próprio (scrypt + JWT); SSO/OIDC fica para depois.

**Papéis**: `admin` (tudo, inclusive usuários) · `designer` (conexões, datasets, relatórios, permissões; executa qualquer versão) · `viewer` (catálogo e execução do que foi liberado).

| Área | Endpoints (`/api`) |
|---|---|
| Auth | `POST /auth/login` (rate limit 10/min) · `GET /auth/me` |
| Usuários | `GET/POST /users` · `PATCH /users/:id` (admin; não pode desativar a si mesmo) |
| Conexões | CRUD `/connections` · `POST /:id/test` · `GET /:id/schema` |
| Datasets | CRUD `/datasets` · `POST /:id/describe` · `POST /:id/preview` |
| Relatórios | CRUD `/reports` · `GET/POST /:id/versions` · `POST /:id/publish` · `/unpublish` · `GET/PUT /:id/grants` |
| Execução | `GET /catalog` · `POST /reports/:id/execute` (`pdf`/`xlsx`/`html`) · `GET /executions` |

**Regras que valem a pena lembrar**
- Salvar no designer cria uma **versão**; usuários comuns só executam a **publicada**. Publicar exige que todo `$P{x}` do SQL do dataset esteja declarado nos parâmetros do relatório.
- Relatório sem acesso responde **404** (não 403), para não revelar que existe.
- Senhas de conexão: AES-256-GCM com `GZ_SECRET_KEY`; nunca voltam pela API. **Perder a chave = recadastrar as senhas.** Atualizar uma conexão sem enviar `password` mantém a atual.
- Parâmetros são validados e convertidos **antes** de consultar o banco do cliente.
- Cada execução grava histórico (`executions`); operações sensíveis gravam `audit_log` (sem senhas).
- A execução do M3 é **síncrona** (a requisição espera o arquivo). A fila assíncrona, com histórico/download posterior, é o M4.

**Rodar**: copie `apps/api/.env.example`, preencha as chaves e `npm run start -w @gabarize/api`. Testes: `docker compose -f deploy/docker-compose.dev.yml up -d --wait` e `npm test`.
