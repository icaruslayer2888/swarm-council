import type {
  AggregateScore,
  DraftResult,
  ModelRef,
  PreRunEstimate,
  ProviderConfigMap,
  ProviderId,
  RankingEntry,
  ReviewResult,
  SkillMatch,
  SwarmMode,
  SwarmRunRecord,
} from "../types";
import { PROVIDER_BY_ID } from "./providers";
import { buildSkillPromptSection, estimateTokens } from "./skills";
import { ChatCompletionError, fetchChatCompletion } from "./sse";

const SEAT_LENSES = ["Prioritise first principles and verifiable evidence; state key assumptions.", "Prioritise scepticism: failure modes, risks, edge cases and what could be wrong.", "Prioritise practical implementation: concrete steps, constraints and trade-offs.", "Prioritise the user's outcome: clarity, usability and the decision they must make.", "Prioritise alternatives: compare genuinely different approaches before recommending one."] as const; const COMPACT_DRAFT_CHARS = 1800; // ~450 tokens when user toggles "Compact drafts"
const PER_PROVIDER_CONCURRENCY = 2;
const OVERFLOW_WARN_THRESHOLD = 4000;

class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

export function formatDraftForReview(text: string, compact: boolean): string {
  if (!compact || text.length <= COMPACT_DRAFT_CHARS) return text;
  return `${text.slice(0, COMPACT_DRAFT_CHARS).trimEnd()}\n\n[...compacted by user setting...]`;
}

export function estimateSwarmRun(params: {
  prompt: string;
  mode: SwarmMode;
  roster: ModelRef[];
  chairmanMode: "auto" | "pinned";
  pinnedChairman: ModelRef | null;
  stage1MaxTokens: number;
  compactDrafts: boolean;
  attachedSkills: SkillMatch[];
}): PreRunEstimate {
  const n = params.roster.length;
  const skillTokens = params.attachedSkills.reduce(
    (sum, m) => sum + m.skill.estimatedTokens,
    0,
  );
  const promptTokens = estimateTokens(params.prompt);
  const baseSystemTokens = 65;

  const estDraftTokens = params.compactDrafts
    ? Math.min(450, Math.round(params.stage1MaxTokens * 0.6))
    : Math.round(params.stage1MaxTokens * 0.6);
  const estCritiqueTokens = 240;

  const stage1Calls = n;
  const stage2Calls = params.mode === "council" && n >= 2 ? n : 0;
  const stage3Calls = n >= 2 ? 1 : 0;
  const totalCalls = stage1Calls + stage2Calls + stage3Calls;

  const stage1InputPerCall = baseSystemTokens + skillTokens + promptTokens;
  const stage2InputPerCall =
    stage2Calls > 0 ? 140 + promptTokens + n * estDraftTokens : 0;
  const stage3InputTokens =
    stage3Calls > 0
      ? 160 +
        promptTokens +
        skillTokens +
        n * estDraftTokens +
        stage2Calls * estCritiqueTokens
      : 0;

  const totalInputTokens =
    stage1Calls * stage1InputPerCall +
    stage2Calls * stage2InputPerCall +
    stage3Calls * stage3InputTokens;

  const overflowWarning =
    stage1InputPerCall > OVERFLOW_WARN_THRESHOLD ||
    stage2InputPerCall > OVERFLOW_WARN_THRESHOLD ||
    stage3InputTokens > OVERFLOW_WARN_THRESHOLD;

  const allModels: ModelRef[] = [...params.roster];
  if (
    params.chairmanMode === "pinned" &&
    params.pinnedChairman &&
    !allModels.some((m) => m.id === params.pinnedChairman!.id)
  ) {
    allModels.push(params.pinnedChairman);
  }
  const uniqueProviders = new Set(allModels.map((m) => m.provider));
  let singleProviderWarning: string | null = null;
  if (allModels.length >= 2 && uniqueProviders.size === 1) {
    const onlyProvider = [...uniqueProviders][0];
    const label = PROVIDER_BY_ID[onlyProvider]?.label ?? onlyProvider;
    singleProviderWarning = `All ${allModels.length} selected models use ${label}. Mixing providers spreads free-tier rate limits.`;
  }

  return {
    stage1Calls,
    stage2Calls,
    stage3Calls,
    totalCalls,
    stage1InputPerCall,
    stage2InputPerCall,
    stage3InputTokens,
    totalInputTokens,
    overflowWarning,
    singleProviderWarning,
  };
}

function cryptoShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  const randoms = new Uint32Array(arr.length);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(randoms);
  } else {
    for (let i = 0; i < arr.length; i++) {
      randoms[i] = Math.floor(Math.random() * 0xffffffff);
    }
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randoms[i] % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function indexToLabel(index: number): string {
  return String.fromCharCode(65 + index);
}

export function assignAnonymousLabels(
  drafts: DraftResult[],
): { labeled: DraftResult[]; labelToRef: Record<string, ModelRef> } {
  const shuffled = cryptoShuffle(drafts);
  const labelToRef: Record<string, ModelRef> = {};
  const labeled = shuffled.map((draft, i) => {
    const label = indexToLabel(i);
    labelToRef[label] = draft.ref;
    return { ...draft, label };
  });
  return { labeled, labelToRef };
}

function extractJsonObject(raw: string): string | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fenced?.[1]) {
    const candidate = fenced[1].trim();
    if (candidate.startsWith("{")) return candidate;
  }
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return raw.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

export function parseReviewOutput(
  rawText: string,
  validLabels: string[],
): { parsed: boolean; rankings: RankingEntry[]; summary: string } {
  const validSet = new Set(validLabels.map((l) => l.toUpperCase()));
  const jsonCandidate = extractJsonObject(rawText);
  if (!jsonCandidate) {
    return { parsed: false, rankings: [], summary: rawText.trim() };
  }

  try {
    const data = JSON.parse(jsonCandidate) as {
      rankings?: Array<{
        label?: unknown;
        rank?: unknown;
        score?: unknown;
        note?: unknown;
      }>;
      summary?: unknown;
    };

    if (!Array.isArray(data.rankings)) {
      return { parsed: false, rankings: [], summary: rawText.trim() };
    }

    const seen = new Set<string>();
    const rankings: RankingEntry[] = [];
    for (const item of data.rankings) {
      if (typeof item?.label !== "string") continue;
      const cleanLabel = item.label.replace(/^Response\s+/i, "").trim().toUpperCase();
      if (!validSet.has(cleanLabel) || seen.has(cleanLabel)) continue;
      const rankNum = Number(item.rank);
      if (!Number.isFinite(rankNum) || rankNum < 1) continue;
      seen.add(cleanLabel);
      const scoreNum = item.score === undefined ? undefined : Number(item.score);
      rankings.push({
        label: cleanLabel,
        rank: Math.round(rankNum),
        score:
          scoreNum !== undefined && Number.isFinite(scoreNum)
            ? Math.max(0, Math.min(10, scoreNum))
            : undefined,
        note: typeof item.note === "string" ? item.note.trim() : undefined,
      });
    }

    if (rankings.length === 0) {
      return { parsed: false, rankings: [], summary: rawText.trim() };
    }

    const summary =
      typeof data.summary === "string" && data.summary.trim()
        ? data.summary.trim()
        : "";

    return { parsed: true, rankings, summary };
  } catch {
    return { parsed: false, rankings: [], summary: rawText.trim() };
  }
}

