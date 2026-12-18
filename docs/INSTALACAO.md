# Instalação (produção)

Requisitos: um servidor Linux (ou qualquer máquina) com **Docker 24+ e Docker Compose v2**, 2 CPUs e 2 GB de RAM
(a geração de PDF consome CPU: 4 CPUs para centenas de usuários). Acesso de rede do servidor aos bancos que serão consultados.
Tempo: o primeiro `docker build` baixa as imagens base e instala as dependências (alguns minutos, depende da rede); com as camadas em cache, a subida completa levou 16–43 s. O restante dos passos leva poucos minutos, bem abaixo da meta de 15 min.

## 1. Configurar

```bash
git clone <repositório> gabarize && cd gabarize
cp deploy/.env.example deploy/.env
chmod 600 deploy/.env
```

Preencha `deploy/.env` (cada variável tem o comando para gerar o valor no próprio arquivo):

| Variável | Para quê |
|---|---|
| `POSTGRES_PASSWORD` | senha do Postgres de metadados (não é publicado fora do Docker) |
| `GZ_SECRET_KEY` | criptografa as senhas das conexões. **Faça backup e nunca troque.** |
| `GZ_JWT_SECRET` | assina os logins (≥ 32 caracteres) |
| `GZ_ADMIN_EMAIL` / `GZ_ADMIN_PASSWORD` | primeiro administrador. Sem senha, uma é gerada e impressa **uma vez** no log |

## 2. Subir

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build --wait
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env logs app | grep -E "Administrador|Senha"
```

Abra `http://<servidor>:3000` (por padrão só `127.0.0.1`; veja HTTPS abaixo). Entre com o administrador e **troque a senha**.
As migrações rodam sozinhas a cada subida; atualizar = `git pull` + o mesmo comando `up -d --build`.

## 3. HTTPS (obrigatório fora de localhost)

Coloque um proxy reverso com TLS na frente (nginx, Caddy, Traefik, balanceador da empresa) apontando para `127.0.0.1:3000`, e em `deploy/.env`:

```
GZ_TRUST_PROXY=true   # só se TODO o tráfego passa pelo proxy
```

Com isso a API usa o IP real do cliente (limite de login) e envia `Strict-Transport-Security`. O proxy deve repassar `X-Forwarded-For` e `X-Forwarded-Proto`.
Exemplo Caddy: `relatorios.empresa.com.br { reverse_proxy 127.0.0.1:3000 }`.

## 4. Bancos consultados (leia!)

Para cada conexão cadastrada, crie um **usuário de banco somente leitura**, restrito às tabelas/views dos relatórios.
A aplicação só aceita `SELECT`/`WITH` e usa transação read-only (PostgreSQL, MySQL, Oracle), mas **no SQL Server não há transação read-only: o usuário somente leitura é a única barreira real**.
O mesmo vale para funções perigosas do servidor: a lista de bloqueio é defesa em profundidade, não substitui permissões mínimas.

## 5. Backup e restauração

```bash
deploy/scripts/backup.sh /caminho/dos/backups        # gera gabarize-AAAAMMDD-HHMMSS.dump (modo 600)
deploy/scripts/restore.sh /caminho/arquivo.dump      # pede confirmação; SUBSTITUI os dados atuais
```

* O dump contém usuários, conexões (senhas já criptografadas), datasets, relatórios, versões, histórico e os arquivos gerados.
* **O dump não contém o `GZ_SECRET_KEY`.** Guarde o `deploy/.env` num cofre, separado do dump. Sem a mesma chave, as senhas das conexões não podem ser lidas depois da restauração.
* Agende o backup (cron, ex.: `0 2 * * * /opt/gabarize/deploy/scripts/backup.sh /backups`) e teste a restauração periodicamente.
* Outro arquivo de env: `GZ_ENV_FILE=/caminho/prod.env deploy/scripts/backup.sh`.

## 6. Operação

| Tarefa | Comando |
|---|---|
| Estado / saúde | `docker compose -f deploy/docker-compose.prod.yml ps` (`/api/health` responde `ok`) |
| Logs | `docker compose -f deploy/docker-compose.prod.yml logs -f app` |
| Parar sem perder dados | `docker compose -f deploy/docker-compose.prod.yml down` (**sem** `-v`; `-v` apaga o banco) |
| Mais capacidade | `GZ_WORKER_CONCURRENCY` (relatórios em paralelo; acompanhe a CPU) |

Parâmetros opcionais estão comentados em `deploy/.env.example` (limite de linhas, tempo de consulta, retenção de arquivos, limites de login).

## 6.1 E-mail dos agendamentos

O menu **Agendamentos** envia relatórios por e-mail numa recorrência (diário, dias úteis, dias da semana, mensal ou cron). Precisa de um servidor SMTP, configurado só por variáveis (`deploy/.env`):

| Variável | Para quê |
|---|---|
| `GZ_SMTP_HOST` | servidor SMTP. **Sem ela nada é enviado** (a tela avisa) |
| `GZ_SMTP_PORT` / `GZ_SMTP_SECURE` | 587 + `false` (STARTTLS) ou 465 + `true` (TLS direto) |
| `GZ_SMTP_USER` / `GZ_SMTP_PASSWORD` | credenciais (opcionais em relays internos) |
| `GZ_SMTP_FROM` | remetente, ex.: `"Gabarize Reports <relatorios@empresa.com.br>"` |
| `GZ_SMTP_ALLOWED_DOMAINS` | **recomendado**: lista de domínios que podem receber (ex.: `empresa.com.br`). Impede enviar dados da empresa para fora |
| `GZ_TIMEZONE` | fuso padrão (padrão `America/Sao_Paulo`) |
| `GZ_MAIL_MAX_BYTES` | tamanho máximo do anexo (padrão 20 MB) |

Depois de reiniciar, o administrador pode conferir o SMTP em **Agendamentos → Enviar e-mail de teste**. O agendador roda dentro do processo da API (com o worker embutido). Com várias réplicas, cada disparo acontece uma única vez.

## 7. Capacidade medida

Teste `deploy/loadtest/load.mjs` (300 usuários simultâneos: login → catálogo → PDF de ~190 linhas, MySQL externo, 1 container de 8 GB):
**300/300 concluídos sem erro em 39 s**, 374 MiB de RAM; a CPU da geração de PDF é o gargalo (~8 relatórios/s). Login: p95 2,4 s com 300 logins no mesmo segundo (scrypt é caro de propósito); catálogo: p95 19 ms.
Atrás de um único IP (NAT), ajuste `GZ_LOGIN_RATE_MAX` (padrão 120/min).
Para repetir: veja o cabeçalho do script (use numa instalação de **teste**: ele cria usuários e um relatório).
