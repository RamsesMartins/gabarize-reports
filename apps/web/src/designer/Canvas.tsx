import { Fragment, useRef, type CSSProperties, type DragEvent, type PointerEvent as RPE } from 'react';
import { useConfirm } from '../components/feedback';
import { layoutChart } from '@gabarize/engine/chart';
import * as M from './model';
import type { BandKey, Element, Template, TextEl } from './model';
import { useDesigner } from './store';

export const DND_TYPE = 'application/x-gz';
export type DndPayload = { kind: 'field'; field: { name: string; type: string } } | { kind: 'tool'; tool: M.ElementKind };

const DEFAULT_FONT = 10;
const DEFAULT_PAD = 2;

function styleOf(t: Template, el: Element) {
  if (el.type === 'text') return { ...(el.styleRef ? t.styles[el.styleRef] : {}), ...el.style };
  if (el.type === 'rect') return el.style ?? {};
  return {};
}

function boxCss(el: Element, z: number): CSSProperties {
  const hit = el.type === 'line' && el.height === 0;
  return { left: el.x * z, top: el.y * z - (hit ? 4 : 0), width: el.width * z, height: hit ? 8 : el.height * z };
}

function Tokens({ text }: { text: string }) {
  const parts = text.split(/(\{\{[\s\S]+?\}\})/g);
  return <>{parts.map((p, i) => (p.startsWith('{{') ? <span key={i} className="tok">{p.slice(2, -2).trim()}</span> : <Fragment key={i}>{p}</Fragment>))}</>;
}

const HANDLES: M.Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const SAMPLE = {
  categories: ['A', 'B', 'C', 'D', 'E'],
  series: [{ name: 'Série 1', values: [42, 65, 31, 80, 54] }, { name: 'Série 2', values: [30, 48, 52, 60, 38] }],
};
/** Desenho de exemplo (o designer não tem os dados): mostra tipo, título, legenda e proporções. */
function ChartSample({ el }: { el: Extract<Element, { type: 'chart' }> }) {
  const data = { categories: SAMPLE.categories, series: el.series ? SAMPLE.series : SAMPLE.series.slice(0, 1) };
  const prims = layoutChart({ chartType: el.chartType, title: el.title, showValues: el.showValues, legend: el.legend, decimals: el.decimals }, data, el.width, el.height);
  return (
    <svg width="100%" height="100%" viewBox={`0 0 ${el.width} ${el.height}`} preserveAspectRatio="none" fontFamily="Helvetica,Arial,sans-serif" style={{ pointerEvents: 'none' }} aria-hidden>
      {prims.map((p, i) => {
        switch (p.t) {
          case 'rect': return <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} fill={p.fill} />;
          case 'line': return <line key={i} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={p.stroke} strokeWidth={p.sw} />;
          case 'poly': return <polyline key={i} points={p.pts.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={p.stroke} strokeWidth={p.sw} />;
          case 'circle': return <circle key={i} cx={p.cx} cy={p.cy} r={p.r} fill={p.fill} />;
          case 'path': return <path key={i} d={p.d} fill={p.fill} />;
          case 'text': return <text key={i} x={p.x} y={p.y} fontSize={p.size} textAnchor={p.anchor} dominantBaseline="middle" fill={p.color} fontWeight={p.bold ? 700 : 400}>{p.s}</text>;
        }
      })}
      <text x={el.width - 4} y={el.height - 4} fontSize={7} textAnchor="end" fill="#9ca3af">exemplo</text>
    </svg>
  );
}