export function aggregateRankings(
  survivingDrafts: DraftResult[],
  reviews: ReviewResult[],
): AggregateScore[] {
  const n = survivingDrafts.length;
  const stats = new Map<
    string,
    {
      ref: ModelRef;
      ranks: number[];
      scores: number[];
      borda: number;
    }
  >();

  for (const draft of survivingDrafts) {
    if (!draft.label) continue;
    stats.set(draft.label, {
      ref: draft.ref,
      ranks: [],
      scores: [],
      borda: 0,
    });
  }

  for (const review of reviews) {
    if (review.status !== "done" || !review.parsed) continue;
    for (const entry of review.rankings) {
      const bucket = stats.get(entry.label);
      if (!bucket) continue;
      bucket.ranks.push(entry.rank);
      bucket.borda += Math.max(0, n - entry.rank);
      if (typeof entry.score === "number") {
        bucket.scores.push(entry.score);
      }
    }
  }

  const out: AggregateScore[] = [];
  for (const [label, bucket] of stats.entries()) {
    const meanRank =
      bucket.ranks.length > 0
        ? bucket.ranks.reduce((a, b) => a + b, 0) / bucket.ranks.length
        : n;
    const meanScore =
      bucket.scores.length > 0
        ? bucket.scores.reduce((a, b) => a + b, 0) / bucket.scores.length
        : null;
    out.push({
      label,
      ref: bucket.ref,
      meanRank: Number(meanRank.toFixed(2)),
      meanScore: meanScore === null ? null : Number(meanScore.toFixed(2)),
      bordaPoints: bucket.borda,
      reviewCount: bucket.ranks.length,
    });
  }

  out.sort((a, b) => {
    if (b.bordaPoints !== a.bordaPoints) return b.bordaPoints - a.bordaPoints;
    if (a.meanRank !== b.meanRank) return a.meanRank - b.meanRank;
    return (b.meanScore ?? 0) - (a.meanScore ?? 0);
  });
  return out;
}

function buildStage1SystemPrompt(skills: SkillMatch[]): string {
  const base =
    "You are one member of a collaborative multi-model panel. Give your strongest, clearest, well-structured answer directly to the user's prompt. Be honest about uncertainty; do not fabricate sources or metrics.";
  const skillBlock = buildSkillPromptSection(skills);
  return skillBlock ? `${base}\n\n${skillBlock}` : base;
}

function buildStage2Prompt(
  prompt: string,
  orderedDrafts: DraftResult[],
  compactDrafts: boolean,
): { system: string; user: string } {
  const labels = orderedDrafts.map((d) => d.label!).join(", ");
  const system = [
    "You are performing a blind peer review of anonymized drafts answering the user's prompt.",
    "Judge accuracy, completeness, clarity, and practical utility. Ignore style fluff.",
    `Respond ONLY with valid JSON matching this schema:`,
    `{"rankings":[{"label":"A","rank":1,"score":8.5,"note":"short critique"}],"summary":"2-3 sentence overall comparison and key disagreements"}`,
    `Include each label (${labels}) exactly once. Rank 1 is best. Score is 0-10.`,
  ].join("\n");

  const draftBlocks = orderedDrafts.map(
    (d) => `### Response ${d.label}\n${formatDraftForReview(d.content, compactDrafts)}`,
  );

  const user = [
    `## Original Prompt\n${prompt}`,
    "",
    "## Anonymized Responses",
    ...draftBlocks,
  ].join("\n\n");

  return { system, user };
}

function buildStage3Prompt(params: {
  prompt: string;
  drafts: DraftResult[];
  reviews: ReviewResult[];
  aggregateScores: AggregateScore[];
  skills: SkillMatch[];
  compactDrafts: boolean;
}): { system: string; user: string } {
  const skillBlock = buildSkillPromptSection(params.skills);
  const system = [
    "You are the Chairman synthesizing a final answer from multiple independent AI drafts" +
      (params.reviews.length > 0 ? " and blind peer critiques." : "."),
    "Combine the strongest verified reasoning, resolve contradictions directly, correct errors spotted by reviewers, and flag meaningful unresolved dissent.",
    "Do not mention internal labels like 'Response A' unless comparing viewpoints clearly; write a standalone, authoritative answer for the user.",
    skillBlock ? `\n${skillBlock}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const draftSection = params.drafts
    .map(
      (d) =>
        `### Draft ${d.label ?? d.ref.model}\n${formatDraftForReview(d.content, params.compactDrafts)}`,
    )
    .join("\n\n");

  const parts = [
    `## Original Prompt\n${params.prompt}`,
    `## Independent Drafts\n${draftSection}`,
  ];

  if (params.aggregateScores.length > 0) {
    const scoreLines = params.aggregateScores.map(
      (s) =>
        `- ${s.label}: mean rank ${s.meanRank}, Borda ${s.bordaPoints}` +
        (s.meanScore !== null ? `, avg score ${s.meanScore}/10` : "") +
        ` (${s.reviewCount} reviews)`,
    );
    parts.push(`## Blind Peer Ranking Summary\n${scoreLines.join("\n")}`);
  }

  const validReviews = params.reviews.filter((r) => r.status === "done");
  if (validReviews.length > 0) {
    const reviewLines = validReviews.map((r) => {
      if (r.parsed) {
        const notes = r.rankings
          .map((e) => `  - ${e.label} (#${e.rank}${e.score !== undefined ? `, ${e.score}/10` : ""}): ${e.note ?? ""}`)
          .join("\n");
        return `Reviewer summary: ${r.summary}\n${notes}`;
      }
      return `Reviewer (unscored prose): ${r.summary.slice(0, 600)}`;
    });
    parts.push(`## Peer Critiques\n${reviewLines.join("\n\n")}`);
  }

  return { system, user: parts.join("\n\n") };
}

