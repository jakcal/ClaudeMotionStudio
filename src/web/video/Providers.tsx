// Settings > Agent > Provider: run the agent on the Claude login (default) or on a saved model provider through the
// studio's /llm proxy (docs/LLM_PROXY.md). Keys never come back from the server: only keyHint.
import { useEffect, useId, useState } from "react";
import { api } from "../api";
import { field, Row, seg, segWrap, type SaveState } from "../pages/VideoSettings";
import { btn, btnGhost, btnPrimary } from "./shared";
import type { ModelMap, Prices, ProviderInput, ProviderKind, ProviderPublic } from "../../server/llm/types";

// Preset shape is not pinned in the doc: everything but name is optional, missing fields keep the form defaults.
type Preset = Partial<Omit<ProviderInput, "apiKey" | "models">> & { id?: string; name: string; models?: Partial<ModelMap>; note?: string };
type ListResponse = { providers: ProviderPublic[]; active: number; presets: Preset[] };
type TestResult = { ok: boolean; latencyMs: number; text: string | null; toolCall: boolean; model: string; error: string | null };

export const KIND_LABEL: Record<ProviderKind, string> = { anthropic: "Anthropic-compatible", openai: "OpenAI-compatible" };
const FAMILIES = ["opus", "sonnet", "haiku"] as const;
const PRICE_KEYS: { id: keyof Prices; label: string }[] = [
  { id: "input", label: "Input" },
  { id: "output", label: "Output" },
  { id: "cacheRead", label: "Cache read" },
  { id: "cacheWrite", label: "Cache write" },
];

function Badge({ children, tone = "dim" }: { children: React.ReactNode; tone?: "dim" | "go" }) {
  return <span className={`rounded px-1.5 py-px text-[11px] font-medium ${tone === "go" ? "bg-go/10 text-go" : "bg-raise text-dim"}`}>{children}</span>;
}

export function ProviderBlock({ active, state, onPick, onChanged }: { active: number; state: SaveState[string]; onPick: (id: number) => void; onChanged: () => void }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // null = closed, "new" = add form, number = edit that provider
  const [editing, setEditing] = useState<"new" | number | null>(null);
  const load = () =>
    api<ListResponse>("/llm/providers")
      .then((d) => {
        setData(d);
        setErr(null);
      })
      .catch((e) => setErr((e as Error).message));
  useEffect(() => {
    load();
  }, []);
  const providers = data?.providers ?? [];
  const activeName = active ? providers.find((p) => p.id === active)?.name ?? `#${active}` : null;

  return (
    <>
      <Row
        label="Provider"
        hint="Who answers the agent. Claude login = this machine's claude login. A provider = your own API key, through the studio."
        state={state}
      >
        <span className={segWrap} role="group" aria-label="Agent provider">
          <button className={seg(active === 0)} aria-pressed={active === 0} onClick={() => active !== 0 && onPick(0)}>Claude login (default)</button>
          {providers.map((p) => (
            <button key={p.id} className={seg(active === p.id)} aria-pressed={active === p.id} onClick={() => active !== p.id && onPick(p.id)}>{p.name}</button>
          ))}
          {active !== 0 && !providers.some((p) => p.id === active) && data && (
            <span className={seg(true)}>Unknown #{active}</span>
          )}
        </span>
      </Row>
      <div className="grid gap-3 sm:pl-[16.5rem]">
        <p className="text-[12px] text-faint">
          {activeName ? <>Runs use <span className="font-medium text-fg">{activeName}</span>. </> : null}
          Other models may make weaker films. Keys stay on the studio server: the agent only gets a token for its run.
        </p>
        {err && (
          <p role="alert" className="text-[13px] text-warn">
            Couldn't load providers: {err} <button className="underline" onClick={load}>Try again</button>
          </p>
        )}
        {providers.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {providers.map((p) =>
              editing === p.id ? (
                <li key={p.id} className="px-3 py-3">
                  <ProviderForm
                    initial={p}
                    presets={[]}
                    onCancel={() => setEditing(null)}
                    onSaved={() => {
                      setEditing(null);
                      load();
                    }}
                  />
                </li>
              ) : (
                <ProviderItem
                  key={p.id}
                  p={p}
                  active={active === p.id}
                  onEdit={() => setEditing(p.id)}
                  onDeleted={() => {
                    load();
                    if (active === p.id) onChanged();
                  }}
                />
              ),
            )}
          </ul>
        )}
        {editing === "new" ? (
          <div className="rounded-lg border border-line px-3 py-3">
            <ProviderForm
              presets={data?.presets ?? []}
              onCancel={() => setEditing(null)}
              onSaved={() => {
                setEditing(null);
                load();
              }}
            />
          </div>
        ) : (
          <div>
            <button className={btn} onClick={() => setEditing("new")} disabled={!data}>Add provider</button>
          </div>
        )}
      </div>
    </>
  );
}

