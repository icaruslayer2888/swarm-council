import { useState, useEffect } from "react";
import {
  Copy,
  Check,
  Download,
  CornerDownLeft,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
} from "lucide-react";
import type { AgentStatus, SwarmRunRecord } from "../types";
import { exportRunMarkdown } from "../lib/storage";
import { MarkdownBlock } from "./MarkdownBlock";

interface RunViewProps {
  run: SwarmRunRecord;
  isRunning: boolean;
  onContinueFromSynthesis: (text: string, runId: string) => void;
  onRefineWithPinnedChairman: (run: SwarmRunRecord) => void;
}

type StageTab = "synthesis" | "drafts" | "reviews";

function statusColor(status: AgentStatus): string {
  switch (status) {
    case "done":
      return "var(--ok)";
    case "streaming":
      return "var(--accent)";
    case "skipped":
      return "var(--warn)";
    case "error":
      return "var(--err)";
    default:
      return "var(--border-strong)";
  }
}

function statusText(status: AgentStatus, error?: string, durationMs?: number): string {
  if (status === "streaming") return "streaming";
  if (status === "queued") return "queued";
  if (status === "skipped") return error ? `${error} — skipped` : "skipped";
  if (status === "error") return error || "error";
  if (status === "done") {
    return typeof durationMs === "number"
      ? `${(durationMs / 1000).toFixed(1)}s`
      : "done";
  }
  return "idle";
}

function ThinkingBlock({ thinking }: { thinking: string }) {
  const [open, setOpen] = useState(false);
  if (!thinking.trim()) return null;
  return (
    <div className="mb-3 border-l-2 border-[var(--border-strong)] pl-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 font-mono-tech text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
      >
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        reasoning ({Math.ceil(thinking.length / 4)} tok)
      </button>
      {open && (
        <pre className="mt-1.5 font-mono-tech text-[11px] leading-relaxed text-[var(--ink-muted)] whitespace-pre-wrap max-h-52 overflow-y-auto">
          {thinking}
        </pre>
      )}
    </div>
  );
}

