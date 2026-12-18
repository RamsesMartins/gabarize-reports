import { useEffect, useMemo, useState } from 'react';
import { api, errorText, type ReportRow, type UserRow } from '../api';
import { Alert } from '../components/feedback';
import { Modal } from '../designer/ui';
import { matchesSearch } from '../run/params';

/** Define quem pode executar o relatório: todos os usuários ou só os escolhidos. */
export function AccessModal({ report, onClose, onSaved }: { report: ReportRow; onClose(): void; onSaved(): void }) {
  const [visibility, setVisibility] = useState<'restricted' | 'all_users'>(report.visibility as never);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api.get<UserRow[]>('/users'), api.get<{ id: string }[]>(`/reports/${report.id}/grants`)])
      .then(([u, g]) => { setUsers(u.filter((x) => x.active)); setSelected(new Set(g.map((x) => x.id))); })
      .catch((e) => setError(errorText(e)));
  }, [report.id]);

  const shown = useMemo(() => users?.filter((u) => matchesSearch(`${u.name} ${u.email}`, q)) ?? [], [users, q]);
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const save = async () => {
    setBusy(true); setError('');
    try {
      if (visibility !== report.visibility) await api.patch(`/reports/${report.id}`, { name: report.name, datasetId: report.datasetId, visibility });
      await api.put(`/reports/${report.id}/grants`, { userIds: [...selected] });
      onSaved();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <Modal title={`Acesso — ${report.name}`} onClose={onClose} width={560}>
      <div className="modal-body">
        {!report.publishedVersion && <Alert kind="warn">Este relatório ainda não está publicado: ninguém além do TI consegue executá-lo. Publique uma versão no designer.</Alert>}
        <label className="radio"><input type="radio" checked={visibility === 'all_users'} onChange={() => setVisibility('all_users')} /> <span><b>Todos os usuários</b><br /><span className="muted small">Qualquer pessoa com login vê e executa.</span></span></label>
        <label className="radio"><input type="radio" checked={visibility === 'restricted'} onChange={() => setVisibility('restricted')} /> <span><b>Somente pessoas escolhidas</b><br /><span className="muted small">{selected.size} selecionada(s).</span></span></label>
        {visibility === 'restricted' && (
          <>
            <input type="search" placeholder="Buscar pessoa…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar pessoa" />
            <div className="pick-list">
              {shown.map((u) => (
                <label key={u.id} className="check"><input type="checkbox" checked={selected.has(u.id)} onChange={() => toggle(u.id)} /> <span>{u.name} <span className="muted small">{u.email}</span></span></label>
              ))}
              {users && shown.length === 0 && <div className="muted small">Ninguém encontrado.</div>}
            </div>
          </>
        )}
        {error && <Alert>{error}</Alert>}
        <div className="modal-actions"><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button></div>
      </div>
    </Modal>
  );
}
