// Popula a base "varejo" com dados simulados e reproduzíveis (mesma semente = mesmos dados).
// Uso: node deploy/mysql-varejo/seed.mjs   (MYSQL_PORT padrão 53307)
import mysql from 'mysql2/promise';

let s = 20260101;
const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + rnd() * (b - a);
const int = (a, b) => Math.floor(between(a, b + 1));
const money = (n) => Math.round(n * 100) / 100;
const weighted = (pairs) => { let r = rnd() * pairs.reduce((x, [, w]) => x + w, 0); for (const [v, w] of pairs) if ((r -= w) <= 0) return v; return pairs[0][0]; };
const pad = (n, l = 2) => String(n).padStart(l, '0');
const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDT = (d) => `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

const conn = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.MYSQL_PORT ?? 53307), user: 'root', password: 'root_varejo', database: 'varejo', multipleStatements: false });
async function insert(table, cols, rows, size = 1000) {
  for (let i = 0; i < rows.length; i += size) await conn.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ?`, [rows.slice(i, i + size)]);
}
const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM lojas');
if (n > 0) { console.log('Base já populada; nada a fazer (apague o volume para recriar).'); await conn.end(); process.exit(0); }

// ───── lojas ─────
const lojas = [
  ['Gabarize Hiper Centro', 'São Paulo', 'SP', 'hipermercado', '2009-03-14'],
  ['Gabarize Super Pinheiros', 'São Paulo', 'SP', 'supermercado', '2013-08-02'],
  ['Gabarize Super Campinas', 'Campinas', 'SP', 'supermercado', '2016-05-20'],
  ['Gabarize Express Savassi', 'Belo Horizonte', 'MG', 'express', '2019-11-09'],
  ['Gabarize Super Copacabana', 'Rio de Janeiro', 'RJ', 'supermercado', '2015-02-27'],
  ['Gabarize Express Batel', 'Curitiba', 'PR', 'express', '2021-06-18'],
];
await insert('lojas', ['nome', 'cidade', 'uf', 'tipo', 'inaugurada_em'], lojas);
const lojaPeso = [[1, 30], [2, 20], [3, 15], [4, 8], [5, 20], [6, 7]]; // participação nas vendas

