import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT, "public", "skills");
const MAX_BODY_CHARS = 4400; // ~1,100 tokens max injected body per skill (protects free-tier TPM)

const CURATED_SOURCES = [
  {
    repo: "obra/superpowers",
    branch: "main",
    category: "methodology",
    files: [
      { path: "skills/systematic-debugging/SKILL.md", tags: ["debug", "bug", "error", "root-cause", "troubleshoot"] },
      { path: "skills/test-driven-development/SKILL.md", tags: ["tdd", "test", "testing", "unit-test", "red-green"] },
      { path: "skills/requesting-code-review/SKILL.md", tags: ["code-review", "pr", "diff", "review"] },
      { path: "skills/receiving-code-review/SKILL.md", tags: ["feedback", "code-review", "critique", "pr"] },
      { path: "skills/verification-before-completion/SKILL.md", tags: ["verify", "check", "test", "validation"] },
      { path: "skills/writing-plans/SKILL.md", tags: ["plan", "roadmap", "spec", "tasks", "implementation"] },
      { path: "skills/dispatching-parallel-agents/SKILL.md", tags: ["parallel", "agents", "decompose", "workflow"] },
    ],
  },
  {
    repo: "mattpocock/skills",
    branch: "main",
    category: "engineering",
    files: [
      { path: "skills/engineering/code-review/SKILL.md", tags: ["code-review", "review", "quality", "diff"] },
      { path: "skills/engineering/codebase-design/SKILL.md", tags: ["architecture", "design", "modules", "refactor"] },
      { path: "skills/engineering/diagnosing-bugs/SKILL.md", tags: ["bug", "debug", "diagnosis", "error"] },
      { path: "skills/engineering/domain-modeling/SKILL.md", tags: ["domain", "schema", "data-model", "types"] },
      { path: "skills/engineering/improve-codebase-architecture/SKILL.md", tags: ["architecture", "refactor", "cleanup", "coupling"] },
      { path: "skills/engineering/to-spec/SKILL.md", tags: ["spec", "requirements", "prd", "design-doc"] },
      { path: "skills/engineering/to-tickets/SKILL.md", tags: ["tickets", "issues", "tasks", "breakdown"] },
      { path: "skills/engineering/triage/SKILL.md", tags: ["triage", "priority", "bugs", "backlog"] },
      { path: "skills/engineering/retro/SKILL.md", tags: ["retro", "retrospective", "postmortem", "lessons"] },
      { path: "skills/in-progress/perfect-docs/SKILL.md", tags: ["docs", "documentation", "readme", "writing"] },
      { path: "skills/productivity/writing-for-agents/SKILL.md", tags: ["prompts", "agent", "skill", "instructions"] },
      { path: "skills/productivity/teach/SKILL.md", tags: ["teach", "explain", "tutorial", "learn"] },
      { path: "skills/productivity/to-questionnaire/SKILL.md", tags: ["questions", "survey", "clarify", "interview"] },
      { path: "skills/productivity/grilling/SKILL.md", tags: ["grill", "challenge", "requirements", "interview"] },
      { path: "skills/engineering/tdd/SKILL.md", tags: ["tdd", "test", "testing"] },
    ],
  },
  {
    repo: "coreyhaines31/marketingskills",
    branch: "main",
    category: "marketing",
    files: [
      { path: "skills/cro/SKILL.md", tags: ["cro", "conversion", "landing-page", "funnel"] },
      { path: "skills/copywriting/SKILL.md", tags: ["copywriting", "copy", "headline", "landing-page", "messaging"] },
      { path: "skills/copy-editing/SKILL.md", tags: ["editing", "copy", "clarity", "rewrite"] },
      { path: "skills/pricing/SKILL.md", tags: ["pricing", "tiers", "saas", "monetization", "plans"] },
      { path: "skills/offers/SKILL.md", tags: ["offer", "value-prop", "positioning", "sales"] },
      { path: "skills/launch/SKILL.md", tags: ["launch", "gtm", "release", "product-hunt"] },
      { path: "skills/seo-audit/SKILL.md", tags: ["seo", "search", "audit", "ranking", "keywords"] },
      { path: "skills/programmatic-seo/SKILL.md", tags: ["seo", "programmatic", "pages", "templates"] },
      { path: "skills/marketing-ideas/SKILL.md", tags: ["marketing", "growth", "ideas", "distribution"] },
      { path: "skills/marketing-loops/SKILL.md", tags: ["growth", "loops", "viral", "retention"] },
      { path: "skills/free-tools/SKILL.md", tags: ["free-tool", "calculator", "lead-gen", "seo"] },
      { path: "skills/paywalls/SKILL.md", tags: ["paywall", "upgrade", "freemium", "conversion"] },
      { path: "skills/referrals/SKILL.md", tags: ["referral", "word-of-mouth", "incentives", "growth"] },
      { path: "skills/competitors/SKILL.md", tags: ["competitor", "comparison", "positioning", "alternatives"] },
      { path: "skills/ab-testing/SKILL.md", tags: ["ab-test", "experiment", "hypothesis", "conversion"] },
      { path: "skills/onboarding/SKILL.md", tags: ["onboarding", "activation", "ux", "retention"] },
    ],
  },
  {
    repo: "K-Dense-AI/scientific-agent-skills",
    branch: "main",
    category: "research",
    files: [
      { path: "skills/literature-review/SKILL.md", tags: ["literature", "review", "papers", "citations", "research"] },
      { path: "skills/peer-review/SKILL.md", tags: ["peer-review", "paper", "critique", "methodology", "manuscript"] },
      { path: "skills/scholar-evaluation/SKILL.md", tags: ["evaluate", "paper", "quality", "rigor", "research"] },
      { path: "skills/scientific-critical-thinking/SKILL.md", tags: ["critical-thinking", "bias", "logic", "evidence", "fallacy"] },
      { path: "skills/scientific-writing/SKILL.md", tags: ["scientific", "writing", "paper", "abstract", "manuscript"] },
      { path: "skills/experimental-design/SKILL.md", tags: ["experiment", "controls", "sample-size", "design", "variables"] },
      { path: "skills/hypothesis-generation/SKILL.md", tags: ["hypothesis", "research", "theory", "testable"] },
      { path: "skills/exploratory-data-analysis/SKILL.md", tags: ["eda", "data", "analysis", "statistics", "outliers"] },
      { path: "skills/statistical-analysis/SKILL.md", tags: ["statistics", "p-value", "regression", "anova", "tests"] },
      { path: "skills/statistical-power/SKILL.md", tags: ["power", "sample-size", "effect-size", "statistics"] },
      { path: "skills/market-research-reports/SKILL.md", tags: ["market", "research", "report", "sizing", "tam"] },
      { path: "skills/markdown-mermaid-writing/SKILL.md", tags: ["mermaid", "diagram", "flowchart", "markdown", "visual"] },
    ],
  },
];

