# Swarm Council

Bring-your-own-key (BYOK) web app for running a collaborative panel of free-tier AI models with focused `SKILL.md` procedural skills, hosted serverless on Cloudflare Pages.

**Live:** https://swarm-council.pages.dev

## How it works

1. **Parallel drafts (Stage 1)** — Sends the prompt (plus up to 3 matched `SKILL.md` files) concurrently to your selected model roster across free-tier OpenAI-compatible providers. Skips rate-limited (`429`) or failing models cleanly.
2. **Blind peer review (Stage 2, Council mode)** — Shuffles and anonymizes surviving drafts (`Response A`, `Response B`, ...) so reviewers critique and rank without vendor or position bias. Skipped in **Fast mode**.
3. **Chairman synthesis (Stage 3)** — Synthesizes a final brief from drafts and peer critiques. Supports pinning an out-of-roster Chairman model and automatic fallback on error.

## Supported providers

- **OpenRouter** (`:free` models) — optional direct browser mode
- **Cerebras** — optional direct browser mode
- **Google Gemini** (AI Studio free tier) — routed through stateless proxy
- **Groq** — routed through stateless proxy
- **Mistral** (free mode) — routed through stateless proxy
- **Custom OpenAI-compatible** (e.g. Ollama / LM Studio) — direct browser mode only

## Privacy & proxy guarantees (`worker/index.ts`)

- API keys stay in browser storage: `sessionStorage` by default, `localStorage` only when explicitly chosen. One ready key seats a starter council. Static responses carry CSP and security headers (`public/_headers`); seats use decorrelated lenses/temperatures and structured review excludes self-review.
- Run history and custom skills stay local in browser IndexedDB (never includes API keys).
- The edge proxy only forwards `GET /models` and `POST /chat/completions` to the 5 allowlisted provider base URLs, validates `Origin`, rate-limits per IP (`60 req / 60s`, using `PROXY_RATE_LIMITER` when bound or a bounded per-isolate fallback on Pages), caps `POST` bodies at `256 KiB`, strips cookies/arbitrary headers, streams upstream bodies without buffering, and emits metadata-only logs (never keys, prompts, or responses).

## Skills library (`56` total)

- **6 built-in core skills** (`src/skills/catalog.ts`)
- **50 pre-loaded MIT-licensed skills** (`public/skills/`), fetched on demand via `GET /api/skills` (metadata index) and `GET /api/skills/:id` (lazy body load, traversal-protected):
  - [`obra/superpowers`](https://github.com/obra/superpowers) — MIT (`522986d`, 7 methodology skills)
  - [`mattpocock/skills`](https://github.com/mattpocock/skills) — MIT (`9ea1c1c`, 15 engineering skills)
  - [`coreyhaines31/marketingskills`](https://github.com/coreyhaines31/marketingskills) — MIT (`52e78c7`, 16 marketing skills)
  - [`K-Dense-AI/scientific-agent-skills`](https://github.com/K-Dense-AI/scientific-agent-skills) — MIT (`e4e38c1`, 12 research skills)

Bodies over `4,400` characters (~`1,100` tokens) are excerpted for free-tier TPM limits with a link to the full file on GitHub.

## Local development & updates

```bash
npm install
npm run typecheck
npm test
npm run dev
```

Refresh backend skills from GitHub:

```bash
npm run sync:skills
```

Build and deploy to Cloudflare Pages:

```bash
npm run deploy:pages
```

## Auto-deploy (GitHub Actions)

Pushes to `main` (and manual runs) trigger `.github/workflows/deploy.yml`, which runs `typecheck`, `test`, `build`, and deploys `dist/` to `swarm-council.pages.dev`.

Required repository secrets (**Settings → Secrets and variables → Actions**):
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (scoped to **Account → Cloudflare Pages → Edit**)

## Notes

- Static assets and `public/skills/*.json` are served directly from Cloudflare Pages CDN; `public/_routes.json` routes only `/api/*` through `dist/_worker.js`.
- Design doc & plan live under `docs/superpowers/`.