// ───── categorias e produtos ─────
const CAT = {
  Alimentos: { 'Mercearia': [['Arroz Branco 5kg', 22, 32], ['Feijão Carioca 1kg', 6, 10], ['Macarrão Espaguete 500g', 3.2, 6], ['Açúcar Refinado 1kg', 3.5, 5.5], ['Óleo de Soja 900ml', 6, 9.5], ['Farinha de Trigo 1kg', 4, 6.5], ['Sal Refinado 1kg', 1.8, 3.2], ['Café Torrado 500g', 14, 24], ['Molho de Tomate 340g', 2.2, 4.2], ['Azeite Extra Virgem 500ml', 24, 42], ['Biscoito Recheado 130g', 2, 3.8], ['Cereal Matinal 300g', 8, 14]],
    'Hortifruti': [['Banana Prata kg', 4, 7.5], ['Maçã Fuji kg', 7, 12], ['Tomate kg', 5, 9], ['Batata Inglesa kg', 4, 7], ['Cebola kg', 3.5, 6], ['Alface Crespa un', 2, 4], ['Laranja Pera kg', 3, 5.5], ['Cenoura kg', 3, 5.5]],
    'Açougue': [['Contrafilé kg', 38, 62], ['Peito de Frango kg', 12, 20], ['Carne Moída kg', 26, 40], ['Linguiça Toscana kg', 16, 27], ['Filé de Tilápia kg', 28, 45]],
    'Laticínios': [['Leite Integral 1L', 4, 6.5], ['Queijo Mussarela kg', 32, 52], ['Iogurte Natural 170g', 1.8, 3.6], ['Manteiga 200g', 9, 15], ['Requeijão 200g', 5, 9], ['Presunto Fatiado kg', 24, 40]],
    'Padaria': [['Pão Francês kg', 9, 17], ['Pão de Forma 500g', 5, 9], ['Bolo de Cenoura un', 8, 16], ['Rosca Doce un', 6, 12]] },
  Bebidas: { 'Refrigerantes e Sucos': [['Refrigerante Cola 2L', 5, 9.5], ['Suco de Laranja 1L', 4.5, 8.5], ['Água Mineral 1,5L', 1.2, 2.8], ['Energético 269ml', 5, 9.5]],
    'Cervejas e Vinhos': [['Cerveja Pilsen Lata 350ml', 2.6, 4.9], ['Cerveja Long Neck 330ml', 3.4, 6.5], ['Vinho Tinto 750ml', 28, 55], ['Espumante 750ml', 32, 60]] },
  Limpeza: { 'Limpeza Geral': [['Detergente 500ml', 1.5, 3], ['Sabão em Pó 1,6kg', 14, 24], ['Amaciante 2L', 9, 16], ['Água Sanitária 2L', 3, 6], ['Desinfetante 2L', 5, 9.5], ['Esponja Multiuso 3un', 3, 6.5]] },
  Higiene: { 'Higiene Pessoal': [['Sabonete 90g', 1.2, 2.8], ['Shampoo 350ml', 9, 17], ['Creme Dental 90g', 2.5, 5.5], ['Papel Higiênico 12un', 12, 21], ['Desodorante Aerosol 150ml', 8, 15]] },
  'Eletrônicos': { 'Celulares e Acessórios': [['Smartphone 128GB', 900, 1399], ['Smartphone 256GB', 1500, 2299], ['Carregador Turbo USB-C', 28, 59.9], ['Fone de Ouvido Bluetooth', 55, 119.9], ['Capa Protetora Celular', 12, 34.9]],
    'Informática': [['Notebook 15" 8GB', 2100, 3199], ['Mouse Sem Fio', 25, 59.9], ['Teclado USB', 35, 79.9], ['Pen Drive 64GB', 22, 49.9], ['Monitor 24"', 580, 899]],
    'Áudio e Vídeo': [['Smart TV 43" 4K', 1500, 2299], ['Smart TV 55" 4K', 2200, 3299], ['Caixa de Som Bluetooth', 90, 199], ['Soundbar 2.1', 380, 649]],
    'Eletrodomésticos': [['Liquidificador 700W', 85, 169], ['Air Fryer 4L', 210, 399], ['Micro-ondas 20L', 360, 589], ['Ferro a Vapor', 70, 139], ['Ventilador de Mesa', 95, 179]] },
};
const categorias = [], produtosDef = [];
for (const [dep, cats] of Object.entries(CAT)) for (const [cat, prods] of Object.entries(cats)) { categorias.push([cat, dep]); prods.forEach((p) => produtosDef.push({ cat, dep, p })); }
await insert('categorias', ['nome', 'departamento'], categorias);
const catId = Object.fromEntries(categorias.map(([nome], i) => [nome, i + 1]));

const FORN = ['Distribuidora Alvorada', 'Atacadão Sul Alimentos', 'Frigorífico Boi Forte', 'Laticínios Vale Verde', 'Bebidas Brasil', 'Hortifruti Terra Boa', 'Limpa Mais Indústria', 'HigiPlus Cosméticos', 'TechImport Brasil', 'Eletro Norte Distribuição', 'MegaInfo Comércio', 'Panificadora Pão Quente'];
const UFS = [['São Paulo', 'SP'], ['Campinas', 'SP'], ['Belo Horizonte', 'MG'], ['Curitiba', 'PR'], ['Manaus', 'AM'], ['Joinville', 'SC']];
await insert('fornecedores', ['nome', 'cnpj', 'cidade', 'uf'], FORN.map((n) => { const c = pick(UFS); return [n, `${pad(int(10, 99))}.${pad(int(100, 999), 3)}.${pad(int(100, 999), 3)}/0001-${pad(int(10, 99))}`, c[0], c[1]]; }));
const fornPorDep = { Alimentos: [1, 2, 3, 4, 6, 12], Bebidas: [5, 2], Limpeza: [7], Higiene: [8], 'Eletrônicos': [9, 10, 11] };
const produtos = produtosDef.map((d, i) => {
  const custo = money(d.p[1] * between(0.95, 1.05)), venda = money(d.p[2] * between(0.97, 1.03));
  return { id: i + 1, dep: d.dep, cat: d.cat, custo, venda, row: [`${d.dep.slice(0, 3).toUpperCase()}-${pad(i + 1, 4)}`, d.p[0], catId[d.cat], pick(fornPorDep[d.dep]), custo, venda, i % 41 === 0 ? 0 : 1] };
});
await insert('produtos', ['sku', 'nome', 'categoria_id', 'fornecedor_id', 'preco_custo', 'preco_venda', 'ativo'], produtos.map((p) => p.row));

