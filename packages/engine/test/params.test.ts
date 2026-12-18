import { describe, expect, it } from 'vitest';
import { ParameterError, coerceParameter, resolveParameters, validateTemplate } from '../src';

const tpl = (parameters: unknown[]) => {
  const r = validateTemplate({ schemaVersion: 1, name: 't', page: { size: 'A4', orientation: 'portrait', margins: { top: 20, right: 20, bottom: 20, left: 20 } }, fields: [], parameters, bands: {}, groups: [], variables: [], styles: {} });
  if (!r.template) throw new Error(JSON.stringify(r.issues));
  return r.template;
};

describe('parâmetros de seleção múltipla e lookup', () => {
  const t = tpl([
    { name: 'cats', type: 'string', multiple: true, lookup: { sql: 'SELECT id AS value, nome AS label FROM cat' } },
    { name: 'ids', type: 'number', multiple: true, required: true },
    { name: 'dia', type: 'date' },
  ]);
  it('aceita lista, valor solto e converte cada item', () => {
    expect(resolveParameters(t, { cats: ['a', 'b'], ids: ['1', '2,5'] })).toEqual({ cats: ['a', 'b'], ids: [1, 2.5], dia: null });
    expect(resolveParameters(t, { cats: 'x', ids: 3 })).toMatchObject({ cats: ['x'], ids: [3] });
  });
  it('opcional vazio vira lista vazia; obrigatório vazio é erro', () => {
    expect(resolveParameters(t, { ids: [7] }).cats).toEqual([]);
    expect(() => resolveParameters(t, { cats: ['a'], ids: [] })).toThrow(ParameterError);
  });
  it('item inválido é apontado e limite de itens é respeitado', () => {
    expect(() => resolveParameters(t, { ids: ['1', 'abc'] })).toThrow(/ids \(número inválido\)/);
    const p = t.parameters[1]!;
    expect('error' in coerceParameter(p, Array.from({ length: 1001 }, (_, i) => i))).toBe(true);
  });
  it('opções fixas valem para cada item da lista', () => {
    const o = tpl([{ name: 'u', type: 'string', multiple: true, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }]);
    expect(resolveParameters(o, { u: ['a', 'b'] }).u).toEqual(['a', 'b']);
    expect(() => resolveParameters(o, { u: ['a', 'z'] })).toThrow(/fora das opções/);
  });
});