export interface RunSwarmOptions {
  prompt: string;
  continuedFromRunId?: string;
  mode: SwarmMode;
  roster: ModelRef[];
  providerConfigs: ProviderConfigMap;
  chairmanMode: "auto" | "pinned";
  pinnedChairman: ModelRef | null;
  stage1MaxTokens: number;
  compactDrafts: boolean;
  skillBudgetTokens: number;
  attachedSkills: SkillMatch[];
  signal: AbortSignal;
  onUpdate: (run: SwarmRunRecord) => void;
}

function getSemaphore(
  map: Map<ProviderId, Semaphore>,
  provider: ProviderId,
): Semaphore {
  let sem = map.get(provider);
  if (!sem) {
    sem = new Semaphore(PER_PROVIDER_CONCURRENCY);
    map.set(provider, sem);
  }
  return sem;
}

function errorMessageOf(err: unknown): { message: string; status?: number } {
  if (err instanceof ChatCompletionError) {
    return { message: err.message, status: err.status };
  }
  if (err instanceof Error) {
    return { message: err.message };
  }
  return { message: "Request failed" };
}

function statusFromHttp(status?: number): "skipped" | "error" {
  if (status === 429 || status === 503 || status === 413) return "skipped";
  return "error";
}

function cloneRun(run: SwarmRunRecord): SwarmRunRecord {
  return {
    ...run,
    drafts: run.drafts.map((d) => ({ ...d })),
    reviews: run.reviews.map((r) => ({ ...r, rankings: [...r.rankings] })),
    aggregateScores: run.aggregateScores.map((s) => ({ ...s })),
    synthesis: { ...run.synthesis },
    labelToRef: { ...run.labelToRef },
  };
}

