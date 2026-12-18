import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorText, type Connection, type Dataset, type ReportRow } from '../api';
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
  const [conns, setConns] = useState<Connection[]>([]);
  const [connectionId, setConnectionId] = useState('');
  const [useDataset, setUseDataset] = useState(false);
  const [error, setError] = useState('');
  const [access, setAccess] = useState<ReportRow | null>(null);

  const load = () => {
    api.get<ReportRow[]>('/reports').then(setRows).catch((e) => setError(errorText(e)));
    api.get<Connection[]>('/connections').then((c) => { setConns(c); setConnectionId((cur) => cur || c[0]?.id || ''); }).catch(() => {});
    api.get<Dataset[]>('/datasets').then((d) => { setDatasets(d); setDatasetId((cur) => cur || d[0]?.id || ''); }).catch(() => {});
  };
  useEffect(load, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api.post<ReportRow>('/reports', useDataset ? { name, datasetId } : { name, source: { connectionId } });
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
        <button className="btn primary" onClick={() => setCreating(true)} disabled={!conns.length && !datasets.length}><Icon name="plus" size={16} />Novo relatório</button>
      </PageHead>
      {error && <Alert>{error}</Alert>}
      {!conns.length && rows && (
        <Alert kind="info">Para criar um relatório, cadastre antes uma <Link to="/connections">conexão</Link> com o banco de dados. A consulta SQL você escreve dentro do designer.</Alert>
      )}
      {creating && (
        <form className="card form-inline" onSubmit={create}>
          <label>Nome do relatório<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex.: Vendas por loja" /></label>
          {useDataset ? (
            <label>Dataset (consulta já cadastrada)
              <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)} required>
                {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          ) : (
            <label>Conexão (banco de dados)
              <select value={connectionId} onChange={(e) => setConnectionId(e.target.value)} required>
                {conns.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.dialect}</option>)}
              </select>
            </label>
          )}
          <button className="btn primary">Criar e abrir no designer</button>
          <button type="button" className="btn ghost" onClick={() => setCreating(false)}>Cancelar</button>
          <p className="field-hint" style={{ flexBasis: '100%', margin: 0 }}>
            {useDataset ? 'O relatório usará a consulta compartilhada do dataset. ' : 'Você escreve a consulta SQL dentro do designer, na próxima tela. '}
            {datasets.length > 0 && <button type="button" className="linklike" onClick={() => setUseDataset(!useDataset)}>{useDataset ? 'Prefiro escolher uma conexão e escrever a consulta' : 'Usar um dataset já cadastrado'}</button>}
          </p>
        </form>
      )}
      {rows?.length === 0 ? (
        <div className="card"><EmptyState icon="designer" title="Nenhum relatório ainda" action={conns.length ? <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} />Criar o primeiro relatório</button> : undefined}>Um relatório combina uma consulta SQL com um layout de bandas. Você define os dois no designer.</EmptyState></div>
      ) : (
      <div className="card table-card table-scroll">
        {!rows ? <Skeleton rows={4} cols={5} /> : (
        <table>
          <thead><tr><th>Nome</th><th>Dataset</th><th>Versão</th><th>Publicada</th><th>Acesso</th><th>Atualizado</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/designer/${r.id}`}><b>{r.name}</b></Link></td>
                <td>{datasets.find((d) => d.id === r.datasetId)?.name ?? <span className="muted">Consulta própria</span>}</td>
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
