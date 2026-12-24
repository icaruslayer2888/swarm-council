export interface ProxyEnv {
  ASSETS?: Fetcher;
  PROXY_RATE_LIMITER?: RateLimit;
  ALLOWED_ORIGINS?: string;
  ENVIRONMENT?: string;
}

export const PROVIDER_ALLOWLIST = {
  openrouter: "https://openrouter.ai/api/v1",
  cerebras: "https://api.cerebras.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  mistral: "https://api.mistral.ai/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
} as const;

export type ProxyProviderId = keyof typeof PROVIDER_ALLOWLIST;

const MAX_POST_BODY_BYTES = 256 * 1024; // 256 KiB
const PROXY_ROUTE_RE = /^\/api\/proxy\/([^/]+)\/(models|chat\/completions)$/;
const SKILL_DETAIL_RE = /^\/api\/skills\/([a-z0-9-]+)$/;
const BEARER_TOKEN_RE = /^Bearer [^\s\x00-\x1f\x7f]+$/;

// Best-effort per-isolate numeric limiter used only when env.PROXY_RATE_LIMITER
// is absent (e.g. Cloudflare Pages Advanced Mode). Never stores headers or PII.
const FALLBACK_WINDOW_MS = 60_000;
const FALLBACK_LIMIT = 60;
const FALLBACK_MAX_KEYS = 2_000;
const fallbackBuckets = new Map<string, { count: number; resetAt: number }>();

function checkFallbackRateLimit(key: string, now = Date.now()): boolean {
  if (fallbackBuckets.size > FALLBACK_MAX_KEYS) {
    for (const [k, v] of fallbackBuckets) {
      if (v.resetAt <= now) fallbackBuckets.delete(k);
    }
    if (fallbackBuckets.size > FALLBACK_MAX_KEYS) {
      fallbackBuckets.clear();
    }
  }
  const existing = fallbackBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    fallbackBuckets.set(key, { count: 1, resetAt: now + FALLBACK_WINDOW_MS });
    return true;
  }
  existing.count += 1;
  return existing.count <= FALLBACK_LIMIT;
}

export function resetFallbackRateLimiterForTest(): void {
  fallbackBuckets.clear();
}

function isLocalDevOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function isAllowedOriginValue(
  origin: string,
  requestOrigin: string,
  env: ProxyEnv,
): boolean {
  if (origin === requestOrigin) return true;

  if (env.ALLOWED_ORIGINS) {
    const list = env.ALLOWED_ORIGINS.split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (list.includes(origin)) return true;
  }

  if (env.ENVIRONMENT === "dev" && isLocalDevOrigin(origin)) {
    return true;
  }

  return false;
}

export function resolveAllowedOrigin(
  request: Request,
  env: ProxyEnv,
): string | null {
  let requestOrigin = "";
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return null;
  }

  const origin = request.headers.get("Origin");
  if (origin) {
    return isAllowedOriginValue(origin, requestOrigin, env) ? origin : null;
  }

  // Browsers omit the Origin header on same-origin GET/HEAD requests (Fetch spec).
  // Accept same-origin GET when confirmed by Sec-Fetch-Site or Referer origin.
  if (request.method === "GET") {
    const secFetchSite = request.headers.get("Sec-Fetch-Site")?.toLowerCase();
    if (secFetchSite === "same-origin") {
      return requestOrigin;
    }
    if (secFetchSite && secFetchSite !== "none") {
      return null;
    }
    const referer = request.headers.get("Referer");
    if (referer) {
      try {
        const refererOrigin = new URL(referer).origin;
        if (isAllowedOriginValue(refererOrigin, requestOrigin, env)) {
          return refererOrigin;
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

function baseSecurityHeaders(allowedOrigin: string | null): Headers {
  const headers = new Headers();
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Vary", "Origin");
  if (allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
    headers.set("Access-Control-Expose-Headers", "Retry-After");
  }
  return headers;
}

function jsonError(
  status: number,
  error: string,
  allowedOrigin: string | null,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = baseSecurityHeaders(allowedOrigin);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify({ error }), { status, headers });
}

function logProxyEvent(payload: {
  event: string;
  provider?: string;
  route: string;
  method: string;
  status: number;
  durationMs: number;
}): void {
  // Strictly metadata-only: never log Authorization, API keys, headers, prompts, bodies, or IPs.
  const line = JSON.stringify(payload);
  if (payload.status >= 500) {
    console.error(line);
  } else {
    console.log(line);
  }
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; body: Uint8Array<ArrayBuffer> } | { ok: false }> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false };
    }
  }

  if (!request.body) {
    return { ok: true, body: new Uint8Array(0) };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("payload_too_large").catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, body: merged };
}

