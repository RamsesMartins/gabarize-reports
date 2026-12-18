# Guia de relatórios

Como o Gabarize Reports funciona do ponto de vista de quem cria e de quem executa relatórios.

## Visão geral

1. **Conexão**: o time de TI cadastra o banco a consultar (PostgreSQL, MySQL, SQL Server ou Oracle). Use sempre um usuário de banco **somente leitura**.
2. **Relatório**: no Designer, escolhe-se a conexão e escreve-se a consulta SQL (apenas `SELECT`/`WITH`). Os campos retornados e os filtros (`$P{...}`) viram o ponto de partida do layout.
3. **Layout**: o relatório é desenhado em **bandas** (título, cabeçalho de colunas, detalhe, resumo…) com textos, linhas, retângulos, imagens, gráficos e tabelas cruzadas.
4. **Versão e publicação**: cada gravação cria uma versão (layout **e** consulta juntos). Quem executa usa só a **versão publicada**; editar um rascunho nunca altera o que os usuários veem.
5. **Execução**: os demais setores escolhem o relatório, preenchem os filtros e geram PDF, Excel ou visualização na tela. Também é possível **agendar** o envio por e-mail.

## Bandas

| Banda | Quando é impressa |
|---|---|
| Título | uma vez, no início da primeira página |
| Cabeçalho da página / Rodapé da página | em todas as páginas |
| Cabeçalho das colunas | no topo de cada página (e uma vez no Excel) |
| Detalhe | uma vez por linha do resultado |
| Cabeçalho / rodapé de grupo | a cada quebra do grupo (ex.: por loja) |
| Resumo | uma vez, depois da última linha (totais) |
| Sem dados | no lugar do corpo quando a consulta não devolve linhas |

## Elementos

- **Texto**: aceita `{{ expressão }}`; `format` (`number`, `integer`, `currency`, `date`) mantém o valor tipado no Excel; `stretch` faz a altura crescer com o texto.
- **Retângulo** e **Linha**.
- **Imagem**: apenas `data:` URI (PNG/JPEG), sem buscar arquivos nem endereços externos.
- **Gráfico** e **Tabela cruzada**: veja abaixo.

## Expressões

Dentro de `{{ }}` (e em campos como "imprimir quando"):

| Nome | O que é |
|---|---|
| `F.campo` | valor de um campo da linha atual |
| `P.parametro` | valor de um parâmetro informado na execução |
| `V.variavel` | variável acumulada (soma, contagem, média, mínimo, máximo, primeiro) |
| `ROW_NUMBER`, `PAGE_NUMBER`, `PAGE_COUNT` | número da linha, da página e total de páginas |

Operadores aritméticos, de comparação e lógicos, condicional `a ? b : c` e as funções
`fmtNumber`, `fmtCurrency`, `fmtDate`, `upper`, `lower`, `trim`, `substr`, `len`, `coalesce`, `round`, `abs` e `now`.
As expressões rodam em um interpretador próprio (sem acesso a `process`, protótipos ou métodos do JavaScript).

**Variáveis** acumulam por relatório ou reiniciam a cada grupo. **Grupos** quebram quando o valor de uma expressão muda; os dados devem vir ordenados por ela (`ORDER BY`).

## Parâmetros (filtros)

Cada parâmetro tem nome, tipo (texto, número, data, sim/não), rótulo, "obrigatório" e valor padrão. Na SQL, use `$P{nome}`:

```sql
SELECT loja, SUM(total) AS faturamento
FROM vendas
WHERE data_hora >= $P{inicio}
GROUP BY loja
```

Os valores **nunca** são concatenados no texto da SQL: viram parâmetros nativos do banco.

### Listas de opções

- **Lista do banco**: no parâmetro, ative "Lista do banco" e escreva uma consulta que devolva `value` e, opcionalmente, `label` (as duas primeiras colunas). Use "Testar lista" para conferir.
- **Listas dependentes**: a consulta da lista pode usar `$P{outro}`; a tela só carrega a lista quando o outro parâmetro está preenchido e recarrega quando ele muda.
- A SQL da lista fica na versão do relatório e **não é enviada** a quem executa; só as opções.

### Seleção múltipla

Com "Várias opções", o valor é uma lista:

```sql
WHERE loja_id IN ($P{lojas})              -- um bind por valor; use quando for obrigatório
WHERE $X{IN, l.id, lojas}                  -- vira  l.id IN (...)  ou  1=1  se nada foi escolhido
```

`$X{IN, coluna, parametro}` (no estilo do JasperReports) é a forma indicada para filtros opcionais.

## Gráficos

Elemento **Gráfico** no **Título** ou no **Resumo** (ele precisa ver todas as linhas). Tipos: barras, barras horizontais, linhas e pizza.

- **Categoria**: expressão que nomeia cada barra/fatia/ponto (ex.: `F.loja`).
- **Valor** e **cálculo**: soma, contagem, média, mínimo ou máximo (sem valor, conta linhas).
- **Séries**: segunda dimensão opcional (barras agrupadas, várias linhas).
- Ordem, limite de categorias (o excedente de soma/contagem vira "Outros"), valores sobre as barras, legenda.

No PDF e no HTML o gráfico é vetorial. No **Excel** ele sai como tabela de dados.

## Tabela cruzada

Elemento **Tabela cruzada** no **Resumo**: escolha o campo das linhas, o das colunas e o valor (ex.: loja × forma de pagamento). Mostra totais por linha, por coluna e geral, e ocupa quantas linhas os dados pedirem, quebrando de página sozinha. No Excel, cada valor é uma célula numérica. Elementos do resumo posicionados acima dela saem antes; os de baixo, depois.

## Agendamentos

Em **Agendamentos**, o time de TI programa o envio de um relatório por e-mail:

- **Recorrência**: todo dia, dias úteis, dias da semana, uma vez por mês (dia 1–28 ou último dia) ou expressão cron de 5 campos; fuso horário próprio; intervalo mínimo de 5 minutos.
- **Sempre a versão publicada**, em nome de quem criou o agendamento.
- **Datas relativas** nos filtros de data, resolvidas a cada envio: `@hoje`, `@ontem`, `@amanha`, `@inicio_semana`, `@inicio_mes`, `@fim_mes`, `@inicio_mes_anterior`, `@fim_mes_anterior`, `@inicio_ano`, `@hoje-N`, `@hoje+N`.
- **Entrega**: o arquivo (PDF ou Excel) segue em anexo. Falhas de geração ou de envio ficam registradas na lista, e o dono do agendamento é avisado por e-mail quando a geração falha.
- Requer um servidor SMTP configurado (ver [INSTALACAO.md](INSTALACAO.md)).

## Permissões

| Papel | Pode |
|---|---|
| **Administrador** | tudo, incluindo usuários |
| **TI (designer)** | conexões, datasets, relatórios, versões, permissões por relatório, agendamentos |
| **Usuário** | executar os relatórios publicados que lhe foram liberados |

Relatórios podem ser liberados para todos os usuários ou para usuários específicos. Um relatório inacessível responde como inexistente.
