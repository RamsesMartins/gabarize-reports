import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/* ---------- Toasts: confirmam o que aconteceu (visibilidade do estado do sistema) ---------- */
type ToastKind = 'ok' | 'err' | 'info';
interface ToastItem { id: number; kind: ToastKind; text: string }
const ToastCtx = createContext<(text: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

/* ---------- Confirmação: diz a consequência e destaca a ação destrutiva (prevenção de erros) ---------- */
export interface ConfirmOptions { title: string; message?: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean }
const ConfirmCtx = createContext<(o: ConfirmOptions) => Promise<boolean>>(() => Promise.resolve(false));
export const useConfirm = () => useContext(ConfirmCtx);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const [ask, setAsk] = useState<{ opts: ConfirmOptions; resolve(v: boolean): void } | null>(null);

  const toast = useCallback((text: string, kind: ToastKind = 'ok') => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 7000 : 3500);
  }, []);
  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => setAsk({ opts, resolve })), []);
  const close = (v: boolean) => { ask?.resolve(v); setAsk(null); };

  const icon: Record<ToastKind, IconName> = { ok: 'checkCircle', err: 'xCircle', info: 'info' };
  return (
    <ToastCtx.Provider value={toast}>
      <ConfirmCtx.Provider value={confirm}>
        {children}
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`} role={t.kind === 'err' ? 'alert' : 'status'}>
              <Icon name={icon[t.kind]} size={20} /><span>{t.text}</span>
              <button className="icon-btn" aria-label="Fechar aviso" onClick={() => setToasts((l) => l.filter((x) => x.id !== t.id))}><Icon name="x" size={14} /></button>
            </div>
          ))}
        </div>
        {ask && <ConfirmDialog opts={ask.opts} onClose={close} />}
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

function ConfirmDialog({ opts, onClose }: { opts: ConfirmOptions; onClose(v: boolean): void }) {
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // o foco começa em "Cancelar" nas ações destrutivas: Enter sem querer não apaga nada
    (opts.danger ? document.getElementById('gz-confirm-cancel') : okRef.current)?.focus();
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(false); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose, opts.danger]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(false); }}>
      <div className="modal dialog" role="alertdialog" aria-modal="true" aria-labelledby="gz-confirm-title" style={{ width: 400 }}>
        <div className={`dialog-icon ${opts.danger ? 'danger' : ''}`}><Icon name={opts.danger ? 'alert' : 'info'} size={26} /></div>
        <h3 id="gz-confirm-title">{opts.title}</h3>
        {opts.message && <p className="muted">{opts.message}</p>}
        <div className="dialog-actions">
          <button id="gz-confirm-cancel" className="btn" onClick={() => onClose(false)}>{opts.cancelLabel ?? 'Cancelar'}</button>
          <button ref={okRef} className={`btn ${opts.danger ? 'danger-solid' : 'primary'}`} onClick={() => onClose(true)}>{opts.confirmLabel ?? 'Confirmar'}</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Blocos de página ---------- */
export function PageHead({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  useEffect(() => { document.title = `${title} · Gabarize Reports`; }, [title]);
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{subtitle && <p className="subtitle">{subtitle}</p>}</div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon name={icon} size={28} /></div>
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ rows = 4, cols = 1 }: { rows?: number; cols?: number }) {
  return (
    <div className="skeleton-wrap" aria-busy="true" aria-label="Carregando">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-row">{Array.from({ length: cols }, (_, j) => <span key={j} className="skeleton" style={{ width: `${55 + ((i * 7 + j * 13) % 40)}%` }} />)}</div>
      ))}
    </div>
  );
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'info' | 'warn'; children: ReactNode }) {
  return <div className={`alert ${kind}`} role={kind === 'error' ? 'alert' : 'status'}><Icon name={kind === 'error' ? 'xCircle' : kind === 'warn' ? 'alert' : 'info'} size={18} /><div>{children}</div></div>;
}
