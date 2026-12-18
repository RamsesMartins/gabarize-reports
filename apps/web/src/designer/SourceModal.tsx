import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, errorText, type Connection, type ReportSource, type SourcePreview } from '../api';
import { Icon } from '../components/Icon';
import { Alert } from '../components/feedback';
import { guessParamType } from './model';
import { Modal } from './ui';

const PARAM_RE = /\$P\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const paramsOf = (sql: string) => [...new Set([...sql.matchAll(PARAM_RE)].map((m) => m[1]!))];
const show = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v));

/**
 * Fonte de dados do relatório: conexão + consulta SQL, definidas aqui mesmo (sem dataset pré-cadastrado).
 * `onApplied` recebe a fonte salva para o designer atualizar campos e parâmetros do template.
 */
export function SourceModal({ reportId, published, onClose, onApplied }: {
  reportId: string; published: number | null; onClose(): void; onApplied(src: ReportSource): void;
}) {
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [src, setSrc] = useState<ReportSource | null>(null);
  const [connectionId, setConnectionId] = useState('');
  const [sql, setSql] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<SourcePreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [shared, setShared] = useState<number | null>(null);

  useEffect(() => {
    Promise.all([api.get<Connection[]>('/connections'), api.get<ReportSource>(`/reports/${reportId}/source`)])
      .then(([c, s]) => { setConns(c); setSrc(s); setConnectionId(s.connectionId); setSql(s.sql); })
      .catch((e) => setError(errorText(e)));
  }, [reportId]);

  const names = useMemo(() => paramsOf(sql), [sql]);
  const changed = !!src && (src.sql !== sql || src.connectionId !== connectionId);
  const conn = conns?.find((c) => c.id === connectionId);
  const edited = () => { setPreview(null); setShared(null); };

  const test = async () => {
    setError('');
    const missing = names.filter((n) => !(values[n] ?? '').trim());
    if (missing.length) return setError(`Informe um valor de teste para: ${missing.join(', ')}`);
    setBusy('test');
    try {
      setPreview(await api.post<SourcePreview>('/source/preview', {
        connectionId, sql, limit: 20,
        params: Object.fromEntries(names.map((n) => [n, values[n]])),
        paramTypes: Object.fromEntries(names.map((n) => [n, guessParamType(n)])),
      }));
    } catch (e) { setPreview(null); setError(errorText(e)); } finally { setBusy(null); }
  };

  const save = async (mode?: 'own' | 'shared') => {
    setError(''); setBusy('save');
    try {
      const saved = await api.put<ReportSource>(`/reports/${reportId}/source`, { connectionId, sql, ...(mode ? { mode } : {}) });
      onApplied(saved);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SHARED_DATASET') setShared((e.details as { sharedWith: number }).sharedWith);
      else setError(errorText(e));
    } finally { setBusy(null); }
  };

  return (
    <Modal title="Fonte de dados" onClose={onClose} width={880}>
      <div className="modal-body">
        {!conns || !src ? (error ? <Alert>{error}</Alert> : <p className="muted">Carregando…</p>) : (
          <>
            {conns.length === 0 && <Alert kind="info">Nenhuma conexão cadastrada. <Link to="/connections">Cadastre uma conexão</Link> para escolher aqui.</Alert>}
            {published && changed && <Alert kind="warn">Este relatório está publicado (v{published}). Quem executa usa a consulta salva aqui <b>assim que você aplicar</b>, mesmo antes de publicar uma nova versão do layout.</Alert>}
            <label>Conexão (banco de dados)
              <select value={connectionId} onChange={(e) => { setConnectionId(e.target.value); edited(); }}>
                {conns.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.dialect}</option>)}
              </select>
            </label>
            <label>Consulta SQL
              <textarea className="mono sql-area" rows={9} spellCheck={false} value={sql} autoFocus={!src.sql}
                placeholder={'SELECT loja, SUM(total) AS faturamento\nFROM vendas\nWHERE data >= $P{inicio}\nGROUP BY loja'}
                onChange={(e) => { setSql(e.target.value); edited(); }}
                onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void test(); } }} />
              <span className="field-hint">Somente SELECT. Use <code>{'$P{nome}'}</code> para um filtro que o usuário preenche ao executar. <span className="kbd">Ctrl</span> + <span className="kbd">Enter</span> testa.</span>
            </label>

            {names.length > 0 && (
              <div className="source-params">
                <h4>Valores de teste</h4>
                <div className="form-grid">
                  {names.map((n) => (
                    <label key={n}>{n}
                      <input type={guessParamType(n) === 'date' ? 'date' : 'text'} value={values[n] ?? ''} onChange={(e) => setValues({ ...values, [n]: e.target.value })} />
                    </label>
                  ))}
                </div>
                <span className="field-hint">Só para testar aqui. Quem executa o relatório informa os próprios valores.</span>
              </div>
            )}

            {error && <Alert>{error}</Alert>}
            {shared !== null && (
              <Alert kind="warn">
                <div>Este relatório usa o dataset compartilhado <b>“{src.datasetName}”</b>, que outros {shared} relatório(s) também usam. Como aplicar a nova consulta?</div>
                <div className="alert-actions">
                  <button className="btn primary small" onClick={() => save('own')} disabled={busy !== null}>Só neste relatório (recomendado)</button>
                  <button className="btn small" onClick={() => save('shared')} disabled={busy !== null}>Em todos os {shared + 1} relatórios</button>
                </div>
              </Alert>
            )}

            {preview && (
              <div className="source-preview">
                <div className="preview-head"><Icon name="checkCircle" size={16} /> <b>Consulta válida</b> · {preview.fields.length} coluna(s) · {preview.truncated ? 'primeiras ' : ''}{preview.rows.length} linha(s)</div>
                <div className="table-scroll">
                  <table>
                    <thead><tr>{preview.fields.map((f) => <th key={f.name}>{f.name}<div className="muted small ptype">{f.type}</div></th>)}</tr></thead>
                    <tbody>{preview.rows.map((r, i) => <tr key={i}>{preview.fields.map((f) => <td key={f.name} className="small">{show(r[f.name])}</td>)}</tr>)}</tbody>
                  </table>
                </div>
                {preview.rows.length === 0 && <p className="muted small" style={{ padding: '0 12px 10px' }}>A consulta não devolveu linhas com estes valores de teste.</p>}
              </div>
            )}

            <div className="modal-actions">
              <span className="muted small grow">{conn ? `${conn.host}:${conn.port ?? ''}/${conn.database} · usuário ${conn.username}` : ''}</span>
              <button className="btn ghost" onClick={onClose}>Fechar</button>
              <button className="btn" onClick={test} disabled={busy !== null || !sql.trim() || !connectionId}><Icon name="play" size={14} />{busy === 'test' ? 'Testando…' : 'Testar consulta'}</button>
              <button className="btn primary" onClick={() => save()} disabled={busy !== null || !connectionId || (!changed && !!src.sql)}><Icon name="check" size={15} />{busy === 'save' ? 'Aplicando…' : 'Aplicar ao relatório'}</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
