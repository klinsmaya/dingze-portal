import { resolveAppUrl } from '@nocobase/app-client';

export class DingzeHttpError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly payload: unknown;

  constructor(
    status: number,
    message: string,
    payload?: unknown,
    code?: string,
  ) {
    super(message);
    this.name = 'DingzeHttpError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function dingzeUrl(
  action: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const path = resolveAppUrl(`/api/dingze/${action}`);
  const base =
    typeof window !== 'undefined' && path.startsWith('/')
      ? `${window.location.origin}${path}`
      : path;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

function extractMessage(
  payload: unknown,
  fallback: string,
): {
  message: string;
  code?: string;
} {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const err = obj.error as Record<string, unknown> | undefined;
    if (err && typeof err.message === 'string' && err.message) {
      return {
        message: err.message,
        code: typeof err.reason === 'string' ? err.reason : undefined,
      };
    }
    const errs = (obj.errors ??
      (obj.data as Record<string, unknown> | undefined)?.errors) as
      { message?: unknown; code?: unknown }[] | undefined;
    if (Array.isArray(errs) && typeof errs[0]?.message === 'string') {
      return {
        message: errs[0].message,
        code: typeof errs[0].code === 'string' ? errs[0].code : undefined,
      };
    }
  }
  return { message: fallback };
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { message, code } = extractMessage(
      payload,
      `请求失败 (${response.status})`,
    );
    throw new DingzeHttpError(response.status, message, payload, code);
  }
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export async function dingzeGet<T>(
  action: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): Promise<T> {
  const response = await fetch(dingzeUrl(action, query), {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  return parseResponse<T>(response);
}

export async function dingzePost<T>(
  action: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(dingzeUrl(action), {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body ?? {}),
  });
  return parseResponse<T>(response);
}

export async function dingzeUpload<T>(
  action: string,
  form: FormData,
): Promise<T> {
  const response = await fetch(dingzeUrl(action), {
    method: 'POST',
    credentials: 'include',
    body: form,
  });
  return parseResponse<T>(response);
}
