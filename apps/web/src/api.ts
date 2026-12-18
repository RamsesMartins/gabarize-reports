export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

const KEY = 'gz_token';
let token: string | null = sessionStorage.getItem(KEY);

export const getToken = () => token;
export function setToken(t: string | null) {
  token = t;
  if (t) sessionStorage.setItem(KEY, t);
  else sessionStorage.removeItem(KEY);
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Não foi possível falar com o servidor');
  }
  if (res.status === 401 && token) {
    setToken(null);
    window.dispatchEvent(new Event('gz:unauthorized'));
  }
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get('content-type')?.includes('json');
  const data = isJson ? await res.json() : undefined;
  if (!res.ok) {
    const e = (data as { error?: { code: string; message: string; details?: unknown } } | undefined)?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? `Erro ${res.status}`, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T,>(p: string) => request<T>('GET', p),
  post: <T,>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T,>(p: string, b: unknown) => request<T>('PUT', p, b),
  patch: <T,>(p: string, b: unknown) => request<T>('PATCH', p, b),
  del: <T,>(p: string) => request<T>('DELETE', p),
};

// ── tipos da API usados pela interface ──
export interface User { id: string; email: string; name: string; role: 'admin' | 'designer' | 'viewer' }
export interface Connection { id: string; name: string; dialect: string; host: string; port: number | null; database: string; username: string; maxConcurrent: number }
export interface Dataset {
  id: string; name: string; description: string | null; connectionId: string; sql: string;
  fields: { name: string; type: 'string' | 'number' | 'date' | 'boolean'; dbType: string }[]; parameters: string[];
}
export interface ReportRow { id: string; name: string; description: string | null; datasetId: string; visibility: string; publishedVersion: number | null; latestVersion: number | null; updatedAt: string }
export interface SourcePreview { fields: Dataset['fields']; parameters: string[]; dialect: string; rows: Record<string, unknown>[]; truncated: boolean }
export interface VersionRow { version: number; comment: string | null; createdAt: string; createdBy: string | null }

export interface CatalogItem { id: string; name: string; description: string | null; version: number; parameters: import('./run/params').ParamDef[] }
export interface ExecutionRow {
  id: string; reportId: string; reportName: string; version: number; format: 'pdf' | 'xlsx' | 'html';
  status: import('./run/params').ExecStatus; rowCount: number | null; bytes: number | null; error: string | null; errorCode: string | null;
  params: Record<string, unknown> | null; userName: string | null; enqueuedAt: string; startedAt: string | null; finishedAt: string | null; fileAvailable: boolean;
}
export interface UserRow { id: string; email: string; name: string; role: User['role']; active: boolean }

/** Baixa um arquivo autenticado (o token vai no cabeçalho, então não dá para usar <a href> direto). */
export async function fetchFile(path: string): Promise<{ blob: Blob; filename: string; rowCount: number }> {
  const res = await fetch(`/api${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const e = (await res.json().catch(() => null))?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? `Erro ${res.status}`);
  }
  const cd = res.headers.get('content-disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'relatorio';
  return { blob: await res.blob(), filename, rowCount: Number(res.headers.get('x-row-count') ?? 0) };
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));

export interface ScheduleRow {
  id: string; reportId: string; reportName: string; name: string; cron: string; timezone: string;
  params: Record<string, unknown>; format: 'pdf' | 'xlsx'; recipients: string[]; subject: string | null; message: string | null;
  enabled: boolean; ownerId: string; ownerName: string; nextRunAt: string | null; lastRunAt: string | null;
  lastStatus: 'running' | 'sent' | 'error' | 'canceled' | 'skipped' | null; lastError: string | null; reportPublished: boolean;
}
export interface ScheduleConfig {
  smtpConfigured: boolean; allowedDomains: string[]; timezone: string; minIntervalMinutes: number;
  relativeDates: { value: string; label: string }[];
}