function ElementView({ el, bandKey }: { el: Element; bandKey: BandKey }) {
  const t = useDesigner((s) => s.template);
  const zoom = useDesigner((s) => s.zoom);
  const grid = useDesigner((s) => s.grid);
  const selected = useDesigner((s) => s.selection.kind === 'element' && s.selection.id === el.id);
  const drag = useRef<{ mode: 'move' | M.Handle; sx: number; sy: number; box: M.Box; moved: boolean } | null>(null);

  const start = (e: RPE, mode: 'move' | M.Handle) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = useDesigner.getState();
    st.select({ kind: 'element', id: el.id! });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, box: { x: el.x, y: el.y, width: el.width, height: el.height }, moved: false };
  };
  const move = (e: RPE) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.sx) / zoom, dy = (e.clientY - d.sy) / zoom;
    if (!d.moved && Math.hypot(dx, dy) * zoom < 3) return; // clique simples não gera histórico
    d.moved = true;
    const { setBox } = useDesigner.getState();
    if (d.mode === 'move') {
      setBox(el.id!, { x: M.snapValue(d.box.x + dx, grid.size, grid.snap), y: M.snapValue(d.box.y + dy, grid.size, grid.snap) }, `drag:${el.id}`);
    } else {
      const handle = el.type === 'line' ? d.mode : d.mode;
      const b = M.resizeBox(d.box, handle, dx, el.type === 'line' ? 0 : dy, { on: grid.snap, size: grid.size }, { w: 4, h: el.type === 'line' ? 0 : 4 });
      setBox(el.id!, el.type === 'line' ? { x: b.x, width: b.width } : b, `resize:${el.id}`);
    }
  };
  const end = (e: RPE) => {
    drag.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
  };

  let inner: React.ReactNode = null;
  let css: CSSProperties = {};
  if (el.type === 'text' || el.type === 'rect') {
    const s = styleOf(t, el);
    css = {
      background: s.background,
      border: s.borderWidth ? `${Math.max(1, s.borderWidth * zoom)}px solid ${s.borderColor ?? '#000'}` : undefined,
    };
    if (el.type === 'text') {
      Object.assign(css, {
        fontSize: (s.fontSize ?? DEFAULT_FONT) * zoom, fontWeight: s.bold ? 700 : 400, fontStyle: s.italic ? 'italic' : 'normal',
        color: s.color ?? '#000', textAlign: s.align ?? 'left', padding: (s.padding ?? DEFAULT_PAD) * zoom,
        justifyContent: { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[s.valign ?? 'top'],
      });
      inner = <Tokens text={el.text || ' '} />;
    }
  } else if (el.type === 'line') {
    inner = (
      <svg width="100%" height="100%" preserveAspectRatio="none">
        <line x1="0" y1={el.height === 0 ? '50%' : 0} x2="100%" y2={el.height === 0 ? '50%' : '100%'} stroke={el.color} strokeWidth={Math.max(1, el.strokeWidth * zoom)} />
      </svg>
    );
  } else if (el.type === 'chart') {
    inner = <ChartSample el={el} />;
  } else if (el.type === 'crosstab') {
    inner = (
      <div className="xt-sample" style={{ fontSize: Math.max(7, el.fontSize * zoom) }} aria-hidden>
        <table>
          <thead><tr><th>{el.rowLabel ?? ''}</th><th>Col. 1</th><th>Col. 2</th>{el.showTotals && <th>Total</th>}</tr></thead>
          <tbody>
            <tr><td>Linha A</td><td>10</td><td>20</td>{el.showTotals && <td>30</td>}</tr>
            <tr><td>Linha B</td><td>15</td><td>5</td>{el.showTotals && <td>20</td>}</tr>
          </tbody>
        </table>
        <em>Tabela cruzada · cresce com os dados</em>
      </div>
    );
  } else {
    inner = <span className="img-ph">🖼 Imagem{el.src ? <em><Tokens text={el.src} /></em> : null}</span>;
  }

  const handles = el.type === 'line' ? (['w', 'e'] as M.Handle[]) : HANDLES;
  return (
    <div
      className={`el el-${el.type} ${selected ? 'sel' : ''} ${el.type === 'text' && (el as TextEl).stretch ? 'stretch' : ''}`}
      style={{ ...boxCss(el, zoom), ...css }}
      data-el={el.id} data-band={bandKey}
      onPointerDown={(e) => start(e, 'move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
    >
      {inner}
      {selected && handles.map((h) => (
        <i key={h} className={`h h-${h}`} onPointerDown={(e) => start(e, h)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
      ))}
    </div>
  );
}

function BandView({ entry }: { entry: M.BandEntry }) {
  const confirm = useConfirm();
  const t = useDesigner((s) => s.template);
  const zoom = useDesigner((s) => s.zoom);
  const grid = useDesigner((s) => s.grid);
  const selected = useDesigner((s) => s.selection.kind === 'band' && s.selection.key === entry.key);
  const { select, edit, addElement } = useDesigner.getState();
  const w = M.contentWidth(t);
  const body = useRef<HTMLDivElement>(null);
  const resizing = useRef<{ sy: number; h: number } | null>(null);

  const drop = (e: DragEvent) => {
    const raw = e.dataTransfer.getData(DND_TYPE);
    if (!raw) return;
    e.preventDefault();
    const p = JSON.parse(raw) as DndPayload;
    const r = body.current!.getBoundingClientRect();
    const at = { x: M.snapValue((e.clientX - r.left) / zoom, grid.size, grid.snap), y: M.snapValue((e.clientY - r.top) / zoom, grid.size, grid.snap) };
    const el = p.kind === 'field' ? M.fieldElement(p.field, at) : M.makeElement(p.tool, at);
    // mantém dentro da banda
    const c = M.clampBox(el, entry.band.height, w);
    addElement(entry.key, { ...el, ...c } as Element);
  };

  const rs = (e: RPE) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    resizing.current = { sy: e.clientY, h: entry.band.height };
    select({ kind: 'band', key: entry.key });
  };
  const rm = (e: RPE) => {
    const r = resizing.current;
    if (!r) return;
    const h = M.snapValue(r.h + (e.clientY - r.sy) / zoom, grid.size, grid.snap);
    edit((d) => M.setBandHeight(d, entry.key, h), `bh:${entry.key}`);
  };

  return (
    <div className={`band ${selected ? 'sel' : ''}`} data-band-key={entry.key}>
      <div className="band-head" onClick={() => select({ kind: 'band', key: entry.key })} title={entry.hint}>
        <span className="band-name">{entry.label}</span>
        <span className="band-dim">{entry.band.height} pt</span>
        {selected && (
          <button className="band-x" title="Remover banda" onClick={async (e) => {
            e.stopPropagation();
            if (entry.band.elements.length && !(await confirm({ title: `Remover a banda “${entry.label}”?`, message: `Os ${entry.band.elements.length} elementos dela também serão removidos. Você pode desfazer com Ctrl+Z.`, confirmLabel: 'Remover banda', danger: true }))) return;
            edit((d) => M.removeBand(d, entry.key));
            select({ kind: 'none' });
          }}>Remover</button>
        )}
      </div>
      <div
        ref={body}
        className={`band-body ${grid.show ? 'grid' : ''}`}
        style={{ width: w * zoom, height: entry.band.height * zoom, ['--g' as string]: `${grid.size * zoom}px` }}
        onPointerDown={() => select({ kind: 'band', key: entry.key })}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_TYPE)) e.preventDefault(); }}
        onDrop={drop}
      >
        {entry.band.elements.map((el) => <ElementView key={el.id} el={el} bandKey={entry.key} />)}
        <div className="band-grip" title="Arraste para ajustar a altura" onPointerDown={rs} onPointerMove={rm} onPointerUp={() => { resizing.current = null; }} />
      </div>
    </div>
  );
}

