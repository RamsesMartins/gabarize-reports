import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText, type CatalogItem } from '../api';
import { matchesSearch } from '../run/params';

export function Catalog() {
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { api.get<CatalogItem[]>('/catalog').then(setItems).catch((e) => setError(errorText(e))); }, []);
  const shown = useMemo(() => items?.filter((i) => matchesSearch(`${i.name} ${i.description ?? ''}`, q)) ?? [], [items, q]);

  return (
    <>
      <div className="page-head">
        <h1>Relatórios</h1>
        <input className="search" type="search" placeholder="Buscar relatório…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar relatório" autoFocus />
      </div>
      {error && <div className="alert error">{error}</div>}
      {items && items.length === 0 && (
        <div className="card empty"><h3>Nenhum relatório disponível para você</h3><p className="muted">Quando o setor de TI liberar um relatório, ele aparecerá aqui.</p></div>
      )}
      {items && items.length > 0 && shown.length === 0 && <div className="card empty muted">Nada encontrado para “{q}”.</div>}
      <div className="cards">
        {shown.map((r) => (
          <Link key={r.id} to={`/run/${r.id}`} className="rcard">
            <div className="rcard-title">{r.name}</div>
            <div className="rcard-desc">{r.description || <span className="muted">Sem descrição</span>}</div>
            <div className="rcard-foot">
              <span className="muted small">{r.parameters.length ? `${r.parameters.length} filtro(s)` : 'sem filtros'}</span>
              <span className="rcard-go">Executar →</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
