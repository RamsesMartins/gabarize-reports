import { useEffect, useState } from 'react';
import { api, errorText, type VersionRow } from '../api';
import { useConfirm } from '../components/feedback';
import { Modal } from './ui';

export function VersionsModal({ reportId, published, dirty, onClose, onOpen, onPublish, onUnpublish }: {
  reportId: string; published: number | null; dirty: boolean; onClose(): void;
  onOpen(version: number): void; onPublish(version: number): void; onUnpublish(): void;
}) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<VersionRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get<VersionRow[]>(`/reports/${reportId}/versions`).then(setRows).catch((e) => setError(errorText(e))); }, [reportId]);
  return (
    <Modal title="Versões" onClose={onClose} width={640}>
      <div className="modal-body">
        {error && <div className="alert error">{error}</div>}
        <p className="hint">Salvar cria uma nova versão. Só a versão <b>publicada</b> é executada pelos usuários; o resto é rascunho.</p>
        <table>
          <thead><tr><th>Versão</th><th>Comentário</th><th>Autor</th><th>Quando</th><th /></tr></thead>
          <tbody>
            {rows?.map((v) => (
              <tr key={v.version}>
                <td>v{v.version} {published === v.version && <span className="badge ok">publicada</span>}</td>
                <td>{v.comment ?? <span className="muted">—</span>}</td>
                <td>{v.createdBy ?? '—'}</td>
                <td className="muted small">{new Date(v.createdAt).toLocaleString('pt-BR')}</td>
                <td className="right nowrap">
                  <button className="btn small" onClick={async () => { if (!dirty || (await confirm({ title: 'Descartar alterações não salvas?', message: `Abrir a versão ${v.version} substitui o que você editou e ainda não salvou.`, confirmLabel: 'Abrir e descartar', danger: true }))) onOpen(v.version); }}>Abrir</button>{' '}
                  {published === v.version
                    ? <button className="btn small" onClick={onUnpublish}>Despublicar</button>
                    : <button className="btn small primary" onClick={() => onPublish(v.version)}>Publicar</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
