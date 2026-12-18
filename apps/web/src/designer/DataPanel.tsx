import { useState } from 'react';
import { api, errorText } from '../api';
import { useConfirm, useToast } from '../components/feedback';
import { ExpressionEditor } from './ExpressionEditor';
import { StyleFields } from './StyleFields';
import * as M from './model';
import { DND_TYPE, type DndPayload } from './Canvas';
import { sourceToSave, useDesigner } from './store';
import { Row, Seg, Toggle } from './ui';

type Tab = 'fields' | 'params' | 'vars' | 'groups' | 'styles';

const TYPE_ICON: Record<string, string> = { string: 'Aa', number: '#', date: '📅', boolean: '☑' };
const ID_HINT = 'Use letras, números e _ (não começar por número)';

export function DataPanel({ onEditSource }: { onEditSource(): void }) {
  const [tab, setTab] = useState<Tab>('fields');
  const tabs: [Tab, string][] = [['fields', 'Campos'], ['params', 'Parâm.'], ['vars', 'Variáv.'], ['groups', 'Grupos'], ['styles', 'Estilos']];
  return (
    <aside className="side left">
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      <div className="side-body">
        {tab === 'fields' && <Fields onEditSource={onEditSource} />}
        {tab === 'params' && <Params />}
        {tab === 'vars' && <Vars />}
        {tab === 'groups' && <Groups />}
        {tab === 'styles' && <Styles />}
      </div>
    </aside>
  );
}

