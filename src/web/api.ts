import { useCallback, useEffect, useRef, useState } from "react";

export async function api<T = any>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.json !== undefined ? { "content-type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const data = await res.json().catch(() => ({}));
  // access layer (server auth.ts): 401 = no or wrong token, 403 = address not allowed and no token set
  if (res.status === 401) throw new Error("Not signed in: open the login link from `make login-link`.");
  if (res.status === 403) throw new Error(data.error ?? "Not allowed from this address: open the login link from `make login-link`.");
  if (!res.ok && res.status !== 202) throw new Error(data.error ?? data.reason ?? `HTTP ${res.status}`);
  return data as T;
}

export function usePoll<T>(path: string | null, intervalMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;

  const load = useCallback(async () => {
    if (!pathRef.current) return;
    try {
      const d = await api<T>(pathRef.current);
      setData(d);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    if (!intervalMs) return;
    const t = setInterval(() => document.visibilityState === "visible" && load(), intervalMs);
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [path, intervalMs, load]);

  return { data, error, reload: load };
}

export function useNow(ms = 15000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function ago(ts: number | null | undefined, now = Date.now()) {
  if (!ts) return "?";
  const m = Math.max(0, Math.round((now - ts) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${m % 60 && h < 6 ? ` ${m % 60}m` : ""}`;
  return `${Math.floor(h / 24)}d`;
}

export const usd = (n: number | null | undefined, d = 2) => (n == null ? "-" : `$${n.toFixed(d)}`);
