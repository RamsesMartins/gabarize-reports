import { useEffect, useMemo, useRef, useState } from 'react';
import { errorText } from '../api';
import { dependsOn, isFilled, labelOf, type FieldValue, type FormValues, type ParamDef } from './params';

export interface Option { value: unknown; label: string }
export type FetchOptions = (name: string, deps: Record<string, FieldValue>) => Promise<{ options: Option[]; truncated?: boolean }>;

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Controle de um parâmetro: texto/número/data, sim/não, lista fixa ou vinda do banco (única ou múltipla).
 * Listas dependentes recarregam quando os parâmetros de que dependem mudam.
 */
export function ParamField({ def, id, values, onChange, fetchOptions }: {
  def: ParamDef; id: string; values: FormValues; onChange(v: FieldValue): void; fetchOptions?: FetchOptions;
}) {
  const value = values[def.name] ?? (def.multiple ? [] : '');
  const deps = dependsOn(def);
  const depValues = Object.fromEntries(deps.map((d) => [d, values[d] ?? ''])) as Record<string, FieldValue>;
  const waiting = deps.filter((d) => !isFilled(depValues[d]));
  const depKey = JSON.stringify(depValues);

  const [loaded, setLoaded] = useState<Option[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const current = useRef({ value, onChange });
  current.current = { value, onChange };

  const hasLookup = !!def.lookup && !!fetchOptions;
  useEffect(() => {
    if (!hasLookup) return;
    setError('');
    if (waiting.length) { setLoaded(null); return; }
    let stale = false;
    setLoading(true);
    fetchOptions!(def.name, depValues)
      .then(({ options, truncated }) => {
        if (stale) return;
        setLoaded(options);
        // a escolha que deixou de existir (ex.: outra região) é descartada; lista truncada não permite concluir isso
        if (truncated) return;
        const keep = new Set(options.map((o) => String(o.value)));
        const cur = current.current.value;
        if (Array.isArray(cur)) { const kept = cur.filter((x) => keep.has(x)); if (kept.length !== cur.length) current.current.onChange(kept); }
        else if (cur && !keep.has(cur)) current.current.onChange('');
      })
      .catch((e) => { if (!stale) { setLoaded([]); setError(errorText(e)); } })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasLookup, depKey, def.name]);

  const options: Option[] | null = def.options ?? (hasLookup ? loaded : null);
  const shown = useMemo(() => (options ?? []).filter((o) => !query || norm(o.label).includes(norm(query)) || norm(String(o.value)).includes(norm(query))), [options, query]);

  // ---- lista (fixa ou do banco) ----
  if (def.options || def.lookup) {
    if (waiting.length) {
      const names = waiting.map((n) => labelOf({ name: n, type: 'string', label: undefined })).join(', ');
      return <div className="param-hint">Escolha antes: {names}</div>;
    }
    if (options === null || loading) return <div className="param-hint">Carregando opções…</div>;
    if (error) return <div className="param-hint err">{error}</div>;
    if (options.length === 0) return <div className="param-hint">Nenhuma opção disponível.</div>;

    if (!def.multiple) {
      return (
        <select id={id} value={String(value)} onChange={(e) => onChange(e.target.value)}>
          <option value="">{def.required ? 'Selecione…' : 'Todos / nenhum'}</option>
          {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
        </select>
      );
    }
    const picked = new Set(Array.isArray(value) ? value : [value]);
    const toggle = (v: string) => onChange([...(Array.isArray(value) ? value : [])].some((x) => x === v) ? (value as string[]).filter((x) => x !== v) : [...(value as string[]), v]);
    return (
      <div className="multi" role="group" aria-labelledby={`${id}-label`}>
        <div className="multi-bar">
          {options.length > 8 && <input type="search" placeholder="Filtrar…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filtrar opções" />}
          <button type="button" className="link" onClick={() => onChange([...new Set([...(value as string[]), ...shown.map((o) => String(o.value))])])}>Todos</button>
          <button type="button" className="link" onClick={() => onChange([])} disabled={picked.size === 0}>Limpar</button>
          <span className="muted small">{picked.size ? `${picked.size} selecionado(s)` : 'nenhum = sem filtro'}</span>
        </div>
        <div className="multi-list">
          {shown.map((o) => (
            <label key={String(o.value)} className="multi-item"><input type="checkbox" checked={picked.has(String(o.value))} onChange={() => toggle(String(o.value))} /><span>{o.label}</span></label>
          ))}
          {shown.length === 0 && <div className="muted small pad">Nada encontrado.</div>}
        </div>
      </div>
    );
  }

  // ---- múltipla sem lista: valores separados por vírgula ----
  if (def.multiple) {
    return <input id={id} value={(value as string[]).join(', ')} placeholder="valores separados por vírgula" onChange={(e) => onChange(e.target.value.split(',').map((x) => x.replace(/^\s+/, '')))} />;
  }

  // ---- campo simples ----
  if (def.type === 'boolean') {
    return (
      <select id={id} value={String(value)} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option><option value="true">Sim</option><option value="false">Não</option>
      </select>
    );
  }
  return <input id={id} type={def.type === 'date' ? 'date' : 'text'} inputMode={def.type === 'number' ? 'decimal' : undefined} value={String(value)} onChange={(e) => onChange(e.target.value)} />;
}
