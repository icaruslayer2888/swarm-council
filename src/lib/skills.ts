import type {
  ParsedFrontmatter,
  SkillDefinition,
  SkillMatch,
} from "../types";
import { BUNDLED_SKILL_MARKDOWN } from "../skills/catalog";

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "onto",
  "about",
  "what",
  "which",
  "when",
  "where",
  "how",
  "why",
  "should",
  "could",
  "would",
  "have",
  "has",
  "can",
  "are",
  "was",
  "were",
  "will",
  "just",
  "make",
  "help",
  "give",
  "need",
  "want",
  "using",
  "use",
  "your",
  "our",
  "their",
  "not",
  "all",
  "more",
  "best",
  "good",
]);

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseSkillMarkdown(
  raw: string,
): { ok: true; data: ParsedFrontmatter } | { ok: false; error: string } {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized.startsWith("---\n")) {
    return { ok: false, error: "Missing YAML frontmatter opening ---" };
  }

  const endMarkerIdx = normalized.indexOf("\n---", 4);
  if (endMarkerIdx === -1) {
    return { ok: false, error: "Missing YAML frontmatter closing ---" };
  }

  const frontmatterText = normalized.slice(4, endMarkerIdx);
  const body = normalized.slice(endMarkerIdx + 4).trim();
  if (!body) {
    return { ok: false, error: "Skill body is empty" };
  }

  const fields = new Map<string, string>();
  let tags: string[] = [];
  let inListKey: string | null = null;

  for (const rawLine of frontmatterText.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("- ") && inListKey === "tags") {
      const item = unquote(trimmed.slice(2));
      if (item) tags.push(item.toLowerCase());
      continue;
    }

    const colonIdx = rawLine.indexOf(":");
    if (colonIdx === -1) {
      return { ok: false, error: `Invalid frontmatter line: ${trimmed}` };
    }

    const key = rawLine.slice(0, colonIdx).trim().toLowerCase();
    const val = rawLine.slice(colonIdx + 1).trim();
    inListKey = null;

    if (key === "tags") {
      if (!val) {
        inListKey = "tags";
      } else if (val.startsWith("[") && val.endsWith("]")) {
        tags = val
          .slice(1, -1)
          .split(",")
          .map((item) => unquote(item).toLowerCase())
          .filter(Boolean);
      } else {
        tags = val
          .split(",")
          .map((item) => unquote(item).toLowerCase())
          .filter(Boolean);
      }
      continue;
    }

    fields.set(key, unquote(val));
  }

  const name = fields.get("name")?.trim() ?? "";
  const description = fields.get("description")?.trim() ?? "";
  if (!name) {
    return { ok: false, error: "Frontmatter requires non-empty `name`" };
  }
  if (!description) {
    return { ok: false, error: "Frontmatter requires non-empty `description`" };
  }

  return {
    ok: true,
    data: {
      name,
      description,
      tags,
      version: fields.get("version") || undefined,
      recommendedOutput: fields.get("recommended_output") || undefined,
      body,
    },
  };
}

export function buildSkillDefinition(
  raw: string,
  source: "bundled" | "custom",
  options: { id?: string; enabled?: boolean } = {},
): { ok: true; skill: SkillDefinition; warnings: string[] } | { ok: false; error: string } {
  const parsed = parseSkillMarkdown(raw);
  if (!parsed.ok) return parsed;

  const estimated = estimateTokens(parsed.data.body);
  const warnings: string[] = [];
  if (estimated > 1500) {
    warnings.push(
      `Large skill body (~${estimated} tok). SkillsBench shows concise skills outperform bulky docs.`,
    );
  }

  const slug = parsed.data.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return {
    ok: true,
    skill: {
      id: options.id ?? `${source}:${slug || crypto.randomUUID()}`,
      name: parsed.data.name,
      description: parsed.data.description,
      tags: parsed.data.tags,
      version: parsed.data.version,
      recommendedOutput: parsed.data.recommendedOutput,
      body: parsed.data.body,
      rawMarkdown: raw.trim(),
      source,
      category: source === "bundled" ? "core" : "custom",
      estimatedTokens: estimated,
      fullTokens: estimated,
      excerpted: false,
      bodyLoaded: true,
      enabled: options.enabled ?? true,
    },
    warnings,
  };
}

export interface RemoteSkillIndexEntry {
  id: string;
  name: string;
  description: string;
  tags: string[];
  version?: string;
  category: "methodology" | "engineering" | "marketing" | "research";
  source: "github";
  sourceRepo: string;
  sourceUrl: string;
  license: string;
  commitSha?: string;
  estimatedTokens: number;
  fullTokens: number;
  excerpted: boolean;
}

