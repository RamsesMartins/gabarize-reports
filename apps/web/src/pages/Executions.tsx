import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText, fetchFile, saveBlob, type CatalogItem, type ExecutionRow } from '../api';
import { useAuth } from '../auth';
import { Icon, type IconName } from '../components/Icon';
import { Alert, EmptyState, PageHead, Skeleton, useToast } from '../components/feedback';
import { bytesText, durationText, FORMAT_LABEL, friendlyError, isFinal, STATUS_LABEL, summarizeParams } from '../run/params';

const FORMAT_ICON: Record<string, IconName> = { pdf: 'pdf', xlsx: 'excel', html: 'globe' };
const STATUS_ICON: Record<string, IconName> = { success: 'checkCircle', error: 'xCircle', canceled: 'stop', running: 'refresh', queued: 'history' };

export function Executions() {
  const { user } = useAuth();
  const toast = useToast();
  const tech = user!.role !== 'viewer';
  const [rows, setRows] = useState<ExecutionRow[] | null>(null);
  const [defs, setDefs] = useState<Record<string, CatalogItem['parameters']>>({});
  const [error, setError] = useState('');
  const timer = useRef<number>();

  const load = useCallback(async () => {
    try { setRows(await api.get<ExecutionRow[]>('/executions?limit=100')); setError(''); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); api.get<CatalogItem[]>('/catalog').then((c) => setDefs(Object.fromEntries(c.map((r) => [r.id, r.parameters])))).catch(() => {}); }, [load]);
  useEffect(() => {
    window.clearTimeout(timer.current);
    const pending = rows?.some((r) => !isFinal(r.status));
    timer.current = window.setTimeout(load, pending ? 1500 : 15000);
    return () => window.clearTimeout(timer.current);
  }, [rows, load]);

  const download = async (r: ExecutionRow) => {
    try { const f = await fetchFile(`/executions/${r.id}/file`); saveBlob(f.blob, f.filename); toast(`${f.filename} baixado`); } catch (e) { toast(errorText(e), 'err'); }
  };
  const cancel = async (r: ExecutionRow) => { try { await api.post(`/executions/${r.id}/cancel`); toast('Execução cancelada', 'info'); await load(); } catch (e) { toast(errorText(e), 'err'); } };

  return (
    <>
      <PageHead title={tech ? 'Execuções' : 'Minhas execuções'} subtitle={tech ? 'Histórico de todos os relatórios gerados.' : 'Relatórios que você gerou. Os arquivos ficam disponíveis por alguns dias.'}>
        <button className="btn" onClick={load}><Icon name="refresh" size={16} />Atualizar</button>
      </PageHead>
      {error && <Alert>{error}</Alert>}
      {rows?.length === 0 ? (
        <div className="card"><EmptyState icon="history" title="Você ainda não gerou nenhum relatório" action={<Link className="btn primary" to="/"><Icon name="catalog" size={16} />Ver relatórios</Link>}>Quando gerar um relatório, ele aparece aqui para baixar de novo.</EmptyState></div>
      ) : (
      <div className="card table-card table-scroll">
        {!rows ? <Skeleton rows={5} cols={4} /> : (
        <table>
          <thead><tr><th>Relatório</th>{tech && <th>Usuário</th>}<th>Filtros</th><th>Quando</th><th>Situação</th><th>Resultado</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><b>{r.reportName}</b><div className="muted small"><Icon name={FORMAT_ICON[r.format] ?? 'file'} size={13} /> {FORMAT_LABEL[r.format]} · v{r.version}</div></td>
                {tech && <td>{r.userName ?? '—'}</td>}
                <td className="small">{summarizeParams(defs[r.reportId] ?? [], r.params)}</td>
                <td className="muted small">{new Date(r.enqueuedAt).toLocaleString('pt-BR')}</td>
                <td><span className={`pill ${r.status}`}><Icon name={STATUS_ICON[r.status] ?? 'info'} size={13} />{STATUS_LABEL[r.status]}</span>
                  {r.status === 'error' && <div className="small err-text" title={r.error ?? ''}>{friendlyError(r.errorCode, r.error)}</div>}</td>
                <td className="small muted">{r.status === 'success' ? `${r.rowCount ?? 0} linhas · ${bytesText(r.bytes)} · ${durationText(r.startedAt, r.finishedAt)}` : '—'}</td>
                <td className="right nowrap">
                  <span className="row-actions">
                    {r.status === 'success' && r.fileAvailable && <button className="btn small" onClick={() => download(r)}><Icon name="download" size={14} />Baixar</button>}
                    {r.status === 'success' && !r.fileAvailable && <span className="muted small">arquivo expirado</span>}
                    {!isFinal(r.status) && <button className="btn small" onClick={() => cancel(r)}><Icon name="stop" size={12} />Cancelar</button>}
                    {defs[r.reportId] && <Link className="icon-btn" to={`/run/${r.reportId}`} state={{ params: r.params ?? {} }} title="Executar de novo com os mesmos filtros" aria-label="Executar de novo com os mesmos filtros"><Icon name="refresh" size={16} /></Link>}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>)}
      </div>)}
    </>
  );
}
