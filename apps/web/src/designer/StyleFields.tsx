import type { Style } from './model';
import { ColorField, NumField, Row, Seg, Toggle } from './ui';

/** Campos de estilo compartilhados entre elementos e estilos nomeados. */
export function StyleFields({ style, onChange, base }: { style: Style; onChange(patch: Style): void; base?: Style }) {
  const v = <K extends keyof Style>(k: K) => (style[k] ?? base?.[k]) as Style[K];
  return (
    <>
      <Row label="Fonte">
        <NumField value={v('fontSize') ?? 10} onChange={(n) => onChange({ fontSize: n })} min={4} max={96} suffix="pt" />
        <Toggle on={!!v('bold')} onChange={(b) => onChange({ bold: b || undefined })} title="Negrito"><b>B</b></Toggle>
        <Toggle on={!!v('italic')} onChange={(b) => onChange({ italic: b || undefined })} title="Itálico"><i>I</i></Toggle>
      </Row>
      <Row label="Alinhar">
        <Seg value={v('align') ?? 'left'} onChange={(a) => onChange({ align: a })} options={[{ value: 'left', label: '⇤', title: 'Esquerda' }, { value: 'center', label: '↔', title: 'Centro' }, { value: 'right', label: '⇥', title: 'Direita' }]} />
        <Seg value={v('valign') ?? 'top'} onChange={(a) => onChange({ valign: a })} options={[{ value: 'top', label: '⤒', title: 'Topo' }, { value: 'middle', label: '↕', title: 'Meio' }, { value: 'bottom', label: '⤓', title: 'Base' }]} />
      </Row>
      <Row label="Cor do texto"><ColorField value={v('color')} onChange={(c) => onChange({ color: c })} /></Row>
      <Row label="Fundo"><ColorField value={v('background')} onChange={(c) => onChange({ background: c })} fallback="#ffffff" /></Row>
      <Row label="Borda">
        <ColorField value={v('borderColor')} onChange={(c) => onChange({ borderColor: c })} />
        <NumField value={v('borderWidth') ?? 0} onChange={(n) => onChange({ borderWidth: n || undefined })} min={0} max={10} step={0.25} suffix="pt" />
      </Row>
      <Row label="Margem interna"><NumField value={v('padding') ?? 2} onChange={(n) => onChange({ padding: n })} min={0} max={40} suffix="pt" /></Row>
    </>
  );
}