function isProxyProvider(value: string): value is ProxyProviderId {
  return Object.prototype.hasOwnProperty.call(PROVIDER_ALLOWLIST, value);
}

async function handleProxyRequest(
  request: Request,
  env: ProxyEnv,
  url: URL,
  startedAt: number,
): Promise<Response> {
  const allowedOrigin = resolveAllowedOrigin(request, env);

  if (request.method === "OPTIONS") {
    if (!allowedOrigin) {
      const res = jsonError(403, "origin_not_allowed", null);
      logProxyEvent({
        event: "proxy_preflight",
        route: "options",
        method: request.method,
        status: res.status,
        durationMs: Date.now() - startedAt,
      });
      return res;
    }

    const headers = baseSecurityHeaders(allowedOrigin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
    return new Response(null, { status: 204, headers });
  }

  const match = PROXY_ROUTE_RE.exec(url.pathname);
  if (!match) {
    return jsonError(404, "not_found", allowedOrigin);
  }

  const [, rawProvider, route] = match;
  if (!isProxyProvider(rawProvider)) {
    logProxyEvent({
      event: "proxy_rejected",
      provider: "unknown",
      route,
      method: request.method,
      status: 404,
      durationMs: Date.now() - startedAt,
    });
    return jsonError(404, "provider_not_allowed", allowedOrigin);
  }

  const expectedMethod = route === "models" ? "GET" : "POST";
  if (request.method !== expectedMethod) {
    return jsonError(405, "method_not_allowed", allowedOrigin, {
      Allow: `${expectedMethod}, OPTIONS`,
    });
  }

  if (!allowedOrigin) {
    logProxyEvent({
      event: "proxy_rejected",
      provider: rawProvider,
      route,
      method: request.method,
      status: 403,
      durationMs: Date.now() - startedAt,
    });
    return jsonError(403, "origin_not_allowed", null);
  }

  const clientKey = request.headers.get("CF-Connecting-IP") || "unknown";
  const rateAllowed = env.PROXY_RATE_LIMITER
    ? (await env.PROXY_RATE_LIMITER.limit({ key: clientKey })).success
    : checkFallbackRateLimit(clientKey);
  if (!rateAllowed) {
    logProxyEvent({
      event: "proxy_rate_limited",
      provider: rawProvider,
      route,
      method: request.method,
      status: 429,
      durationMs: Date.now() - startedAt,
    });
    return jsonError(429, "rate_limited", allowedOrigin, {
      "Retry-After": "60",
    });
  }

  const authHeader = request.headers.get("Authorization") ?? "";
  if (!BEARER_TOKEN_RE.test(authHeader)) {
    return jsonError(401, "missing_authorization", allowedOrigin);
  }

  let bodyBytes: Uint8Array<ArrayBuffer> | undefined;
  if (request.method === "POST") {
    const contentType = request.headers.get("Content-Type");
    if (contentType && !contentType.toLowerCase().includes("application/json")) {
      return jsonError(415, "unsupported_media_type", allowedOrigin);
    }
    const readResult = await readBoundedBody(request, MAX_POST_BODY_BYTES);
    if (!readResult.ok) {
      logProxyEvent({
        event: "proxy_rejected",
        provider: rawProvider,
        route,
        method: request.method,
        status: 413,
        durationMs: Date.now() - startedAt,
      });
      return jsonError(413, "payload_too_large", allowedOrigin);
    }
    bodyBytes = readResult.body;
  }

  const upstreamHeaders = new Headers();
  upstreamHeaders.set("Authorization", authHeader);
  const acceptHeader = request.headers.get("Accept");
  if (
    acceptHeader &&
    (acceptHeader.includes("text/event-stream") ||
      acceptHeader.includes("application/json"))
  ) {
    upstreamHeaders.set("Accept", acceptHeader);
  }
  if (request.method === "POST") {
    upstreamHeaders.set("Content-Type", "application/json");
  }
  if (rawProvider === "openrouter") {
    upstreamHeaders.set("HTTP-Referer", allowedOrigin);
    upstreamHeaders.set("X-Title", "Swarm Council");
  }

  const upstreamUrl = `${PROVIDER_ALLOWLIST[rawProvider]}/${route}`;

  try {
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers: upstreamHeaders,
      body: bodyBytes,
    });

    const responseHeaders = baseSecurityHeaders(allowedOrigin);
    const upstreamContentType = upstream.headers.get("Content-Type");
    if (upstreamContentType) {
      responseHeaders.set("Content-Type", upstreamContentType);
    }
    const retryAfter = upstream.headers.get("Retry-After");
    if (retryAfter) {
      responseHeaders.set("Retry-After", retryAfter);
    }

    logProxyEvent({
      event: "proxy_request",
      provider: rawProvider,
      route,
      method: request.method,
      status: upstream.status,
      durationMs: Date.now() - startedAt,
    });

    // Stream upstream body directly with zero buffering.
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    logProxyEvent({
      event: "proxy_error",
      provider: rawProvider,
      route,
      method: request.method,
      status: 502,
      durationMs: Date.now() - startedAt,
    });
    return jsonError(502, "upstream_unreachable", allowedOrigin);
  }
}

