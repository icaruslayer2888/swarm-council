import type {
  ModelRef,
  ProviderConfig,
  ProviderConfigMap,
  ProviderId,
  ProviderMeta,
  StorageMode,
} from "../types";

export const PROVIDERS: ProviderMeta[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    directCors: "yes",
    proxyAllowed: true,
    defaultDirectMode: true,
    keyPlaceholder: "sk-or-v1-...",
    signupUrl: "https://openrouter.ai/keys",
    quotaNote: ":free models ~20 RPM, 50 RPD (1,000 RPD with $10+ credit)",
    privacyNote: "Varies by upstream host serving the free model.",
    privacyRisk: "standard",
    suggestedModels: [
      "meta-llama/llama-3.3-70b-instruct:free",
      "google/gemma-3-27b-it:free",
      "qwen/qwen3-coder:free",
      "mistralai/mistral-small-3.1-24b-instruct:free",
    ],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    directCors: "no",
    proxyAllowed: true,
    defaultDirectMode: false,
    keyPlaceholder: "AIza...",
    signupUrl: "https://aistudio.google.com/apikey",
    quotaNote: "Free tier ~5–15 RPM per project (varies by Flash model)",
    privacyNote: "Free tier inputs/outputs may be used to improve Google products.",
    privacyRisk: "trains",
    suggestedModels: ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    directCors: "partial",
    proxyAllowed: true,
    defaultDirectMode: false,
    keyPlaceholder: "gsk_...",
    signupUrl: "https://console.groq.com/keys",
    quotaNote: "~10–30 RPM, ~8K TPM / ~200K TPD on free chat models",
    privacyNote: "Check Groq developer terms; tight TPM caps apply.",
    privacyRisk: "standard",
    suggestedModels: [
      "llama-3.3-70b-versatile",
      "qwen/qwen3-32b",
      "llama-3.1-8b-instant",
    ],
  },
  {
    id: "cerebras",
    label: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    directCors: "yes",
    proxyAllowed: true,
    defaultDirectMode: true,
    keyPlaceholder: "csk-...",
    signupUrl: "https://cloud.cerebras.ai",
    quotaNote: "~30 RPM, up to ~1M TPD (capped free context length)",
    privacyNote: "Fast wafer-scale inference; direct CORS supported.",
    privacyRisk: "standard",
    suggestedModels: ["llama3.1-8b", "qwen-3-32b"],
  },
  {
    id: "mistral",
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    directCors: "no",
    proxyAllowed: true,
    defaultDirectMode: false,
    keyPlaceholder: "mistral API key",
    signupUrl: "https://console.mistral.ai",
    quotaNote: "Dynamic free-mode caps shown in Mistral console",
    privacyNote: "Free mode may use data for training unless opted out.",
    privacyRisk: "trains",
    suggestedModels: ["mistral-small-latest", "open-mistral-nemo"],
  },
  {
    id: "custom",
    label: "Custom (Direct)",
    baseUrl: "http://localhost:11434/v1",
    directCors: "user",
    proxyAllowed: false,
    defaultDirectMode: true,
    keyPlaceholder: "optional (e.g. ollama)",
    signupUrl: "",
    quotaNote: "Local or self-hosted OpenAI-compatible server",
    privacyNote: "Direct browser call only — never routed through proxy.",
    privacyRisk: "local",
    suggestedModels: ["llama3.2", "qwen2.5:7b"],
  },
];

export const PROVIDER_BY_ID: Record<ProviderId, ProviderMeta> = Object.fromEntries(
  PROVIDERS.map((p) => [p.id, p]),
) as Record<ProviderId, ProviderMeta>;

const KEYS_STORAGE_KEY = "swarm-council.keys.v1";
const STORAGE_MODE_KEY = "swarm-council.storage-mode.v1";
const THEME_KEY = "swarm-council.theme.v1";

export function defaultProviderConfigs(): ProviderConfigMap {
  const configs = {} as ProviderConfigMap;
  for (const p of PROVIDERS) {
    configs[p.id] = {
      apiKey: "",
      directMode: p.defaultDirectMode,
      customBaseUrl: p.id === "custom" ? "" : undefined,
      discoveredModels: [],
    };
  }
  return configs;
}

export function loadStorageMode(): StorageMode {
  if (typeof window === "undefined") return "local";
  try {
    const val = window.localStorage.getItem(STORAGE_MODE_KEY);
    return val === "local" ? "local" : "session";
  } catch {
    return "local";
  }
}

export function saveStorageMode(mode: StorageMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_MODE_KEY, mode);
  } catch {
    // Ignore storage failures in locked-down browsers
  }
}

export function loadTheme(): "light" | "dark" {
  if (typeof window === "undefined") return "light";
  try {
    return window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function saveTheme(theme: "light" | "dark"): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore
  }
}

