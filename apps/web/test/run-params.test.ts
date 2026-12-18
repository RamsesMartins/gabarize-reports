import { describe, expect, it } from 'vitest';
import * as R from '../src/run/params';

const defs: R.ParamDef[] = [
  { name: 'inicio', type: 'date', label: 'Data inicial', required: true },
  { name: 'fim', type: 'date', label: 'Data final', required: true },
  { name: 'loja', type: 'string' },
  { name: 'minimo', type: 'number', default: 10 },
  { name: 'so_ativos', type: 'boolean' },
];

describe('formulário de parâmetros', () => {
  it('valores iniciais: o último usado vence o padrão; vazio cai no padrão', () => {
    expect(R.initialValues(defs, { inicio: '2026-01-01', minimo: '' })).toEqual({ inicio: '2026-01-01', fim: '', loja: '', minimo: '10', so_ativos: '' });
  });

  it('converte tipos e omite os vazios opcionais', () => {
    const { params, errors } = R.buildParams(defs, { inicio: '2026-01-01', fim: '2026-03-31', loja: ' Centro ', minimo: '2,5', so_ativos: 'true' });
    expect(errors).toEqual({});
    expect(params).toEqual({ inicio: '2026-01-01', fim: '2026-03-31', loja: 'Centro', minimo: 2.5, so_ativos: true });
    expect(R.buildParams(defs, { inicio: '2026-01-01', fim: '2026-01-31' }).params).toEqual({ inicio: '2026-01-01', fim: '2026-01-31' });
  });

  it('erros por campo: obrigatório, número, data inexistente, boolean falso', () => {
    const r = R.buildParams(defs, { inicio: '', fim: '2026-02-30', minimo: 'abc', so_ativos: 'false' });
    expect(r.errors).toEqual({ inicio: 'Obrigatório', fim: 'Data inválida', minimo: 'Informe um número' });
    expect(r.params.so_ativos).toBe(false);
  });

  it('data final antes da inicial é recusada, igual é aceita', () => {
    expect(R.buildParams(defs, { inicio: '2026-03-10', fim: '2026-03-01' }).errors.fim).toBe('Deve ser igual ou posterior a Data inicial');
    expect(R.buildParams(defs, { inicio: '2026-03-10', fim: '2026-03-10' }).errors).toEqual({});
  });

  it('não confunde datas (ano bissexto)', () => {
    expect(R.buildParams(defs, { inicio: '2028-02-29', fim: '2028-02-29' }).errors).toEqual({});
    expect(R.buildParams(defs, { inicio: '2026-02-29', fim: '2026-03-01' }).errors.inicio).toBe('Data inválida');
  });
});

describe('textos do histórico', () => {
  it('resume parâmetros com rótulos e datas em pt-BR', () => {
    expect(R.summarizeParams(defs, { inicio: '2026-01-01', fim: '2026-03-31', so_ativos: true, extra: 3 })).toBe('Data inicial: 01/01/2026 · Data final: 31/03/2026 · So ativos: sim · extra: 3');
    // ordem dos filtros do relatório, não a do banco (que vem em ordem alfabética)
    expect(R.summarizeParams(defs, { fim: '2026-03-31', inicio: '2026-03-01' })).toBe('Data inicial: 01/03/2026 · Data final: 31/03/2026');
    expect(R.summarizeParams(defs, {})).toBe('sem parâmetros');
    expect(R.summarizeParams(defs, null)).toBe('—');
  });

  it('duração, tamanho e status', () => {
    expect(R.durationText('2026-01-01T10:00:00Z', '2026-01-01T10:00:00.450Z')).toBe('450 ms');
    expect(R.durationText('2026-01-01T10:00:00Z', '2026-01-01T10:00:03.200Z')).toBe('3,2 s');
    expect(R.durationText('2026-01-01T10:00:00Z', '2026-01-01T10:02:05Z')).toBe('2 min 5 s');
    expect(R.durationText(null, null)).toBe('—');
    expect(R.durationText('2026-01-01T10:00:10Z', '2026-01-01T10:00:00Z')).toBe('—');
    expect(R.bytesText(512)).toBe('512 B');
    expect(R.bytesText(2048)).toBe('2 KB');
    expect(R.bytesText(5 * 1048576)).toBe('5,0 MB');
    expect(R.isFinal('running')).toBe(false);
    expect(R.isFinal('canceled')).toBe(true);
  });

  it('busca ignora acento, caixa e ordem das palavras', () => {
    expect(R.matchesSearch('Vendas por região — faturamento mensal', 'REGIAO vendas')).toBe(true);
    expect(R.matchesSearch('Estoque abaixo do mínimo', 'minimo')).toBe(true);
    expect(R.matchesSearch('Estoque abaixo do mínimo', 'vendas')).toBe(false);
    expect(R.matchesSearch('qualquer', '   ')).toBe(true);
  });

  it('mensagens de erro amigáveis, com fallback para a original', () => {
    expect(R.friendlyError('TIMEOUT', 'x')).toContain('período menor');
    expect(R.friendlyError('SQL', 'Tabela inexistente')).toBe('Tabela inexistente');
    expect(R.friendlyError(null, null)).toBe('Não foi possível gerar o relatório.');
  });
});

