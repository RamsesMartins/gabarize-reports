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
apps/api (worker.ts)   # processo worker: mesmo pacote da API, outro entrypoint          (M4)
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
| **M4 Execução** ✅ concluído | `pg-boss`, workers, limite de concorrência por conexão, histórico, download, auditoria | 200 execuções simultâneas sem estourar o pool do banco do cliente |
| **M5 Designer** ✅ concluído | Canvas com bandas, réguas/grid/snap, paleta, propriedades, árvore de campos/parâmetros, editor de expressões, desfazer/refazer, preview com dados reais | TI monta o relatório de exemplo do zero sem editar JSON |
| **M6 Catálogo e viewer** ✅ concluído | Lista com busca, formulário de parâmetros gerado do template, preview paginado, export | Usuário sem permissão não vê/roda o relatório |
| **M7 Hardening** ✅ | Teste de carga, revisão de segurança, backup/restore, docs de instalação | Checklist de segurança fechado; instalação em máquina limpa em < 15 min |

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
- No M3 a execução era síncrona; no M4 passou a ser assíncrona (seção 9). `wait` na requisição mantém o comportamento síncrono.

**Rodar**: copie `apps/api/.env.example`, preencha as chaves e `npm run start -w @gabarize/api`. Testes: `docker compose -f deploy/docker-compose.dev.yml up -d --wait` e `npm test`.

## 9. Notas do M4 (execução assíncrona)

**Fluxo**: `POST /reports/:id/execute` valida parâmetros (400 imediato) → grava `executions(status=queued)` → `pg-boss` → **202 `{id}`**. O worker faz `queued → running → success|error|canceled` e guarda o arquivo em `execution_files`. O cliente consulta `GET /executions/:id` e baixa em `GET /executions/:id/file`. Com `"wait": N` (segundos) a API espera e já devolve o arquivo se terminar a tempo (senão 202).

**Processos**: `npm run start -w @gabarize/api` (API; `GZ_EMBEDDED_WORKER=true` por padrão roda um worker junto — bom para instalações pequenas) e `npm run worker -w @gabarize/api` (worker dedicado; rode quantas réplicas precisar, com `GZ_EMBEDDED_WORKER=false` na API). Só o Postgres liga os processos.

**Proteção do banco do cliente (o critério do M4)**
- O limite `maxConcurrent` de cada conexão vale para **todos os workers somados**: é o `groupConcurrency` do `pg-boss` (grupo = conexão, `tier` = limite), aplicado na hora de buscar jobs — uma conexão lenta ou saturada **não trava** a fila das outras (testado: com 6 execuções de 2 s na conexão A, a conexão B respondeu em < 5 s).
- Medido no `pg_stat_activity` do banco do cliente: **200 execuções simultâneas → pico de 5 consultas ativas (limite 5)** e 5 execuções `running`, todas concluídas (~20 s).
- Limite de execuções ativas por usuário (`GZ_MAX_ACTIVE_PER_USER`, 429).

**Cancelamento**: `POST /executions/:id/cancel`. Na fila é imediato. Em andamento, o runner aborta um `AbortSignal` que **cancela a consulta no servidor do cliente** (`pg_cancel_backend`, `KILL QUERY`, `request.cancel()`, `connection.break()`), em ~0,6 s nos 4 bancos — mesmo para consultas que ainda não devolveram nenhuma linha. O sinal é conferido após registrar o ouvinte e antes de executar, para não "perder" um abort que chega durante a abertura da conexão.

**Robustez**: execução é idempotente (só quem muda `queued→running` roda; entrega duplicada é ignorada) · heartbeat a cada `GZ_HEARTBEAT_MS` · manutenção (a cada 30 s) marca como `INTERRUPTED` execuções sem heartbeat há 90 s (worker que caiu) e apaga arquivos com mais de `GZ_FILE_RETENTION_DAYS` (download depois disso responde 410) · `retryLimit: 0` (falha de relatório é determinística) · parada graciosa (SIGTERM) espera as execuções em andamento.

**Limitações conhecidas**
- Arquivos ficam em `bytea` no Postgres (limite `GZ_MAX_FILE_BYTES`, 50 MB). Para arquivos muito grandes/muitos, mover para armazenamento de objetos.
- O PDF/XLSX é gerado no processo do worker (CPU no event loop): escale com mais réplicas.
- A execução relê dataset/template ao rodar; editar o SQL do dataset entre o pedido e a execução afeta a execução enfileirada.
- Fila de espera é por grupo (conexão); não há prioridade entre usuários além do limite de ativas por usuário.