export function loadProviderConfigs(mode: StorageMode): ProviderConfigMap {
  const defaults = defaultProviderConfigs();
  if (typeof window === "undefined") return defaults;
  try {
    const store = mode === "session" ? window.sessionStorage : window.localStorage;
    const raw = store.getItem(KEYS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<ProviderId, Partial<ProviderConfig>>>;
    for (const p of PROVIDERS) {
      const saved = parsed[p.id];
      if (!saved) continue;
      defaults[p.id] = {
        apiKey: typeof saved.apiKey === "string" ? saved.apiKey : "",
        directMode: !p.proxyAllowed
          ? true
          : p.directCors === "no" || p.directCors === "partial"
            ? false
            : typeof saved.directMode === "boolean"
              ? saved.directMode
              : p.defaultDirectMode,
        customBaseUrl:
          p.id === "custom" && typeof saved.customBaseUrl === "string"
            ? saved.customBaseUrl
            : defaults[p.id].customBaseUrl,
        discoveredModels: Array.isArray(saved.discoveredModels)
          ? saved.discoveredModels.filter((m): m is string => typeof m === "string")
          : [],
      };
    }
  } catch {
    return defaults;
  }
  return defaults;
}

export function saveProviderConfigs(
  configs: ProviderConfigMap,
  mode: StorageMode,
): void {
  if (typeof window === "undefined") return;
  try {
    const activeStore =
      mode === "session" ? window.sessionStorage : window.localStorage;
    const otherStore =
      mode === "session" ? window.localStorage : window.sessionStorage;
    activeStore.setItem(KEYS_STORAGE_KEY, JSON.stringify(configs));
    otherStore.removeItem(KEYS_STORAGE_KEY);
    saveStorageMode(mode);
  } catch {
    // Ignore
  }
}

export function wipeStoredKeys(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(KEYS_STORAGE_KEY);
    window.sessionStorage.removeItem(KEYS_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function makeModelRef(provider: ProviderId, model: string): ModelRef {
  return {
    id: `${provider}:${model}`,
    provider,
    model,
  };
}

export function isProviderReady(
  provider: ProviderId,
  config: ProviderConfig,
): boolean {
  if (provider === "custom") {
    return Boolean(config.customBaseUrl?.trim());
  }
  return Boolean(config.apiKey.trim());
}

export function resolveEndpointUrl(
  provider: ProviderId,
  config: ProviderConfig,
  path: "models" | "chat/completions",
): { url: string; viaProxy: boolean } {
  const meta = PROVIDER_BY_ID[provider];
  if (provider === "custom") {
    const clean = (config.customBaseUrl || meta.baseUrl).replace(/\/+$/, "");
    return { url: `${clean}/${path}`, viaProxy: false };
  }

  const canDirect = meta.directCors === "yes" && config.directMode;
  if (canDirect || !meta.proxyAllowed) {
    return { url: `${meta.baseUrl}/${path}`, viaProxy: false };
  }

  // Dev convenience: Vite proxy isn't running the Worker, so in production use relative path.
  return { url: `/api/proxy/${provider}/${path}`, viaProxy: true };
}

export function buildAuthHeaders(
  provider: ProviderId,
  config: ProviderConfig,
  viaProxy: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {};
  const trimmedKey = config.apiKey.trim();
  if (trimmedKey) {
    headers["Authorization"] = `Bearer ${trimmedKey}`;
  } else if (provider === "custom") {
    headers["Authorization"] = "Bearer ollama";
  }

  if (!viaProxy && provider === "openrouter" && typeof window !== "undefined") {
    headers["HTTP-Referer"] = window.location.origin;
    headers["X-Title"] = "Swarm Council";
  }
  return headers;
}

/** One-key onboarding: seat distinct models round-robin across ready providers, so a single key still yields a decorrelated council. */ export function buildStarterRoster(configs: ProviderConfigMap, limit = 3): ModelRef[] { const ready = PROVIDERS.filter((p) => isProviderReady(p.id, configs[p.id])); const roster: ModelRef[] = []; const seen = new Set<string>(); for (let round = 0; roster.length < limit; round++) { let added = false; for (const p of ready) { const model = p.suggestedModels[round]; if (!model) continue; const ref = makeModelRef(p.id, model); if (seen.has(ref.id)) continue; seen.add(ref.id); roster.push(ref); added = true; if (roster.length >= limit) break; } if (!added) break; } return roster; } export function filterFreeModels(provider: ProviderId, ids: string[]): string[] {
  const sorted = [...new Set(ids)].sort((a, b) => a.localeCompare(b));
  if (provider === "openrouter") {
    const free = sorted.filter((id) => id.endsWith(":free"));
    return free.length > 0 ? free : sorted;
  }
  return sorted;
}

export async function fetchProviderModels(
  provider: ProviderId,
  config: ProviderConfig,
  signal?: AbortSignal,
): Promise<string[]> {
  const { url, viaProxy } = resolveEndpointUrl(provider, config, "models");
  const headers = buildAuthHeaders(provider, config, viaProxy);

  const response = await fetch(url, {
    method: "GET",
    headers,
    signal,
  });

  if (!response.ok) {
    let detail = "";
    try {
      const errBody = (await response.json()) as {
        error?: string | { message?: string };
        message?: string;
        detail?: string;
      };
      if (typeof errBody.error === "string") detail = errBody.error;
      else if (typeof errBody.error?.message === "string")
        detail = errBody.error.message;
      else if (typeof errBody.message === "string") detail = errBody.message;
      else if (typeof errBody.detail === "string") detail = errBody.detail;
    } catch {
      // Ignore non-JSON error bodies
    }
    const cleanDetail = detail.trim().slice(0, 120);
    const hint =
      response.status === 401 || response.status === 403
        ? "Auth error"
        : response.status === 429
          ? "Rate limited"
          : `HTTP ${response.status}`;
    throw new Error(
      cleanDetail
        ? `${hint} (${response.status}): ${cleanDetail}`
        : `${hint} (${response.status})`,
    );
  }

  const data = (await response.json()) as {
    data?: Array<{ id?: string; pricing?: { prompt?: string; completion?: string } }>;
  };
  const rawList = Array.isArray(data.data) ? data.data : [];
  const ids = rawList
    .filter((entry) => typeof entry?.id === "string")
    .filter((entry) => {
      if (provider !== "openrouter") return true;
      if (entry.id!.endsWith(":free")) return true;
      return (
        entry.pricing?.prompt === "0" && entry.pricing?.completion === "0"
      );
    })
    .map((entry) => entry.id!);

  return filterFreeModels(provider, ids);
}
