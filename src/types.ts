export type HostedProviderId =
  | "openrouter"
  | "cerebras"
  | "groq"
  | "mistral"
  | "gemini";

export type ProviderId = HostedProviderId | "custom";

export type SwarmMode = "council" | "fast";

export type StorageMode = "local" | "session";

export interface ProviderMeta {
  id: ProviderId;
  label: string;
  baseUrl: string;
  directCors: "yes" | "partial" | "no" | "user";
  proxyAllowed: boolean;
  defaultDirectMode: boolean;
  keyPlaceholder: string;
  signupUrl: string;
  quotaNote: string;
  privacyNote: string;
  privacyRisk: "standard" | "trains" | "local";
  suggestedModels: string[];
}

export interface ProviderConfig {
  apiKey: string;
  directMode: boolean;
  customBaseUrl?: string;
  discoveredModels?: string[];
}

export type ProviderConfigMap = Record<ProviderId, ProviderConfig>;

export interface ModelRef {
  id: string; // unique roster key `${provider}:${model}`
  provider: ProviderId;
  model: string;
}

export type SkillCategory =
  | "core"
  | "methodology"
  | "engineering"
  | "marketing"
  | "research"
  | "custom";

export interface SkillDefinition {
  id: string;
  name: string;
  description: string;
  tags: string[];
  version?: string;
  recommendedOutput?: string;
  category?: SkillCategory;
  body: string;
  rawMarkdown: string;
  source: "bundled" | "github" | "custom";
  sourceRepo?: string;
  sourceUrl?: string;
  license?: string;
  commitSha?: string;
  estimatedTokens: number;
  fullTokens?: number;
  excerpted?: boolean;
  bodyLoaded?: boolean;
  enabled: boolean;
}

export interface SkillMatch {
  skill: SkillDefinition;
  score: number;
  reason: "pinned" | "matched";
}

export interface ParsedFrontmatter {
  name: string;
  description: string;
  tags: string[];
  version?: string;
  recommendedOutput?: string;
  body: string;
}

export type AgentStatus =
  | "idle"
  | "queued"
  | "streaming"
  | "done"
  | "error"
  | "skipped";

export interface DraftResult {
  ref: ModelRef;
  label?: string; // e.g., "A", "B", "C" once anonymized
  status: AgentStatus;
  content: string;
  thinking: string;
  error?: string;
  httpStatus?: number;
  durationMs?: number;
  estimatedTokens?: number;
}

export interface RankingEntry {
  label: string;
  rank: number;
  score?: number;
  note?: string;
}

export interface ReviewResult {
  reviewer: ModelRef;
  status: AgentStatus;
  rawText: string;
  thinking: string;
  parsed: boolean;
  rankings: RankingEntry[];
  summary: string;
  labelOrder: string[]; // shuffled label presentation order seen by this reviewer
  error?: string;
  httpStatus?: number;
  durationMs?: number;
}

export interface AggregateScore {
  label: string;
  ref: ModelRef;
  meanRank: number;
  meanScore: number | null;
  bordaPoints: number;
  reviewCount: number;
}

export interface SynthesisResult {
  chairman: ModelRef | null;
  intendedChairman: ModelRef | null;
  usedFallback: boolean;
  fallbackReason?: string;
  status: AgentStatus;
  content: string;
  thinking: string;
  error?: string;
  httpStatus?: number;
  durationMs?: number;
}

export interface PreRunEstimate {
  stage1Calls: number;
  stage2Calls: number;
  stage3Calls: number;
  totalCalls: number;
  stage1InputPerCall: number;
  stage2InputPerCall: number;
  stage3InputTokens: number;
  totalInputTokens: number;
  overflowWarning: boolean;
  singleProviderWarning: string | null;
}

export interface RunConfigSnapshot {
  mode: SwarmMode;
  roster: ModelRef[];
  chairmanMode: "auto" | "pinned";
  pinnedChairman: ModelRef | null;
  stage1MaxTokens: number;
  compactDrafts: boolean;
  skillBudgetTokens: number;
  attachedSkills: Array<{
    id: string;
    name: string;
    estimatedTokens: number;
    reason: "pinned" | "matched";
  }>;
}

export interface SwarmRunRecord {
  id: string;
  createdAt: number;
  prompt: string;
  continuedFromRunId?: string;
  config: RunConfigSnapshot;
  phase: "running" | "stage1" | "stage2" | "stage3" | "done" | "error" | "aborted";
  drafts: DraftResult[];
  labelToRef: Record<string, ModelRef>;
  reviews: ReviewResult[];
  aggregateScores: AggregateScore[];
  synthesis: SynthesisResult;
  awaitingIndependentChairmanRefine?: boolean;
  notice?: string;
  totalDurationMs?: number;
}