## 10. Notas do M5 (designer visual)

**Entregue** (`apps/web`, React 18 + Vite + zustand): login, listas de relatórios/datasets/conexões (para o TI não depender de `curl`) e o designer.
- **Canvas** com bandas na ordem real do relatório, régua, grade com encaixe, zoom, mover/redimensionar por 8 alças, altura da banda arrastável, atalhos (setas, Delete, Ctrl+Z/Y/C/V/D/S).
- **Painel de dados**: campos do dataset (arrastar ou clicar), parâmetros, variáveis, grupos e estilos nomeados. Campo arrastado já vira `{{ F.x }}` com formato e alinhamento do tipo.
- **Propriedades** de elemento, banda e página; **editor de expressões** CodeMirror 6 com autocompletar (`F.`, `P.`, `V.`, funções) e erro de sintaxe sublinhado, usando o mesmo parser do servidor.
- **Problemas** em tempo real: os mesmos erros que o servidor devolveria (422) + avisos de campo/parâmetro/variável inexistente e elemento fora da página/banda; clicar leva ao elemento.
- **Pré-visualização** com dados reais (`POST /reports/:id/preview`, só designer/admin): aceita o template **não salvo**, limite de linhas (cancela a consulta no banco ao atingir), HTML em `iframe sandbox` sem scripts. Parâmetros lembrados por relatório.
- **Salvar = nova versão** (com comentário), lista de versões, abrir versão antiga, publicar/despublicar.

**Desvios do plano**
- CodeMirror 6 no lugar do Monaco: o Monaco carrega do CDN por padrão e a instalação é on-premise.
- CSS próprio no lugar de Tailwind/Radix: menos dependências para uma interface com poucos componentes.
- O browser importa só `schema`, `expression` e `validate` do engine (`exports` do pacote), então o pdfkit não entra no bundle.

**Verificado**: 29 testes unitários do modelo/store (histórico com agrupamento de arrastes, redimensionar, bandas, grupos, diagnóstico, autocompletar); API 53/53 (inclui 3 do preview); fluxo no navegador: login → criar relatório → arrastar campo para banda nova → criar parâmetro → pré-visualizar 60 linhas reais em 2 páginas → salvar v2 → publicar.

**Corrigido no caminho**
- `ON DELETE RESTRICT` pode vir como SQLSTATE `23001` (visto no Postgres 19 beta); só `23503` era mapeado, então excluir conexão em uso dava 500 em vez de 409.
- O relatório inicial não declarava os `$P{x}` do SQL do dataset, e por isso não podia ser publicado sem editar parâmetros à mão.
- O teste de carga contava sessões ociosas de pools de testes anteriores; agora conta só as do pool testado (pico: 5 consultas ativas e 5 sessões).

**Limitações conhecidas**
- Imagem: o elemento existe no canvas e no motor, mas só como URL/expressão (sem upload).
- Seleção múltipla, alinhar/distribuir e régua vertical ficaram fora do MVP.
- Tipos dos parâmetros iniciais são `string`; o TI ajusta (ex.: Data) no painel.
- Testes automatizados da interface cobrem modelo e store; o canvas foi validado manualmente no navegador (sem E2E automatizado ainda).


## 11. Notas do M6 (catálogo e execução pelo usuário)

**Entregue** (`apps/web`), sem mudança de contrato na API de execução:
- **Catálogo** com busca (ignora acento e caixa) só com o que o usuário pode executar (publicado e liberado); estado vazio explicado.
- **Execução** (`/run/:id`): formulário gerado dos parâmetros do relatório (data, número, texto, sim/não; rótulo, obrigatório e padrão), com validação antes de enviar (inclui "fim não pode ser antes do início"). Último filtro usado fica lembrado por usuário e relatório. Formatos **Tela** (HTML paginado em `iframe sandbox`), **PDF** (visualizador do navegador) e **Excel** (baixa). Mostra fila/gerando/concluído com linhas e tempo, permite cancelar, e traduz erros técnicos (timeout, limite de linhas, banco indisponível) em orientação.
- **Histórico** ("Minhas execuções"; admin/TI veem todas, com o usuário): filtros usados, resultado, download, cancelar e "Executar de novo" com os mesmos filtros. Atualiza sozinho enquanto há execução em andamento.
- **Administração**: tela de **Usuários** (admin: criar, perfil, ativar/desativar, redefinir senha) e **Acesso** por relatório (todos os usuários ou pessoas escolhidas), com aviso se o relatório não está publicado.
- Navegação por perfil: usuário comum só vê Catálogo e Minhas execuções.

