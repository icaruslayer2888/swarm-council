# Free-Model Swarm Web App — Design Document

**Date:** 2026-12-23  
**Status:** Approved by user delegation ("Do what you think is right") — proceeding to implementation plan and live deployment.

## 1. Intent and Why

Build a public, bring-your-own-key (BYOK) web application where a swarm of **free-tier AI models** (across multiple providers) collaborates on a user's prompt to produce a higher-quality answer than any single free model alone — optionally boosted by **focused, curated `SKILL.md` procedural skills** (the Agent Skills / Claude Skills format).

The site must cost **\$0/month** to host and require **no always-on server** to maintain. Because free-tier APIs enforce tight per-provider rate limits and differ in browser CORS support, pooling multiple free providers behind a tiny stateless serverless edge proxy unlocks broader model diversity and higher combined capacity while keeping user API keys solely in the visitor's browser.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Collaborative multi-model swarm:**
  - **Council Mode (default):** Stage 1 parallel drafts → Stage 2 blind (anonymized) peer review & ranking → Stage 3 Chairman synthesis.
  - **Fast Mode:** Stage 1 parallel drafts → Stage 3 synthesis (skips peer review to save free-tier calls).
- **Multi-provider BYOK support** covering OpenAI-compatible free tiers:
  - OpenRouter (`:free` models)
  - Google Gemini (AI Studio free tier)
  - Groq
  - Cerebras
  - Mistral (Free mode)
  - Optional Custom OpenAI-compatible endpoint (e.g., local Ollama / LM Studio — **direct browser mode only**, never proxied)
- **Focused `SKILL.md` knowledge injection:**
  - Ships with a small curated starter library of concise `SKILL.md` files.
  - Users can import/paste custom `.md` skills locally into browser storage.
  - **Tiered, zero-LLM-cost routing:** scans compact metadata (`name`, `description`, `tags`) locally and attaches **0–3** matching skills within a token budget; users can manually pin/unpin skills before running.
- **Transparency & inspectability:** Users can inspect which skills were attached, every Stage 1 draft, every Stage 2 anonymized critique and aggregate ranking (with model identities revealed after Stage 2 completes), any skipped/rate-limited models, and the final Stage 3 synthesis.
- **Graceful free-tier resilience:** Rate limits (`429`), transient upstream failures, and timeouts degrade individual agents cleanly instead of aborting the entire swarm run.
- **Privacy & trust:** API keys live only in browser storage (`localStorage` or `sessionStorage` opt-in). The edge proxy is open-source, stateless, allowlist-restricted, and never logs or persists keys, prompts, or responses. Users can enable **Direct Browser Mode** for CORS-friendly providers (OpenRouter, Cerebras) to bypass even the proxy.
- **Zero-server deployment:** Single serverless Cloudflare Worker serving static assets + stateless proxy routes, scaling to zero when idle.
- **Local history:** Single-turn swarm runs persist locally in browser IndexedDB (with a "Continue from synthesis" action that seeds a new run from the previous final answer), Markdown/JSON export/import, and one-click wipe.

### Non-Goals (v1)
- No user accounts, authentication, cloud sync, database, or server-hosted shareable links.
- No execution of shell commands, filesystem operations, or helper scripts referenced inside `SKILL.md` files (text/procedural guidance only).
- No runtime self-generated skills authored by the swarm models (benchmark evidence from SkillsBench shows self-generated skills yield no average benefit and can hurt performance).
- No orchestration of closed consumer personal agent apps (Meta Muse app, Grok Bot, Claude Duet, ChatGPT Dots).
- No developer-funded shared API keys, billing, or monetization.

### Anti-Goals (Failure even if it technically works)
- Logging, tracing, caching, or storing a user's API key, `Authorization` header, prompt, or model response on the server/observability pipeline.
- Acting as an open SSRF proxy (accepting arbitrary target URLs or forwarding cookies/non-allowlisted headers).
- Silently dumping an entire skill library into prompts (causes context bloat, token exhaustion, and benchmarked quality drop-off — SkillsBench found exhaustive skill bundles hurt by ~−2.9 percentage points vs. focused bundles).
- Crashing an entire swarm run because one free model hits `429`, times out, or emits unparseable peer-review JSON.
- Requiring the owner to keep a VPS or persistent server running.
- Shipping a generic "AI slop" interface (purple/indigo/cyan gradients, neon glows, glassmorphism blurs, floating orbs, marketing hero fluff, sparkle icon spam, or cluttered pill soup).