export async function runSwarm(options: RunSwarmOptions): Promise<SwarmRunRecord> {
  const runStartedAt = Date.now();
  const semaphores = new Map<ProviderId, Semaphore>();

  const run: SwarmRunRecord = {
    id: crypto.randomUUID(),
    createdAt: runStartedAt,
    prompt: options.prompt,
    continuedFromRunId: options.continuedFromRunId,
    config: {
      mode: options.mode,
      roster: [...options.roster],
      chairmanMode: options.chairmanMode,
      pinnedChairman: options.pinnedChairman,
      stage1MaxTokens: options.stage1MaxTokens,
      compactDrafts: options.compactDrafts,
      skillBudgetTokens: options.skillBudgetTokens,
      attachedSkills: options.attachedSkills.map((m) => ({
        id: m.skill.id,
        name: m.skill.name,
        estimatedTokens: m.skill.estimatedTokens,
        reason: m.reason,
      })),
    },
    phase: "stage1",
    drafts: options.roster.map((ref) => ({
      ref,
      status: "queued",
      content: "",
      thinking: "",
    })),
    labelToRef: {},
    reviews: [],
    aggregateScores: [],
    synthesis: {
      chairman: null,
      intendedChairman:
        options.chairmanMode === "pinned" ? options.pinnedChairman : null,
      usedFallback: false,
      status: "idle",
      content: "",
      thinking: "",
    },
  };

  const emit = () => options.onUpdate(cloneRun(run));
  emit();

  const stage1System = buildStage1SystemPrompt(options.attachedSkills);

  // Stage 1: Parallel drafts with per-provider concurrency guard
  await Promise.all(
    run.drafts.map(async (draft, seatIndex) => {
      const sem = getSemaphore(semaphores, draft.ref.provider);
      await sem.run(async () => {
        if (options.signal.aborted) {
          draft.status = "skipped";
          draft.error = "Stopped";
          emit();
          return;
        }
        draft.status = "streaming";
        emit();
        try {
          const res = await fetchChatCompletion({
            provider: draft.ref.provider,
            config: options.providerConfigs[draft.ref.provider],
            model: draft.ref.model,
            messages: [
              { role: "system", content: `${stage1System}

Seat lens (decorrelate from other seats; do not mention it): ${SEAT_LENSES[seatIndex % SEAT_LENSES.length]}` },
              { role: "user", content: options.prompt },
            ],
            maxTokens: options.stage1MaxTokens,
            temperature: 0.35 + (seatIndex % 4) * 0.15,
            signal: options.signal,
            onDelta: (snap) => {
              draft.content = snap.content;
              draft.thinking = snap.thinking;
              emit();
            },
          });
          draft.content = res.content;
          draft.thinking = res.thinking;
          draft.durationMs = res.durationMs;
          draft.estimatedTokens = estimateTokens(res.content);
          draft.status = "done";
          emit();
        } catch (err) {
          if (options.signal.aborted) {
            draft.status = "skipped";
            draft.error = "Stopped";
          } else {
            const { message, status } = errorMessageOf(err);
            draft.status = statusFromHttp(status);
            draft.httpStatus = status;
            draft.error = message;
          }
          emit();
        }
      });
    }),
  );

  if (options.signal.aborted) {
    run.phase = "aborted";
    run.notice = "Run stopped by user.";
    run.totalDurationMs = Date.now() - runStartedAt;
    emit();
    return cloneRun(run);
  }

  const surviving = run.drafts.filter((d) => d.status === "done" && d.content.trim());

  if (surviving.length === 0) {
    run.phase = "error";
    run.notice = "No models returned a usable draft. Check keys, rate limits, or model IDs.";
    run.totalDurationMs = Date.now() - runStartedAt;
    emit();
    return cloneRun(run);
  }

  if (surviving.length === 1) {
    const onlyDraft = surviving[0];
    const independentPinned =
      options.chairmanMode === "pinned" &&
      options.pinnedChairman &&
      options.pinnedChairman.id !== onlyDraft.ref.id;

    run.synthesis = {
      chairman: onlyDraft.ref,
      intendedChairman: independentPinned ? options.pinnedChairman : onlyDraft.ref,
      usedFallback: false,
      status: "done",
      content: onlyDraft.content,
      thinking: onlyDraft.thinking,
      durationMs: onlyDraft.durationMs,
    };
    run.awaitingIndependentChairmanRefine = Boolean(independentPinned);
    run.notice = independentPinned
      ? `Only 1 draft succeeded (${onlyDraft.ref.model}). Stage 2 skipped; click "Refine with pinned Chairman" to spend a call on ${options.pinnedChairman!.model}.`
      : `Only 1 draft succeeded (${onlyDraft.ref.model}). Stage 2 and Stage 3 skipped.`;
    run.phase = "done";
    run.totalDurationMs = Date.now() - runStartedAt;
    emit();
    return cloneRun(run);
  }

  // Assign randomized anonymous labels across surviving drafts
  const { labeled, labelToRef } = assignAnonymousLabels(surviving);
  run.labelToRef = labelToRef;
  for (const draft of run.drafts) {
    const match = labeled.find((l) => l.ref.id === draft.ref.id);
    if (match) draft.label = match.label;
  }

  // Stage 2: Blind peer review (Council Mode only)
  if (options.mode === "council") {
    run.phase = "stage2";
    run.reviews = labeled.map((d) => ({
      reviewer: d.ref,
      status: "queued",
      rawText: "",
      thinking: "",
      parsed: false,
      rankings: [],
      summary: "",
      labelOrder: cryptoShuffle(labeled).map((x) => x.label!),
    }));
    emit();

    await Promise.all(
      run.reviews.map(async (review) => {
        const sem = getSemaphore(semaphores, review.reviewer.provider);
        await sem.run(async () => {
          if (options.signal.aborted) {
            review.status = "skipped";
            review.error = "Stopped";
            emit();
            return;
          }
          review.status = "streaming";
          emit();

          const orderedDrafts = review.labelOrder
            .map((lbl) => labeled.find((d) => d.label === lbl)!)
            .filter((d) => Boolean(d) && d.ref.id !== review.reviewer.id); // structured review, no self-review
          const { system, user } = buildStage2Prompt(
            options.prompt,
            orderedDrafts,
            options.compactDrafts,
          );

          try {
            const res = await fetchChatCompletion({
              provider: review.reviewer.provider,
              config: options.providerConfigs[review.reviewer.provider],
              model: review.reviewer.model,
              messages: [
                { role: "system", content: system },
                { role: "user", content: user },
              ],
              maxTokens: 700,
              temperature: 0.2,
              signal: options.signal,
              onDelta: (snap) => {
                review.rawText = snap.content;
                review.thinking = snap.thinking;
                emit();
              },
            });

            review.rawText = res.content;
            review.thinking = res.thinking;
            review.durationMs = res.durationMs;
            const parsed = parseReviewOutput(
              res.content,
              orderedDrafts.map((d) => d.label!),
            );
            review.parsed = parsed.parsed;
            review.rankings = parsed.rankings;
            review.summary = parsed.summary;
            review.status = "done";
            emit();
          } catch (err) {
            if (options.signal.aborted) {
              review.status = "skipped";
              review.error = "Stopped";
            } else {
              const { message, status } = errorMessageOf(err);
              review.status = statusFromHttp(status);
              review.httpStatus = status;
              review.error = message;
            }
            emit();
          }
        });
      }),
    );

    if (options.signal.aborted) {
      run.phase = "aborted";
      run.notice = "Run stopped during peer review.";
      run.totalDurationMs = Date.now() - runStartedAt;
      emit();
      return cloneRun(run);
    }

    run.aggregateScores = aggregateRankings(labeled, run.reviews);
    emit();
  }

  // Stage 3: Chairman Synthesis with automatic fallback
  run.phase = "stage3";
  const rankedCandidates: ModelRef[] =
    run.aggregateScores.length > 0
      ? run.aggregateScores.map((s) => s.ref)
      : labeled.map((d) => d.ref);

  const intendedChairman =
    options.chairmanMode === "pinned" && options.pinnedChairman
      ? options.pinnedChairman
      : rankedCandidates[0];

  const fallbackOrder: ModelRef[] = [intendedChairman];
  // Prefer a different provider first if the intended chairman fails
  const rest = rankedCandidates.filter((c) => c.id !== intendedChairman.id);
  const diffProvider = rest.filter((c) => c.provider !== intendedChairman.provider);
  const sameProvider = rest.filter((c) => c.provider === intendedChairman.provider);
  fallbackOrder.push(...diffProvider, ...sameProvider);

  const stage3Prompt = buildStage3Prompt({
    prompt: options.prompt,
    drafts: labeled,
    reviews: run.reviews,
    aggregateScores: run.aggregateScores,
    skills: options.attachedSkills,
    compactDrafts: options.compactDrafts,
  });

  run.synthesis.intendedChairman = intendedChairman;
  let lastError = "";
  let succeeded = false;

  for (let i = 0; i < fallbackOrder.length; i++) {
    const candidate = fallbackOrder[i];
    if (options.signal.aborted) break;

    run.synthesis.chairman = candidate;
    run.synthesis.usedFallback = i > 0;
    run.synthesis.fallbackReason = i > 0 ? lastError : undefined;
    run.synthesis.status = "streaming";
    run.synthesis.content = "";
    run.synthesis.thinking = "";
    emit();

    try {
      const res = await fetchChatCompletion({
        provider: candidate.provider,
        config: options.providerConfigs[candidate.provider],
        model: candidate.model,
        messages: [
          { role: "system", content: stage3Prompt.system },
          { role: "user", content: stage3Prompt.user },
        ],
        maxTokens: Math.max(options.stage1MaxTokens, 1400),
        temperature: 0.35,
        signal: options.signal,
        onDelta: (snap) => {
          run.synthesis.content = snap.content;
          run.synthesis.thinking = snap.thinking;
          emit();
        },
      });
      run.synthesis.content = res.content;
      run.synthesis.thinking = res.thinking;
      run.synthesis.durationMs = res.durationMs;
      run.synthesis.status = "done";
      run.synthesis.error = undefined;
      succeeded = true;
      emit();
      break;
    } catch (err) {
      if (options.signal.aborted) break;
      const { message, status } = errorMessageOf(err);
      lastError = `${candidate.model}: ${message}`;
      run.synthesis.httpStatus = status;
      run.synthesis.error = message;
      emit();
    }
  }

  if (options.signal.aborted) {
    run.phase = "aborted";
    run.synthesis.status = "skipped";
    run.notice = "Run stopped during synthesis.";
  } else if (!succeeded) {
    run.phase = "error";
    run.synthesis.status = "error";
    run.notice = `Synthesis failed across all candidates (${lastError}). Individual Stage 1 drafts remain available above.`;
  } else {
    run.phase = "done";
  }

  run.totalDurationMs = Date.now() - runStartedAt;
  emit();
  return cloneRun(run);
}