**Critério de aceite** ("usuário sem permissão não vê/roda"): verificado na interface com dois usuários comuns — a Maria (liberada) vê, gera em tela/PDF e vê o histórico; o João (não liberado) tem catálogo vazio e, ao abrir o endereço direto, recebe "não encontrado" (a API responde 404, e não 403, para não revelar que o relatório existe). Coberto também por testes de API (`usuário sem liberação não executa`).

**Ajustes feitos por causa do uso real**
- O relatório inicial passou a inferir `date` para parâmetros como `inicio`, `fim`, `data_*` (antes todo parâmetro era texto) e a formatar `int`/`bigint` sem casas decimais (contagens apareciam "4,00").
- Filtros no histórico seguem a ordem declarada no relatório.

**Limitações conhecidas**
- Não há agendamento nem envio por e-mail (fora do MVP).
- A tela mostra HTML paginado, mas não há navegação por página: usa-se a rolagem do navegador.
- Os testes automatizados da interface cobrem a lógica (formulário, resumo, busca); as telas foram validadas manualmente no navegador.


## 12. Notas do M7 (hardening) ✅

* **Segurança**: ver `docs/SEGURANCA.md` (checklist fechado, com riscos aceitos explícitos). Destaques: bloqueio de login por conta, erros do banco ocultos de quem executa, CSP/cabeçalhos, logger com redação, guard SQL ampliado, matriz de autorização gerada das rotas, correção de 7 vulnerabilidades de dependências (2 críticas em `fast-jwt`).
* **Bug achado ao instalar do zero**: o e-mail do administrador inicial era ignorado quando a senha vinha vazia (agora respeitado, com teste). Também `tsx` precisou virar dependência de runtime da API.
* **Empacotamento**: `Dockerfile` único (API + interface + worker embutido, usuário não-root, healthcheck), `deploy/docker-compose.prod.yml`, `deploy/.env.example`.
* **Backup/restore**: `deploy/scripts/` — testado apagando dados e restaurando. O dump não inclui `GZ_SECRET_KEY`.
* **Carga HTTP** (`deploy/loadtest/load.mjs`): 300 usuários simultâneos, fluxo completo, 300/300 sem erro em 39 s; gargalo = CPU do PDF. O limite de login por IP (120/min) barrou 181 de 300 logins vindos de um único IP: agora configurável (`GZ_LOGIN_RATE_MAX`).
* **Instalação**: `docs/INSTALACAO.md`.
* **Pendente pós-MVP**: zod 4, worker separado do processo da API para escalar PDF, SSO.

## 13. Revisão de interface e usabilidade (pós-M7)

* **Visual**: sistema de design próprio inspirado na Apple (fonte do sistema, barra superior translúcida com blur, cantos grandes, sombras suaves, botões em pílula, controle segmentado, anel de foco), com ícones SVG próprios (`components/Icon.tsx`, sem dependência nova). Respeita `prefers-reduced-motion`.
* **Heurísticas de Nielsen aplicadas**: (1) visibilidade do estado: toasts, esqueletos de carregamento, barra de progresso e status na execução; (2) linguagem do usuário: filtros sem nome técnico, textos de erro sem jargão; (3) controle: Esc fecha, cancelar execução, desfazer no designer; (4) consistência: um só componente para avisos, diálogos, vazios e cabeçalhos; (5) prevenção de erros: diálogos de confirmação que dizem a consequência, foco inicial em "Cancelar" nas ações destrutivas, botão com verbo ("Excluir relatório"), aviso de relatório não publicado; (6) reconhecimento: ações com ícone + dica, navegação com ícones, formato de saída com explicação; (8) minimalismo: estados vazios com orientação e botão de ação; (9) erros: mensagem + próximo passo; (10) ajuda: dicas contextuais nos formulários.
* Os 9 `confirm()`/`alert()` nativos foram substituídos pelo diálogo comum. Modo escuro e testes de interface automatizados ficam para depois.

## 14. Consulta própria do relatório (sem dataset pré-cadastrado), versionada