export async function fetchBackendSkillsIndex(
  signal?: AbortSignal,
): Promise<SkillDefinition[]> {
  try {
    const res = await fetch("/api/skills", { method: "GET", signal });
    if (!res.ok) return [];
    const payload = (await res.json()) as { skills?: RemoteSkillIndexEntry[] };
    const items = Array.isArray(payload.skills) ? payload.skills : [];
    return items
      .filter((item) => item && typeof item.id === "string" && typeof item.name === "string")
      .map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        tags: Array.isArray(item.tags) ? item.tags : [],
        version: item.version,
        category: item.category,
        body: "",
        rawMarkdown: "",
        source: "github" as const,
        sourceRepo: item.sourceRepo,
        sourceUrl: item.sourceUrl,
        license: item.license,
        commitSha: item.commitSha,
        estimatedTokens: item.estimatedTokens,
        fullTokens: item.fullTokens,
        excerpted: item.excerpted,
        bodyLoaded: false,
        enabled: true,
      }));
  } catch {
    return [];
  }
}

export async function fetchBackendSkillBody(
  id: string,
  signal?: AbortSignal,
): Promise<{ body: string; rawMarkdown: string; estimatedTokens: number } | null> {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  try {
    const res = await fetch(`/api/skills/${id}`, { method: "GET", signal });
    if (!res.ok) return null;
    const detail = (await res.json()) as {
      body?: string;
      rawMarkdown?: string;
      estimatedTokens?: number;
    };
    if (typeof detail.body !== "string") return null;
    return {
      body: detail.body,
      rawMarkdown: typeof detail.rawMarkdown === "string" ? detail.rawMarkdown : detail.body,
      estimatedTokens:
        typeof detail.estimatedTokens === "number"
          ? detail.estimatedTokens
          : estimateTokens(detail.body),
    };
  } catch {
    return null;
  }
}

export function loadBundledSkills(): SkillDefinition[] {
  const skills: SkillDefinition[] = [];
  for (const raw of BUNDLED_SKILL_MARKDOWN) {
    const built = buildSkillDefinition(raw, "bundled");
    if (built.ok) {
      skills.push(built.skill);
    }
  }
  return skills;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
}

export interface MatchSkillsOptions {
  pinnedIds?: Set<string>;
  excludedIds?: Set<string>;
  budgetTokens: number;
  maxSkills?: number;
  minScore?: number;
}

export function matchSkills(
  prompt: string,
  skills: SkillDefinition[],
  options: MatchSkillsOptions,
): SkillMatch[] {
  const maxSkills = options.maxSkills ?? 3;
  const minScore = options.minScore ?? 3;
  const pinnedIds = options.pinnedIds ?? new Set<string>();
  const excludedIds = options.excludedIds ?? new Set<string>();
  const promptTokens = tokenize(prompt);
  const promptTokenSet = new Set(promptTokens);
  const promptLower = prompt.toLowerCase();

  const chosen: SkillMatch[] = [];
  let usedTokens = 0;

  // 1. Pinned skills always go first (if enabled and not explicitly excluded).
  for (const skill of skills) {
    if (!skill.enabled || excludedIds.has(skill.id) || !pinnedIds.has(skill.id)) {
      continue;
    }
    if (chosen.length >= maxSkills) break;
    chosen.push({ skill, score: 999, reason: "pinned" });
    usedTokens += skill.estimatedTokens;
  }

  if (promptTokens.length === 0 || chosen.length >= maxSkills) {
    return chosen;
  }

  // 2. Score remaining enabled skills locally against Tier 1 frontmatter metadata only.
  const scored: SkillMatch[] = [];
  for (const skill of skills) {
    if (
      !skill.enabled ||
      excludedIds.has(skill.id) ||
      pinnedIds.has(skill.id)
    ) {
      continue;
    }

    let score = 0;
    const tagSet = new Set(skill.tags.map((t) => t.toLowerCase()));
    const nameTokens = tokenize(skill.name);
    const descTokens = new Set(tokenize(skill.description));

    for (const tag of tagSet) {
      if (tag.includes("-")) {
        if (promptLower.includes(tag)) score += 4;
      } else if (promptTokenSet.has(tag)) {
        score += 3;
      }
    }

    for (const tok of nameTokens) {
      if (promptTokenSet.has(tok)) score += 2.5;
    }

    for (const tok of promptTokenSet) {
      if (descTokens.has(tok)) score += 1;
    }

    if (score >= minScore) {
      scored.push({ skill, score, reason: "matched" });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || a.skill.estimatedTokens - b.skill.estimatedTokens,
  );

  for (const candidate of scored) {
    if (chosen.length >= maxSkills) break;
    if (usedTokens + candidate.skill.estimatedTokens > options.budgetTokens) {
      continue;
    }
    chosen.push(candidate);
    usedTokens += candidate.skill.estimatedTokens;
  }

  return chosen;
}

export function buildSkillPromptSection(matches: SkillMatch[]): string {
  const withBody = matches.filter((m) => m.skill.body.trim().length > 0);
  if (withBody.length === 0) return "";
  const sections = withBody.map(
    (m) =>
      `<skill name="${m.skill.name}">\n${m.skill.body}\n</skill>`,
  );
  return [
    "Follow these focused procedural skills when relevant to the user's request:",
    "",
    ...sections,
  ].join("\n");
}
