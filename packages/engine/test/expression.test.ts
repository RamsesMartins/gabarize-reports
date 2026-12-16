import { describe, expect, it } from 'vitest';
import { compileExpression, evalInterpolation, ExpressionError, parseInterpolation } from '../src';

const scope = { F: { a: 2, b: 3, nome: 'Ana', nested: { x: 1 } }, P: { min: 10 }, V: { total: 1234.5 } };
const run = (s: string) => compileExpression(s)(scope);

describe('expressões', () => {
  it('aritmética, comparação e ternário', () => {
    expect(run('F.a * F.b + 1')).toBe(7);
    expect(run('F.a > 1 && F.b < 5')).toBe(true);
    expect(run('F.a > P.min ? "alto" : "baixo"')).toBe('baixo');
  });

  it('acesso aninhado e inexistente', () => {
    expect(run('F.nested.x')).toBe(1);
    expect(run('F.nada.x')).toBeUndefined();
    expect(run('F["nome"]')).toBe('Ana');
  });

  it('funções de formatação (pt-BR)', () => {
    expect(run('fmtNumber(V.total, 2)')).toBe('1.234,50');
    expect(run('fmtDate("2026-03-09")')).toBe('09/03/2026');
    expect(run('fmtDate("2026-03-09", "yyyy/MM")')).toBe('2026/03');
    expect(run('upper(F.nome)')).toBe('ANA');
    expect(run('coalesce(F.nada, "x")')).toBe('x');
  });

  it('bloqueia escape do sandbox', () => {
    expect(() => run('F.constructor')).toThrow(ExpressionError);
    expect(() => run('F.__proto__')).toThrow(ExpressionError);
    expect(() => run('process.exit(1)')).toThrow(ExpressionError);
    expect(() => run('F.nome.toUpperCase()')).toThrow(ExpressionError);
    expect(() => run('globalThis')).toThrow(ExpressionError);
    expect(() => run('eval("1")')).toThrow(ExpressionError);
  });

  it('erro de sintaxe é reportado na compilação', () => {
    expect(() => compileExpression('F.a +')).toThrow(ExpressionError);
  });

  it('interpolação mantém o valor tipado quando é uma única expressão', () => {
    const one = evalInterpolation(parseInterpolation('{{ F.a }}'), scope);
    expect(one.raw).toBe(2);
    const mixed = evalInterpolation(parseInterpolation('Olá {{ F.nome }}!'), scope);
    expect(mixed.text).toBe('Olá Ana!');
  });
});