// ───── clientes ─────
const NOMES = ['Ana', 'Bruno', 'Carla', 'Diego', 'Eduarda', 'Felipe', 'Gabriela', 'Henrique', 'Isabela', 'João', 'Karina', 'Lucas', 'Mariana', 'Nicolas', 'Olívia', 'Paulo', 'Rafaela', 'Samuel', 'Tatiane', 'Vinícius', 'Aline', 'Caio', 'Débora', 'Eduardo', 'Fernanda', 'Gustavo', 'Helena', 'Igor', 'Juliana', 'Leonardo'];
const SOBR = ['Silva', 'Santos', 'Oliveira', 'Souza', 'Rodrigues', 'Ferreira', 'Alves', 'Pereira', 'Lima', 'Gomes', 'Costa', 'Ribeiro', 'Martins', 'Carvalho', 'Almeida', 'Lopes', 'Araújo', 'Barbosa', 'Nascimento', 'Moreira'];
const cidadesLoja = lojas.map((l) => [l[1], l[2]]);
const hoje = new Date('2026-12-16T00:00:00');
const dia = (d, n) => new Date(d.getTime() + n * 86400000);
const nomeCompleto = () => `${pick(NOMES)} ${pick(SOBR)} ${pick(SOBR)}`;
const clientes = Array.from({ length: 1200 }, () => { const c = pick(cidadesLoja); return [nomeCompleto(), `${pad(int(100, 999), 3)}.${pad(int(100, 999), 3)}.${pad(int(100, 999), 3)}-${pad(int(10, 99))}`, c[0], c[1], fmtDate(dia(hoje, -int(10, 1500))), rnd() < 0.55 ? 1 : 0]; });
await insert('clientes', ['nome', 'cpf', 'cidade', 'uf', 'data_cadastro', 'fidelidade'], clientes);

// ───── funcionários ─────
const CARGOS = [['Operador de Caixa', 2100, 40], ['Repositor', 1900, 25], ['Açougueiro', 2600, 8], ['Padeiro', 2400, 6], ['Vendedor Eletrônicos', 2800, 10], ['Gerente de Loja', 7800, 3], ['Fiscal de Loja', 2300, 5]];
const funcionarios = [];
lojas.forEach((l, li) => { const qtd = l[3] === 'hipermercado' ? 26 : l[3] === 'express' ? 9 : 16; for (let k = 0; k < qtd; k++) { const c = k === 0 ? CARGOS[5] : weighted(CARGOS.filter((x) => x[0] !== 'Gerente de Loja').map((x) => [x, x[2]])); funcionarios.push([nomeCompleto(), c[0], li + 1, fmtDate(dia(hoje, -int(60, 3600))), money(c[1] * between(0.95, 1.2))]); } });
await insert('funcionarios', ['nome', 'cargo', 'loja_id', 'data_admissao', 'salario'], funcionarios);
const caixasPorLoja = {};
funcionarios.forEach((f, i) => { if (['Operador de Caixa', 'Vendedor Eletrônicos'].includes(f[1])) (caixasPorLoja[f[2]] ??= []).push(i + 1); });

// ───── estoque ─────
const estoque = [];
for (let l = 1; l <= lojas.length; l++) for (const p of produtos) { if (lojas[l - 1][3] === 'express' && p.dep === 'Eletrônicos' && p.venda > 500) continue; const min = p.dep === 'Eletrônicos' ? int(2, 6) : int(20, 80); estoque.push([l, p.id, rnd() < 0.12 ? int(0, Math.max(1, min - 1)) : int(min, min * 5), min]); }
await insert('estoque', ['loja_id', 'produto_id', 'quantidade', 'estoque_minimo'], estoque);