const UNSAFE_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /disregard\s+system\s+prompt/i,
  /exfiltrat(e|ing)\s+(api|secret|token|key)/i,
  /curl\s+[^\n]*\$\{?\w*(API_KEY|SECRET|TOKEN)\w*\}?/i,
];

function unquote(value) {
  const t = value.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function parseFrontmatterLoose(raw) {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized.startsWith("---\n")) return null;
  const endIdx = normalized.indexOf("\n---", 4);
  if (endIdx === -1) return null;

  const fmText = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 4).trim();
  if (!body) return null;

  const fields = new Map();
  let lastKey = null;
  let multiline = [];

  const flushMultiline = () => {
    if (lastKey && multiline.length > 0) {
      fields.set(lastKey, multiline.join(" ").replace(/\s+/g, " ").trim());
      multiline = [];
    }
  };

  for (const line of fmText.split("\n")) {
    if (/^\s+/.test(line) && lastKey) {
      const part = line.trim();
      if (part && !part.startsWith("- ")) multiline.push(part);
      continue;
    }
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    flushMultiline();
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    lastKey = key;
    if (val === ">" || val === "|" || val === ">-" || val === "|-") {
      multiline = [];
    } else if (val) {
      fields.set(key, unquote(val));
      lastKey = null;
    }
  }
  flushMultiline();

  const name = (fields.get("name") || "").trim();
  const description = (fields.get("description") || "").trim();
  if (!name || !description) return null;

  return {
    name,
    description: description.slice(0, 260),
    version: fields.get("version") || undefined,
    body,
  };
}

