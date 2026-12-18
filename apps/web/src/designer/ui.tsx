import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../components/Icon';

export function NumField({ value, onChange, step = 1, min, max, suffix, disabled, title }: {
  value: number | undefined; onChange(v: number): void; step?: number; min?: number; max?: number; suffix?: string; disabled?: boolean; title?: string;
}) {
  const [txt, setTxt] = useState(value === undefined ? '' : String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setTxt(value === undefined ? '' : String(value)); }, [value]);
  const commit = (s: string) => {
    const n = Number(s.replace(',', '.'));
    if (s.trim() === '' || !Number.isFinite(n)) return;
    onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n)));
  };
  return (
    <span className="num">
      <input
        type="text" inputMode="decimal" value={txt} disabled={disabled} title={title}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; setTxt(value === undefined ? '' : String(value)); }}
        onChange={(e) => { setTxt(e.target.value); commit(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const n = (Number(txt.replace(',', '.')) || 0) + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1);
            const v = Math.round(n * 100) / 100;
            setTxt(String(v));
            commit(String(v));
          }
        }}
      />
      {suffix && <i>{suffix}</i>}
    </span>
  );
}

export function ColorField({ value, onChange, fallback = '#000000' }: { value: string | undefined; onChange(v: string | undefined): void; fallback?: string }) {
  return (
    <span className="color">
      <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(value ?? '') ? value : fallback} onChange={(e) => onChange(e.target.value)} />
      <span className="color-hex">{value ?? 'padrão'}</span>
      {value && <button type="button" className="x" title="Remover cor" onClick={() => onChange(undefined)}>×</button>}
    </span>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T | undefined; options: { value: T; label: ReactNode; title?: string }[]; onChange(v: T): void }) {
  return (
    <span className="seg">
      {options.map((o) => (
        <button type="button" key={o.value} title={o.title} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </span>
  );
}

export function Toggle({ on, onChange, children, title }: { on: boolean; onChange(v: boolean): void; children: ReactNode; title?: string }) {
  return <button type="button" title={title} className={`tgl ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange(!on)}>{children}</button>;
}

export function Section({ title, children, open = true, right }: { title: string; children: ReactNode; open?: boolean; right?: ReactNode }) {
  const [o, setO] = useState(open);
  return (
    <section className="sect">
      <header onClick={() => setO(!o)}><span className="caret">{o ? '▾' : '▸'}</span>{title}<span className="grow" />{right}</header>
      {o && <div className="sect-body">{children}</div>}
    </section>
  );
}

export function Row({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <div className={`prow ${wide ? 'wide' : ''}`}><label>{label}</label><div>{children}</div></div>;
}

export function Modal({ title, onClose, children, width = 720 }: { title: string; onClose(): void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={{ width }} role="dialog" aria-label={title}>
        <header><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="Fechar" title="Fechar (Esc)"><Icon name="x" size={16} /></button></header>
        {children}
      </div>
    </div>
  );
}
