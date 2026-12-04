'use client';

export type UserRole =
  | 'prospective_tenant'
  | 'active_tenant'
  | 'owner'
  | 'broker'
  | 'facility_manager'
  | 'admin';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export interface AuthSession {
  user: SessionUser;
  accessToken: string;
  refreshToken: string;
}

const STORAGE_KEY = 'propertysphere_session_v1';

export const DEMO_ACCOUNTS: Array<{
  email: string;
  label: string;
  role: UserRole;
  summary: string;
}> = [
  {
    email: 'prospect@propertysphere.local',
    label: 'Maya Lin',
    role: 'prospective_tenant',
    summary: 'Search homes, book visits, apply & sign lease',
  },
  {
    email: 'tenant@propertysphere.local',
    label: 'Jordan Alvarez',
    role: 'active_tenant',
    summary: 'Pay rent with receipts, renew lease, report repairs',
  },
  {
    email: 'owner@propertysphere.local',
    label: 'Elena Vance',
    role: 'owner',
    summary: 'Manage own properties, approve apps, view yield',
  },
  {
    email: 'broker@propertysphere.local',
    label: 'Marcus Sterling',
    role: 'broker',
    summary: 'Answer inquiries, confirm tours, pre-screen leads',
  },
  {
    email: 'facility@propertysphere.local',
    label: 'Priya Nair',
    role: 'facility_manager',
    summary: 'Triage repairs, log costs, certify unit readiness',
  },
  {
    email: 'admin@propertysphere.local',
    label: 'David Chen',
    role: 'admin',
    summary: 'Platform governance, roles, audit logs, health',
  },
];

export function readSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

export function writeSession(session: AuthSession | null): void {
  if (typeof window === 'undefined') return;
  if (!session) {
    window.localStorage.removeItem(STORAGE_KEY);
  } else {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  }
  window.dispatchEvent(new Event('ps-session-change'));
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const session = readSession();
  const token = options.token !== undefined ? options.token : session?.accessToken;
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }

  const res = await fetch(`/api/v1${path}`, { ...options, headers });
  const json = (await res.json().catch(() => ({}))) as {
    data?: T;
    error?: { code?: string; message?: string };
  };

  if (!res.ok) {
    if (res.status === 401 && session?.refreshToken && !path.startsWith('/auth/')) {
      const refreshed = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      });
      if (refreshed.ok) {
        const refJson = (await refreshed.json()) as { data: AuthSession };
        writeSession(refJson.data);
        const retryHeaders = new Headers(options.headers);
        if (options.body && !retryHeaders.has('content-type')) {
          retryHeaders.set('content-type', 'application/json');
        }
        retryHeaders.set('authorization', `Bearer ${refJson.data.accessToken}`);
        const retry = await fetch(`/api/v1${path}`, { ...options, headers: retryHeaders });
        const retryJson = (await retry.json().catch(() => ({}))) as {
          data?: T;
          error?: { code?: string; message?: string };
        };
        if (retry.ok) return retryJson.data as T;
        throw new ApiError(
          retry.status,
          retryJson.error?.code ?? 'API_ERROR',
          retryJson.error?.message ?? 'Request failed'
        );
      }
      writeSession(null);
    }
    throw new ApiError(
      res.status,
      json.error?.code ?? 'API_ERROR',
      json.error?.message ?? `Request failed (${res.status})`
    );
  }
  return json.data as T;
}

export async function loginWithEmail(email: string, password: string): Promise<AuthSession> {
  const data = await apiFetch<AuthSession>('/auth/login', {
    method: 'POST',
    token: null,
    body: JSON.stringify({ email, password }),
  });
  writeSession(data);
  return data;
}

export async function registerAccount(input: {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
}): Promise<AuthSession> {
  const data = await apiFetch<AuthSession>('/auth/register', {
    method: 'POST',
    token: null,
    body: JSON.stringify(input),
  });
  writeSession(data);
  return data;
}

export async function logoutSession(): Promise<void> {
  const session = readSession();
  if (session?.accessToken) {
    await apiFetch('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    }).catch(() => undefined);
  }
  writeSession(null);
}
