import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText, type Connection, type SourcePreview } from '../api';
import { Icon } from '../components/Icon';
import { Alert } from '../components/feedback';
import { guessParamType } from './model';
import type { SourceDef } from './store';
import { Modal } from './ui';

export interface AppliedSource { connectionId: string; sql: string; fields: SourcePreview['fields']; parameters: string[] }

const PARAM_RE = /\$P\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const paramsOf = (sql: string) => [...new Set([...sql.matchAll(PARAM_RE)].map((m) => m[1]!))];
const show = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v));

/**
 * Fonte de dados do relatório: conexão + consulta SQL, definidas aqui mesmo (sem dataset pré-cadastrado).
 * Aplicar só altera o rascunho do designer: a consulta é gravada junto com o layout ao salvar a versão.
 */
export function SourceModal({ source, needsFields, published, onClose, onApplied }: {
  source: SourceDef | null; needsFields?: boolean; published: number | null; onClose(): void; onApplied(src: AppliedSource): void;
}) {
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [connectionId, setConnectionId] = useState(source?.connectionId ?? '');
  const [sql, setSql] = useState(source?.sql ?? '');
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<SourcePreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'test' | 'apply' | null>(null);

  useEffect(() => {
    api.get<Connection[]>('/connections')
      .then((c) => { setConns(c); setConnectionId((cur) => cur || c[0]?.id || ''); })
      .catch((e) => setError(errorText(e)));
  }, []);

  const names = useMemo(() => paramsOf(sql), [sql]);
  const changed = (source?.sql ?? '') !== sql || (source?.connectionId ?? '') !== connectionId;
  const conn = conns?.find((c) => c.id === connectionId);
  const edited = () => setPreview(null);

  /** Roda a consulta com os valores de teste. Devolve o resultado (ou null, com o erro já na tela). */
  const runTest = async (): Promise<SourcePreview | null> => {
    setError('');
    const missing = names.filter((n) => !(values[n] ?? '').trim());
    if (missing.length) { setError(`Informe um valor de teste para: ${missing.join(', ')}`); return null; }
    try {
      const p = await api.post<SourcePreview>('/source/preview', {
        connectionId, sql, limit: 20,
        params: Object.fromEntries(names.map((n) => [n, values[n]])),
        paramTypes: Object.fromEntries(names.map((n) => [n, guessParamType(n)])),
      });
      setPreview(p);
      return p;
    } catch (e) { setPreview(null); setError(errorText(e)); return null; }
  };
  const test = async () => { setBusy('test'); await runTest(); setBusy(null); };

  /** Aplicar precisa dos campos da consulta: se ainda não foi testada, testa agora. */
  const apply = async () => {
    setBusy('apply');
    const p = preview ?? (await runTest());
    setBusy(null);
    if (p) onApplied({ connectionId, sql, fields: p.fields, parameters: p.parameters });
  };

  return (
    <Modal title="Fonte de dados" onClose={onClose} width={880}>
      <div className="modal-body">
        {!conns ? (error ? <Alert>{error}</Alert> : <p className="muted">Carregando…</p>) : (
          <>
            {conns.length === 0 && <Alert kind="info">Nenhuma conexão cadastrada. <Link to="/connections">Cadastre uma conexão</Link> para escolher aqui.</Alert>}
            {source?.datasetName && <Alert kind="info">Esta versão usa o dataset compartilhado <b>“{source.datasetName}”</b>. Se você aplicar uma consulta aqui, o relatório passa a ter consulta própria; o dataset e os outros relatórios não mudam.</Alert>}
            {published && <Alert kind="info">A consulta fica guardada <b>nesta versão</b>, junto com o layout. Quem executa continua usando a versão publicada (v{published}) até você publicar a nova.</Alert>}
            <label>Conexão (banco de dados)
              <select value={connectionId} onChange={(e) => { setConnectionId(e.target.value); edited(); }}>
                {conns.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.dialect}</option>)}
              </select>
            </label>
            <label>Consulta SQL
              <textarea className="mono sql-area" rows={9} spellCheck={false} value={sql} autoFocus={!source?.sql}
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
              <button className="btn primary" onClick={apply} disabled={busy !== null || !connectionId || !sql.trim() || (!changed && !!source?.sql && !needsFields)}><Icon name="check" size={15} />{busy === 'apply' ? 'Aplicando…' : 'Aplicar ao rascunho'}</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
