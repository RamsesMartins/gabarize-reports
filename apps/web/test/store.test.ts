import { beforeEach, describe, expect, it } from 'vitest';
import * as M from '../src/designer/model';
import { isDirty, useDesigner } from '../src/designer/store';

const fresh = () =>
  M.loadTemplate({
    schemaVersion: 1,
    name: 'T',
    bands: { detail: { height: 20, elements: [{ type: 'text', x: 10, y: 2, width: 100, height: 16, text: 'a' }] } },
  });
const S = () => useDesigner.getState();
const firstId = () => M.getBand(S().template, 'detail')!.elements[0]!.id!;

beforeEach(() => S().load(fresh(), null));

describe('histórico', () => {
  it('desfaz e refaz; nova edição descarta o "refazer"', () => {
    const id = firstId();
    S().patchElement(id, { text: 'b' }, 'k1');
    S().edit((d) => M.addBand(d, 'summary'));
    expect(M.getBand(S().template, 'summary')).toBeDefined();
    S().undo();
    expect(M.getBand(S().template, 'summary')).toBeUndefined();
    S().undo();
    expect((M.locate(S().template, id)!.element as M.TextEl).text).toBe('a');
    S().redo();
    expect((M.locate(S().template, id)!.element as M.TextEl).text).toBe('b');
    S().edit((d) => M.addBand(d, 'title'));
    expect(S().future).toHaveLength(0);
  });

  it('edições seguidas com a mesma chave viram um único passo (arrastar/digitar)', () => {
    const id = firstId();
    for (let i = 1; i <= 20; i++) S().setBox(id, { x: 10 + i }, `drag:${id}`);
    expect(M.locate(S().template, id)!.element.x).toBe(30);
    S().undo();
    expect(M.locate(S().template, id)!.element.x).toBe(10);
    expect(S().past).toHaveLength(0);
  });

  it('edição sem efeito não polui o histórico; dirty e markSaved', () => {
    expect(isDirty(S())).toBe(false);
    S().edit(() => {});
    expect(S().past).toHaveLength(0);
    S().patchElement(firstId(), { text: 'novo' });
    expect(isDirty(S())).toBe(true);
    S().markSaved({ latestVersion: 2 });
    expect(isDirty(S())).toBe(false);
  });

  it('desfazer remove da seleção o que deixou de existir', () => {
    S().addElement('detail', M.makeElement('rect', { x: 0, y: 0 }));
    const id = (S().selection as { id: string }).id;
    S().undo();
    expect(M.locate(S().template, id)).toBeUndefined();
    expect(S().selection).toEqual({ kind: 'none' });
  });

  it('limita o histórico', () => {
    for (let i = 0; i < 130; i++) S().edit((d) => { d.name = `n${i}`; });
    expect(S().past.length).toBe(100);
  });
});

describe('edição de elementos', () => {
  it('addElement seleciona o novo; delete, duplicar, copiar/colar', () => {
    const el = M.makeElement('text', { x: 20, y: 4 });
    S().addElement('detail', el);
    expect(S().selection).toEqual({ kind: 'element', id: el.id });

    S().duplicateSelected();
    const dupId = (S().selection as { id: string }).id;
    expect(dupId).not.toBe(el.id);
    expect(M.locate(S().template, dupId)!.element).toMatchObject({ x: 28, y: 12 });

    S().copySelected();
    S().select({ kind: 'band', key: 'detail' });
    S().paste();
    expect(M.getBand(S().template, 'detail')!.elements).toHaveLength(4);

    S().deleteSelected();
    expect(M.getBand(S().template, 'detail')!.elements).toHaveLength(3);
    expect(S().selection).toEqual({ kind: 'none' });
  });

  it('setBox respeita a banda e a página; nudge move em passos', () => {
    const id = firstId();
    S().setBox(id, { x: -50, y: 500, width: 5000 });
    const e = M.locate(S().template, id)!.element;
    expect(e.x).toBe(0);
    expect(e.width).toBeCloseTo(M.contentWidth(S().template), 1);
    expect(e.y + e.height).toBeLessThanOrEqual(20 + 0.01);

    S().setBox(id, { x: 10, y: 2, width: 100, height: 16 });
    S().select({ kind: 'element', id });
    S().nudge(1, 0); S().nudge(1, 0); S().nudge(10, 0);
    expect(M.locate(S().template, id)!.element.x).toBe(22);
  });

  it('redimensionar uma linha preserva altura 0', () => {
    const line = M.makeElement('line', { x: 0, y: 5 });
    S().addElement('detail', line);
    S().setBox(line.id!, { width: 200 });
    expect(M.locate(S().template, line.id!)!.element).toMatchObject({ width: 200, height: 0 });
  });
});
