# Swarm Council (Free-Model AI Swarm) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and deploy a public, zero-server, BYOK web app where free-tier AI models collaborate (Council & Fast modes) with focused, curated `SKILL.md` procedural skills, hosted live on Cloudflare Pages at `https://swarm-council.pages.dev`.

**Architecture:** A React + TypeScript + Vite + Tailwind CSS static SPA stored in `dist/`, paired with a single tiny stateless Cloudflare Worker (`worker/index.ts`) that serves static assets (unmetered, SPA fallback) and proxies `/api/proxy/:provider/*` to an exact allowlist of 5 OpenAI-compatible free-tier providers (`openrouter`, `cerebras`, `groq`, `mistral`, `gemini`) with strict `Origin` checks, per-IP Rate Limiting (`PROXY_RATE_LIMITER`, 60 req/60s), `256 KiB` body cap, zero response buffering, and metadata-only structured logging. API keys, custom `SKILL.md` imports, and single-turn run history stay strictly client-side.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide icons, `react-markdown` + `remark-gfm` + safe rendering (no `dangerouslySetInnerHTML`), `idb-keyval` (or tiny native IndexedDB wrapper), Vitest + `@testing-library/react` (plus Worker unit tests with mocked `fetch` and `RateLimit`), Cloudflare Workers (static assets + stateless proxy + Rate Limiting binding).