describe('labelOf', () => {
  it('usa o rótulo do relatório quando existe', () => expect(R.labelOf({ name: 'ini', type: 'date', label: ' A partir de ' } as never)).toBe('A partir de'));
  it('sem rótulo, deixa o nome técnico legível', () => {
    expect(R.labelOf({ name: 'inicio', type: 'date' } as never)).toBe('Inicio');
    expect(R.labelOf({ name: 'data_inicio', type: 'date' } as never)).toBe('Data inicio');
    expect(R.labelOf({ name: 'lojaId', type: 'number' } as never)).toBe('Loja Id');
  });
});

describe('parâmetros de seleção múltipla e dependências', () => {
  const multi: R.ParamDef[] = [
    { name: 'regioes', type: 'string', multiple: true, lookup: { dependsOn: [] } },
    { name: 'lojas', type: 'number', multiple: true, required: true, lookup: { sql: 'SELECT id FROM loja WHERE $X{IN, regiao, regioes} AND x = $P{lojas}' } },
  ];
  it('dependsOn lê o servidor (dependsOn) ou a SQL do designer, sem o próprio nome', () => {
    expect(R.dependsOn(multi[0]!)).toEqual([]);
    expect(R.dependsOn(multi[1]!)).toEqual(['regioes']);
    expect(R.dependsOn({ name: 'a', type: 'string', lookup: { dependsOn: ['b'] } })).toEqual(['b']);
  });
  it('valores iniciais: lista salva, padrão como lista, texto salvo errado é normalizado', () => {
    expect(R.initialValues(multi, { regioes: ['sul', 'norte'] }).regioes).toEqual(['sul', 'norte']);
    expect(R.initialValues([{ name: 'x', type: 'string', multiple: true, default: 'a' }]).x).toEqual(['a']);
    expect(R.initialValues(multi, { regioes: 'sul' }).regioes).toEqual(['sul']);
    expect(R.initialValues([{ name: 'x', type: 'string' }], { x: ['a', 'b'] }).x).toBe('a');
  });
  it('buildParams converte cada item e exige ao menos uma opção quando obrigatório', () => {
    expect(R.buildParams(multi, { regioes: [], lojas: ['1', '2,5'] }).params).toEqual({ lojas: [1, 2.5] });
    expect(R.buildParams(multi, { regioes: [], lojas: [] }).errors.lojas).toBe('Escolha ao menos uma opção');
    expect(R.buildParams(multi, { regioes: [''], lojas: ['x'] }).errors.lojas).toBe('Informe um número');
    expect(R.buildParams(multi, { regioes: ['a', 'b'], lojas: ['1'] }).params.regioes).toEqual(['a', 'b']);
  });
  it('o resumo abrevia listas longas', () => {
    expect(R.summarizeParams(multi, { regioes: ['a', 'b'] })).toBe('Regioes: a, b');
    expect(R.summarizeParams(multi, { regioes: ['a', 'b', 'c', 'd', 'e'] })).toBe('Regioes: a, b, c +2');
  });
});