export async function runIndependentChairmanRefine(params: {
  run: SwarmRunRecord;
  providerConfigs: ProviderConfigMap;
  skills: SkillMatch[];
  signal: AbortSignal;
  onUpdate: (run: SwarmRunRecord) => void;
}): Promise<SwarmRunRecord> {
  const updated = cloneRun(params.run);
  const chairman = updated.config.pinnedChairman;
  const surviving = updated.drafts.filter((d) => d.status === "done" && d.content.trim());
  if (!chairman || surviving.length === 0) return updated;

  const emit = () => params.onUpdate(cloneRun(updated));
  updated.phase = "stage3";
  updated.awaitingIndependentChairmanRefine = false;
  updated.synthesis = {
    chairman,
    intendedChairman: chairman,
    usedFallback: false,
    status: "streaming",
    content: "",
    thinking: "",
  };
  emit();

  const stage3Prompt = buildStage3Prompt({
    prompt: updated.prompt,
    drafts: surviving,
    reviews: [],
    aggregateScores: [],
    skills: params.skills,
    compactDrafts: updated.config.compactDrafts,
  });

  try {
    const res = await fetchChatCompletion({
      provider: chairman.provider,
      config: params.providerConfigs[chairman.provider],
      model: chairman.model,
      messages: [
        { role: "system", content: stage3Prompt.system },
        { role: "user", content: stage3Prompt.user },
      ],
      maxTokens: Math.max(updated.config.stage1MaxTokens, 1400),
      temperature: 0.35,
      signal: params.signal,
      onDelta: (snap) => {
        updated.synthesis.content = snap.content;
        updated.synthesis.thinking = snap.thinking;
        emit();
      },
    });
    updated.synthesis.content = res.content;
    updated.synthesis.thinking = res.thinking;
    updated.synthesis.durationMs = res.durationMs;
    updated.synthesis.status = "done";
    updated.notice = `Refined single draft with pinned Chairman (${chairman.model}).`;
    updated.phase = "done";
  } catch (err) {
    const { message, status } = errorMessageOf(err);
    updated.synthesis.status = statusFromHttp(status);
    updated.synthesis.httpStatus = status;
    updated.synthesis.error = message;
    updated.notice = `Pinned Chairman (${chairman.model}) failed: ${message}.`;
    updated.phase = "done";
  }

  emit();
  return cloneRun(updated);
}
