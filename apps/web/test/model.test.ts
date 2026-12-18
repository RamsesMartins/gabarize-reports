import { describe, expect, it } from 'vitest';
import * as M from '../src/designer/model';

const base = () =>
  M.loadTemplate({
    schemaVersion: 1,
    name: 'T',
    fields: [{ name: 'produto', type: 'string' }, { name: 'valor', type: 'number' }, { name: 'dt', type: 'date' }],
    parameters: [{ name: 'ini', type: 'date', required: true }],
    variables: [{ name: 'total', calculation: 'sum', expression: 'F.valor' }],
    bands: {
      title: { height: 40, elements: [{ type: 'text', x: 0, y: 0, width: 200, height: 20, text: 'Relatório {{ P.ini }}' }] },
      detail: { height: 18, elements: [{ type: 'text', x: 0, y: 0, width: 150, height: 16, text: '{{ F.produto }}' }] },
    },
  });
const edit = (t: M.Template, fn: (d: M.Template) => void) => { const c = structuredClone(t); fn(c); return c; };

describe('bandas', () => {
  it('ordem de layout: título, cabeçalhos, grupos (início), detalhe, grupos (fim, de dentro p/ fora), resumo, rodapé, sem dados', () => {
    let t = base();
    t = edit(t, (d) => {
      M.addBand(d, 'summary'); M.addBand(d, 'pageFooter'); M.addBand(d, 'pageHeader'); M.addBand(d, 'noData'); M.addBand(d, 'columnHeader');
      M.addGroup(d, 'F.regiao', 'regiao'); M.addGroup(d, 'F.produto', 'produto');
    });
    expect(M.bandOrder(t).map((b) => b.key)).toEqual([
      'title', 'pageHeader', 'columnHeader',
      'group:regiao:header', 'group:produto:header',
      'detail',
      'group:produto:footer', 'group:regiao:footer',
      'summary', 'pageFooter', 'noData',
    ]);
  });

  it('adiciona, remove e redimensiona banda; altura mínima', () => {
    let t = base();
    expect(M.missingFixedBands(t)).toContain('summary');
    t = edit(t, (d) => M.addBand(d, 'summary'));
    expect(M.getBand(t, 'summary')!.height).toBe(M.DEFAULT_BAND_HEIGHT.summary);
    t = edit(t, (d) => M.setBandHeight(d, 'summary', 1));
    expect(M.getBand(t, 'summary')!.height).toBe(4);
    t = edit(t, (d) => M.removeBand(d, 'summary'));
    expect(M.getBand(t, 'summary')).toBeUndefined();
  });

  it('remover grupo desliga o reset por grupo das variáveis', () => {
    let t = base();
    t = edit(t, (d) => { M.addGroup(d, 'F.produto', 'g1'); d.variables[0]!.resetType = 'group'; d.variables[0]!.resetGroup = 'g1'; });
    t = edit(t, (d) => M.removeGroup(d, 'g1'));
    expect(t.groups).toHaveLength(0);
    expect(t.variables[0]).toMatchObject({ resetType: 'report' });
    expect(t.variables[0]!.resetGroup).toBeUndefined();
    expect(M.analyze(t).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('nomes de grupo e parâmetro não colidem', () => {
    const t = edit(base(), (d) => { M.addGroup(d, 'F.a'); M.addGroup(d, 'F.b'); M.addParameter(d); M.addParameter(d); });
    expect(t.groups.map((g) => g.name)).toEqual(['grupo', 'grupo2']);
    expect(t.parameters.map((p) => p.name)).toEqual(['ini', 'parametro', 'parametro2']);
  });
});

describe('página', () => {
  it('largura útil considera tamanho, orientação e margens', () => {
    const t = base();
    expect(M.contentWidth(t)).toBeCloseTo(523.28, 1);
    const land = edit(t, (d) => { d.page.orientation = 'landscape'; d.page.margins.left = 20; d.page.margins.right = 20; });
    expect(M.contentWidth(land)).toBeCloseTo(841.89 - 40, 1);
  });
});

describe('elementos', () => {
  it('toda carga garante ids únicos e estáveis', () => {
    const t = base();
    const ids = M.bandOrder(t).flatMap((b) => b.band.elements.map((e) => e.id));
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(JSON.stringify(M.ensureIds(structuredClone(t)))).toBe(JSON.stringify(t));
  });

  it('campo arrastado vira texto com formato do tipo', () => {
    const num = M.fieldElement({ name: 'valor', type: 'number' }, { x: 10, y: 2 }) as M.TextEl;
    expect(num).toMatchObject({ text: '{{ F.valor }}', format: 'number', x: 10, y: 2 });
    expect(num.style?.align).toBe('right');
    expect((M.fieldElement({ name: 'dt', type: 'date' }, { x: 0, y: 0 }) as M.TextEl).format).toBe('date');
    expect((M.fieldElement({ name: 'produto', type: 'string' }, { x: 0, y: 0 }) as M.TextEl).format).toBeUndefined();
  });

  it('adicionar, atualizar estilo (limpando vazios), mover entre bandas, ordenar e excluir', () => {
    let t = base();
    const el = M.makeElement('rect', { x: 5, y: 5 });
    t = edit(t, (d) => M.addElement(d, 'detail', el));
    expect(M.locate(t, el.id!)!.key).toBe('detail');

    t = edit(t, (d) => M.updateElementStyle(d, el.id!, { background: '#eeeeee', borderWidth: undefined as never }));
    expect((M.locate(t, el.id!)!.element as any).style).toMatchObject({ background: '#eeeeee', borderColor: '#374151' });
    expect((M.locate(t, el.id!)!.element as any).style.borderWidth).toBeUndefined();

    t = edit(t, (d) => { M.addBand(d, 'summary'); M.moveElementToBand(d, el.id!, 'summary'); });
    expect(M.locate(t, el.id!)!.key).toBe('summary');
    expect(M.getBand(t, 'detail')!.elements.some((e) => e.id === el.id)).toBe(false);

    t = edit(t, (d) => M.reorderElement(d, el.id!, 'back'));
    expect(M.getBand(t, 'summary')!.elements[0]!.id).toBe(el.id);

    t = edit(t, (d) => M.deleteElement(d, el.id!));
    expect(M.locate(t, el.id!)).toBeUndefined();
  });

  it('snap e limites', () => {
    expect(M.snapValue(12.4, 5, true)).toBe(10);
    expect(M.snapValue(13, 5, true)).toBe(15);
    expect(M.snapValue(12.34, 5, false)).toBe(12.3);
    expect(M.clampBox({ x: -10, y: -3, width: 50, height: 20 }, 18, 500)).toEqual({ x: 0, y: 0, width: 50, height: 20 });
    expect(M.clampBox({ x: 490, y: 0, width: 50, height: 10 }, 18, 500)).toMatchObject({ x: 450, width: 50 });
    expect(M.clampBox({ x: 0, y: 0, width: 900, height: 10 }, 18, 500).width).toBe(500);
    expect(M.clampBox({ x: 0, y: 0, width: 0, height: 0 }, 18, 500, 0)).toMatchObject({ width: 0.1, height: 0 });
  });
});

describe('diagnóstico', () => {
  it('um template válido não tem erros', () => {
    expect(M.analyze(base()).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('erro de sintaxe aponta o caminho e o alvo na tela', () => {
    let t = base();
    const id = M.getBand(t, 'detail')!.elements[0]!.id!;
    t = edit(t, (d) => M.updateElement(d, id, { text: '{{ F.produto + }}' }));
    const err = M.analyze(t).find((i) => i.level === 'error')!;
    expect(err.path).toBe('bands.detail.elements.0.text');
    expect(M.issueTarget(t, err.path)).toEqual({ band: 'detail', elementId: id });
  });

  it('avisa sobre campo, parâmetro e variável inexistentes (ignorando texto entre aspas)', () => {
    const t = edit(base(), (d) => M.updateElement(d, M.getBand(d, 'detail')!.elements[0]!.id!, { text: '{{ F.nada }} {{ P.x }} {{ V.y }} {{ "F.dentroDeTexto" }}' }));
    const warns = M.analyze(t).filter((i) => i.level === 'warning').map((i) => i.message);
    expect(warns).toEqual(['Campo "nada" não existe', 'Parâmetro "x" não existe', 'Variável "y" não existe']);
  });

  it('avisa elemento fora da página e fora da banda (stretch é tolerado)', () => {
    const t = edit(base(), (d) => {
      M.addElement(d, 'detail', M.makeElement('text', { x: 500, y: 0 }, { width: 100 } as never));
      M.addElement(d, 'detail', M.makeElement('text', { x: 0, y: 10 }, { height: 30 } as never));
      M.addElement(d, 'detail', M.makeElement('text', { x: 0, y: 10 }, { height: 30, stretch: true } as never));
    });
    const msgs = M.analyze(t).map((i) => i.message);
    expect(msgs.filter((m) => m.includes('largura'))).toHaveLength(1);
    expect(msgs.filter((m) => m.includes('altura da banda'))).toHaveLength(1);
  });

  it('mapeia caminhos de grupo e variável', () => {
    const t = edit(base(), (d) => { M.addGroup(d, 'F.produto', 'g'); M.addElement(d, 'group:g:header', M.makeElement('text', { x: 0, y: 0 })); });
    const id = M.getBand(t, 'group:g:header')!.elements[0]!.id;
    expect(M.issueTarget(t, 'groups.0.header.elements.0.text')).toEqual({ band: 'group:g:header', elementId: id });
    expect(M.issueTarget(t, 'groups.0.expression')).toEqual({ section: 'groups', index: 0 });
    expect(M.issueTarget(t, 'variables.0.expression')).toEqual({ section: 'variables', index: 0 });
  });

  it('usagesOf encontra onde um campo é usado', () => {
    expect(M.usagesOf(base(), 'F', 'produto')).toEqual(['bands.detail.elements.0.text']);
    expect(M.usagesOf(base(), 'P', 'ini')).toEqual(['bands.title.elements.0.text']);
  });
});

describe('autocompletar e expressões', () => {
  it('sugere campos, parâmetros, variáveis, builtins e funções', () => {
    const s = M.suggestions(base());
    expect(s.filter((x) => x.kind === 'field').map((x) => x.label)).toEqual(['F.produto', 'F.valor', 'F.dt']);
    expect(s.find((x) => x.label === 'P.ini')).toMatchObject({ kind: 'param', detail: 'date' });
    expect(s.find((x) => x.label === 'V.total')).toMatchObject({ kind: 'variable' });
    expect(s.map((x) => x.label)).toContain('PAGE_NUMBER');
    expect(s.find((x) => x.label === 'fmtNumber')).toMatchObject({ insert: 'fmtNumber(' });
  });

  it('expressionError: sintaxe, chaves desbalanceadas, vazio', () => {
    expect(M.expressionError('F.a + F.b', false)).toEqual([]);
    expect(M.expressionError('', false)).toEqual([]);
    expect(M.expressionError('F.a +', false)).toHaveLength(1);
    expect(M.expressionError('Olá {{ F.nome }}', true)).toEqual([]);
    const bad = M.expressionError('Olá {{ F.nome + }} e {{ F.ok }}', true);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.from).toBe(M.expressionError('Olá {{ F.nome + }}', true)[0]!.from);
    expect(M.expressionError('abc {{ F.a', true).length).toBeGreaterThan(0);
  });
});

describe('redimensionar por alça', () => {
  const box = { x: 100, y: 10, width: 50, height: 20 };
  const grid = { on: true, size: 5 };

  it('cada alça move só as suas bordas', () => {
    expect(M.resizeBox(box, 'e', 22, 99, grid)).toEqual({ x: 100, y: 10, width: 70, height: 20 });
    expect(M.resizeBox(box, 'w', -20, 0, grid)).toEqual({ x: 80, y: 10, width: 70, height: 20 });
    expect(M.resizeBox(box, 's', 0, 10, grid)).toEqual({ x: 100, y: 10, width: 50, height: 30 });
    expect(M.resizeBox(box, 'n', 0, -5, grid)).toEqual({ x: 100, y: 5, width: 50, height: 25 });
    expect(M.resizeBox(box, 'se', 10, 10, grid)).toEqual({ x: 100, y: 10, width: 60, height: 30 });
    expect(M.resizeBox(box, 'nw', -10, -5, grid)).toEqual({ x: 90, y: 5, width: 60, height: 25 });
  });

  it('encaixa na grade só as bordas que se movem', () => {
    expect(M.resizeBox({ x: 101, y: 10, width: 50, height: 20 }, 'e', 3, 0, grid)).toMatchObject({ x: 101, width: 54 });
    expect(M.resizeBox(box, 'e', 3, 0, { on: false, size: 5 }).width).toBe(53);
  });

  it('tamanho mínimo: a borda que se move para na oposta', () => {
    expect(M.resizeBox(box, 'e', -500, 0, grid)).toMatchObject({ x: 100, width: 4 });
    expect(M.resizeBox(box, 'w', 500, 0, grid)).toMatchObject({ x: 146, width: 4 });
    expect(M.resizeBox(box, 'n', 0, 500, grid)).toMatchObject({ y: 26, height: 4 });
  });
});

describe('renomear grupo', () => {
  it('atualiza as variáveis; rejeita nome inválido ou repetido', () => {
    let t = edit(base(), (d) => { M.addGroup(d, 'F.a', 'um'); M.addGroup(d, 'F.b', 'dois'); d.variables[0]!.resetType = 'group'; d.variables[0]!.resetGroup = 'um'; });
    const bad = structuredClone(t);
    expect(M.renameGroup(bad, 'um', 'dois')).toBe(false);
    expect(M.renameGroup(bad, 'um', '1x')).toBe(false);
    expect(M.renameGroup(bad, 'nao-existe', 'ok')).toBe(false);
    t = edit(t, (d) => { expect(M.renameGroup(d, 'um', 'regiao')).toBe(true); });
    expect(t.variables[0]!.resetGroup).toBe('regiao');
    expect(M.getBand(t, 'group:regiao:header')).toBeDefined();
    expect(M.analyze(t).filter((i) => i.level === 'error')).toEqual([]);
  });
});

describe('applySource', () => {
  it('troca os campos, declara os parâmetros novos e preserva os existentes', () => {
    const d = M.loadTemplate({ schemaVersion: 1, name: 'r', parameters: [{ name: 'regiao', type: 'string', required: false }], fields: [{ name: 'a', type: 'string' }, { name: 'b', type: 'number' }] });
    const r = M.applySource(d, [{ name: 'b', type: 'number' }, { name: 'c', type: 'date' }], ['regiao', 'data_inicio', 'fim']);
    expect(d.fields.map((f) => f.name)).toEqual(['b', 'c']);
    expect(d.parameters.map((p) => [p.name, p.type, p.required])).toEqual([['regiao', 'string', false], ['data_inicio', 'date', true], ['fim', 'date', true]]);
    expect(r).toEqual({ addedParams: ['data_inicio', 'fim'], removedFields: ['a'], addedFields: ['c'] });
  });
  it('ignora colunas com nome que não é identificador (ex.: "count(*)")', () => {
    const d = M.loadTemplate({ schemaVersion: 1, name: 'r' });
    M.applySource(d, [{ name: 'count(*)', type: 'number' }, { name: 'ok', type: 'string' }], []);
    expect(d.fields.map((f) => f.name)).toEqual(['ok']);
  });
});

describe('autoLayout', () => {
  const base = () => M.loadTemplate({ schemaVersion: 1, name: 'r', fields: [{ name: 'loja', type: 'string' }, { name: 'qtd', type: 'number' }, { name: 'dia', type: 'date' }] });
  it('monta cabeçalho e detalhe quando ainda estão vazios', () => {
    const d = base();
    expect(M.autoLayout(d, { qtd: 'int' })).toBe(true);
    expect(d.bands.columnHeader!.elements).toHaveLength(3);
    const det = d.bands.detail!.elements as any[];
    expect(det.map((e) => e.text)).toEqual(['{{ F.loja }}', '{{ F.qtd }}', '{{ F.dia }}']);
    expect(det[1]).toMatchObject({ format: 'integer', style: { align: 'right' } });
    expect(det[2].format).toBe('date');
    const last = det[2]; expect(last.x + last.width).toBeLessThanOrEqual(M.contentWidth(d) + 0.01);
  });
  it('não mexe num layout já desenhado', () => {
    const d = base();
    M.autoLayout(d);
    const before = JSON.stringify(d.bands);
    expect(M.autoLayout(d)).toBe(false);
    expect(JSON.stringify(d.bands)).toBe(before);
  });
});
