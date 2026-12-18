import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText, type CatalogItem } from '../api';
import { Icon } from '../components/Icon';
import { Alert, EmptyState, PageHead, Skeleton } from '../components/feedback';
import { matchesSearch } from '../run/params';

export function Catalog() {
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { api.get<CatalogItem[]>('/catalog').then(setItems).catch((e) => setError(errorText(e))); }, []);
  const shown = useMemo(() => items?.filter((i) => matchesSearch(`${i.name} ${i.description ?? ''}`, q)) ?? [], [items, q]);

  return (
    <>
      <PageHead title="Relatórios" subtitle={items?.length ? `${items.length} disponíve${items.length === 1 ? 'l' : 'is'} para você` : 'Escolha um relatório, informe os filtros e gere.'}>
        <label className="input-icon search">
          <Icon name="search" size={16} />
          <input type="search" placeholder="Buscar relatório" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar relatório" autoFocus />
        </label>
      </PageHead>
      {error && <Alert>{error}</Alert>}
      {!items && !error && <div className="card table-card"><Skeleton rows={4} cols={3} /></div>}
      {items && items.length === 0 && (
        <div className="card"><EmptyState icon="catalog" title="Nenhum relatório disponível para você">Quando o setor de TI liberar um relatório, ele aparecerá aqui.</EmptyState></div>
      )}
      {items && items.length > 0 && shown.length === 0 && (
        <div className="card"><EmptyState icon="search" title={`Nada encontrado para “${q}”`} action={<button className="btn" onClick={() => setQ('')}>Limpar busca</button>}>Confira a grafia ou busque por outra palavra.</EmptyState></div>
      )}
      <div className="cards">
        {shown.map((r) => (
          <Link key={r.id} to={`/run/${r.id}`} className="rcard">
            <span className="rcard-icon"><Icon name="file" size={22} /></span>
            <div className="rcard-title">{r.name}</div>
            <div className="rcard-desc">{r.description || <span className="faint">Sem descrição</span>}</div>
            <div className="rcard-foot">
              <span className="muted small">{r.parameters.length ? `${r.parameters.length} filtro${r.parameters.length > 1 ? 's' : ''}` : 'Sem filtros'}</span>
              <span className="rcard-go">Gerar <Icon name="chevron" size={14} /></span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
