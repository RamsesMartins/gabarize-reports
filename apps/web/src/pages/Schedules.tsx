import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorText, type CatalogItem, type ScheduleConfig, type ScheduleRow } from '../api';
import { useAuth } from '../auth';
import { Icon } from '../components/Icon';
import { Alert, EmptyState, PageHead, Skeleton, useConfirm, useToast } from '../components/feedback';
import { Modal } from '../designer/ui';
import { ParamField, type FetchOptions } from '../run/ParamField';
import { buildParams, initialValues, labelOf, type FormValues, type ParamDef } from '../run/params';
import { DAY_NAMES, DEFAULT_FREQ, describeCron, parseCron, toCron, type Freq } from '../schedules/cron';

const STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: 'Enviado', cls: 'ok' }, running: { label: 'Em andamento', cls: '' }, error: { label: 'Falhou', cls: 'err' },
  canceled: { label: 'Cancelado', cls: 'warn' }, skipped: { label: 'Pulado', cls: 'warn' },
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export function Schedules() {
  const toast = useToast();
  const confirm = useConfirm();
  const { user } = useAuth();
  const [rows, setRows] = useState<ScheduleRow[] | null>(null);
  const [cfg, setCfg] = useState<ScheduleConfig | null>(null);
  const [reports, setReports] = useState<CatalogItem[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<ScheduleRow | 'new' | null>(null);
  const [testTo, setTestTo] = useState('');

  const load = useCallback(() => api.get<ScheduleRow[]>('/schedules').then(setRows).catch((e) => setError(errorText(e))), []);
  useEffect(() => {
    void load();
    api.get<ScheduleConfig>('/schedules/config').then(setCfg).catch((e) => setError(errorText(e)));
    api.get<CatalogItem[]>('/catalog').then(setReports).catch(() => {});
    const t = setInterval(() => void load(), 15_000); // acompanha envios em andamento
    return () => clearInterval(t);
  }, [load]);

  const toggle = async (s: ScheduleRow) => {
    try {
      await api.put(`/schedules/${s.id}`, { reportId: s.reportId, name: s.name, cron: s.cron, timezone: s.timezone, params: s.params, format: s.format, recipients: s.recipients, subject: s.subject ?? undefined, message: s.message ?? undefined, enabled: !s.enabled });
      toast(s.enabled ? 'Agendamento pausado' : 'Agendamento ativado'); await load();
    } catch (e) { toast(errorText(e), 'err'); }
  };
  const runNow = async (s: ScheduleRow) => {
    const ok = await confirm({ title: `Enviar “${s.name}” agora?`, message: `O relatório será gerado e enviado agora para ${s.recipients.length} destinatário(s). A recorrência não muda.`, confirmLabel: 'Enviar agora' });
    if (!ok) return;
    try { await api.post(`/schedules/${s.id}/run`); toast('Geração iniciada; o e-mail sai ao terminar'); setTimeout(() => void load(), 1500); } catch (e) { toast(errorText(e), 'err'); }
  };
  const remove = async (s: ScheduleRow) => {
    const ok = await confirm({ title: `Excluir “${s.name}”?`, message: 'Os envios futuros deixam de acontecer. O histórico de execuções é mantido.', confirmLabel: 'Excluir agendamento', danger: true });
    if (!ok) return;
    try { await api.del(`/schedules/${s.id}`); toast('Agendamento excluído'); await load(); } catch (e) { toast(errorText(e), 'err'); }
  };
  const sendTest = async () => {
    try { await api.post('/schedules/test-email', { to: testTo }); toast(`E-mail de teste enviado para ${testTo}`); } catch (e) { toast(errorText(e), 'err'); }
  };

  return (
    <>
      <PageHead title="Agendamentos" subtitle="Envie relatórios por e-mail automaticamente, no dia e hora que quiser.">
        <button className="btn primary" onClick={() => setEditing('new')} disabled={reports.length === 0}><Icon name="plus" size={16} />Novo agendamento</button>
      </PageHead>
      {error && <Alert>{error}</Alert>}
      {cfg && !cfg.smtpConfigured && (
        <Alert kind="warn">
          O envio de e-mail ainda não está configurado nesta instalação, então nenhum agendamento consegue enviar. Peça ao administrador para definir <code>GZ_SMTP_HOST</code> (e <code>GZ_SMTP_PORT</code>, <code>GZ_SMTP_USER</code>, <code>GZ_SMTP_PASSWORD</code>, <code>GZ_SMTP_FROM</code>) e reiniciar o serviço.
        </Alert>
      )}
      {cfg?.smtpConfigured && user!.role === 'admin' && (
        <div className="card smtp-test">
          <Icon name="mail" size={16} /><span>Servidor de e-mail configurado{cfg.allowedDomains.length > 0 && <> · só para <b>{cfg.allowedDomains.join(', ')}</b></>}.</span>
          <input type="email" placeholder="seu@email.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} aria-label="E-mail para o teste" />
          <button className="btn small" onClick={sendTest} disabled={!testTo.includes('@')}>Enviar e-mail de teste</button>
        </div>
      )}
      {!rows ? <div className="card"><Skeleton rows={4} /></div> : rows.length === 0 ? (
        <div className="card"><EmptyState icon="clock" title="Nenhum agendamento ainda" action={reports.length ? <button className="btn primary" onClick={() => setEditing('new')}><Icon name="plus" size={16} />Criar o primeiro</button> : undefined}>
          {reports.length ? 'Ex.: o faturamento do mês anterior, todo dia 1º às 8h, para a diretoria.' : 'Publique um relatório no Designer para poder agendá-lo.'}
        </EmptyState></div>
      ) : (
        <div className="card tbl-card">
          <table className="tbl">
            <thead><tr><th>Agendamento</th><th>Quando</th><th>Próximo envio</th><th>Último envio</th><th>Para</th><th aria-label="Ações" /></tr></thead>
            <tbody>
              {rows.map((s) => {
                const st = s.lastStatus ? STATUS[s.lastStatus] : null;
                return (
                  <tr key={s.id} className={s.enabled ? '' : 'dim'}>
                    <td><b>{s.name}</b><div className="muted small">{s.reportName} · {s.format.toUpperCase()}{!s.reportPublished && <span className="badge warn"> não publicado</span>}</div></td>
                    <td>{describeCron(s.cron)}<div className="muted small">{s.timezone}</div></td>
                    <td>{s.enabled ? when(s.nextRunAt) : <span className="badge">Pausado</span>}</td>
                    <td>{st ? <span className={`badge ${st.cls}`} title={s.lastError ?? ''}>{st.label}</span> : <span className="muted">—</span>}<div className="muted small">{when(s.lastRunAt)}</div>{s.lastError && <div className="small err-text" title={s.lastError}>{s.lastError.slice(0, 70)}{s.lastError.length > 70 ? '…' : ''}</div>}</td>
                    <td title={s.recipients.join(', ')}>{s.recipients.length === 1 ? s.recipients[0] : `${s.recipients.length} destinatários`}</td>
                    <td className="actions">
                      <button className="icon-btn" onClick={() => runNow(s)} title="Enviar agora" aria-label="Enviar agora"><Icon name="play" size={16} /></button>
                      <button className="icon-btn" onClick={() => toggle(s)} title={s.enabled ? 'Pausar' : 'Ativar'} aria-label={s.enabled ? 'Pausar' : 'Ativar'}><Icon name={s.enabled ? 'stop' : 'refresh'} size={16} /></button>
                      <button className="icon-btn" onClick={() => setEditing(s)} title="Editar" aria-label="Editar"><Icon name="edit" size={16} /></button>
                      <button className="icon-btn danger" onClick={() => remove(s)} title="Excluir" aria-label="Excluir"><Icon name="trash" size={16} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && cfg && <ScheduleModal initial={editing === 'new' ? null : editing} reports={reports} cfg={cfg} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); toast('Agendamento salvo'); }} />}
    </>
  );
}

/** Parâmetro de data no agendamento: data fixa ou relativa ao dia do envio. */
function RelativeDate({ id, value, onChange, cfg }: { id: string; value: string; onChange(v: string): void; cfg: ScheduleConfig }) {
  const known = cfg.relativeDates.some((d) => d.value === value);
  const off = /^@hoje([+-])(\d+)$/.exec(value);
  const mode = value.startsWith('@') ? (known ? value : off ? '@offset' : '@hoje') : 'fixed';
  return (
    <div className="reldate">
      <select id={id} value={mode} onChange={(e) => onChange(e.target.value === 'fixed' ? '' : e.target.value === '@offset' ? '@hoje-7' : e.target.value)} aria-label="Tipo de data">
        <option value="fixed">Data fixa</option>
        {cfg.relativeDates.map((d) => <option key={d.value} value={d.value}>{d.label} (no dia do envio)</option>)}
        <option value="@offset">Hoje ± alguns dias</option>
      </select>
      {mode === 'fixed' && <input type="date" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Data" />}
      {mode === '@offset' && off && (
        <span className="offset">
          <select value={off[1]} onChange={(e) => onChange(`@hoje${e.target.value}${off[2]}`)} aria-label="Antes ou depois"><option value="-">menos</option><option value="+">mais</option></select>
          <input type="number" min={0} max={9999} value={off[2]} onChange={(e) => onChange(`@hoje${off[1]}${Math.max(0, Number(e.target.value) || 0)}`)} aria-label="Dias" /> dias
        </span>
      )}
    </div>
  );
}

function ScheduleModal({ initial, reports, cfg, onClose, onSaved }: {
  initial: ScheduleRow | null; reports: CatalogItem[]; cfg: ScheduleConfig; onClose(): void; onSaved(): void;
}) {
  const [reportId, setReportId] = useState(initial?.reportId ?? reports[0]?.id ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [freq, setFreq] = useState<Freq>(initial ? parseCron(initial.cron) : DEFAULT_FREQ);
  const [timezone, setTimezone] = useState(initial?.timezone ?? cfg.timezone);
  const [format, setFormat] = useState<'pdf' | 'xlsx'>(initial?.format ?? 'pdf');
  const [recipients, setRecipients] = useState(initial?.recipients.join('\n') ?? '');
  const [subject, setSubject] = useState(initial?.subject ?? '');
  const [message, setMessage] = useState(initial?.message ?? '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [times, setTimes] = useState<string[] | null>(null);
  const [cronError, setCronError] = useState('');

  const report = reports.find((r) => r.id === reportId);
  const defs = (report?.parameters ?? []) as ParamDef[];
  const [values, setValues] = useState<FormValues>(() => initialValues(
    (reports.find((r) => r.id === (initial?.reportId ?? reports[0]?.id))?.parameters ?? []) as ParamDef[],
    Object.fromEntries(Object.entries(initial?.params ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : String(v)])),
  ));
  const changeReport = (id: string) => {
    setReportId(id);
    setValues(initialValues((reports.find((r) => r.id === id)?.parameters ?? []) as ParamDef[]));
    setErrors({});
  };

  const cron = toCron(freq);
  useEffect(() => {
    setCronError('');
    const t = setTimeout(() => {
      api.post<{ times: string[] }>('/schedules/preview', { cron, timezone })
        .then((r) => setTimes(r.times)).catch((e) => { setTimes(null); setCronError(errorText(e)); });
    }, 300);
    return () => clearTimeout(t);
  }, [cron, timezone]);

  const list = useMemo(() => recipients.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean), [recipients]);
  const fetchOptions: FetchOptions = (n, deps) => api.post(`/reports/${reportId}/lookup`, { parameter: n, params: deps });

  const save = async () => {
    setError('');
    const built = buildParams(defs, values, { relativeDates: true });
    setErrors(built.errors);
    if (Object.keys(built.errors).length) return;
    setBusy(true);
    try {
      const body = { reportId, name: name.trim(), cron, timezone, params: built.params, format, recipients: list, subject: subject.trim() || undefined, message: message.trim() || undefined, enabled };
      if (initial) await api.put(`/schedules/${initial.id}`, body); else await api.post('/schedules', body);
      onSaved();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  const set = (patch: Partial<Freq>) => setFreq((f) => ({ ...f, ...patch }));
  const timeValue = `${String(freq.hour).padStart(2, '0')}:${String(freq.minute).padStart(2, '0')}`;
  const canSave = !!reportId && name.trim() !== '' && list.length > 0 && !cronError && !busy;

  return (
    <Modal title={initial ? 'Editar agendamento' : 'Novo agendamento'} onClose={onClose} width={720}>
      <div className="sched-form">
        {error && <Alert>{error}</Alert>}
        <label>Relatório<select value={reportId} onChange={(e) => changeReport(e.target.value)}>{reports.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Nome do agendamento<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Faturamento mensal para a diretoria" autoFocus /></label>

        <fieldset className="sched-when">
          <legend>Quando enviar</legend>
          <div className="row">
            <select value={freq.kind} onChange={(e) => { const kind = e.target.value as Freq['kind']; setFreq((f) => ({ ...f, kind, raw: kind === 'custom' && f.kind !== 'custom' ? toCron(f) : f.raw })); }} aria-label="Frequência">
              <option value="daily">Todo dia</option><option value="weekdays">Dias úteis (seg a sex)</option><option value="weekly">Dias da semana</option>
              <option value="monthly">Uma vez por mês</option><option value="custom">Personalizada (cron)</option>
            </select>
            {freq.kind === 'monthly' && (
              <select value={freq.dom} onChange={(e) => set({ dom: e.target.value })} aria-label="Dia do mês">
                {Array.from({ length: 28 }, (_, i) => <option key={i} value={String(i + 1)}>dia {i + 1}</option>)}<option value="L">último dia</option>
              </select>
            )}
            {freq.kind !== 'custom' && <label className="inline">às<input type="time" value={timeValue} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (h !== undefined && m !== undefined) set({ hour: h, minute: m }); }} /></label>}
            {freq.kind === 'custom' && <input className="mono" value={freq.raw} onChange={(e) => set({ raw: e.target.value })} placeholder="min hora dia mês dia-da-semana" aria-label="Expressão cron" />}
          </div>
          {freq.kind === 'weekly' && (
            <div className="days" role="group" aria-label="Dias da semana">
              {DAY_NAMES.map((d, i) => (
                <button type="button" key={d} className={`chip ${freq.days.includes(i) ? 'on' : ''}`} aria-pressed={freq.days.includes(i)} onClick={() => set({ days: freq.days.includes(i) ? freq.days.filter((x) => x !== i) : [...freq.days, i] })}>{d.slice(0, 3)}</button>
              ))}
            </div>
          )}
          <label className="inline tz">Fuso horário<input list="tzs" value={timezone} onChange={(e) => setTimezone(e.target.value)} /><datalist id="tzs">{(Intl as any).supportedValuesOf?.('timeZone').map((z: string) => <option key={z} value={z} />)}</datalist></label>
          {cronError ? <p className="field-error"><Icon name="alert" size={13} />{cronError}</p>
            : times && <p className="muted small">Próximos envios: {times.slice(0, 3).map((t) => new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: timezone })).join(' · ')} …</p>}
        </fieldset>

        {defs.length > 0 && (
          <fieldset>
            <legend>Filtros do relatório</legend>
            <p className="muted small">Datas podem ser relativas ao dia do envio (ex.: “início do mês anterior”), assim o relatório se atualiza sozinho.</p>
            {defs.map((p) => (
              <div key={p.name} className={`field ${errors[p.name] ? 'has-error' : ''}`}>
                <label htmlFor={`sp-${p.name}`}>{labelOf(p)}{p.required && <b className="req"> *</b>}</label>
                {p.type === 'date' && !p.multiple && !p.options && !p.lookup
                  ? <RelativeDate id={`sp-${p.name}`} value={String(values[p.name] ?? '')} onChange={(v) => setValues((c) => ({ ...c, [p.name]: v }))} cfg={cfg} />
                  : <ParamField def={p} id={`sp-${p.name}`} values={values} onChange={(v) => setValues((c) => ({ ...c, [p.name]: v }))} fetchOptions={fetchOptions} />}
                {errors[p.name] && <em className="field-error" role="alert"><Icon name="alert" size={13} />{errors[p.name]}</em>}
              </div>
            ))}
          </fieldset>
        )}

        <fieldset>
          <legend>E-mail</legend>
          <label>Formato do anexo<div className="seg"><button type="button" className={format === 'pdf' ? 'on' : ''} onClick={() => setFormat('pdf')}><Icon name="pdf" size={15} />PDF</button><button type="button" className={format === 'xlsx' ? 'on' : ''} onClick={() => setFormat('xlsx')}><Icon name="excel" size={15} />Excel</button></div></label>
          <label>Destinatários<textarea rows={3} value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="um por linha, ou separados por vírgula" /></label>
          <p className="muted small">{list.length} destinatário(s){cfg.allowedDomains.length > 0 && <> · domínios permitidos: {cfg.allowedDomains.join(', ')}</>}</p>
          <label>Assunto (opcional)<input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Padrão: nome do relatório e a data" maxLength={200} /></label>
          <label>Mensagem (opcional)<textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} /></label>
        </fieldset>

        <label className="inline"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Agendamento ativo</label>
        {!cfg.smtpConfigured && <Alert kind="warn">O envio de e-mail não está configurado: o agendamento será salvo, mas não enviará até o administrador configurar o SMTP.</Alert>}
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" onClick={save} disabled={!canSave}>{busy ? 'Salvando…' : 'Salvar agendamento'}</button>
        </div>
      </div>
    </Modal>
  );
}
