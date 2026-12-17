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
export interface VersionRow { version: number; comment: string | null; createdAt: string; createdBy: string | null }

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