**Spec:** [2026-12-23-free-model-swarm-design.md](file:///Users/adityasuseendranathan/Documents/WORK/SWARM/docs/superpowers/specs/2026-12-23-free-model-swarm-design.md)

## Global Constraints
- Hosting: Cloudflare Workers Free Tier — `100,000` Worker req/day (static assets must NOT use `run_worker_first`), `10 ms` CPU time/invocation (stream `upstream.body` directly), `compatibility_date = "2026-12-23"`, `observability.enabled = true`, `observability.traces.enabled = true`.
- Proxy allowlist: exact upstream base URLs only (`openrouter`, `cerebras`, `groq`, `mistral`, `gemini`), exact paths only (`GET /models`, `POST /chat/completions`), `POST` body cap `256 KiB`, `Authorization: Bearer <non-empty>` required.
- Privacy: ZERO logging of `Authorization`, API keys, cookies, prompts, or responses on the Worker. Never persist API keys in IndexedDB or history exports.
- Origin & rate limiting: reject missing/non-matching `Origin` on `/api/proxy/*` with `403`, rate-limit per `CF-Connecting-IP` at `60` req / `60s` (`429` + `Retry-After: 60`). `GET /api/health` stays open.
- Skills: target `<= ~800` tokens per bundled skill body; default combined budget `2,000` tokens (tunable down to `800`); attach `0–3` skills above match threshold; warn on custom imports `> 1,500` tokens; zero LLM calls for routing; no runtime self-generated skills.
- Swarm resilience: single-turn runs with "Continue from synthesis"; Stage 1 configurable `max_tokens` (default `1,200`); never silently truncate drafts (explicit manual "Compact drafts" toggle only); per-provider concurrency cap `2`; single jittered retry only if `429`/`503` includes `Retry-After <= 5s`; independent pinned Chairman allowed outside Stage 1.
- XSS safety: render all markdown outputs and imported `SKILL.md` safely without raw HTML injection.

## Review Focus
1. **Split TCP/SSE chunking & keep-alive comments:** OpenRouter/Groq send `: OPENROUTER PROCESSING` comments and split JSON across chunks; SSE parser must buffer incomplete lines and ignore non-`data:` comments without dropping tokens.
2. **Non-streaming JSON fallback & malformed peer-review JSON:** Free models frequently ignore `stream: true` or emit prose instead of strict JSON in Stage 2; orchestrator must fall back cleanly to JSON parsing and mark unparseable reviews `unscored` without failing Stage 2.
3. **XSS via LLM output or imported `SKILL.md`:** Malicious `<script>` or `javascript:` links in model output or custom `.md` uploads must be neutralized by the markdown renderer and frontmatter parser.
4. **Proxy header stripping & oversized/chunked POST bodies:** Proxy must reject `> 256 KiB` requests even when `Content-Length` is omitted (stream/check byte count carefully with bounded reader for `POST` only), strip `Cookie`/`X-*`, and never echo keys in error JSON.
5. **1-draft survival & independent pinned Chairman:** When 1 of N models succeeds in Stage 1, Stage 2 is skipped; if Chairman is Auto or the same model, return directly with warning; if an independent Chairman was pinned, offer 1-click "Refine with pinned Chairman" instead of auto-spending that call.

## File Structure
- `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `wrangler.jsonc` — project scaffold & Worker config (with `PROXY_RATE_LIMITER`, `observability`, `assets`, `ALLOWED_ORIGINS`).
- `worker/index.ts` — stateless edge proxy (`GET /api/health`, `OPTIONS /api/proxy/*`, `GET /api/proxy/:provider/models`, `POST /api/proxy/:provider/chat/completions`), strict allowlist, origin validation, rate limiter, bounded body check, streaming passthrough, metadata-only JSON logs.
- `worker/index.test.ts` — unit tests covering allowlist, SSRF rejection, origin checks, rate limit `429`, header stripping, body size limit (`413`), SSE streaming passthrough, and zero-key error messages.
- `src/types.ts` — shared TypeScript types for providers, models, skills, swarm config, run artifacts, peer review rankings, history records.
- `src/lib/providers.ts` — provider catalog (endpoints, CORS flags, privacy badges, fallback free model hints) + key storage (`localStorage` / `sessionStorage` + wipe).
- `src/lib/sse.ts` — streaming OpenAI SSE parser + non-streaming JSON fallback + `<think>` block extractor + `fetchChatCompletion` with timeout, `AbortController`, and single `Retry-After <= 5s` retry.
- `src/lib/skills.ts` — YAML frontmatter parser (safe, strict validation), token estimator (`chars / 4`), deterministic Tier 1 metadata scorer/router (`0–3` skills within budget), custom skill validation & warnings.
- `src/skills/catalog.ts` — 6 curated, concise starter `SKILL.md` strings (`structured-decision-matrix`, `code-review-debugging`, `system-architecture`, `research-synthesis`, `technical-writing`, `critical-reviewer`), each structured with rules + schema + 1 worked example and `<= ~800` tokens.
- `src/lib/swarm.ts` — per-provider semaphore concurrency limiter (`max 2`), pre-run 3-stage call/token estimator, anonymization shuffle + identity map, forgiving Stage 2 JSON/text review parser + Borda/mean rank aggregator, Stage 1 → 2 → 3 orchestrator with Fast Mode, independent Chairman support, Chairman fallback, and explicit Compact drafts helper.
- `src/lib/storage.ts` — IndexedDB flat `runs` + `customSkills` store with graceful in-memory fallback, Markdown & JSON exporters, validated JSON import.
- `src/components/` — focused UI components:
  - `KeysModal.tsx` (BYOK inputs, storage toggle, Direct Browser Mode toggle, privacy badges, `Test & load models`, wipe all)
  - `SkillDrawer.tsx` (browse bundled/custom skills, toggle enabled, adjust token budget, import `.md` / paste, preview & warning)
  - `HistorySidebar.tsx` (saved runs, reload, delete, export/import JSON, clear)
  - `Composer.tsx` (prompt, Council/Fast toggle, model roster pills, Chairman picker allowing out-of-roster model, skill attachment pills, `max_tokens` & Compact drafts settings, pre-run call/token estimate, single-provider warning, Run/Stop)
  - `RunView.tsx` (3-stage timeline, streaming Stage 1 cards with collapsible `<think>` & status badges, Stage 2 blind critiques + ranking table + reveal toggle, Stage 3 Chairman synthesis + fallback notice + Copy/Export/Continue from synthesis + 1-click refine when 1 draft + independent Chairman)
  - `MarkdownBlock.tsx` (safe `react-markdown` + `remark-gfm` renderer, neutralizes raw HTML / unsafe URLs, crisp dark theme typography)
- `src/App.tsx`, `src/index.css`, `src/main.tsx` — sleek, calm, high-contrast command-center layout (inspired by modern developer tools: crisp slate/zinc surfaces, subtle grid/glass border hierarchy, emerald/amber/cyan semantic accents for swarm states, zero clutter, responsive desktop + mobile).
- `src/lib/__tests__/` — unit tests for `sse.ts`, `skills.ts`, `swarm.ts`, `storage.ts` (in-memory fallback).

## Tasks

- [ ] **Task 1: Scaffold project & config** — Create `package.json`, `tsconfig.json`, `vite.config.ts`, `wrangler.jsonc` (`compatibility_date: "2026-12-23"`, `observability` logs+traces, `PROXY_RATE_LIMITER` binding, `assets` SPA config), `index.html`, `src/index.css`; run `npm install`.
- [ ] **Task 2: Build & test stateless edge proxy (`worker/index.ts`)** — Implement strict allowlist, origin validation, rate limit check, header stripping, bounded POST body (`<= 256 KiB`), streaming passthrough, metadata-only structured logs, error mapping; verify with `worker/index.test.ts`.
- [ ] **Task 3: Build & test core libraries (`types`, `providers`, `sse`, `skills`, `catalog`, `swarm`, `storage`)** — Implement 6 curated starter skills, tiered router, SSE/JSON parser + `<think>` splitter, concurrency-limited 3-stage orchestrator with independent Chairman & fallback, and IndexedDB persistence; verify all unit tests pass.
- [ ] **Task 4: Build polished BYOK Swarm UI** — Implement `MarkdownBlock`, `KeysModal`, `SkillDrawer`, `HistorySidebar`, `Composer`, `RunView`, and `App.tsx` with calm dark/light refined aesthetic, live streaming, transparent stage tabs, privacy notices, and onboarding empty state.
- [ ] **Task 5: Full local verification** — Run `npm test`, `npx tsc --noEmit`, `npm run build`, and inspect `dist/` assets + smoke-test Worker logic against all 5 Review Focus cases.
- [x] **Task 6: Deploy live to Cloudflare Pages** — Deployed to `https://swarm-council.pages.dev` with pre-loaded MIT-licensed backend skills (`/api/skills`), `ALLOWED_ORIGINS` (`https://swarm-council.pages.dev`), `/api/*` `_routes.json`, and verified live HTTPS responses (`/`, `/api/health`, `/api/skills`, `/api/proxy/gemini/models` origin rejection `403`, `/api/proxy/ollama/models` `404`, static assets, SPA fallback, and security headers).

---
*Ready for immediate execution under user's `/goal` instruction.*