async function handleSkillsRequest(
  request: Request,
  env: ProxyEnv,
  url: URL,
): Promise<Response> {
  if (request.method !== "GET") {
    return jsonError(405, "method_not_allowed", null, { Allow: "GET" });
  }
  if (!env.ASSETS) {
    return jsonError(404, "skills_unavailable", null);
  }

  let assetPath: string | null = null;
  if (url.pathname === "/api/skills") {
    assetPath = "/skills/index.json";
  } else {
    const match = SKILL_DETAIL_RE.exec(url.pathname);
    if (match) {
      assetPath = `/skills/${match[1]}.json`;
    }
  }

  if (!assetPath) {
    return jsonError(404, "skill_not_found", null);
  }

  const assetUrl = new URL(assetPath, url.origin);
  const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  if (!res.ok) {
    return jsonError(404, "skill_not_found", null);
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
  return new Response(res.body, { status: 200, headers });
}

export default {
  async fetch(
    request: Request,
    env: ProxyEnv,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    const startedAt = Date.now();
    try {
      const url = new URL(request.url);

      if (url.pathname === "/api/health" && request.method === "GET") {
        const headers = new Headers({
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers,
        });
      }

      if (url.pathname === "/api/skills" || url.pathname.startsWith("/api/skills/")) {
        return await handleSkillsRequest(request, env, url);
      }

      if (url.pathname.startsWith("/api/proxy/")) {
        return await handleProxyRequest(request, env, url, startedAt);
      }

      if (url.pathname.startsWith("/api/")) {
        return jsonError(404, "not_found", resolveAllowedOrigin(request, env));
      }

      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      return new Response("Not Found", { status: 404 });
    } catch {
      logProxyEvent({
        event: "unhandled_error",
        route: "unknown",
        method: request.method,
        status: 500,
        durationMs: Date.now() - startedAt,
      });
      return jsonError(500, "internal_error", null);
    }
  },
} satisfies ExportedHandler<ProxyEnv>;
