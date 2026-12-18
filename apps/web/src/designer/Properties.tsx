import { useConfirm } from '../components/feedback';
import { ExpressionEditor } from './ExpressionEditor';
import { StyleFields } from './StyleFields';
import * as M from './model';
import { useDesigner } from './store';
import { ColorField, NumField, Row, Section, Seg, Toggle } from './ui';

export function Properties() {
  const sel = useDesigner((s) => s.selection);
  return (
    <aside className="side right">
      <div className="side-title">Propriedades</div>
      <div className="side-body">
        {sel.kind === 'element' ? <ElementProps id={sel.id} /> : sel.kind === 'band' ? <BandProps bandKey={sel.key} /> : <PageProps />}
      </div>
    </aside>
  );
}

function PageProps() {
  const t = useDesigner((s) => s.template);
  const edit = useDesigner((s) => s.edit);
  const m = t.page.margins;
  const setM = (k: 'top' | 'right' | 'bottom' | 'left', v: number) => edit((d) => { d.page.margins[k] = v; }, `m${k}`);
  return (
    <>
      <Section title="Relatório">
        <Row label="Nome"><input value={t.name} onChange={(e) => edit((d) => { d.name = e.target.value; }, 'name')} /></Row>
      </Section>
      <Section title="Página">
        <Row label="Tamanho">
          <select value={t.page.size} onChange={(e) => edit((d) => { d.page.size = e.target.value as never; })}>
            {Object.keys(PAGE_SIZE_NAMES).map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </Row>
        <Row label="Orientação">
          <Seg value={t.page.orientation} onChange={(o) => edit((d) => { d.page.orientation = o; })} options={[{ value: 'portrait', label: 'Retrato' }, { value: 'landscape', label: 'Paisagem' }]} />
        </Row>
        <Row label="Margens (pt)">
          <div className="margins">
            {(['top', 'right', 'bottom', 'left'] as const).map((k) => (
              <label key={k}>{{ top: 'Sup', right: 'Dir', bottom: 'Inf', left: 'Esq' }[k]}<NumField value={m[k]} min={0} max={200} onChange={(v) => setM(k, v)} /></label>
            ))}
          </div>
        </Row>
        <p className="hint">Largura útil: {M.contentWidth(t)} pt. Os elementos devem caber nela.</p>
      </Section>
      <p className="hint pad">Clique em uma banda ou elemento para editar suas propriedades.</p>
    </>
  );
}

const PAGE_SIZE_NAMES: Record<string, true> = { A4: true, A3: true, A5: true, Letter: true, Legal: true };

function BandProps({ bandKey }: { bandKey: M.BandKey }) {
  const confirm = useConfirm();
  const t = useDesigner((s) => s.template);
  const edit = useDesigner((s) => s.edit);
  const select = useDesigner((s) => s.select);
  const band = M.getBand(t, bandKey);
  const entry = M.bandOrder(t).find((b) => b.key === bandKey);
  if (!band || !entry) return null;
  return (
    <Section title={entry.label}>
      <p className="hint">{entry.hint}</p>
      <Row label="Altura"><NumField value={band.height} min={4} step={1} suffix="pt" onChange={(v) => edit((d) => M.setBandHeight(d, bandKey, v), `bh:${bandKey}`)} /></Row>
      <Row label="Elementos"><span>{band.elements.length}</span></Row>
      <button className="btn small danger" onClick={async () => {
        if (band.elements.length && !(await confirm({ title: 'Remover esta banda?', message: `Os ${band.elements.length} elementos dela também serão removidos. Você pode desfazer com Ctrl+Z.`, confirmLabel: 'Remover banda', danger: true }))) return;
        edit((d) => M.removeBand(d, bandKey));
        select({ kind: 'none' });
      }}>Remover banda</button>
    </Section>
  );
}

function ElementProps({ id }: { id: string }) {
  const t = useDesigner((s) => s.template);
  const { edit, patchElement, patchStyle, setBox, deleteSelected, duplicateSelected, select } = useDesigner.getState();
  const loc = M.locate(t, id);
  if (!loc) return null;
  const el = loc.element;
  const sug = M.suggestions(t);
  const bands = M.bandOrder(t);

  return (
    <>
      <Section title={{ text: 'Texto', rect: 'Retângulo', line: 'Linha', image: 'Imagem', chart: 'Gráfico', crosstab: 'Tabela cruzada' }[el.type]} right={
        <span className="icons">
          <button className="ibtn" title="Duplicar (Ctrl+D)" onClick={(e) => { e.stopPropagation(); duplicateSelected(); }}>⧉</button>
          <button className="ibtn" title="Trazer para frente" onClick={(e) => { e.stopPropagation(); edit((d) => M.reorderElement(d, id, 'front')); }}>▲</button>
          <button className="ibtn" title="Enviar para trás" onClick={(e) => { e.stopPropagation(); edit((d) => M.reorderElement(d, id, 'back')); }}>▼</button>
          <button className="ibtn danger" title="Excluir (Delete)" onClick={(e) => { e.stopPropagation(); deleteSelected(); }}>🗑</button>
        </span>
      }>
        {el.type === 'text' && (
          <Row label="Conteúdo" wide>
            <ExpressionEditor key={id} mode="template" value={el.text} suggestions={sug} minHeight={54} placeholder="Texto com {{ F.campo }}" ariaLabel="Conteúdo do texto"
              onChange={(v) => patchElement(id, { text: v }, `text:${id}`)} />
            <p className="hint">Digite <code>{'{{'}</code> para inserir um campo, parâmetro ou função.</p>
          </Row>
        )}
        {el.type === 'image' && (
          <Row label="Origem" wide>
            <ExpressionEditor key={id} mode="template" value={el.src} suggestions={sug} minHeight={40} placeholder="https://… ou {{ F.logo }}" ariaLabel="Origem da imagem"
              onChange={(v) => patchElement(id, { src: v }, `src:${id}`)} />
          </Row>
        )}
        {el.type === 'crosstab' && (
          <>
            <Row label="Linhas" wide>
              <ExpressionEditor key={`${id}r`} mode="expression" value={el.rowField} suggestions={sug} minHeight={36} placeholder="F.loja" ariaLabel="Campo das linhas" onChange={(v) => patchElement(id, { rowField: v }, `xr:${id}`)} />
              <p className="hint">O que vira cada linha da tabela.</p>
            </Row>
            <Row label="Colunas" wide>
              <ExpressionEditor key={`${id}k`} mode="expression" value={el.columnField} suggestions={sug} minHeight={36} placeholder="F.mes" ariaLabel="Campo das colunas" onChange={(v) => patchElement(id, { columnField: v }, `xk:${id}`)} />
              <p className="hint">Cada valor diferente vira uma coluna.</p>
            </Row>
            <Row label="Valor" wide>
              <ExpressionEditor key={`${id}x`} mode="expression" value={el.value ?? ''} suggestions={sug} minHeight={36} placeholder="F.faturamento (vazio = contar linhas)" ariaLabel="Valor da tabela cruzada" onChange={(v) => patchElement(id, { value: v || undefined }, `xv:${id}`)} />
            </Row>
            <Row label="Cálculo">
              <select value={el.aggregate} onChange={(e) => patchElement(id, { aggregate: e.target.value as never })}>
                <option value="sum">Soma</option><option value="count">Contagem</option><option value="avg">Média</option><option value="min">Mínimo</option><option value="max">Máximo</option>
              </select>
            </Row>
            <Row label="Título 1ª col."><input value={el.rowLabel ?? ''} placeholder="Ex.: Loja" onChange={(e) => patchElement(id, { rowLabel: e.target.value || undefined }, `xl:${id}`)} /></Row>
            <Row label="Ordem das linhas">
              <select value={el.sortRows} onChange={(e) => patchElement(id, { sortRows: e.target.value as never })}>
                <option value="none">Como vier da consulta</option><option value="desc">Maior total primeiro</option><option value="asc">Menor total primeiro</option>
              </select>
            </Row>
            <Row label="Máx. colunas"><NumField value={el.columnLimit} step={1} min={1} onChange={(v) => patchElement(id, { columnLimit: Math.max(1, Math.min(20, Math.round(v))) })} /></Row>
            <Row label="Casas decimais"><NumField value={el.decimals} step={1} min={0} onChange={(v) => patchElement(id, { decimals: Math.max(0, Math.min(6, Math.round(v))) })} /></Row>
            <Row label="Opções"><Toggle on={el.showTotals} onChange={(b) => patchElement(id, { showTotals: b })}>Totais</Toggle></Row>
            <p className="hint">Fica no <b>Resumo</b> e ocupa quantas linhas os dados pedirem (quebra de página automática). No Excel cada valor é uma célula numérica.</p>
          </>
        )}
        {el.type === 'chart' && (
          <>
            <Row label="Tipo">
              <Seg value={el.chartType} onChange={(v) => patchElement(id, { chartType: v })} options={[{ value: 'bar', label: 'Barras' }, { value: 'hbar', label: 'Horiz.' }, { value: 'line', label: 'Linhas' }, { value: 'pie', label: 'Pizza' }]} />
            </Row>
            <Row label="Título"><input value={el.title ?? ''} placeholder="Opcional" onChange={(e) => patchElement(id, { title: e.target.value || undefined }, `ct:${id}`)} /></Row>
            <Row label="Categoria" wide>
              <ExpressionEditor key={`${id}c`} mode="expression" value={el.category} suggestions={sug} minHeight={36} placeholder="F.loja" ariaLabel="Categoria do gráfico" onChange={(v) => patchElement(id, { category: v }, `cc:${id}`)} />
              <p className="hint">O que vira cada barra/fatia/ponto (ex.: <code>F.loja</code>).</p>
            </Row>
            <Row label="Valor" wide>
              <ExpressionEditor key={`${id}v`} mode="expression" value={el.value ?? ''} suggestions={sug} minHeight={36} placeholder="F.faturamento (vazio = contar linhas)" ariaLabel="Valor do gráfico" onChange={(v) => patchElement(id, { value: v || undefined }, `cv:${id}`)} />
            </Row>
            <Row label="Cálculo">
              <select value={el.aggregate} onChange={(e) => patchElement(id, { aggregate: e.target.value as never })}>
                <option value="sum">Soma</option><option value="count">Contagem</option><option value="avg">Média</option><option value="min">Mínimo</option><option value="max">Máximo</option>
              </select>
            </Row>
            {el.chartType !== 'pie' && (
              <Row label="Séries" wide>
                <ExpressionEditor key={`${id}s`} mode="expression" value={el.series ?? ''} suggestions={sug} minHeight={36} placeholder="Opcional: F.mes (uma cor por mês)" ariaLabel="Séries do gráfico" onChange={(v) => patchElement(id, { series: v || undefined }, `cs:${id}`)} />
              </Row>
            )}
            <Row label="Ordem">
              <select value={el.sort} onChange={(e) => patchElement(id, { sort: e.target.value as never })}>
                <option value="none">Como vier da consulta</option><option value="desc">Maior primeiro</option><option value="asc">Menor primeiro</option>
              </select>
            </Row>
            <Row label="Limite"><NumField value={el.limit} step={1} min={1} onChange={(v) => patchElement(id, { limit: Math.max(1, Math.min(100, Math.round(v))) })} /></Row>
            <Row label="Opções">
              <Toggle on={el.showValues} onChange={(b) => patchElement(id, { showValues: b })}>Mostrar valores</Toggle>
              <Toggle on={el.legend} onChange={(b) => patchElement(id, { legend: b })}>Legenda</Toggle>
            </Row>
            <p className="hint">O gráfico usa todas as linhas do relatório, por isso só fica no <b>Título</b> ou no <b>Resumo</b>. No Excel ele sai como tabela de dados.</p>
          </>
        )}
        <Row label="Banda">
          <select value={loc.key} onChange={(e) => edit((d) => M.moveElementToBand(d, id, e.target.value as M.BandKey))}>
            {bands.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          </select>
        </Row>
        <div className="box-grid">
          <label>X<NumField value={el.x} step={1} onChange={(v) => setBox(id, { x: v })} /></label>
          <label>Y<NumField value={el.y} step={1} onChange={(v) => setBox(id, { y: v })} /></label>
          <label>Larg.<NumField value={el.width} step={1} min={0.1} onChange={(v) => setBox(id, { width: v })} /></label>
          <label>Alt.<NumField value={el.height} step={1} min={0} disabled={el.type === 'line' && el.height === 0} onChange={(v) => setBox(id, { height: v })} /></label>
        </div>
      </Section>

      {el.type === 'text' && (
        <>
          <Section title="Dados">
            <Row label="Formato">
              <select value={el.format ?? ''} onChange={(e) => patchElement(id, { format: e.target.value || undefined })}>
                <option value="">Nenhum (texto)</option><option value="number">Número (1.234,50)</option><option value="integer">Inteiro (1.234)</option>
                <option value="currency">Moeda (R$ 1.234,50)</option><option value="date">Data (dd/MM/aaaa)</option>
              </select>
            </Row>
            {(el.format === 'number' || el.format === 'currency') && (
              <Row label="Casas"><NumField value={el.decimals ?? 2} min={0} max={10} onChange={(v) => patchElement(id, { decimals: v })} /></Row>
            )}
            <Row label="Crescer">
              <Toggle on={!!el.stretch} onChange={(b) => patchElement(id, { stretch: b })} title="A banda cresce para caber o texto inteiro">Altura automática</Toggle>
            </Row>
          </Section>
          <Section title="Aparência">
            <Row label="Estilo nomeado">
              <select value={el.styleRef ?? ''} onChange={(e) => patchElement(id, { styleRef: e.target.value || undefined })}>
                <option value="">(nenhum)</option>
                {M.styleNames(t).map((n) => <option key={n}>{n}</option>)}
              </select>
            </Row>
            <StyleFields style={el.style ?? {}} base={el.styleRef ? t.styles[el.styleRef] : undefined} onChange={(p) => patchStyle(id, p)} />
          </Section>
        </>
      )}

      {el.type === 'rect' && (
        <Section title="Aparência">
          <StyleFields style={el.style ?? {}} onChange={(p) => patchStyle(id, p)} />
        </Section>
      )}

      {el.type === 'line' && (
        <Section title="Aparência">
          <Row label="Cor"><ColorField value={el.color} onChange={(c) => patchElement(id, { color: c ?? '#000000' })} /></Row>
          <Row label="Espessura"><NumField value={el.strokeWidth} min={0.1} max={20} step={0.25} suffix="pt" onChange={(v) => patchElement(id, { strokeWidth: v })} /></Row>
          <Row label="Direção">
            <Seg value={el.height === 0 ? 'h' : 'd'} onChange={(v) => setBox(id, { height: v === 'h' ? 0 : 20 })} options={[{ value: 'h', label: 'Horizontal' }, { value: 'd', label: 'Diagonal' }]} />
          </Row>
        </Section>
      )}

      <Section title="Condição" open={!!el.printWhen}>
        <Row label="Imprimir se" wide>
          <ExpressionEditor key={`pw${id}`} mode="expression" value={el.printWhen ?? ''} suggestions={sug} minHeight={30} placeholder="ex.: F.valor > 1000" ariaLabel="Condição de impressão"
            onChange={(v) => patchElement(id, { printWhen: v || undefined }, `pw:${id}`)} />
          <p className="hint">Vazio = sempre imprime.</p>
        </Row>
      </Section>
      <button className="btn ghost small" onClick={() => select({ kind: 'band', key: loc.key })}>↑ Selecionar a banda</button>
    </>
  );
}