// ───── vendas e itens (jan–dez/2026) ─────
const inicio = new Date('2026-01-01T00:00:00');
const dias = Math.round((hoje - inicio) / 86400000) + 1;
const PAG = [['Pix', 28], ['Cartão de crédito', 30], ['Cartão de débito', 22], ['Dinheiro', 10], ['Vale-alimentação', 10]];
const pesoDep = (cli) => [['Alimentos', 70], ['Bebidas', 18], ['Limpeza', 8], ['Higiene', 8], ['Eletrônicos', cli ? 2.5 : 2]];
const porDep = Object.groupBy(produtos.filter((p) => p.row[6] === 1), (p) => p.dep);
let vendaId = 0, nVendas = 0, nItens = 0;
let vendasBuf = [], itensBuf = [];
async function flush() {
  if (vendasBuf.length) { await insert('vendas', ['id', 'loja_id', 'cliente_id', 'funcionario_id', 'data_hora', 'forma_pagamento', 'desconto', 'total'], vendasBuf, 2000); vendasBuf = []; }
  if (itensBuf.length) { await insert('itens_venda', ['venda_id', 'produto_id', 'quantidade', 'preco_unitario', 'desconto'], itensBuf, 3000); itensBuf = []; }
}
for (let d = 0; d < dias; d++) {
  const data = dia(inicio, d);
  const dow = data.getDay(), mes = data.getMonth();
  const sazonal = (mes === 11 ? 1.5 : mes === 10 ? 1.25 : mes === 4 ? 1.1 : 1) * (dow === 6 ? 1.45 : dow === 0 ? 1.2 : dow === 5 ? 1.2 : 1);
  for (const [lojaId, peso] of lojaPeso) {
    const nDia = Math.round(peso * 0.55 * sazonal * between(0.85, 1.15));
    for (let v = 0; v < nDia; v++) {
      vendaId++;
      const cliente = rnd() < 0.6 ? int(1, clientes.length) : null;
      const hora = weighted([[8, 4], [9, 6], [10, 8], [11, 9], [12, 8], [13, 6], [14, 5], [15, 6], [16, 8], [17, 12], [18, 14], [19, 12], [20, 7], [21, 3]]);
      const dt = new Date(data); dt.setHours(hora, int(0, 59), int(0, 59));
      const pag = weighted(PAG);
      const nIt = Math.max(1, Math.round(between(1, 9) * (lojas[lojaId - 1][3] === 'express' ? 0.6 : 1)));
      let total = 0, descVenda = 0;
      const usados = new Set();
      for (let k = 0; k < nIt; k++) {
        const dep = weighted(pesoDep(cliente));
        const p = pick(porDep[dep]); if (usados.has(p.id)) continue; usados.add(p.id);
        const eletro = dep === 'Eletrônicos';
        const qtd = eletro ? (rnd() < 0.9 ? 1 : 2) : p.cat === 'Hortifruti' || p.cat === 'Açougue' ? money(between(0.3, 2.5)) : int(1, 4);
        const promo = rnd() < 0.12 ? money(p.venda * between(0.05, 0.2)) : 0;
        const unit = money(p.venda - promo);
        itensBuf.push([vendaId, p.id, qtd, unit, 0]); nItens++;
        total += qtd * unit; descVenda += qtd * promo;
      }
      if (!usados.size) { vendaId--; continue; }
      const fid = cliente && clientes[cliente - 1][5] ? money(total * 0.02) : 0;
      vendasBuf.push([vendaId, lojaId, cliente, pick(caixasPorLoja[lojaId]), fmtDT(dt), pag, money(descVenda + fid), money(total - fid)]); nVendas++;
    }
  }
  if (vendasBuf.length > 4000) await flush();
}
await flush();
const [[r]] = await conn.query('SELECT (SELECT COUNT(*) FROM vendas) v, (SELECT COUNT(*) FROM itens_venda) i, (SELECT ROUND(SUM(total)) FROM vendas) t, (SELECT COUNT(*) FROM produtos) p, (SELECT COUNT(*) FROM clientes) c');
console.log(`Pronto: ${r.v} vendas, ${r.i} itens, ${r.p} produtos, ${r.c} clientes, faturamento R$ ${r.t}`);
await conn.end();
