import { dispatch } from "@/lib/mock";

export type ServerApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string };

async function call<T>(
  method: string,
  path: string,
  params?: Record<string, string | undefined | null>,
  body?: unknown,
): Promise<ServerApiResult<T>> {
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || v === null || String(v).trim() === "") continue;
    query[k] = String(v);
  }
  const res = await dispatch(method, path, query, body);
  const json = res.data;
  if (res.status >= 400) {
    return {
      ok: false,
      status: res.status,
      message: json?.message ?? json?.error ?? `Request failed (${res.status})`,
    };
  }
  return { ok: true, data: (json?.data ?? json) as T };
}

export function serverApiGet<T>(
  path: string,
  params?: Record<string, string | undefined | null>,
): Promise<ServerApiResult<T>> {
  return call<T>("GET", path, params);
}

export function serverApiPost<T>(path: string, body: any): Promise<ServerApiResult<T>> {
  return call<T>("POST", path, undefined, body ?? {});
}
