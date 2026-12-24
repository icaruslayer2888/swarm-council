import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import worker, { resetFallbackRateLimiterForTest, type ProxyEnv } from "./index";

const ALLOWED_ORIGIN = "https://swarm-council.pages.dev";
const ctx = {} as ExecutionContext;

function makeEnv(overrides: Partial<ProxyEnv> = {}): ProxyEnv {
  return {
    ALLOWED_ORIGINS: ALLOWED_ORIGIN,
    ENVIRONMENT: "production",
    PROXY_RATE_LIMITER: {
      limit: vi.fn().mockResolvedValue({ success: true }),
    } as unknown as RateLimit,
    ...overrides,
  };
}

describe("stateless edge proxy worker", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("responds ok to /api/health without requiring Origin", async () => {
    const res = await worker.fetch(
      new Request("https://swarm-council.pages.dev/api/health"),
      makeEnv(),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("rejects missing or disallowed Origin on /api/proxy/* with 403", async () => {
    const missing = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/models`),
      makeEnv(),
      ctx,
    );
    expect(missing.status).toBe(403);
    expect(await missing.json()).toEqual({ error: "origin_not_allowed" });

    const evil = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/models`, {
        headers: { Origin: "https://evil.example" },
      }),
      makeEnv(),
      ctx,
    );
    expect(evil.status).toBe(403);
    expect(evil.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const crossSite = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/models`, {
        headers: {
          "Sec-Fetch-Site": "cross-site",
          Authorization: "Bearer secret",
        },
      }),
      makeEnv(),
      ctx,
    );
    expect(crossSite.status).toBe(403);
  });

  it("allows same-origin GET requests when browsers omit Origin header", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as typeof fetch;

    const viaFetchSite = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/groq/models`, {
        headers: {
          "Sec-Fetch-Site": "same-origin",
          Authorization: "Bearer gsk_test",
        },
      }),
      makeEnv(),
      ctx,
    );
    expect(viaFetchSite.status).toBe(200);

    const viaReferer = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/models`, {
        headers: {
          Referer: `${ALLOWED_ORIGIN}/`,
          Authorization: "Bearer AIza_test",
        },
      }),
      makeEnv(),
      ctx,
    );
    expect(viaReferer.status).toBe(200);

    // Must still block cross-origin Referer without Origin
    const badReferer = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/models`, {
        headers: {
          Referer: "https://evil.example/page",
          Authorization: "Bearer AIza_test",
        },
      }),
      makeEnv(),
      ctx,
    );
    expect(badReferer.status).toBe(403);
  });

  it("rejects unknown providers and disallowed paths", async () => {
    const unknown = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/ollama/models`, {
        headers: { Origin: ALLOWED_ORIGIN, Authorization: "Bearer secret" },
      }),
      makeEnv(),
      ctx,
    );
    expect(unknown.status).toBe(404);

    const traversal = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/files`, {
        headers: { Origin: ALLOWED_ORIGIN, Authorization: "Bearer secret" },
      }),
      makeEnv(),
      ctx,
    );
    expect(traversal.status).toBe(404);
  });

  it("enforces method allowlist and Authorization header", async () => {
    const wrongMethod = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/models`, {
        method: "POST",
        headers: { Origin: ALLOWED_ORIGIN, Authorization: "Bearer secret" },
      }),
      makeEnv(),
      ctx,
    );
    expect(wrongMethod.status).toBe(405);

    const noAuth = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/models`, {
        headers: { Origin: ALLOWED_ORIGIN },
      }),
      makeEnv(),
      ctx,
    );
    expect(noAuth.status).toBe(401);
  });

  it("returns 429 when rate limiter denies request", async () => {
    const limiter = { limit: vi.fn().mockResolvedValue({ success: false }) };
    const res = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/groq/models`, {
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: "Bearer gsk_test",
          "CF-Connecting-IP": "1.2.3.4",
        },
      }),
      makeEnv({ PROXY_RATE_LIMITER: limiter as unknown as RateLimit }),
      ctx,
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(limiter.limit).toHaveBeenCalledWith({ key: "1.2.3.4" });
  });

  it("rejects POST bodies over 256 KiB even without Content-Length", async () => {
    const oversized = new Uint8Array(256 * 1024 + 10);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(oversized);
        controller.close();
      },
    });
    const res = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/groq/chat/completions`, {
        method: "POST",
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: "Bearer gsk_secret",
          "Content-Type": "application/json",
        },
        body: stream,
        duplex: "half",
      } as RequestInit),
      makeEnv(),
      ctx,
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
  });

  it("strips Cookie and custom X-* headers and streams SSE directly", async () => {
    let capturedUrl = "";
    let capturedHeaders = new Headers();
    const sseChunk = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n';
    globalThis.fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sseChunk));
            controller.close();
          },
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream",
            "Set-Cookie": "leak=1",
          },
        },
      );
    }) as typeof fetch;

    const res = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/gemini/chat/completions`, {
        method: "POST",
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: "Bearer ai_super_secret",
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          Cookie: "session=abc",
          "X-Custom-Leak": "nope",
        },
        body: JSON.stringify({ model: "gemini-2.5-flash", messages: [] }),
      }),
      makeEnv(),
      ctx,
    );

    expect(res.status).toBe(200);
    expect(capturedUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    expect(capturedHeaders.get("Authorization")).toBe("Bearer ai_super_secret");
    expect(capturedHeaders.get("Cookie")).toBeNull();
    expect(capturedHeaders.get("X-Custom-Leak")).toBeNull();
    expect(res.headers.get("Set-Cookie")).toBeNull();
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");
    expect(await res.text()).toBe(sseChunk);

    // Ensure console.log never contained the API key or prompt
    const logCalls = vi.mocked(console.log).mock.calls.flat().join(" ");
    expect(logCalls).not.toContain("ai_super_secret");
    expect(logCalls).not.toContain("gemini-2.5-flash");
  });

  it("maps upstream failures to 502 without leaking Authorization", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("boom Bearer my_real_key_123");
    }) as typeof fetch;

    const res = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/openrouter/models`, {
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: "Bearer my_real_key_123",
        },
      }),
      makeEnv(),
      ctx,
    );
    expect(res.status).toBe(502);
    const body = await res.text();
    expect(body).toContain("upstream_unreachable");
    expect(body).not.toContain("my_real_key_123");
  });

  it("serves /api/skills index and blocks path traversal", async () => {
    const mockAssets = {
      fetch: vi.fn(async (req: Request) => {
        const p = new URL(req.url).pathname;
        if (p === "/skills/index.json") {
          return new Response(JSON.stringify({ count: 50, skills: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("Not Found", { status: 404 });
      }),
    } as unknown as Fetcher;

    const indexRes = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/skills`),
      makeEnv({ ASSETS: mockAssets }),
      ctx,
    );
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("Cache-Control")).toContain("max-age=3600");
    expect(await indexRes.json()).toEqual({ count: 50, skills: [] });

    const traversal = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/skills/..%2F..%2Fsecret`),
      makeEnv({ ASSETS: mockAssets }),
      ctx,
    );
    expect(traversal.status).toBe(404);
  });

  it("enforces fallback per-isolate rate limiter when PROXY_RATE_LIMITER is absent", async () => {
    resetFallbackRateLimiterForTest();
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200 })) as typeof fetch;

    const envNoBinding = makeEnv({ PROXY_RATE_LIMITER: undefined });
    for (let i = 0; i < 60; i++) {
      const ok = await worker.fetch(
        new Request(`${ALLOWED_ORIGIN}/api/proxy/openrouter/models`, {
          headers: {
            Origin: ALLOWED_ORIGIN,
            Authorization: "Bearer key",
            "CF-Connecting-IP": "9.9.9.9",
          },
        }),
        envNoBinding,
        ctx,
      );
      expect(ok.status).toBe(200);
    }

    const blocked = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/openrouter/models`, {
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: "Bearer key",
          "CF-Connecting-IP": "9.9.9.9",
        },
      }),
      envNoBinding,
      ctx,
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("60");
  });

  it("allows localhost origins only when ENVIRONMENT=dev", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200 })) as typeof fetch;

    const prod = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/openrouter/models`, {
        headers: {
          Origin: "http://localhost:5173",
          Authorization: "Bearer key",
        },
      }),
      makeEnv({ ENVIRONMENT: "production" }),
      ctx,
    );
    expect(prod.status).toBe(403);

    const dev = await worker.fetch(
      new Request(`${ALLOWED_ORIGIN}/api/proxy/openrouter/models`, {
        headers: {
          Origin: "http://localhost:5173",
          Authorization: "Bearer key",
        },
      }),
      makeEnv({ ENVIRONMENT: "dev" }),
      ctx,
    );
    expect(dev.status).toBe(200);
    expect(dev.headers.get("Access-Control-Allow-Origin")).toBe(
      "http://localhost:5173",
    );
  });
});
