# Gabarize Reports

Plataforma web de relatórios formatados, no estilo JasperReports/iReport, para rodar no seu próprio servidor.
O time de TI cadastra as conexões com os bancos e desenha relatórios por bandas; os demais setores os executam informando só os filtros.
Sem IA: o resultado é sempre determinístico.

- **Bancos**: PostgreSQL, MySQL, SQL Server e Oracle (somente leitura).
- **Saídas**: PDF, Excel e tela (HTML). Agendamento com envio por e-mail.
- **Designer visual** com bandas, grupos, variáveis, expressões, imagens, gráficos e tabelas cruzadas.
- **Filtros** com listas vindas do banco, listas dependentes e seleção múltipla.
- **Seguro por padrão**: consultas só de leitura, senhas de conexão criptografadas, permissões por relatório, versões publicadas.

## Documentação

- [Guia de relatórios](docs/GUIA_DE_RELATORIOS.md): bandas, expressões, parâmetros, gráficos, agendamentos, permissões
- [Instalação em produção](docs/INSTALACAO.md)
- [Segurança](docs/SEGURANCA.md)

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `packages/engine` | motor: schema do template, expressões, grupos e variáveis, paginação, PDF/XLSX/HTML |
| `packages/datasources` | conectores dos bancos (binds, somente leitura, streaming, timeout, limites, introspecção) |
| `apps/api` | API REST (Fastify): autenticação, usuários, conexões, relatórios versionados, execução, agendamentos |
| `apps/web` | interface React: designer, execução, administração |
| `deploy` | Docker Compose de produção, backup/restauração, teste de carga e base MySQL de exemplo |

## Desenvolvimento

Requer Node 24+ e Docker.

```bash
npm install
npm run dev        # Postgres (Docker), API (:3000) e interface -> http://127.0.0.1:5173
npm run dev:down   # derruba o Postgres de desenvolvimento
npm test           # testes (a API precisa do Postgres de desenvolvimento no ar)
npm run typecheck
```

Na primeira execução, `npm run dev` cria `apps/api/.env` com segredos aleatórios e mostra o login do administrador
(`admin@example.com` e uma senha gerada, que fica no próprio `.env`).

`deploy/mysql-varejo` tem uma base de supermercado fictícia, útil para experimentar o designer.

## Licença

Apache License 2.0. Veja [LICENSE](LICENSE) e [NOTICE](NOTICE).

## Contribuindo

Veja [CONTRIBUTING.md](CONTRIBUTING.md). Vulnerabilidades: [SECURITY.md](SECURITY.md).