## 3. Constraints

### Hosting & Runtime (Cloudflare Workers Free Tier)
- **Requests:** 100,000 Worker invocations/day (resets UTC 00:00). Static assets served directly (without `run_worker_first`) do not consume Worker invocations, so only `/api/*` requests count.
- **CPU time:** 10 ms CPU per Worker invocation — the proxy **must stream upstream response bodies directly** without buffering or JSON-parsing LLM responses.
- **Subrequests:** 50 per invocation (each proxy route makes exactly 1 upstream `fetch`).
- **Static assets:** up to 20,000 files, 25 MiB max per file.
- **Compatibility date:** Use a current compatibility date (baseline `2026-12-23` or deployment date); run `wrangler types` after any binding/config changes.
- **Observability vs. privacy:** Configure `observability.enabled = true` and `observability.traces.enabled = true` in Wrangler config, emitting strictly metadata-only structured JSON logs (`event`, `provider`, `route`, `method`, `status`, `durationMs`). Never log request/response headers, API keys, cookies, or bodies.

### Browser CORS & Upstream Provider Endpoints
As verified for late 2026, all five hosted providers expose OpenAI-compatible APIs (`/models` and `/chat/completions`):

| Provider ID | Upstream Base URL | Direct Browser CORS | Proxy Allowed | Free-Tier Data Privacy Note |
|---|---|---|---|---|
| `openrouter` | `https://openrouter.ai/api/v1` | Yes | Yes (optional toggle) | Varies by upstream free model host |
| `cerebras` | `https://api.cerebras.ai/v1` | Yes | Yes (optional toggle) | Check provider policy |
| `groq` | `https://api.groq.com/openai/v1` | Partial / inconsistent | Yes (default) | Check provider policy |
| `mistral` | `https://api.mistral.ai/v1` | Routed via proxy | Yes (default) | Free mode may use data for training unless opted out |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` | No (blocked) | Yes (required) | Free tier inputs/outputs may be used to improve Google products |
| `custom` | User-entered base URL (e.g. Ollama) | Depends on user server | **No** (direct only) | Local / user-controlled |

### Free-Tier Rate-Limit Reality (Representative, Subject to Rotation)
- **OpenRouter `:free`:** ~20 RPM, 50 RPD (1,000 RPD if account has purchased \$10+ lifetime credits).
- **Gemini AI Studio free tier:** ~5–15 RPM per project depending on model.
- **Groq free tier:** ~10–30 RPM, ~100–1,000 RPD, tight token limits (~8K TPM / ~200K TPD on standard chat models).
- **Cerebras free tier:** ~30 RPM, up to ~1M TPD, capped context windows on free tier.
- **Mistral Free mode:** dynamic account-level limits displayed in Mistral console.

Because free model IDs and quotas change frequently, the app **must not hardcode a brittle, non-editable model list** — it fetches live models via `GET /models` (filtered/flagged for free options where detectable, e.g., `:free` on OpenRouter) and always allows typing/editing custom model IDs.

## 4. Approaches Considered

| Approach | Description | Trade-offs | Outcome |
|---|---|---|---|
| **1. Pure Static Browser SPA** | Zero backend; browser calls provider APIs directly using keys in browser storage. | Best zero-server trust story, \$0 hosting. **Blocked by CORS** for Gemini and inconsistent on Groq, collapsing free-model diversity to mostly OpenRouter `:free` + Cerebras. | Rejected |
| **2. Static Frontend + Tiny Stateless Edge Proxy** | Single serverless Cloudflare Worker serving static SPA assets + one minimal, stateless, allowlist-only pass-through proxy (`/api/proxy/:provider/...`). Optional Direct Browser Mode for OpenRouter/Cerebras. | Unlocks **all 5 major free providers** together, \$0/month, zero always-on server, no DB/auth. Users must trust the proxy doesn't log keys (mitigated by open-source code, strict allowlist, zero-body-logging, and Direct Mode toggle). | **Selected** |
| **3. Full-Stack App (Auth, DB, Key Vault)** | Backend with user accounts, encrypted stored keys, server run history, shareable links, community skill hub. | Enables cross-device sync and share links, but introduces key-custody liability, auth/abuse complexity, DB costs, and overkill for v1. | Rejected |
| **VPS Python Fork (`llm-council`)** | Host a Python backend on a persistent server. | Requires always-on paid hosting and pulls user keys through a stateful server. | Dropped |

## 5. System Architecture & Behavior

### 5.1 Decisions Confirmed by User
- Public website with BYOK interface.
- Collaborating multi-agent swarm (drafts → blind peer review → synthesis).
- Free-tier models across multiple providers.
- Curated `SKILL.md` knowledge injection (avoiding bloated/self-generated skills).
- Approach 2 (static frontend + stateless serverless edge proxy, no always-on server).

### 5.2 Design Calls Proposed (Checkable by User)
1. **Frontend stack:** React + TypeScript + Vite + Tailwind CSS (pure client-side SPA; no SSR framework needed since all state is browser-local).
2. **Hosting platform:** Cloudflare Workers with Static Assets (`assets.directory = "./dist"`, `not_found_handling = "single-page-application"`). Static routes bypass Worker execution; only `/api/*` invokes the Worker.
3. **Swarm modes:** Default **Council Mode** (3 stages) + optional **Fast Mode** (2 stages, skips peer review to conserve quota).
4. **Starter curated `SKILL.md` pack (6 concise skills):**
   - `structured-decision-matrix` (weighted criteria, trade-offs, recommendation)
   - `code-review-debugging` (root cause, edge cases, minimal patch, verification)
   - `system-architecture` (requirements, alternatives, components, failure modes)
   - `research-synthesis` (evidence vs. inference, uncertainty, open questions)
   - `technical-writing` (concise structure, concrete examples, jargon pruning)
   - `critical-reviewer` (devil's advocate, hidden assumptions, risk ranking)
5. **Skill token cap:** Target <= ~800 tokens per curated skill body; default combined budget **2,000 tokens** (adjustable down to `800` for tight-TPM tiers like Groq); warn (without blocking) if an imported custom skill exceeds `1,500` tokens.
6. **Zero-LLM skill routing:** Deterministic local metadata scorer selects **0–3** skills clearing a match threshold (if none match and none are pinned, attach 0 skills).
7. **Storage default:** Keys in `localStorage` by default, with an opt-in **"Session only (clear on tab close)"** toggle (`sessionStorage`). History uses a flat `runs` store in IndexedDB (never stores API keys).
8. **Per-provider concurrency:** Default max `2` concurrent requests per provider during fan-out, with a single jittered retry only when a `429`/`503` includes `Retry-After <= 5s`; otherwise mark skipped.
9. **Single-turn runs (settled from builder check):** Each run is one standalone prompt → swarm cycle, with a **"Continue from synthesis"** button that pre-fills a new run with the previous Stage 3 answer. Keeps free-tier token usage low and avoids blowing tight TPM caps.
10. **Proxy abuse protection (settled from builder check):** Enforce strict `Origin` matching on `/api/proxy/*` (`403` on missing or non-matching `Origin`; `GET /api/health` stays open) **plus** a native Cloudflare Workers Rate Limiting binding (`60` requests / `60s` per `CF-Connecting-IP`). Zero user friction and no Turnstile/CAPTCHA setup required. (Note: non-browser clients can spoof `Origin`, so this mitigates accidental floods and browser cross-origin abuse rather than offering cryptographic client authentication.)
11. **Stage 1 `max_tokens` & overflow policy (settled from builder check):** Configurable Stage 1 `max_tokens` defaulting to `1,200` (applied per request); drafts are **never silently truncated** before peer review or synthesis. Providers returning `413`/`429` in Stages 2–3 are cleanly marked skipped. An optional manual **"Compact drafts"** toggle trims long drafts explicitly before Stage 2/3 if the user wants to squeeze onto a tight-TPM model.
12. **Independent pinned Chairman (settled from builder check):** A user-pinned Chairman may be **outside** the Stage 1 drafting roster (allowing a user to reserve a scarce, stronger free model's single daily call for Stage 3 synthesis). The pre-run roster check and single-provider warning include the pinned Chairman.

### 5.3 Stateless Edge Proxy (`worker/`)
- **Endpoints:**
  - `GET /api/health` → `200 { "ok": true }`
  - `GET /api/proxy/:provider/models`
  - `POST /api/proxy/:provider/chat/completions`
  - `OPTIONS /api/proxy/*` → CORS preflight
- **Allowlist:** Exact map from `:provider` (`openrouter`, `cerebras`, `groq`, `mistral`, `gemini`) to the fixed base URLs in Section 3. Reject unknown providers, paths, or methods (`400`/`404`/`405`).
- **Header hygiene:**
  - Forward only `Authorization` (must match `Bearer <non-empty-token>`) and `Content-Type` (for `POST`). For `openrouter`, set fixed/safe `HTTP-Referer` and `X-Title` headers.
  - Strip `Cookie`, `Host`, `CF-*`, and all other inbound headers.
  - Return only safe response headers (`Content-Type`, `Cache-Control: no-store`, `Retry-After` if present, and CORS headers).
- **CORS & Origin policy:** Require `Origin` on `/api/proxy/*` (including `OPTIONS` preflight) to match `ALLOWED_ORIGINS` (exact origin string, comma-separated env var; `http://localhost:*` / `http://127.0.0.1:*` allowed when `ENVIRONMENT === "dev"` or same-origin matching the request URL's own origin). Reject missing or disallowed `Origin` with `403 { "error": "origin_not_allowed" }`. Never reflect arbitrary origins.
- **Rate limiting:** Bind a Cloudflare Workers Rate Limiting namespace (`PROXY_RATE_LIMITER`, `limit: 60`, `period: 60`) keyed by `CF-Connecting-IP` (falling back to `"unknown"` in local dev) on `/api/proxy/*`; return `429 { "error": "rate_limited" }` with `Retry-After: 60` when exceeded.
- **Request limits:** Reject `POST` bodies larger than `256 KiB` (`413 Payload Too Large`). Never buffer or parse the upstream response stream — pipe `upstream.body` straight through.
- **Error mapping:** On upstream connection failure or timeout, return `502` JSON `{ "error": "upstream_unreachable" }` without echoing keys or request bodies.
- **Zero-logging guarantee:** Structured logs contain only `{ event, provider, route, method, status, durationMs }`.

### 5.4 Client-Side Swarm Orchestration Engine
- **Pre-run estimate:** Before sending, compute and display estimated total API calls and rough input token count across **all active stages** (Stage 1: `N × (prompt + skills)`; Stage 2 in Council Mode: `N × (prompt + N × estDraftTokens)`; Stage 3: `prompt + N × estDraftTokens + (N × estCritiqueTokens in Council Mode)`), using configured Stage 1 `max_tokens` (default `1,200`, assumed ~60% utilization for estimate). Warn if any stage's per-call input estimate exceeds a soft threshold (default `4,000` tokens) for tight-TPM providers.
- **Stage 1 — Parallel Drafts:**
  - System prompt includes concise task framing + up to 3 selected `SKILL.md` bodies wrapped cleanly as labeled procedural sections.
  - Dispatches to all selected models (2–6 recommended; allow 2+ minimum, warn if only 1 selected).
  - Streams SSE deltas (`data: {...}`, `data: [DONE]`) into individual model cards; falls back to parsing standard non-streaming JSON if an upstream ignores `stream: true`.
  - Extracts `<think>...</think>` blocks (common in reasoning models) into collapsible UI panels so they don't pollute peer review inputs or final answers.
  - Cancellation via `AbortController` stops all in-flight stage calls immediately.
  - Progression rules:
    - `0` drafts succeed → display error state with per-model failure reasons and Retry button.
    - `1` draft succeeds → show warning banner and present the single draft directly (skipping Stage 2). If the user explicitly pinned an *independent* Chairman outside Stage 1 (different from the surviving model), offer a one-click **"Refine with pinned Chairman"** button instead of silently burning the scarce call.
    - `>= 2` drafts succeed → proceed to Stage 2 (Council Mode) or Stage 3 (Fast Mode).
- **Stage 2 — Blind Peer Review (Council Mode only):**
  - Each surviving model reviews the anonymized drafts labeled `Response A`, `Response B`, ..., in a **shuffled order** (with provider/model names and `<think>` blocks stripped) to reduce brand/self-preference and position bias.
  - Requests structured critique + ranking JSON (`{ "rankings": [{ "label": "A", "rank": 1, "score": 8, "note": "..." }], "summary": "..." }`), with a forgiving fallback parser if a model returns plain text/markdown or malformed JSON (marks review `unscored` rather than failing the stage).
  - Aggregates scores/ranks across valid reviews and stores the label-to-model mapping so the UI reveals identities *after* Stage 2 completes.
- **Stage 3 — Chairman Synthesis:**
  - Sends the original prompt, active skill guidance, all surviving drafts (with optional explicit Compact drafts trimming only if toggled on by user), and (in Council Mode) all peer critiques + aggregate ranking summary to the Chairman model.
  - Chairman mode: user-pinned model (may be inside OR outside the Stage 1 roster), or **Auto** (defaults to the highest-ranked surviving model from Stage 2, or first healthy model in Fast Mode).
  - Fallback rule: if the Chairman call fails (`429`/error/timeout), automatically try the next highest-ranked surviving model (preferring a different provider when available) and display a visible fallback notice.
- **Custom OpenAI-compatible provider:** Uses the exact same client adapter and SSE parser, calling the user's configured URL directly from the browser (`fetch` to user URL; never routed through `/api/proxy`).

### 5.5 Curated `SKILL.md` Module
- **File schema:** Markdown file with YAML frontmatter:
  - Required: `name`, `description`
  - Optional: `tags` (string array), `version`, `recommended_output`
  - Body: concise procedural instructions, strict output schema, and one worked example.
- **Routing:**
  - Tier 1 index holds only frontmatter metadata + estimated token count.
  - On prompt edit (debounced locally), scores enabled skills against the prompt via keyword/tag/description overlap; auto-attaches top **0–3** skills above threshold that fit the token budget.
  - Users can pin (force-include) or unpin (exclude) any skill before running.
  - Attached skills are sent identically to Stage 1 models and referenced concisely in Stage 3 synthesis. (Stage 2 peer reviewers get compact rubric criteria from the active skills only if within budget, or judge strictly against the user prompt to conserve free TPM.)
- **Import / Management:** Users can upload `.md` files or paste markdown, preview parsed metadata + token estimate, inspect full skill content, delete custom skills, and export custom skills. Validation rejects missing `name`/`description` or invalid YAML frontmatter with clear inline errors.

### 5.6 Key UI Surfaces
- **Main Swarm Workspace:**
  - Prompt composer + Mode toggle (`Council` / `Fast`) + Model Roster pills + Chairman selector + Skill attachment pills + pre-run call/token estimate + `Run` / `Stop` button.
  - Live 3-stage progress view: Stage 1 draft cards (streaming), Stage 2 anonymized peer-review cards + aggregate ranking table (with reveal toggle/badge once finished), Stage 3 final synthesized answer with Copy / Export Markdown actions.
  - Partial failure badges (`Rate limited (429)`, `Timeout`, `Auth error (401)`, `Invalid response`) directly on affected model cards.
- **API Keys & Providers Modal:**
  - Inputs for OpenRouter, Gemini, Groq, Cerebras, Mistral, and optional Custom URL.
  - Per-provider status badge, privacy/training badge, `Direct browser mode` toggle (OpenRouter/Cerebras only; locked on for Custom, locked off for Gemini/Groq/Mistral), `Test & load models` button, and curated model picker + free-text model ID input.
  - Storage mode switch (`localStorage` vs `sessionStorage`) + prominent transparency notice explaining the stateless proxy + link to source + `Wipe all keys & history` button.
- **Skill Library Drawer:** Browse bundled curated skills, enable/disable globally, inspect markdown, adjust skill token budget, import/paste custom `.md` skills.
- **History Sidebar:** Chronological list of locally saved runs (IndexedDB), reload full multi-stage view, delete individual runs, export/import history JSON.

### 5.7 Visual Direction & Anti-Slop Rules
- **Aesthetic:** Clean editorial / technical instrument panel (quiet academic notebook meets Linear/Raycast) — tool-first, opening straight into the prompt workbench with no marketing hero section.
- **Palette:** Warm light mode default (off-white paper surface `#FAFAF9`, crisp card surface `#FFFFFF`, warm stone borders `#E7E5E4`, ink `#18181B`, muted `#57534E`), with an optional neutral charcoal dark mode (`#111110` / `#191918`). **No** purple/indigo/cyan gradients, neon glows, glassmorphism blurs, floating orbs, or rainbow model badges. Use **one** restrained accent (e.g., deep rust/amber `#B45309`, forest `#166534`, or slate blue `#1D4ED8`) strictly for active state and primary actions; keep semantic statuses muted (small status dots rather than loud filled pills).
- **Typography:** Clean neo-grotesque or humanist sans for UI (`Geist` or `IBM Plex Sans`), readable serif or generous sans for Stage 3 synthesis prose, and monospace (`Geist Mono` / `JetBrains Mono` / `IBM Plex Mono`) for model IDs, token estimates, latency, HTTP statuses, and `SKILL.md` frontmatter — with `tabular-nums` on every metric and ranking table.
- **Layout & composer restraint:** Generous whitespace and crisp `1px` hairline rules instead of nested shadow boxes. Render Stage 3 synthesis like a printed brief (`65–72ch` max measure); keep Stage 1 drafts and Stage 2 blind-review rankings compact and cleanly aligned with quiet inline tokens or underline tabs rather than pill soup. In the main composer, lead with the prompt + `Run` + one compact control rail beneath it, tucking rarely changed knobs (`max_tokens`, `Compact drafts`) behind a popover.
- **Icons & copy:** No sparkle (`Sparkles`) icon spam, no emojis in buttons/headers, no hype copy ("Unleash collective intelligence", "Supercharge your prompts"). Use plain, terse instrument copy (`Council`, `Fast`, `3 models · 7 calls · ~5.4K tok`, `429 — skipped`).
- **Motion & states:** No bouncing loaders, fake typing shimmer gimmicks, or gratuitous staggered fade-ins. Show real streaming output, crisp cursor/progress ticks, and fast (`120–180ms`) opacity/transform transitions. Give empty, partial-failure, and `429` states the same polish as the happy path.
- **Visual verification:** Before declaring deployment done, inspect the built site in a real browser at desktop (`1440px`) and mobile (`390px`) — checking empty state, Settings/Keys modal, Skill Library drawer, and a simulated 3-stage run — and fix any wrapping, contrast, overflow, or visual clutter.

## 6. Error Handling & Edge Cases
- **Invalid/missing API key (`401`/`403`):** Immediately surface inline error on the affected model/provider card without retrying.
- **All selected models on same exhausted free provider:** Pre-run helper nudges users when all active models share a single provider (e.g., OpenRouter `:free` 50 RPD).
- **Malformed SSE / chunked split lines:** Line-buffered SSE parser handles partial TCP chunks cleanly and ignores keep-alive comments (`: OPENROUTER PROCESSING`).
- **CORS error in Direct Browser Mode:** Actionable inline message suggesting toggling proxy mode back on (or checking Ollama `OLLAMA_ORIGINS` for custom local URLs).
- **Prompt + skill overflow:** Pre-run estimator warns before firing; option to lower skill budget or switch to Fast Mode.
- **IndexedDB unavailable (private browsing edge cases):** Gracefully fall back to in-memory history for the current session with a non-blocking banner.

## 7. Security & Privacy Summary
- Proxy enforces strict provider allowlist, path allowlist, method allowlist, body size cap (`256 KiB`), origin-locked CORS, header stripping, zero body buffering, and metadata-only logging.
- API keys are never embedded in URLs, never stored server-side, never written to IndexedDB history exports, and never echoed in error responses.
- User-imported `SKILL.md` markdown and LLM outputs are rendered safely (no raw unsanitized HTML execution — sanitize markdown/HTML rendering to prevent XSS).

## 8. What's Left to the Builder
- Exact icon/UI primitive library choices and micro-spacing details within Section 5.7's visual direction.
- Exact repository file structure (within the `src/` frontend + `worker/` proxy split).
- Exact YAML frontmatter parser, keyword/tag scoring weights, character-to-token estimation heuristic, and Borda/mean ranking formula.
- Exact prose of the 6 bundled curated starter `SKILL.md` files (keeping each <= ~800 tokens, structured with rules + schema + 1 worked example).
- Exact test framework and Miniflare/Worker integration test harness (recommend Vitest + Workers pool).
- Exact Wrangler configuration syntax (JSONC preferred per Cloudflare conventions) and CI/deploy script details.