* Um relatório novo pede só **nome + conexão**. A consulta SQL é definida no designer, em **Fonte de dados** (conexão, SQL, valores de teste, "Testar consulta", "Aplicar ao rascunho"). O designer abre direto nessa tela quando o relatório ainda não tem consulta (ou tem consulta mas o layout está sem campos).
* **A consulta faz parte da versão** (`report_versions.source`, migração 005): salvar a versão grava layout + consulta; publicar uma versão publica as duas; abrir uma versão antiga traz a consulta dela. "Aplicar" só altera o rascunho (aparece "alterações não salvas"). Quem executa usa sempre a consulta da versão publicada: um rascunho novo não muda nada até ser publicado.
* A migração 005 congelou, em cada versão já existente de relatório com consulta própria, a consulta que o relatório tinha na época.
* Versões sem `source` continuam usando o dataset do relatório (datasets compartilhados e relatórios antigos). Salvar uma versão com consulta própria só afeta aquele relatório; o dataset e os demais relatórios não mudam.
* Por baixo, a consulta própria usa um dataset `embedded` (não aparece em Datasets e é apagado com o relatório), que serve de alternativa e para a integridade de chaves.
* API: `POST /reports` (`source` opcional), `POST /reports/:id/versions` (`source` opcional, validado como SELECT seguro), `GET /reports/:id/versions/:n` devolve `source`, `POST /reports/:id/preview` aceita `source` do rascunho, `POST /source/preview` testa conexão + SQL sem salvar. A publicação confere os `$P{}` da consulta **da versão**. Uma conexão usada pela consulta de alguma versão não pode ser excluída (409 `IN_USE`).
* Ao aplicar: campos do template passam a ser os da consulta, cada `$P{x}` vira um filtro e, se cabeçalho e detalhe estão vazios, as colunas são montadas. Nunca apaga layout já desenhado nem filtros existentes.

## 15. Identidade visual

* Logo oficial em `docs/brand/logo-original.png` (fundo branco). Em `apps/web/public/` ficam as versões derivadas, com fundo transparente: `logo.png` (completa, login), `logo-mark.png` (só o ícone, barra superior), `favicon.png` e `apple-touch-icon.png`.
* Para refazer os recortes: converter o branco em transparência ("cor para alfa"), recortar a logo completa e o ícone (467×467 com margem) e redimensionar para 900, 256, 64 e 180 px de largura.

## 16. Ciclo de diferenciação (pós-MVP)

Objetivo: fechar as lacunas frente ao Jasper e reforçar o que nos diferencia (web, governança, simplicidade).

| # | Marco | Estado |
|---|---|---|
| M8 | Parâmetros: lista vinda do banco, dependentes, seleção múltipla | **feito** |
| M9 | Agendamento + entrega por e-mail | **feito** |
| M10 | Gráficos (barras, linhas, pizza) e tabela cruzada | **feito** |
| M11 | Segurança por usuário (`$P{USUARIO}`) e SSO (OIDC/LDAP) | a fazer |
| M12 | API com token e incorporação; comparar versões e aprovação; modelos prontos | a fazer |

### M8 — Parâmetros com listas

* **Lista do banco**: o parâmetro ganha `lookup.sql` (devolve `value` e, opcional, `label` — as duas primeiras colunas), roda na conexão da versão, no máximo 1000 opções e 20 s. Fica no template, portanto **versionada** com o layout.
* **Dependentes**: a consulta da lista pode usar `$P{outro}`. A tela só carrega a lista quando os parâmetros de que ela depende estão preenchidos, recarrega quando mudam e descarta a escolha que deixou de existir. Ciclos entre listas são recusados ao salvar.
* **Seleção múltipla** (`multiple: true`): o valor é uma lista (até 1000 itens). Na SQL: `$P{x}` expande para um bind por item (`IN ($P{x})`) e `$X{IN, coluna, x}` (como no Jasper) vira `coluna IN (…)` ou `1=1` quando nada foi escolhido — filtro opcional. Valores nunca entram no texto da SQL. Lista vazia em `$P{}` vira `NULL`.
* **Segurança**: quem executa nunca recebe a SQL da lista (o catálogo só informa `lookup.dependsOn`). A SQL passa pelo mesmo `guardSql` (somente SELECT) ao salvar, só pode citar outros parâmetros declarados, e o designer testa listas do rascunho (`template` + `source` no corpo, só admin/designer).
* **API**: `POST /reports/:id/lookup { parameter, params, template?, source? }` → `{ options: [{value,label}], truncated }`; `409 NEEDS_PARAMS` se faltar um parâmetro de que a lista depende.
* **Interface**: componente único `ParamField` (tela de execução e pré-visualização): lista única, múltipla com filtro, Todos/Limpar e contador, sem opções, carregando e erro. No designer, aba Parâm.: "Várias opções", "Lista do banco" e "Testar lista".

