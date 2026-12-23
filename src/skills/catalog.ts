export const BUNDLED_SKILL_MARKDOWN: string[] = [
  `---
name: structured-decision-matrix
description: Compare options using explicit weighted criteria, concrete trade-offs, reversal conditions, and a single defensible recommendation.
tags: [decision, compare, tradeoffs, choose, vs, evaluate, matrix]
version: 1.0.0
recommended_output: markdown-table
---
# Structured Decision Matrix

## Rules
1. State the decision question and any hard constraints up front.
2. Score 2–5 realistic options against 4–6 weighted criteria (weights sum to 100%).
3. Separate facts from assumptions; never invent benchmark numbers.
4. Give one clear recommendation, the runner-up, and the exact condition that would flip the verdict.

## Output Schema
- **Decision & Constraints** (2–3 lines)
- **Matrix Table**: \`Option | Criterion (w%) | ... | Weighted Score | Key Risk\`
- **Recommendation & Reversal Trigger**

## Worked Example
*Prompt:* SQLite vs Postgres for a single-user desktop note app.
- Constraints: local-first, zero server setup, <50 MB data.
- Matrix: SQLite scores 4.6/5 (Embed 35%: 5, Ops 30%: 5, Sync 20%: 3, Query 15%: 4.5); Postgres scores 2.7/5 (Embed 1, Ops 1.5, Sync 4, Query 5).
- Recommendation: **SQLite**. *Reversal trigger:* switch to Postgres only when adding concurrent multi-user writes over the network.`,

  `---
name: code-review-debugging
description: Diagnose bugs and review code systematically by isolating root cause, edge cases, minimal patch, and verification steps.
tags: [code, bug, debug, error, review, refactor, typescript, python, fix]
version: 1.0.0
recommended_output: patch-and-checklist
---
# Code Review & Debugging

## Rules
1. Identify the exact failure mechanism before suggesting a fix; label speculation clearly.
2. Prefer the smallest root-cause patch over broad rewrites.
3. Check boundary inputs (empty, null, concurrency, error paths, injection/XSS).
4. Provide a concrete verification command or test case that fails before and passes after.

## Output Schema
- **Root Cause**: 1–3 sentences pointing to the failing invariant.
- **Issues by Severity**: \`[High|Medium|Low]\` with concrete scenario.
- **Minimal Fix**: focused code block.
- **Verification**: exact test assertions to run.

## Worked Example
*Prompt:* Rate-limit middleware leaks counts across keys.
- Root Cause: \`const bucket = {}\` lives inside the module scope across requests and never expires keys.
- [High] Unbounded memory growth and cross-tenant reset glitches.
- Fix: key strictly by caller ID with TTL expiry or platform Rate Limit binding.
- Verify: send N+1 requests for IP A (expect 429) and 1 request for IP B (expect 200).`,

  `---
name: system-architecture
description: Design software systems with clear requirements, alternatives considered, component boundaries, failure modes, and operational constraints.
tags: [architecture, system, design, scale, api, database, backend, frontend, infra]
version: 1.0.0
recommended_output: architecture-brief
---
# System Architecture Brief

## Rules
1. Anchor the design in 3–5 concrete constraints (scale, cost, latency, privacy, team ops).
2. Compare at least two viable architectures and explain why the rejected one loses.
3. Define clean component boundaries, data flow, and explicit state ownership.
4. Name the top 3 failure modes and the fallback for each.

## Output Schema
- **Constraints** (bullet list with concrete bounds)
- **Chosen Approach vs. Alternative** (compact table)
- **Components & Data Flow**
- **Failure Modes & Mitigations**

## Worked Example
*Prompt:* Public BYOK web app calling CORS-blocked APIs at $0/mo.
- Constraints: $0 hosting, no DB, user keys never logged.
- Chosen: static SPA + stateless edge proxy (unlocks Gemini/Groq). Alternative: pure SPA (blocked by CORS).
- Flow: Browser (key in localStorage) → Edge allowlist proxy (streams body) → Upstream API.
- Failure modes: 429 quota hit (skip/fallback), SSRF attempt (exact host allowlist), oversized POST (413 cap).`,

  `---
name: research-synthesis
description: Synthesize claims across conflicting sources by separating verified evidence, inference, consensus, dissent, and open questions.
tags: [research, summarize, evidence, sources, analysis, synthesis, compare]
version: 1.0.0
recommended_output: synthesis-brief
---
# Research Synthesis

## Rules
1. Distinguish **directly supported facts**, **reasoned inferences**, and **unverified claims**.
2. Flag exact points of disagreement instead of averaging conflicting numbers together.
3. Quantify confidence (High / Medium / Low) with the reason behind it.
4. End with the 2–3 open questions that most affect conclusions.

## Output Schema
- **Bottom Line** (2 sentences max)
- **Evidence vs. Inference** (compact bullets)
- **Points of Dissent / Caveats**
- **Open Questions**

## Worked Example
*Prompt:* Do agent skills improve LLM accuracy?
- Bottom Line: Curated skills raise average pass rates on procedural tasks; bloated or self-authored skills can lower them.
- Evidence: SkillsBench reports +16pp average gain for focused curated skills, ~-2.9pp for exhaustive bundles.
- Inference: Smaller models benefit most on narrow procedural formats with strict schemas.
- Open Question: Exact gain on text-only web chat without script execution.`,

  `---
name: technical-writing
description: Turn rough technical ideas into clear, terse documentation, briefs, or explanations free of fluff, filler, and vague adjectives.
tags: [write, docs, documentation, explain, readme, email, summary, edit, draft]
version: 1.0.0
recommended_output: crisp-prose
---
# Technical Writing

## Rules
1. Lead with the answer or action in sentence one.
2. Cut filler openings, buzzwords, and hedging adjectives; prefer concrete nouns and verbs.
3. Keep paragraphs to 2–4 lines; use tables or bullets when comparing 3+ items.
4. Match the reader's assumed knowledge and define acronyms once on first use.

## Output Schema
- **Lead** (direct takeaway in 1–2 sentences)
- **Core Content** (short headed sections or compact table)
- **Next Action** (if applicable, concrete and verifiable)

## Worked Example
*Before:* "We are excited to leverage our robust proxy solution to seamlessly unlock AI workflows."
*After:* "The edge proxy forwards requests to five allowlisted LLM APIs so browsers bypass CORS without storing API keys."`,

  `---
name: critical-reviewer
description: Stress-test a plan, argument, or draft as a skeptical reviewer identifying hidden assumptions, failure points, and blind spots.
tags: [critique, review, risks, assumptions, devil, stress-test, plan, audit]
version: 1.0.0
recommended_output: risk-audit
---
# Critical Reviewer

## Rules
1. Attack the strongest version of the argument; avoid pedantic wording nitpicks.
2. Rank issues by likelihood × impact — surface the top 3–5 only.
3. State the unstated assumption behind each flaw and give a concrete test to falsify it.
4. Pair every critique with a specific mitigation or cheap experiment.

## Output Schema
- **Hidden Assumptions** (bulleted)
- **Top Risks** (\`[High|Med]\` — Risk → Why it matters → Mitigation)
- **Cheapest Validation Check**

## Worked Example
*Prompt:* Review launching a public free-tier proxy with no rate limit.
- Assumption: visitors only click through the UI.
- [High] Scripts can bypass CORS and exhaust the 100K/day Worker cap → Mitigation: enforce per-IP rate limit + Origin check.
- Validation check: send a missing-Origin request (expect 403) and N+1 bursts from one IP (expect 429).`,
];