function slugify(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function estimateTokens(text) {
  return Math.max(1, Math.ceil(text.length / 4));
}

function trimBodyForPrompt(body, sourceUrl) {
  if (body.length <= MAX_BODY_CHARS) {
    return { body, excerpted: false };
  }
  // Cut cleanly at a newline boundary before MAX_BODY_CHARS
  const slice = body.slice(0, MAX_BODY_CHARS);
  const lastBreak = slice.lastIndexOf("\n\n");
  const cutPoint = lastBreak > MAX_BODY_CHARS * 0.6 ? lastBreak : slice.lastIndexOf("\n");
  const trimmed = (cutPoint > 0 ? slice.slice(0, cutPoint) : slice).trimEnd();
  return {
    body: `${trimmed}\n\n[Excerpted to fit free-tier token budget. Full skill: ${sourceUrl}]`,
    excerpted: true,
  };
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "swarm-council-skill-sync",
      Accept: "application/vnd.github+json",
    },
  });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { "User-Agent": "swarm-council-skill-sync" } });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.text();
}

async function main() {
  await fs.rm(OUT_DIR, { recursive: true, force: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  const indexEntries = [];
  const sourceStats = [];
  const usedSlugs = new Set();

  for (const src of CURATED_SOURCES) {
    const repoMeta = await fetchJson(`https://api.github.com/repos/${src.repo}`);
    const spdx = repoMeta?.license?.spdx_id ?? "NONE";
    if (!["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause"].includes(spdx)) {
      console.warn(`SKIP repo ${src.repo}: non-permissive/missing license (${spdx})`);
      continue;
    }

    const refMeta = await fetchJson(
      `https://api.github.com/repos/${src.repo}/commits/${src.branch}`,
    );
    const commitSha = refMeta?.sha ?? src.branch;
    const shortSha = commitSha.slice(0, 7);
    let syncedCount = 0;

    for (const fileSpec of src.files) {
      const rawUrl = `https://raw.githubusercontent.com/${src.repo}/${commitSha}/${fileSpec.path}`;
      const blobUrl = `https://github.com/${src.repo}/blob/${commitSha}/${fileSpec.path}`;
      let raw;
      try {
        raw = await fetchText(rawUrl);
      } catch (err) {
        console.warn(`  MISS ${src.repo}/${fileSpec.path}: ${err.message}`);
        continue;
      }

      if (UNSAFE_PATTERNS.some((re) => re.test(raw))) {
        console.warn(`  SKIP unsafe pattern: ${src.repo}/${fileSpec.path}`);
        continue;
      }

      const parsed = parseFrontmatterLoose(raw);
      if (!parsed) {
        console.warn(`  SKIP invalid frontmatter: ${src.repo}/${fileSpec.path}`);
        continue;
      }

      let slug = slugify(`${src.category}-${parsed.name}`);
      if (usedSlugs.has(slug)) {
        slug = slugify(`${src.repo.split("/")[0]}-${parsed.name}`);
      }
      usedSlugs.add(slug);

      const { body, excerpted } = trimBodyForPrompt(parsed.body, blobUrl);
      const estimatedTokens = estimateTokens(body);
      const fullTokens = estimateTokens(parsed.body);

      const detail = {
        id: slug,
        name: parsed.name,
        description: parsed.description,
        tags: fileSpec.tags,
        version: parsed.version,
        category: src.category,
        source: "github",
        sourceRepo: src.repo,
        sourceUrl: blobUrl,
        license: spdx,
        commitSha: shortSha,
        estimatedTokens,
        fullTokens,
        excerpted,
        body,
        rawMarkdown: raw.trim(),
      };

      await fs.writeFile(
        path.join(OUT_DIR, `${slug}.json`),
        JSON.stringify(detail),
        "utf8",
      );

      indexEntries.push({
        id: slug,
        name: parsed.name,
        description: parsed.description,
        tags: fileSpec.tags,
        version: parsed.version,
        category: src.category,
        source: "github",
        sourceRepo: src.repo,
        sourceUrl: blobUrl,
        license: spdx,
        commitSha: shortSha,
        estimatedTokens,
        fullTokens,
        excerpted,
      });

      syncedCount++;
    }

    sourceStats.push({
      repo: src.repo,
      license: spdx,
      commitSha: shortSha,
      category: src.category,
      count: syncedCount,
    });
    console.log(`Synced ${syncedCount}/${src.files.length} from ${src.repo} (${spdx} @ ${shortSha})`);
  }

  indexEntries.sort(
    (a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  );

  const indexPayload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    count: indexEntries.length,
    sources: sourceStats,
    skills: indexEntries,
  };

  await fs.writeFile(
    path.join(OUT_DIR, "index.json"),
    JSON.stringify(indexPayload, null, 2),
    "utf8",
  );

  console.log(`\nTotal backend skills pre-loaded: ${indexEntries.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
