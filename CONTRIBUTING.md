# Contribuindo

Contribuições são bem-vindas: correções, conectores, melhorias do designer e documentação.

## Ambiente

```bash
npm install
npm run dev
```

Antes de abrir um pull request:

```bash
npm run typecheck
npm test
```

## Convenções

- TypeScript estrito, módulos ESM. Testes com Vitest ao lado do código que mudou.
- O motor (`packages/engine`) não depende de banco, rede nem de `apps/*`. A interface importa só os subcaminhos leves do motor (`@gabarize/engine/schema`, `/expression`, `/validate`, `/chart`, `/crosstab`), para não carregar o gerador de PDF no navegador.
- Valores informados pelo usuário nunca entram na SQL por concatenação: sempre binds nativos (`packages/datasources/src/prepare.ts`).
- Mudanças que afetam permissões ou execução de consultas precisam de teste na matriz de autorização (`apps/api/test/security.test.ts`).
- Mensagens da interface e documentação em português do Brasil.
- Commits pequenos, com mensagem que explique o motivo da mudança.

## Segurança

Não abra issue pública para vulnerabilidades. Veja [SECURITY.md](SECURITY.md).
