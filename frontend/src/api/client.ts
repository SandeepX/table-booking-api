import type {
  ApiErrorBody,
  AuthResponse,
  User,
} from './types';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3000'
).replace(/\/$/, '');
export const API_PREFIX = '/api/v1';

const STORAGE_KEY = 'aangan.session';

export interface StoredSession {
  user: User;
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

type AuthListener = (session: StoredSession | null) => void;

const listeners = new Set<AuthListener>();
let currentSession: StoredSession | null = loadSession();
let refreshInFlight: Promise<StoredSession | null> | null = null;

function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.accessToken || !parsed?.refreshToken || !parsed?.user?.id) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function emit(): void {
  for (const listener of listeners) listener(currentSession);
}

export function getSession(): StoredSession | null {
  return currentSession;
}

export function subscribeSession(listener: AuthListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function saveAuthResponse(response: AuthResponse): StoredSession {
  currentSession = {
    user: response.user,
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    refreshTokenExpiresAt: response.refreshTokenExpiresAt,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSession));
  } catch {
    // Storage may be blocked (private mode); the in-memory session still works.
  }
  emit();
  return currentSession;
}

export function updateSessionUser(user: User): void {
  if (!currentSession) return;
  currentSession = { ...currentSession, user };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSession));
  } catch {
    // ignore
  }
  emit();
}

export function clearSession(): void {
  currentSession = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  emit();
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details: string[];
  readonly body?: ApiErrorBody;

  constructor(status: number, body: Partial<ApiErrorBody> | undefined, fallback: string) {
    const rawMessage = body?.message;
    const details = Array.isArray(rawMessage)
      ? rawMessage
      : rawMessage
        ? [rawMessage]
        : [fallback];
    super(details.join(' '));
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.code;
    this.details = details;
    this.body = body as ApiErrorBody | undefined;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  skipAuthRefresh?: boolean;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `${API_BASE_URL}${API_PREFIX}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const queryString = params.toString();
  return queryString ? `${url}?${queryString}` : url;
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  let body: Partial<ApiErrorBody> | undefined;
  try {
    body = (await response.json()) as Partial<ApiErrorBody>;
  } catch {
    body = undefined;
  }
  return new ApiError(
    response.status,
    body,
    `Request failed with status ${response.status}`,
  );
}

async function tryRefreshSession(): Promise<StoredSession | null> {
  if (!currentSession?.refreshToken) return null;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const response = await fetch(buildUrl('/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: currentSession?.refreshToken }),
      });
      if (!response.ok) {
        clearSession();
        return null;
      }
      const data = (await response.json()) as AuthResponse;
      return saveAuthResponse(data);
    } catch {
      // Network error: keep the session so the user can retry once online.
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, query, skipAuthRefresh, signal } = options;
  const url = buildUrl(path, query);

  const isFormData = body instanceof FormData;

  const execute = async (): Promise<Response> => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined && !isFormData) {
      headers['Content-Type'] = 'application/json';
    }
    if (currentSession?.accessToken) {
      headers.Authorization = `Bearer ${currentSession.accessToken}`;
    }
    return fetch(url, {
      method,
      headers,
      body:
        body === undefined
          ? undefined
          : isFormData
            ? (body as FormData)
            : JSON.stringify(body),
      signal,
    });
  };

  let response: Response;
  try {
    response = await execute();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, undefined, 'Cannot reach the server. Is the API running?');
  }

  if (response.status === 401 && !skipAuthRefresh && currentSession) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      response = await execute();
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const api = {
  get<T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(path, { ...options, method: 'GET' });
  },
  post<T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(path, { ...options, method: 'POST', body });
  },
  patch<T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(path, { ...options, method: 'PATCH', body });
  },
  put<T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(path, { ...options, method: 'PUT', body });
  },
  postForm<T>(path: string, form: FormData, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(path, { ...options, method: 'POST', body: form });
  },
  putForm<T>(path: string, form: FormData, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(path, { ...options, method: 'PUT', body: form });
  },
  delete<T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) {
    return apiRequest<T>(path, { ...options, method: 'DELETE' });
  },
};

/**
 * Submits a gateway redirect.
 * - POST (eSewa): builds a hidden HTML form with signed fields and submits it.
 * - GET (Khalti): navigates to the hosted checkout URL.
 */
export function submitPaymentRedirect(action: {
  method: 'GET' | 'POST';
  url: string;
  fields?: Record<string, string>;
}): void {
  if (action.method === 'GET') {
    window.location.assign(action.url);
    return;
  }
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = action.url;
  form.style.display = 'none';
  for (const [name, value] of Object.entries(action.fields ?? {})) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}
