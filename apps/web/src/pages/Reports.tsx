import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorText, type Dataset, type ReportRow } from '../api';
import { Icon } from '../components/Icon';
import { Alert, EmptyState, PageHead, Skeleton, useConfirm, useToast } from '../components/feedback';
import { AccessModal } from './AccessModal';

export function Reports() {
  const nav = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [datasetId, setDatasetId] = useState('');
  const [error, setError] = useState('');
  const [access, setAccess] = useState<ReportRow | null>(null);

  const load = () => {
    api.get<ReportRow[]>('/reports').then(setRows).catch((e) => setError(errorText(e)));
    api.get<Dataset[]>('/datasets').then((d) => { setDatasets(d); setDatasetId((cur) => cur || d[0]?.id || ''); }).catch(() => {});
  };
  useEffect(load, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api.post<ReportRow>('/reports', { name, datasetId });
      nav(`/designer/${r.id}`);
    } catch (err) { setError(errorText(err)); }
  };
  const remove = async (r: ReportRow) => {
    const ok = await confirm({ title: `Excluir “${r.name}”?`, message: 'O relatório e todas as suas versões serão apagados. Esta ação não pode ser desfeita.', confirmLabel: 'Excluir relatório', danger: true });
    if (!ok) return;
    try { await api.del(`/reports/${r.id}`); toast('Relatório excluído'); load(); } catch (e) { toast(errorText(e), 'err'); }
  };

  return (
    <>
      <PageHead title="Designer" subtitle="Crie e publique os relatórios que as demais áreas vão executar.">
        <button className="btn primary" onClick={() => setCreating(true)} disabled={!datasets.length}><Icon name="plus" size={16} />Novo relatório</button>
      </PageHead>
      {error && <Alert>{error}</Alert>}
      {!datasets.length && rows && (
        <Alert kind="info">Para criar um relatório, cadastre antes uma <Link to="/connections">conexão</Link> e um <Link to="/datasets">dataset</Link>.</Alert>
      )}
      {creating && (
        <form className="card form-inline" onSubmit={create}>
          <label>Nome do relatório<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex.: Vendas por loja" /></label>
          <label>Dataset (fonte dos dados)
            <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
              {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <button className="btn primary">Criar e abrir no designer</button>
          <button type="button" className="btn ghost" onClick={() => setCreating(false)}>Cancelar</button>
        </form>
      )}
      {rows?.length === 0 ? (
        <div className="card"><EmptyState icon="designer" title="Nenhum relatório ainda" action={datasets.length ? <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} />Criar o primeiro relatório</button> : undefined}>Um relatório combina um dataset com um layout de bandas, que você desenha no designer.</EmptyState></div>
      ) : (
      <div className="card table-card table-scroll">
        {!rows ? <Skeleton rows={4} cols={5} /> : (
        <table>
          <thead><tr><th>Nome</th><th>Dataset</th><th>Versão</th><th>Publicada</th><th>Acesso</th><th>Atualizado</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/designer/${r.id}`}><b>{r.name}</b></Link></td>
                <td>{datasets.find((d) => d.id === r.datasetId)?.name ?? '—'}</td>
                <td>{r.latestVersion ?? '—'}</td>
                <td>{r.publishedVersion ? <span className="badge ok">v{r.publishedVersion}</span> : <span className="badge">rascunho</span>}</td>
                <td className="small">{r.visibility === 'all_users' ? 'Todos' : 'Restrito'}</td>
                <td className="muted small">{new Date(r.updatedAt).toLocaleString('pt-BR')}</td>
                <td className="right nowrap"><span className="row-actions">
                  <Link className="icon-btn" to={`/designer/${r.id}`} title="Editar no designer" aria-label="Editar no designer"><Icon name="edit" size={16} /></Link>
                  <Link className="icon-btn" to={`/run/${r.id}`} title="Executar" aria-label="Executar"><Icon name="play" size={16} /></Link>
                  <button className="icon-btn" onClick={() => setAccess(r)} title="Quem pode executar" aria-label="Quem pode executar"><Icon name="shield" size={16} /></button>
                  <button className="icon-btn danger" onClick={() => remove(r)} title="Excluir" aria-label="Excluir"><Icon name="trash" size={16} /></button>
                </span></td>
              </tr>
            ))}
          </tbody>
        </table>)}
      </div>)}
      {access && <AccessModal report={access} onClose={() => setAccess(null)} onSaved={() => { setAccess(null); toast('Acesso atualizado'); load(); }} />}
    </>
  );
}