function ProviderItem({ p, active, onEdit, onDeleted }: { p: ProviderPublic; active: boolean; onEdit: () => void; onDeleted: () => void }) {
  const [test, setTest] = useState<TestResult | { error: string } | "busy" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [delErr, setDelErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const runTest = async () => {
    setTest("busy");
    try {
      setTest(await api<TestResult>(`/llm/providers/${p.id}/test`, { method: "POST" }));
    } catch (e) {
      setTest({ error: (e as Error).message });
    }
  };
  const del = async () => {
    setBusy(true);
    setDelErr(null);
    try {
      await api(`/llm/providers/${p.id}`, { method: "DELETE" });
      onDeleted();
    } catch (e) {
      setDelErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <li className="grid gap-2 px-3 py-2.5">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] font-medium text-fg">{p.name}</span>
            <Badge>{KIND_LABEL[p.kind] ?? p.kind}</Badge>
            {active && <Badge tone="go">Active</Badge>}
          </div>
          <div className="mt-0.5 truncate font-mono text-[12px] text-dim" title={p.baseUrl}>{p.baseUrl}</div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] text-faint">
            <span>Key: {p.hasKey ? <span className="font-mono">{p.keyHint}</span> : "no key"}</span>
            {FAMILIES.map((f) => (
              <span key={f}>
                {f}: <span className="font-mono text-dim">{p.models?.[f] || "-"}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          <button className={btn} onClick={runTest} disabled={test === "busy"} aria-label={`Test ${p.name}`}>{test === "busy" ? "Testing…" : "Test"}</button>
          <button className={btn} onClick={onEdit} aria-label={`Edit ${p.name}`}>Edit</button>
          {!confirm && (
            <button className={`${btnGhost} text-warn hover:text-warn`} onClick={() => setConfirm(true)} aria-label={`Delete ${p.name}`}>Delete…</button>
          )}
        </div>
      </div>
      {confirm && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[13px]">
          <span className="text-fg">Delete {p.name}?{active ? " Runs go back to the Claude login." : ""}</span>
          <span className="ml-auto flex gap-1">
            <button className={btn} onClick={() => setConfirm(false)} disabled={busy}>Cancel</button>
            <button className="inline-flex items-center justify-center rounded-lg bg-warn px-3 py-1.5 text-[13px] font-semibold text-white transition hover:brightness-95 disabled:opacity-40" onClick={del} disabled={busy} autoFocus>
              {busy ? "Deleting…" : "Delete"}
            </button>
          </span>
          {delErr && <span className="w-full text-warn">{delErr}</span>}
        </div>
      )}
      {test && test !== "busy" && <TestLine r={test} />}
    </li>
  );
}

function TestLine({ r }: { r: TestResult | { error: string } }) {
  if (!("ok" in r) || !r.ok) {
    const e = "ok" in r ? r.error ?? "Failed." : r.error;
    return (
      <p role="status" className="rounded-lg bg-warn/10 px-3 py-2 text-[12.5px] text-warn">
        {"latencyMs" in r && r.latencyMs ? <span className="tnum">{r.latencyMs} ms · </span> : null}
        {e}
      </p>
    );
  }
  return (
    <p role="status" className="rounded-lg bg-go/10 px-3 py-2 text-[12.5px] text-fg">
      <span className="font-medium text-go">OK</span>
      <span className="text-dim tnum"> · {r.latencyMs} ms · {r.model}</span>
      <span className={r.toolCall ? "text-go" : "text-warn"}> · tool call {r.toolCall ? "worked" : "failed: the agent needs tools"}</span>
      {r.text && <span className="mt-1 block truncate text-dim" title={r.text}>"{r.text}"</span>}
    </p>
  );
}

// ---- add / edit form ----

type Form = {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  models: ModelMap;
  authHeader: "x-api-key" | "bearer";
  passBeta: boolean;
  maxTokensField: "max_tokens" | "max_completion_tokens";
  maxOutputTokens: string;
  headers: { k: string; v: string }[];
  prices: Record<keyof Prices, string>;
};

const EMPTY: Form = {
  name: "",
  kind: "anthropic",
  baseUrl: "",
  apiKey: "",
  models: { opus: "", sonnet: "", haiku: "" },
  authHeader: "x-api-key",
  passBeta: false,
  maxTokensField: "max_tokens",
  maxOutputTokens: "",
  headers: [],
  prices: { input: "", output: "", cacheRead: "", cacheWrite: "" },
};

const headerRows = (h: Record<string, string> | undefined) => Object.entries(h ?? {}).map(([k, v]) => ({ k, v }));

function fromProvider(p: ProviderPublic): Form {
  return {
    name: p.name,
    kind: p.kind,
    baseUrl: p.baseUrl,
    apiKey: "",
    models: { opus: p.models?.opus ?? "", sonnet: p.models?.sonnet ?? "", haiku: p.models?.haiku ?? "" },
    authHeader: p.authHeader,
    passBeta: p.passBeta,
    maxTokensField: p.maxTokensField,
    maxOutputTokens: p.maxOutputTokens == null ? "" : String(p.maxOutputTokens),
    headers: headerRows(p.headers),
    prices: p.prices
      ? { input: String(p.prices.input), output: String(p.prices.output), cacheRead: String(p.prices.cacheRead), cacheWrite: String(p.prices.cacheWrite) }
      : EMPTY.prices,
  };
}

function fromPreset(pr: Preset, keep: Form): Form {
  return {
    ...EMPTY,
    apiKey: keep.apiKey,
    name: pr.name ?? "",
    kind: pr.kind ?? EMPTY.kind,
    baseUrl: pr.baseUrl ?? "",
    models: { ...EMPTY.models, ...(pr.models ?? {}) },
    authHeader: pr.authHeader ?? EMPTY.authHeader,
    passBeta: pr.passBeta ?? EMPTY.passBeta,
    maxTokensField: pr.maxTokensField ?? EMPTY.maxTokensField,
    maxOutputTokens: pr.maxOutputTokens == null ? "" : String(pr.maxOutputTokens),
    headers: headerRows(pr.headers),
  };
}

const num = (s: string) => (s.trim() === "" ? null : Number(s));

// Form -> body, or an error message for the first bad field
function toBody(f: Form, editing: boolean): { body: Partial<ProviderInput> } | { error: string } {
  if (!f.name.trim()) return { error: "Give it a name." };
  if (!/^https?:\/\/\S+$/.test(f.baseUrl.trim())) return { error: "Base URL must start with http:// or https://." };
  if (!f.models.sonnet.trim()) return { error: "The sonnet model is required." };
  const maxOut = num(f.maxOutputTokens);
  if (maxOut != null && (!Number.isInteger(maxOut) || maxOut <= 0)) return { error: "Max output tokens must be a whole number above 0." };
  const headers: Record<string, string> = {};
  for (const { k, v } of f.headers) {
    if (!k.trim() && !v.trim()) continue;
    if (!/^[A-Za-z0-9-]+$/.test(k.trim())) return { error: `Header name "${k}" is not valid.` };
    headers[k.trim()] = v;
  }
  let prices: Prices | null = null;
  const pv = Object.fromEntries(PRICE_KEYS.map(({ id }) => [id, num(f.prices[id])])) as Record<keyof Prices, number | null>;
  if (Object.values(pv).some((x) => x != null)) {
    if (Object.values(pv).some((x) => x != null && (!Number.isFinite(x) || x < 0))) return { error: "Prices must be numbers, 0 or more." };
    if (pv.input == null || pv.output == null) return { error: "Prices: give at least input and output, or leave all empty." };
    prices = { input: pv.input, output: pv.output, cacheRead: pv.cacheRead ?? pv.input, cacheWrite: pv.cacheWrite ?? pv.input };
  }
  const body: Partial<ProviderInput> = {
    name: f.name.trim(),
    kind: f.kind,
    baseUrl: f.baseUrl.trim().replace(/\/+$/, ""),
    models: { opus: f.models.opus.trim(), sonnet: f.models.sonnet.trim(), haiku: f.models.haiku.trim() },
    authHeader: f.authHeader,
    passBeta: f.passBeta,
    maxTokensField: f.maxTokensField,
    maxOutputTokens: maxOut,
    headers,
    prices,
  };
  // edit: empty key = keep the stored one, so leave it out
  if (!editing || f.apiKey) body.apiKey = f.apiKey;
  return { body };
}

function Field({ label, hint, children, wide }: { label: string; hint?: React.ReactNode; children: (id: string) => React.ReactNode; wide?: boolean }) {
  const id = useId();
  return (
    <div className={`grid content-start gap-1 ${wide ? "sm:col-span-2" : ""}`}>
      <label htmlFor={id} className="text-[12.5px] font-medium text-fg">{label}</label>
      {children(id)}
      {hint && <span className="text-[11.5px] text-faint">{hint}</span>}
    </div>
  );
}

function ProviderForm({ initial, presets, onCancel, onSaved }: { initial?: ProviderPublic; presets: Preset[]; onCancel: () => void; onSaved: () => void }) {
  const editing = !!initial;
  const [f, setF] = useState<Form>(initial ? fromProvider(initial) : EMPTY);
  const [preset, setPreset] = useState("");
  const [adv, setAdv] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const presetNote = presets[Number(preset)]?.note;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = toBody(f, editing);
    if ("error" in r) return setErr(r.error);
    setBusy(true);
    setErr(null);
    try {
      await api(editing ? `/llm/providers/${initial!.id}` : "/llm/providers", { method: editing ? "PUT" : "POST", json: r.body });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const input = `${field} w-full`;
  return (
    <form onSubmit={submit} className="grid gap-4" aria-label={editing ? `Edit ${initial!.name}` : "Add a provider"}>
      <h3 className="text-[13.5px] font-semibold text-fg">{editing ? `Edit ${initial!.name}` : "Add a provider"}</h3>
      {!editing && presets.length > 0 && (
        <Field label="Start from" hint={presetNote ?? "Fills the kind and base URL. You add the key and the models."}>
          {(id) => (
            <select
              id={id}
              className={`${field} w-full max-w-sm`}
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value);
                if (e.target.value !== "") setF((x) => fromPreset(presets[Number(e.target.value)], x));
              }}
            >
              <option value="">Blank</option>
              {presets.map((p, i) => <option key={p.id ?? i} value={i}>{p.name}</option>)}
            </select>
          )}
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">{(id) => <input id={id} className={input} value={f.name} onChange={(e) => set("name", e.target.value)} required autoComplete="off" />}</Field>
        <Field label="Kind" hint={f.kind === "anthropic" ? "Speaks the Anthropic Messages API: forwarded as is." : "Speaks /chat/completions: the studio translates."}>
          {(id) => (
            <span id={id} className={`${segWrap} w-fit`} role="group" aria-label="Kind">
              {(["anthropic", "openai"] as const).map((k) => (
                <button type="button" key={k} className={seg(f.kind === k)} aria-pressed={f.kind === k} onClick={() => set("kind", k)}>{KIND_LABEL[k]}</button>
              ))}
            </span>
          )}
        </Field>
        <Field label="Base URL" wide hint={f.kind === "anthropic" ? "Root without /v1, e.g. https://api.anthropic.com" : "Root with /v1, e.g. https://api.openai.com/v1"}>
          {(id) => <input id={id} type="url" className={`${input} font-mono`} value={f.baseUrl} onChange={(e) => set("baseUrl", e.target.value)} required spellCheck={false} autoComplete="off" />}
        </Field>
        <Field label="API key" wide hint={editing ? (initial!.hasKey ? `Empty = keep the current key (${initial!.keyHint}).` : "Empty = keep: no key stored.") : "Empty for local servers that need none. Stored on the studio server only."}>
          {(id) => <input id={id} type="password" className={`${input} font-mono`} value={f.apiKey} onChange={(e) => set("apiKey", e.target.value)} placeholder={editing && initial!.hasKey ? "••••••••" : ""} autoComplete="new-password" spellCheck={false} />}
        </Field>
      </div>

      <fieldset className="grid gap-2">
        <legend className="text-[12.5px] font-medium text-fg">Models</legend>
        <p className="text-[11.5px] text-faint">The provider's model ids. Opus jobs = films, sonnet = the rest, haiku = the CLI's small background calls. Empty opus or haiku uses sonnet.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {FAMILIES.map((m) => (
            <Field key={m} label={m === "sonnet" ? "sonnet (required)" : m}>
              {(id) => <input id={id} className={`${input} font-mono`} value={f.models[m]} onChange={(e) => set("models", { ...f.models, [m]: e.target.value })} required={m === "sonnet"} spellCheck={false} autoComplete="off" />}
            </Field>
          ))}
        </div>
      </fieldset>

      <div>
        <button type="button" className={`${btnGhost} -ml-2.5`} aria-expanded={adv} onClick={() => setAdv(!adv)}>
          Advanced <span aria-hidden>{adv ? "▴" : "▾"}</span>
        </button>
        {adv && (
          <div className="mt-2 grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {f.kind === "anthropic" ? (
                <>
                  <Field label="Send the key as">
                    {(id) => (
                      <span id={id} className={`${segWrap} w-fit`} role="group" aria-label="Send the key as">
                        {(["x-api-key", "bearer"] as const).map((h) => (
                          <button type="button" key={h} className={`${seg(f.authHeader === h)} font-mono`} aria-pressed={f.authHeader === h} onClick={() => set("authHeader", h)}>{h === "bearer" ? "Authorization: Bearer" : "x-api-key"}</button>
                        ))}
                      </span>
                    )}
                  </Field>
                  <Field label="Beta headers" hint="Forward the CLI's anthropic-beta header. Third-party endpoints often reject it.">
                    {(id) => (
                      <label htmlFor={id} className="flex w-fit items-center gap-2 text-[13px] text-dim">
                        <input id={id} type="checkbox" checked={f.passBeta} onChange={(e) => set("passBeta", e.target.checked)} />
                        Pass through
                      </label>
                    )}
                  </Field>
                </>
              ) : (
                <Field label="Token limit field" hint="o-series and newer OpenAI models want max_completion_tokens.">
                  {(id) => (
                    <span id={id} className={`${segWrap} w-fit`} role="group" aria-label="Token limit field">
                      {(["max_tokens", "max_completion_tokens"] as const).map((k) => (
                        <button type="button" key={k} className={`${seg(f.maxTokensField === k)} font-mono`} aria-pressed={f.maxTokensField === k} onClick={() => set("maxTokensField", k)}>{k}</button>
                      ))}
                    </span>
                  )}
                </Field>
              )}
              <Field label="Max output tokens" hint="Cap sent upstream. Empty = the CLI's value.">
                {(id) => <input id={id} inputMode="numeric" className={`${field} w-32 tnum`} value={f.maxOutputTokens} onChange={(e) => set("maxOutputTokens", e.target.value)} autoComplete="off" />}
              </Field>
            </div>

            <fieldset className="grid gap-2">
              <legend className="text-[12.5px] font-medium text-fg">Extra headers</legend>
              {f.headers.map((h, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <input aria-label={`Header ${i + 1} name`} placeholder="HTTP-Referer" className={`${field} w-48 font-mono`} value={h.k} onChange={(e) => set("headers", f.headers.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))} spellCheck={false} autoComplete="off" />
                  <input aria-label={`Header ${i + 1} value`} className={`${field} min-w-0 flex-1 font-mono`} value={h.v} onChange={(e) => set("headers", f.headers.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))} spellCheck={false} autoComplete="off" />
                  <button type="button" className={btnGhost} onClick={() => set("headers", f.headers.filter((_, j) => j !== i))} aria-label={`Remove header ${h.k || i + 1}`}>✕</button>
                </div>
              ))}
              <button type="button" className={`${btnGhost} -ml-2.5 w-fit`} onClick={() => set("headers", [...f.headers, { k: "", v: "" }])}>+ Add header</button>
            </fieldset>

            <fieldset className="grid gap-2">
              <legend className="text-[12.5px] font-medium text-fg">Prices, $ per million tokens</legend>
              <p className="text-[11.5px] text-faint">Optional. All empty = runs show no cost. Empty cache fields use the input price.</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {PRICE_KEYS.map(({ id: k, label }) => (
                  <Field key={k} label={label}>
                    {(id) => <input id={id} inputMode="decimal" className={`${input} tnum`} value={f.prices[k]} onChange={(e) => set("prices", { ...f.prices, [k]: e.target.value })} placeholder="-" autoComplete="off" />}
                  </Field>
                ))}
              </div>
            </fieldset>
          </div>
        )}
      </div>

      {err && <p role="alert" className="text-[13px] text-warn">{err}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={btn} onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={btnPrimary} disabled={busy}>{busy ? "Saving…" : editing ? "Save" : "Add provider"}</button>
      </div>
    </form>
  );
}