export function RunView({
  run,
  isRunning,
  onContinueFromSynthesis,
  onRefineWithPinnedChairman,
}: RunViewProps) {
  const [tab, setTab] = useState<StageTab>("synthesis");
  const [revealIdentities, setRevealIdentities] = useState(false);
  const [copied, setCopied] = useState(false);

  // Follow live progress cleanly, then land on Synthesis when complete
  useEffect(() => {
    if (run.phase === "stage1") setTab("drafts");
    else if (run.phase === "stage2") setTab("reviews");
    else if (run.phase === "stage3" || run.phase === "done") setTab("synthesis");
    else if (run.phase === "error" && !run.synthesis.content) setTab("drafts");
  }, [run.id, run.phase, run.synthesis.content]);

  useEffect(() => {
    setRevealIdentities(false);
  }, [run.id]);

  const handleCopy = async () => {
    if (!run.synthesis.content) return;
    await navigator.clipboard.writeText(run.synthesis.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadMd = () => {
    const md = exportRunMarkdown(run);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `swarm-run-${new Date(run.createdAt).toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stage1Done = run.drafts.every(
    (d) => d.status === "done" || d.status === "error" || d.status === "skipped",
  );
  const stage2Enabled = run.config.mode === "council";
  const stage2Done =
    !stage2Enabled ||
    (run.reviews.length > 0 &&
      run.reviews.every(
        (r) => r.status === "done" || r.status === "error" || r.status === "skipped",
      ));
  const survivingCount = run.drafts.filter((d) => d.status === "done").length;

  return (
    <div className="space-y-4">
      {/* Stage progress hairline rail */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 border-b border-[var(--border)]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
          <div className="flex items-center gap-2">
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{
                backgroundColor:
                  run.phase === "stage1"
                    ? "var(--accent)"
                    : survivingCount > 0
                      ? "var(--ok)"
                      : stage1Done
                        ? "var(--err)"
                        : "var(--border-strong)",
              }}
            />
            <span className={run.phase === "stage1" ? "font-medium" : "text-[var(--ink-secondary)]"}>
              1. Drafts
            </span>
            <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
              {survivingCount}/{run.drafts.length}
            </span>
          </div>

          {stage2Enabled && (
            <div className="flex items-center gap-2">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor:
                    run.phase === "stage2"
                      ? "var(--accent)"
                      : run.reviews.length > 0 && stage2Done
                        ? "var(--ok)"
                        : "var(--border-strong)",
                }}
              />
              <span className={run.phase === "stage2" ? "font-medium" : "text-[var(--ink-secondary)]"}>
                2. Blind review
              </span>
              {run.reviews.length > 0 && (
                <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                  {run.reviews.filter((r) => r.status === "done").length}/{run.reviews.length}
                </span>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: statusColor(run.synthesis.status) }}
            />
            <span className={run.phase === "stage3" ? "font-medium" : "text-[var(--ink-secondary)]"}>
              {stage2Enabled ? "3." : "2."} Synthesis
            </span>
          </div>
        </div>

        <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
          {run.totalDurationMs
            ? `${(run.totalDurationMs / 1000).toFixed(1)}s total`
            : isRunning
              ? "running"
              : run.phase}
        </span>
      </div>

      {/* Notice banner (partial survival / fallback / errors) */}
      {run.notice && (
        <div className="px-4 py-2.5 border border-[var(--border-strong)] bg-[var(--surface-subtle)] rounded text-xs text-[var(--ink-secondary)] flex flex-wrap items-center justify-between gap-2">
          <span>{run.notice}</span>
          {run.awaitingIndependentChairmanRefine && run.config.pinnedChairman && !isRunning && (
            <button
              type="button"
              onClick={() => onRefineWithPinnedChairman(run)}
              className="px-2.5 py-1 text-xs font-medium rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shrink-0"
            >
              Refine with pinned Chairman
            </button>
          )}
        </div>
      )}

      {/* Underline tabs */}
      <div className="flex items-center gap-6 border-b border-[var(--border)] text-xs">
        <button
          type="button"
          onClick={() => setTab("synthesis")}
          className={`pb-2.5 -mb-px border-b-2 transition-colors duration-150 ${
            tab === "synthesis"
              ? "border-[var(--accent)] text-[var(--ink)] font-medium"
              : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink)]"
          }`}
        >
          Synthesis
        </button>
        <button
          type="button"
          onClick={() => setTab("drafts")}
          className={`pb-2.5 -mb-px border-b-2 transition-colors duration-150 ${
            tab === "drafts"
              ? "border-[var(--accent)] text-[var(--ink)] font-medium"
              : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink)]"
          }`}
        >
          Drafts <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">({run.drafts.length})</span>
        </button>
        {stage2Enabled && (
          <button
            type="button"
            onClick={() => setTab("reviews")}
            className={`pb-2.5 -mb-px border-b-2 transition-colors duration-150 ${
              tab === "reviews"
                ? "border-[var(--accent)] text-[var(--ink)] font-medium"
                : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink)]"
            }`}
          >
            Blind review <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">({run.reviews.length})</span>
          </button>
        )}
      </div>

      {/* Stage 3: Printed brief synthesis */}
      {tab === "synthesis" && (
        <article className="bg-[var(--surface)] border border-[var(--border)] rounded-md px-6 py-7 sm:px-10 sm:py-9">
          <header className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-6 border-b border-[var(--border)]">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: statusColor(run.synthesis.status) }}
                />
                <span className="font-medium text-[var(--ink)]">Chairman synthesis</span>
                {run.synthesis.chairman && (
                  <span className="font-mono-tech text-[11px] text-[var(--ink-muted)] truncate">
                    {run.synthesis.chairman.provider}/{run.synthesis.chairman.model}
                  </span>
                )}
                {run.synthesis.usedFallback && (
                  <span className="text-[11px] text-[var(--warn)]">
                    fallback ({run.synthesis.fallbackReason})
                  </span>
                )}
              </div>
              {run.config.attachedSkills.length > 0 && (
                <p className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                  skills: {run.config.attachedSkills.map((s) => s.name).join(", ")}
                </p>
              )}
            </div>

            {run.synthesis.content && (
              <div className="flex items-center gap-2 shrink-0 text-xs">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[var(--border)] rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                >
                  {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMd}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[var(--border)] rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                >
                  <Download className="w-3 h-3" />
                  .md
                </button>
                <button
                  type="button"
                  onClick={() => onContinueFromSynthesis(run.synthesis.content, run.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[var(--border-strong)] rounded text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                >
                  <CornerDownLeft className="w-3 h-3" />
                  Continue
                </button>
              </div>
            )}
          </header>

          <ThinkingBlock thinking={run.synthesis.thinking} />

          {run.synthesis.content ? (
            <MarkdownBlock content={run.synthesis.content} variant="prose" />
          ) : run.synthesis.status === "streaming" ? (
            <p className="font-mono-tech text-xs text-[var(--ink-muted)]">
              Synthesizing...
            </p>
          ) : run.synthesis.error ? (
            <p className="text-sm text-[var(--err)]">{run.synthesis.error}</p>
          ) : (
            <p className="text-xs text-[var(--ink-muted)]">
              Waiting for drafts{stage2Enabled ? " and peer review" : ""} to complete.
            </p>
          )}
        </article>
      )}

      {/* Stage 1: Compact aligned draft grid */}
      {tab === "drafts" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {run.drafts.map((draft) => (
            <section
              key={draft.ref.id}
              className="bg-[var(--surface)] border border-[var(--border)] rounded-md p-4 sm:p-5 flex flex-col min-w-0"
            >
              <header className="flex items-start justify-between gap-2 pb-3 mb-3 border-b border-[var(--border)]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: statusColor(draft.status) }}
                    />
                    <span className="font-mono-tech text-xs font-medium truncate">
                      {draft.ref.model}
                    </span>
                    {draft.label && (
                      <span className="font-mono-tech text-[11px] text-[var(--ink-muted)] shrink-0">
                        [{draft.label}]
                      </span>
                    )}
                  </div>
                  <p className="font-mono-tech text-[11px] text-[var(--ink-muted)] mt-0.5">
                    {draft.ref.provider}
                  </p>
                </div>
                <span
                  className="font-mono-tech text-[11px] shrink-0"
                  style={{
                    color:
                      draft.status === "error"
                        ? "var(--err)"
                        : draft.status === "skipped"
                          ? "var(--warn)"
                          : "var(--ink-muted)",
                  }}
                >
                  {statusText(draft.status, draft.error, draft.durationMs)}
                </span>
              </header>

              <ThinkingBlock thinking={draft.thinking} />

              {draft.content ? (
                <MarkdownBlock content={draft.content} className="text-sm" />
              ) : draft.error ? (
                <p className="text-xs text-[var(--ink-muted)]">
                  {draft.error}
                </p>
              ) : (
                <p className="font-mono-tech text-xs text-[var(--ink-muted)]">
                  {draft.status === "streaming" ? "Waiting for first token..." : "Queued"}
                </p>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Stage 2: Blind peer review table & critiques */}
      {tab === "reviews" && stage2Enabled && (
        <div className="space-y-4">
          {run.aggregateScores.length > 0 && (
            <section className="bg-[var(--surface)] border border-[var(--border)] rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold">Aggregate peer ranking</h3>
                {stage2Done && (
                  <button
                    type="button"
                    onClick={() => setRevealIdentities((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                  >
                    {revealIdentities ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                    {revealIdentities ? "Hide identities" : "Reveal identities"}
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="bg-[var(--surface-subtle)] text-[var(--ink-secondary)] border-b border-[var(--border)]">
                      <th className="text-left font-medium px-4 py-2">Label</th>
                      <th className="text-left font-medium px-4 py-2">Model</th>
                      <th className="text-right font-medium px-4 py-2">Mean rank</th>
                      <th className="text-right font-medium px-4 py-2">Borda</th>
                      <th className="text-right font-medium px-4 py-2">Score</th>
                      <th className="text-right font-medium px-4 py-2">Reviews</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {run.aggregateScores.map((s) => (
                      <tr key={s.label}>
                        <td className="px-4 py-2 font-mono-tech font-medium">
                          Response {s.label}
                        </td>
                        <td className="px-4 py-2 font-mono-tech text-[var(--ink-secondary)]">
                          {revealIdentities
                            ? `${s.ref.provider}/${s.ref.model}`
                            : "anonymous"}
                        </td>
                        <td className="px-4 py-2 text-right font-mono-tech">
                          {s.meanRank.toFixed(2)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono-tech">
                          {s.bordaPoints}
                        </td>
                        <td className="px-4 py-2 text-right font-mono-tech">
                          {s.meanScore !== null ? `${s.meanScore}/10` : "—"}
                        </td>
                        <td className="px-4 py-2 text-right font-mono-tech text-[var(--ink-muted)]">
                          {s.reviewCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {run.reviews.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)] py-4">
                Peer review starts once at least two Stage 1 drafts finish.
              </p>
            ) : (
              run.reviews.map((review) => (
                <section
                  key={review.reviewer.id}
                  className="bg-[var(--surface)] border border-[var(--border)] rounded-md p-4 space-y-2.5 min-w-0"
                >
                  <header className="flex items-start justify-between gap-2 pb-2.5 border-b border-[var(--border)]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: statusColor(review.status) }}
                      />
                      <span className="font-mono-tech text-xs truncate">
                        {review.reviewer.model}
                      </span>
                      {review.status === "done" && !review.parsed && (
                        <span className="text-[11px] text-[var(--warn)]">unscored</span>
                      )}
                    </div>
                    <span className="font-mono-tech text-[11px] text-[var(--ink-muted)] shrink-0">
                      {statusText(review.status, review.error, review.durationMs)}
                    </span>
                  </header>

                  {review.parsed ? (
                    <>
                      {review.summary && (
                        <p className="text-xs text-[var(--ink)] leading-relaxed">
                          {review.summary}
                        </p>
                      )}
                      <ul className="space-y-1.5 pt-1 text-xs">
                        {review.rankings.map((entry) => (
                          <li
                            key={entry.label}
                            className="flex items-baseline gap-2 border-t border-[var(--border)] pt-1.5 first:border-t-0 first:pt-0"
                          >
                            <span className="font-mono-tech text-[11px] text-[var(--ink-muted)] shrink-0">
                              #{entry.rank} {entry.label}
                              {entry.score !== undefined ? ` (${entry.score})` : ""}
                            </span>
                            <span className="text-[var(--ink-secondary)]">
                              {entry.note || "—"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : review.rawText || review.summary ? (
                    <MarkdownBlock
                      content={review.summary || review.rawText}
                      className="text-xs"
                    />
                  ) : (
                    <p className="font-mono-tech text-xs text-[var(--ink-muted)]">
                      {review.error || (review.status === "streaming" ? "Reviewing..." : "Queued")}
                    </p>
                  )}
                </section>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