### M9 — Agendamento e e-mail

* **Agendamento** (`schedules`, migração 006): relatório + recorrência (cron de 5 campos, fuso próprio) + parâmetros + formato (PDF/Excel) + destinatários, assunto e mensagem. Roda **sempre a versão publicada**, em nome de quem criou. Intervalo mínimo de 5 min (`GZ_SCHEDULE_MIN_INTERVAL_SEC`).
* **Datas relativas** nos parâmetros de data: `@hoje`, `@ontem`, `@amanha`, `@inicio_semana`, `@inicio_mes`, `@fim_mes`, `@inicio_mes_anterior`, `@fim_mes_anterior`, `@inicio_ano`, `@hoje-N` / `@hoje+N`. Resolvidas no fuso do agendamento a cada disparo ("faturamento do mês anterior" funciona todo mês).
* **Agendador** embutido na API: confere a cada 20 s; trava cada linha (`FOR UPDATE SKIP LOCKED`) e grava a próxima ocorrência **antes** de disparar (sem disparo duplicado com várias réplicas). Disparo perdido por parada do servidor roda uma vez se tiver até 6 h; mais antigo é pulado e registrado.
* **Entrega**: ao terminar a execução, o worker envia o arquivo por SMTP (`nodemailer`). Resultado em `executions.delivery` e no status do agendamento (Enviado / Falhou + motivo). Falha na geração avisa o dono por e-mail. Anexo acima de `GZ_MAIL_MAX_BYTES` não é enviado.
* **SMTP por variáveis** (ver `docs/INSTALACAO.md` §6.1) e `GZ_SMTP_ALLOWED_DOMAINS` para restringir os destinatários (validado ao salvar e na hora de enviar). Só admin/TI agendam; o admin envia e-mail de teste.
* **API**: `GET /schedules/config`, `GET/POST /schedules`, `PUT/DELETE /schedules/:id`, `POST /schedules/:id/run` (enviar agora), `POST /schedules/preview` (próximos horários), `POST /schedules/test-email` (admin).
* **Interface**: página Agendamentos (lista com próximo/último envio, pausar, enviar agora, editar, excluir) e formulário com recorrência amigável (todo dia, dias úteis, dias da semana, mensal com "último dia", cron), prévia dos próximos envios, filtros do relatório com datas relativas e lista de destinatários.

### M10 — Gráficos e tabela cruzada

* **Gráfico** (`chart`): barras, barras horizontais, linhas e pizza. Campos: `category` (expressão), `value` (expressão; vazio = contar linhas), `aggregate` (soma, contagem, média, mín., máx.), `series` (segunda dimensão: barras agrupadas / várias linhas), `sort`, `limit` (o excedente de soma/contagem vira "Outros"), `showValues`, `legend`, `decimals`, `title`.
* **Como funciona**: o gráfico acumula os dados enquanto as linhas passam (`ChartCollector`) e recebe o resultado no fim; por isso pode ficar no **Título** ou no **Resumo** (validado ao salvar). Uma única função de geometria (`layoutChart`) gera as primitivas (retângulos, linhas, polilinhas, fatias, textos) e é desenhada em **PDF** (vetorial), **HTML** (SVG) e no canvas do designer (com dados de exemplo). No **Excel** o gráfico sai como **tabela de dados** (categoria × série), pois a planilha gerada não desenha gráficos. Rótulos do eixo omitem o prefixo comum das categorias ("Gabarize …") para caberem.
* **Tabela cruzada** (`crosstab`, só no **Resumo**): `rowField`, `columnField`, `value`, `aggregate`, totais por linha/coluna/geral, `sortRows`, `rowLimit` (até 500), `columnLimit` (até 20; ficam as colunas de maior total), `decimals`, `rowLabel`, `rowHeight`, `fontSize`. É expandida em bandas comuns (cabeçalho, uma por linha, totais), então **quebra de página sozinha** e no **Excel cada valor é uma célula numérica**. Elementos do resumo acima dela (menor `y`) saem antes; os abaixo, depois.
* **Designer**: ferramentas "Gráfico" e "Tabela cruzada" (criam/usam a banda Resumo e preenchem campos sugeridos), propriedades de cada um e o desenho no canvas.
* **Limites conhecidos**: o cabeçalho da tabela cruzada não se repete nas páginas seguintes; nomes de coluna longos são cortados com "…"; gráficos não têm eixo secundário, empilhamento nem rótulos girados.
