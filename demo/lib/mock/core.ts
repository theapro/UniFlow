export type MockRequest = {
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, any>;
  body: any;
};

export type MockResponse = { status: number; data: any };

export type MockHandler = (
  req: MockRequest,
) => MockResponse | Promise<MockResponse>;

type RouteDef = {
  method: string;
  regex: RegExp;
  keys: string[];
  handler: MockHandler;
};

const routes: RouteDef[] = [];

function compile(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const src = pattern
    .replace(/\/+$/, "")
    .split("/")
    .map((seg) => {
      if (seg.startsWith(":")) {
        keys.push(seg.slice(1));
        return "([^/]+)";
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return { regex: new RegExp(`^${src}/?$`), keys };
}

export function route(method: string, pattern: string, handler: MockHandler) {
  const { regex, keys } = compile(pattern);
  routes.push({ method: method.toUpperCase(), regex, keys, handler });
}

export const get = (p: string, h: MockHandler) => route("GET", p, h);
export const post = (p: string, h: MockHandler) => route("POST", p, h);
export const put = (p: string, h: MockHandler) => route("PUT", p, h);
export const patch = (p: string, h: MockHandler) => route("PATCH", p, h);
export const del = (p: string, h: MockHandler) => route("DELETE", p, h);

export function ok(data?: unknown, message = "OK"): MockResponse {
  return {
    status: 200,
    data: { success: true, message, ...(data === undefined ? {} : { data }) },
  };
}

export function created(data?: unknown, message = "Created"): MockResponse {
  return {
    status: 201,
    data: { success: true, message, ...(data === undefined ? {} : { data }) },
  };
}

export function fail(status: number, message: string): MockResponse {
  return { status, data: { success: false, message } };
}

export function raw(body: unknown, status = 200): MockResponse {
  return { status, data: body };
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function dispatch(
  method: string,
  url: string,
  query: Record<string, any> = {},
  body: any = undefined,
): Promise<MockResponse> {
  const u = new URL(url, "http://mock.local");
  const path = u.pathname.replace(/\/+$/, "") || "/";
  const mergedQuery: Record<string, any> = {};
  u.searchParams.forEach((v, k) => (mergedQuery[k] = v));
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null) mergedQuery[k] = v;
  }

  const m = method.toUpperCase();
  for (const r of routes) {
    if (r.method !== m) continue;
    const match = r.regex.exec(path);
    if (!match) continue;
    const params: Record<string, string> = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(match[i + 1])));
    try {
      return await r.handler({ method: m, path, params, query: mergedQuery, body });
    } catch (e: any) {
      if (e instanceof HttpError) return fail(e.status, e.message);
      console.error("[demo-api]", m, path, e);
      return fail(500, e?.message ?? "Internal error");
    }
  }
  console.warn("[demo-api] no route for", m, path);
  return fail(404, `Route not found: ${m} ${path}`);
}

// ---------- shared helpers ----------

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export const nowIso = () => new Date().toISOString();

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export function contains(value: unknown, q: unknown): boolean {
  const needle = String(q ?? "")
    .trim()
    .toLowerCase();
  if (!needle) return true;
  return String(value ?? "")
    .toLowerCase()
    .includes(needle);
}

export function matchesAny(values: unknown[], q: unknown): boolean {
  const needle = String(q ?? "").trim();
  if (!needle) return true;
  return values.some((v) => contains(v, needle));
}

export function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Slice by `skip`/`take` query params. */
export function pageOf<T>(items: T[], query: Record<string, any>, defTake = 50) {
  const take = Math.max(0, num(query.take, defTake));
  const skip = Math.max(0, num(query.skip, 0));
  return { items: items.slice(skip, skip + take), total: items.length, take, skip };
}

/** Deterministic pseudo-random number in [0, 1) derived from a string. */
export function hashRandom(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function pick<T>(items: T[], seed: string): T {
  return items[Math.floor(hashRandom(seed) * items.length) % items.length];
}

export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function daysAgoIso(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, Math.floor(hashRandom(String(days)) * 60), 0, 0);
  return d.toISOString();
}

export function minutesAgoIso(min: number): string {
  return new Date(Date.now() - min * 60_000).toISOString();
}

export function requireFound<T>(value: T | undefined | null, what = "Resource"): T {
  if (value === undefined || value === null) {
    throw new HttpError(404, `${what} not found`);
  }
  return value;
}