function Ruler({ width, zoom }: { width: number; zoom: number }) {
  const ticks = [];
  for (let x = 0; x <= width; x += 10) {
    const major = x % 50 === 0;
    ticks.push(<line key={x} x1={x * zoom + 0.5} x2={x * zoom + 0.5} y1={major ? 4 : 10} y2={16} />);
    if (major) ticks.push(<text key={`t${x}`} x={x * zoom + 3} y={10}>{x}</text>);
  }
  return <svg className="ruler" width={width * zoom + 1} height={17}>{ticks}</svg>;
}

export function Canvas() {
  const t = useDesigner((s) => s.template);
  const zoom = useDesigner((s) => s.zoom);
  const { select, edit } = useDesigner.getState();
  const { width } = M.pageSize(t);
  const m = t.page.margins;
  const entries = M.bandOrder(t);
  const missing = M.missingFixedBands(t);

  return (
    <div className="canvas-scroll" onPointerDown={(e) => { if (e.target === e.currentTarget) select({ kind: 'page' }); }}>
      <div className="paper" style={{ width: width * zoom, paddingLeft: m.left * zoom, paddingRight: m.right * zoom, paddingTop: 8 }} onPointerDown={(e) => { if (e.target === e.currentTarget) select({ kind: 'page' }); }}>
        <Ruler width={M.contentWidth(t)} zoom={zoom} />
        {entries.length === 0 && <div className="canvas-empty">Nenhuma banda. Adicione uma abaixo para começar — normalmente <b>Detalhe</b>.</div>}
        {entries.map((e) => <BandView key={e.key} entry={e} />)}
        <div className="add-bands">
          <span>Adicionar banda:</span>
          {missing.map((k) => (
            <button key={k} className="btn small" title={M.BAND_HINTS[k]} onClick={() => { edit((d) => M.addBand(d, k)); select({ kind: 'band', key: k }); }}>+ {M.BAND_LABELS[k].replace(/ \(.*\)/, '')}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
