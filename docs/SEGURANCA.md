# Checklist de segurança (M7)

Legenda: ✅ implementado e coberto por teste · 📄 responsabilidade de quem instala (documentado) · ⚠️ risco aceito

## Autenticação e acesso
- ✅ Senhas com scrypt + sal; comparação de tempo constante; resposta idêntica para e-mail inexistente e senha errada (`api.test`).
- ✅ Bloqueio de conta após 10 falhas em 15 min (inclui e-mails inexistentes e variações de maiúsculas) e limite por IP (`security.test`).
- ✅ JWT HS256 com expiração; `alg: none`, assinatura adulterada e token forjado são recusados; usuário desativado perde o acesso na hora.
- ✅ **Matriz de autorização gerada das rotas registradas**: nenhuma rota responde sem token (exceto login/health); usuário comum recebe 403 em toda rota de TI/admin; TI não administra usuários.
- ✅ Relatório inacessível devolve 404 (não revela existência); usuário comum só executa a versão publicada.

## Dados e segredos
- ✅ Senhas de conexão criptografadas (AES-256-GCM) e nunca devolvidas pela API; a chave não vai em nenhuma resposta.
- ✅ Log (pino) redige `Authorization`, cookies, senhas e tokens.
- ✅ Quem executa relatórios **não vê o texto de erro do banco** (tabelas, trechos de SQL): recebe um código para informar à TI.
- 📄 `GZ_SECRET_KEY` fora do dump: guardar o `.env` em cofre; perder a chave = recadastrar as senhas das conexões.
- 📄 Postgres de metadados não é publicado no host; `.env` com modo 600.

## Consultas aos bancos dos clientes
- ✅ Somente um `SELECT`/`WITH`; bloqueia escrita, DDL, `INTO/OUTFILE`, procedimentos, e funções de arquivo/rede/administração
  (`pg_read_file`, `lo_*`, `dblink`, `LOAD_FILE`, `BENCHMARK`, `xp_*`, `UTL_*`…). Comentários versionados do MySQL (`/*! */`) são removidos antes de chegar ao banco.
- ✅ Transação read-only (PostgreSQL, MySQL, Oracle), timeout nativo, limite de linhas, cancelamento real, limite de concorrência por conexão.
- 📄 **Usuário de banco somente leitura e com o mínimo de permissões** (único controle real no SQL Server).
- ⚠️ Consultas pesadas permitidas (`generate_series` gigante, `SLEEP`) ficam limitadas por timeout e linhas, não bloqueadas.

## Web
- ✅ Cabeçalhos: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, CSP da interface, CSP restritiva (`sandbox`, sem script/rede) para HTML gerado, `Cache-Control: no-store` na API, HSTS atrás de HTTPS.
- ✅ Sem CORS (mesma origem). Corpo limitado a 5 MB. Imagens do template só `data:` (sem SSRF nem leitura de arquivo).
- ✅ Expressões do template em sandbox (sem acesso a `process`, `constructor`, `__proto__`, métodos).
- 📄 HTTPS via proxy + `GZ_TRUST_PROXY=true` (ver INSTALACAO.md).

## Dependências (`npm audit --omit=dev`)
- ✅ Corrigidos: `fast-jwt` (via `@fastify/jwt` 10), `react-router` 7, `uuid`, `unzipper` (overrides).
- ⚠️ `zod` 3.x (alto, DoS de memória em coleções enormes): mitigado pelo limite de 5 MB do corpo; migração ao zod 4 fica para depois do MVP.
- ⚠️ `glob`/`archiver` dentro do `exceljs` (moderado): afeta apenas padrões `ignore` de glob, que o exceljs não usa com entrada do usuário.

## Operação
- ✅ Imagem roda como usuário não-root, healthcheck, janela de parada graciosa de 40 s configurada (não exercitada sob carga), backup/restauração testados (apagar dados → restaurar → app saudável).
