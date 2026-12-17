# Base MySQL de testes: supermercado

Dados simulados (e reproduzíveis) de uma rede de supermercados que também vende eletrônicos. Só para desenvolvimento.

```bash
docker compose -f deploy/mysql-varejo/docker-compose.yml up -d --wait   # sobe o MySQL (porta 53307)
node deploy/mysql-varejo/seed.mjs                                       # popula (não faz nada se já houver dados)
```

Para recriar do zero: `docker compose -f deploy/mysql-varejo/docker-compose.yml down -v` e repita os dois comandos.

**Conexão no Gabarize** (usuário somente leitura): servidor `127.0.0.1`, porta `53307`, banco `varejo`, usuário `gz_ro`, senha `gz_ro_pass`.
Administração: usuário `root`, senha `root_varejo`.

| Tabela | Conteúdo |
|---|---|
| `lojas` | 6 lojas (hiper, super, express) em SP, MG, RJ, PR |
| `categorias`, `produtos`, `fornecedores` | 5 departamentos (Alimentos, Bebidas, Limpeza, Higiene, Eletrônicos), 73 produtos |
| `clientes` | 1.200, parte no programa de fidelidade |
| `funcionarios` | quadro por loja, com cargo e salário |
| `vendas`, `itens_venda` | ~22 mil vendas e ~100 mil itens, de 01/01 a 16/12/2026, com sazonalidade (fim de semana, novembro/dezembro) |
| `estoque` | quantidade e mínimo por loja e produto (alguns abaixo do mínimo) |