function Fields({ onEditSource }: { onEditSource(): void }) {
  const t = useDesigner((s) => s.template);
  const drag = (p: DndPayload) => (e: React.DragEvent) => { e.dataTransfer.setData(DND_TYPE, JSON.stringify(p)); e.dataTransfer.effectAllowed = 'copy'; };
  const addTo = (field: { name: string; type: string }) => {
    const st = useDesigner.getState();
    const sel = st.selection;
    const key = sel.kind === 'band' ? sel.key : sel.kind === 'element' ? M.locate(st.template, sel.id)?.key : undefined;
    const target = key ?? (M.getBand(st.template, 'detail') ? 'detail' : M.bandOrder(st.template)[0]?.key);
    if (target) st.addElement(target, M.fieldElement(field, { x: 4, y: 2 }));
  };
  return (
    <>
      <p className="hint">Arraste um campo para uma banda, ou clique para inserir na banda selecionada. <button className="linklike" onClick={onEditSource}>Editar consulta</button></p>
      <div className="list">
        {t.fields.map((f) => (
          <div key={f.name} className="item field" draggable onDragStart={drag({ kind: 'field', field: f })} onClick={() => addTo(f)} title={`F.${f.name}`}>
            <span className="ico">{TYPE_ICON[f.type]}</span><span className="grow">{f.name}</span><span className="muted small">{f.type}</span>
          </div>
        ))}
        {!t.fields.length && <div className="hint-box"><p className="muted small">Este relatório ainda não tem campos. Defina a conexão e a consulta SQL para listá-los aqui.</p><button className="btn small primary" onClick={onEditSource}>Definir fonte de dados</button></div>}
      </div>
      <h4>Parâmetros</h4>
      <div className="list">
        {t.parameters.map((p) => (
          <div key={p.name} className="item" draggable onDragStart={drag({ kind: 'field', field: { name: p.name, type: p.type } } as DndPayload)} onClick={() => {
            const st = useDesigner.getState();
            const el = M.makeElement('text', { x: 4, y: 2 }, { text: `{{ P.${p.name} }}`, ...(p.type === 'date' ? { format: 'date' } : {}) } as never);
            const sel = st.selection;
            const key = sel.kind === 'band' ? sel.key : sel.kind === 'element' ? M.locate(st.template, sel.id)?.key : M.bandOrder(st.template)[0]?.key;
            if (key) st.addElement(key, el);
          }}>
            <span className="ico">P</span><span className="grow">{p.name}</span><span className="muted small">{p.type}</span>
          </div>
        ))}
      </div>
      <h4>Especiais</h4>
      <div className="list">
        {M.BUILTINS.map((b) => (
          <div key={b.name} className="item" title={b.doc} onClick={() => {
            const st = useDesigner.getState();
            const sel = st.selection;
            const key = sel.kind === 'band' ? sel.key : sel.kind === 'element' ? M.locate(st.template, sel.id)?.key : (M.getBand(st.template, 'pageFooter') ? 'pageFooter' : M.bandOrder(st.template)[0]?.key);
            if (key) st.addElement(key, M.makeElement('text', { x: 4, y: 2 }, { text: `{{ ${b.name} }}` } as never));
          }}>
            <span className="ico">ƒ</span><span className="grow">{b.name}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function Params() {
  const t = useDesigner((s) => s.template);
  const edit = useDesigner((s) => s.edit);
  return (
    <>
      <p className="hint">Valores que o usuário informa ao executar. Use no SQL do dataset como <code>$P{'{nome}'}</code> e no relatório como <code>P.nome</code>.</p>
      {t.parameters.map((p, i) => {
        const uses = M.usagesOf(t, 'P', p.name).length;
        return (
          <div className="card-mini" key={i}>
            <Row label="Nome">
              <input className={M.isIdentifier(p.name) ? '' : 'bad'} title={ID_HINT} value={p.name} onChange={(e) => edit((d) => { d.parameters[i]!.name = e.target.value; }, `pn${i}`)} />
            </Row>
            <Row label="Rótulo"><input value={p.label ?? ''} placeholder="Como aparece no formulário" onChange={(e) => edit((d) => { d.parameters[i]!.label = e.target.value || undefined; }, `pl${i}`)} /></Row>
            <Row label="Tipo">
              <select value={p.type} onChange={(e) => edit((d) => { d.parameters[i]!.type = e.target.value as never; })}>
                <option value="string">Texto</option><option value="number">Número</option><option value="date">Data</option><option value="boolean">Sim/Não</option>
              </select>
              <Toggle on={p.required} onChange={(b) => edit((d) => { d.parameters[i]!.required = b; })}>Obrigatório</Toggle>
            </Row>
            <Row label="Seleção">
              <Toggle on={!!p.multiple} onChange={(b) => edit((d) => { if (b) d.parameters[i]!.multiple = true; else delete d.parameters[i]!.multiple; })} title="O usuário escolhe vários valores. No SQL use $X{IN, coluna, nome} ou IN ($P{nome})">Várias opções</Toggle>
              <Toggle on={!!p.lookup} onChange={(b) => edit((d) => { if (b) d.parameters[i]!.lookup = { sql: 'SELECT id AS value, nome AS label FROM tabela ORDER BY nome' }; else delete d.parameters[i]!.lookup; })} title="As opções vêm de uma consulta ao banco">Lista do banco</Toggle>
            </Row>
            {p.lookup && <LookupEditor index={i} />}
            <Row label="Padrão"><input value={p.default == null ? '' : String(p.default)} placeholder={p.type === 'date' ? 'AAAA-MM-DD' : ''} onChange={(e) => edit((d) => { d.parameters[i]!.default = e.target.value === '' ? undefined : e.target.value; }, `pd${i}`)} /></Row>
            <div className="card-foot"><span className="muted small">{uses ? `usado em ${uses} lugar(es)` : 'não usado no layout'}</span><button className="btn small danger" onClick={() => edit((d) => { d.parameters.splice(i, 1); })}>Remover</button></div>
          </div>
        );
      })}
      <button className="btn small" onClick={() => edit((d) => { M.addParameter(d); })}>+ Novo parâmetro</button>
    </>
  );
}

function Vars() {
  const t = useDesigner((s) => s.template);
  const edit = useDesigner((s) => s.edit);
  const sug = M.suggestions(t);
  return (
    <>
      <p className="hint">Acumulam valores linha a linha (soma, contagem, média…). Use como <code>V.nome</code> — por exemplo, no rodapé de um grupo.</p>
      {t.variables.map((v, i) => (
        <div className="card-mini" key={i}>
          <Row label="Nome"><input className={M.isIdentifier(v.name) ? '' : 'bad'} title={ID_HINT} value={v.name} onChange={(e) => edit((d) => { d.variables[i]!.name = e.target.value; }, `vn${i}`)} /></Row>
          <Row label="Cálculo">
            <select value={v.calculation} onChange={(e) => edit((d) => { d.variables[i]!.calculation = e.target.value as never; })}>
              <option value="sum">Soma</option><option value="count">Contagem</option><option value="avg">Média</option>
              <option value="min">Mínimo</option><option value="max">Máximo</option><option value="first">Primeiro</option>
            </select>
          </Row>
          <Row label="Valor" wide>
            <ExpressionEditor mode="expression" value={v.expression ?? ''} suggestions={sug} minHeight={30} placeholder={v.calculation === 'count' ? '(opcional) conta linhas' : 'F.valor'} onChange={(x) => edit((d) => { d.variables[i]!.expression = x || undefined; }, `ve${i}`)} />
          </Row>
          <Row label="Zerar">
            <Seg value={v.resetType} onChange={(r) => edit((d) => { d.variables[i]!.resetType = r; if (r === 'group') d.variables[i]!.resetGroup ??= d.groups[0]?.name; else delete d.variables[i]!.resetGroup; })} options={[{ value: 'report', label: 'No relatório' }, { value: 'group', label: 'A cada grupo' }]} />
          </Row>
          {v.resetType === 'group' && (
            <Row label="Grupo">
              <select value={v.resetGroup ?? ''} onChange={(e) => edit((d) => { d.variables[i]!.resetGroup = e.target.value; })}>
                <option value="" disabled>escolha…</option>
                {t.groups.map((g) => <option key={g.name}>{g.name}</option>)}
              </select>
            </Row>
          )}
          <div className="card-foot"><span className="muted small">{M.usagesOf(t, 'V', v.name).length ? `usada em ${M.usagesOf(t, 'V', v.name).length} lugar(es)` : 'não usada'}</span><button className="btn small danger" onClick={() => edit((d) => { d.variables.splice(i, 1); })}>Remover</button></div>
        </div>
      ))}
      <button className="btn small" onClick={() => edit((d) => { M.addVariable(d); })}>+ Nova variável</button>
    </>
  );
}

function Groups() {
  const confirm = useConfirm();
  const toast = useToast();
  const t = useDesigner((s) => s.template);
  const edit = useDesigner((s) => s.edit);
  const select = useDesigner((s) => s.select);
  const sug = M.suggestions(t);
  return (
    <>
      <p className="hint">Quebram o relatório quando o valor muda (ex.: por região). Cada grupo ganha uma banda de início e outra de fim (subtotais). Ordene o SQL pelo mesmo campo!</p>
      {t.groups.map((g, i) => (
        <div className="card-mini" key={g.name}>
          <Row label="Nome"><input className={M.isIdentifier(g.name) ? '' : 'bad'} defaultValue={g.name} key={g.name} onBlur={(e) => { if (e.target.value !== g.name) edit((d) => { if (!M.renameGroup(d, g.name, e.target.value)) toast('Nome inválido ou já usado', 'err'); }); }} /></Row>
          <Row label="Agrupar por" wide>
            <ExpressionEditor mode="expression" value={g.expression} suggestions={sug} minHeight={30} placeholder="F.regiao" onChange={(x) => edit((d) => { d.groups[i]!.expression = x; }, `ge${i}`)} />
          </Row>
          <div className="card-foot">
            <span className="small">
              <a href="#" onClick={(e) => { e.preventDefault(); select({ kind: 'band', key: M.groupKey(g.name, 'header') }); }}>início</a>
              {' · '}
              <a href="#" onClick={(e) => { e.preventDefault(); select({ kind: 'band', key: M.groupKey(g.name, 'footer') }); }}>fim</a>
            </span>
            <button className="btn small danger" onClick={async () => { if (await confirm({ title: `Remover o grupo “${g.name}”?`, message: 'As bandas de cabeçalho e rodapé do grupo também serão removidas. Você pode desfazer com Ctrl+Z.', confirmLabel: 'Remover grupo', danger: true })) edit((d) => M.removeGroup(d, g.name)); }}>Remover</button>
          </div>
        </div>
      ))}
      <button className="btn small" onClick={() => edit((d) => { M.addGroup(d, t.fields[0] ? `F.${t.fields[0].name}` : ''); })}>+ Novo grupo</button>
    </>
  );
}

function Styles() {
  const confirm = useConfirm();
  const t = useDesigner((s) => s.template);
  const edit = useDesigner((s) => s.edit);
  const [sel, setSel] = useState<string | null>(null);
  const names = M.styleNames(t);
  const cur = sel && t.styles[sel] ? sel : names[0] ?? null;
  return (
    <>
      <p className="hint">Estilos nomeados são reaproveitados por vários elementos. Aplique em <b>Propriedades → Estilo nomeado</b>.</p>
      <div className="list">
        {names.map((n) => <div key={n} className={`item ${cur === n ? 'on' : ''}`} onClick={() => setSel(n)}><span className="grow">{n}</span><span className="muted small">{M.usagesOfStyle(t, n)} uso(s)</span></div>)}
      </div>
      <button className="btn small" onClick={() => { const n = M.uniqueName('estilo', names); edit((d) => { d.styles[n] = { bold: true }; }); setSel(n); }}>+ Novo estilo</button>
      {cur && (
        <div className="card-mini">
          <Row label="Nome"><input defaultValue={cur} key={cur} onBlur={(e) => { const to = e.target.value.trim(); if (to && to !== cur && !t.styles[to]) { edit((d) => { M.renameStyle(d, cur, to); }); setSel(to); } }} /></Row>
          <StyleFields style={t.styles[cur]!} onChange={(p) => edit((d) => { const s = { ...d.styles[cur], ...p } as Record<string, unknown>; for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k]; d.styles[cur] = s; }, `st:${cur}:${Object.keys(p)}`)} />
          <div className="card-foot"><span /><button className="btn small danger" onClick={async () => { if (await confirm({ title: `Remover o estilo “${cur}”?`, message: 'Elementos que usam este estilo voltam à aparência padrão.', confirmLabel: 'Remover estilo', danger: true })) edit((d) => M.removeStyle(d, cur)); }}>Remover</button></div>
        </div>
      )}
    </>
  );
}


/** Consulta que alimenta a lista de opções de um parâmetro, com teste contra o banco. */
function LookupEditor({ index }: { index: number }) {
  const edit = useDesigner((s) => s.edit);
  const t = useDesigner((s) => s.template);
  const meta = useDesigner((s) => s.meta);
  const p = t.parameters[index]!;
  const [res, setRes] = useState<{ options: { value: unknown; label: string }[]; truncated: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const deps = [...(p.lookup?.sql ?? '').matchAll(/\$[PX]\{(?:[^,}]*,[^,}]*,)?\s*([A-Za-z_]\w*)\s*\}/g)].map((m) => m[1]!).filter((n) => n !== p.name);

  const test = async () => {
    if (!meta) return;
    const src = sourceToSave(useDesigner.getState());
    if (!src) { setErr('Defina a consulta do relatório (Fonte de dados) antes de testar.'); return; }
    setBusy(true); setErr(''); setRes(null);
    try { setRes(await api.post(`/reports/${meta.reportId}/lookup`, { parameter: p.name, params: {}, template: useDesigner.getState().template, source: src })); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <div className="lookup-ed">
      <textarea rows={4} spellCheck={false} value={p.lookup?.sql ?? ''} onChange={(e) => edit((d) => { d.parameters[index]!.lookup = { sql: e.target.value }; }, `pq${index}`)} aria-label="Consulta da lista de opções" />
      <p className="hint">Devolva <code>value</code> (o que filtra) e, opcionalmente, <code>label</code> (o que aparece) — as duas primeiras colunas. Use <code>$P{'{outro}'}</code> para filtrar pela escolha de outro parâmetro (lista dependente).</p>
      {deps.length > 0 && <p className="hint">Depende de: <b>{deps.join(', ')}</b>. O teste aqui só funciona se a lista não precisar deles; use a pré-visualização.</p>}
      <button type="button" className="btn small" onClick={test} disabled={busy || !(p.lookup?.sql ?? '').trim() || deps.length > 0}>{busy ? 'Testando…' : 'Testar lista'}</button>
      {err && <div className="alert error pre">{err}</div>}
      {res && <div className="lookup-res"><b>{res.options.length}{res.truncated ? '+' : ''} opção(ões)</b>: {res.options.slice(0, 6).map((o) => o.label).join(' · ')}{res.options.length > 6 && ' …'}</div>}
    </div>
  );
}
