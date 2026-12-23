import { useState, useRef, useEffect } from "react";
import { SlidersHorizontal, ArrowUp, Square, X, AlertCircle } from "lucide-react";
import type {
  ModelRef,
  PreRunEstimate,
  ProviderConfigMap,
  SkillMatch,
  SwarmMode,
} from "../types";
import { PROVIDERS, isProviderReady, makeModelRef } from "../lib/providers";

interface ComposerProps {
  prompt: string;
  onChangePrompt: (value: string) => void;
  mode: SwarmMode;
  onChangeMode: (mode: SwarmMode) => void;
  roster: ModelRef[];
  onToggleModel: (ref: ModelRef) => void;
  providerConfigs: ProviderConfigMap;
  chairmanMode: "auto" | "pinned";
  pinnedChairman: ModelRef | null;
  onChangeChairman: (mode: "auto" | "pinned", ref: ModelRef | null) => void;
  stage1MaxTokens: number;
  onChangeStage1MaxTokens: (tokens: number) => void;
  compactDrafts: boolean;
  onChangeCompactDrafts: (compact: boolean) => void;
  attachedSkills: SkillMatch[];
  onRemoveSkill: (id: string) => void;
  onOpenSkills: () => void;
  onOpenKeys: () => void;
  estimate: PreRunEstimate;
  isRunning: boolean;
  onRun: () => void;
  onStop: () => void;
}

function formatTok(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function Composer({
  prompt,
  onChangePrompt,
  mode,
  onChangeMode,
  roster,
  onToggleModel,
  providerConfigs,
  chairmanMode,
  pinnedChairman,
  onChangeChairman,
  stage1MaxTokens,
  onChangeStage1MaxTokens,
  compactDrafts,
  onChangeCompactDrafts,
  attachedSkills,
  onRemoveSkill,
  onOpenSkills,
  onOpenKeys,
  estimate,
  isRunning,
  onRun,
  onStop,
}: ComposerProps) {
  const [showRosterPopover, setShowRosterPopover] = useState(false);
  const [showKnobsPopover, setShowKnobsPopover] = useState(false);
  const rosterRef = useRef<HTMLDivElement>(null);
  const knobsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (rosterRef.current && !rosterRef.current.contains(e.target as Node)) {
        setShowRosterPopover(false);
      }
      if (knobsRef.current && !knobsRef.current.contains(e.target as Node)) {
        setShowKnobsPopover(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const readyProviders = PROVIDERS.filter((p) =>
    isProviderReady(p.id, providerConfigs[p.id]),
  );

  const allSelectableModels: ModelRef[] = [];
  const seen = new Set<string>();
  for (const p of readyProviders) {
    const cfg = providerConfigs[p.id];
    const candidates = Array.from(
      new Set([...(cfg.discoveredModels ?? []).slice(0, 12), ...p.suggestedModels]),
    );
    for (const modelId of candidates) {
      const ref = makeModelRef(p.id, modelId);
      if (!seen.has(ref.id)) {
        seen.add(ref.id);
        allSelectableModels.push(ref);
      }
    }
  }
  for (const m of roster) {
    if (!seen.has(m.id)) {
      seen.add(m.id);
      allSelectableModels.push(m);
    }
  }

  const rosterIds = new Set(roster.map((m) => m.id));
  const canRun = prompt.trim().length > 0 && roster.length > 0 && !isRunning;

  const chairmanSelectValue =
    chairmanMode === "auto" || !pinnedChairman ? "__auto__" : pinnedChairman.id;

  return (
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-md">
      {/* Main prompt input */}
      <div className="p-3.5 sm:p-4 flex items-start gap-3">
        <textarea
          value={prompt}
          onChange={(e) => onChangePrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canRun) {
              e.preventDefault();
              onRun();
            }
          }}
          rows={3}
          placeholder="Ask a question or paste a problem for the models to draft, review, and synthesize..."
          aria-label="Prompt"
          className="flex-1 min-w-0 bg-transparent text-sm leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-y focus:outline-none min-h-[72px]"
        />

        {isRunning ? (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded border border-[var(--err)] text-[var(--err)] hover:bg-[var(--err)] hover:text-white transition-colors duration-150 shrink-0"
          >
            <Square className="w-3 h-3 fill-current" />
            Stop
          </button>
        ) : (
          <button
            type="button"
            disabled={!canRun}
            onClick={onRun}
            title="Run (Cmd/Ctrl + Enter)"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 shrink-0"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            Run
          </button>
        )}
      </div>

      {/* Attached skills strip (only shown when skills match or are pinned) */}
      {attachedSkills.length > 0 && (
        <div className="px-4 py-2 border-t border-[var(--border)] bg-[var(--surface-subtle)]/60 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span className="text-[var(--ink-muted)]">Skills:</span>
          {attachedSkills.map((m) => (
            <span
              key={m.skill.id}
              className="inline-flex items-center gap-1 font-mono-tech text-[var(--ink)]"
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor:
                    m.reason === "pinned" ? "var(--accent)" : "var(--ok)",
                }}
              />
              {m.skill.name}
              <span className="text-[var(--ink-muted)]">~{m.skill.estimatedTokens}t</span>
              <button
                type="button"
                onClick={() => onRemoveSkill(m.skill.id)}
                aria-label={`Exclude ${m.skill.name}`}
                className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Single compact control rail */}
      <div className="px-3.5 sm:px-4 py-2.5 border-t border-[var(--border)] flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        {/* Council / Fast mode toggle */}
        <div
          className="inline-flex border border-[var(--border-strong)] rounded overflow-hidden"
          role="radiogroup"
          aria-label="Swarm mode"
        >
          <button
            type="button"
            role="radio"
            aria-checked={mode === "council"}
            onClick={() => onChangeMode("council")}
            className={`px-2.5 py-1 text-xs transition-colors duration-150 ${
              mode === "council"
                ? "bg-[var(--ink)] text-[var(--surface)]"
                : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
            }`}
          >
            Council
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "fast"}
            onClick={() => onChangeMode("fast")}
            className={`px-2.5 py-1 text-xs border-l border-[var(--border-strong)] transition-colors duration-150 ${
              mode === "fast"
                ? "bg-[var(--ink)] text-[var(--surface)]"
                : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
            }`}
          >
            Fast
          </button>
        </div>

        {/* Roster popover */}
        <div className="relative" ref={rosterRef}>
          <button
            type="button"
            onClick={() => {
              if (readyProviders.length === 0) {
                onOpenKeys();
              } else {
                setShowRosterPopover((v) => !v);
              }
            }}
            className="inline-flex items-center gap-1.5 px-2 py-1 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)] border border-[var(--border)] rounded transition-colors duration-150"
          >
            <span className="font-mono-tech text-[var(--ink)]">{roster.length}</span>
            <span>{roster.length === 1 ? "model" : "models"}</span>
          </button>

          {showRosterPopover && (
            <div className="absolute left-0 top-full mt-1.5 z-30 w-80 max-w-[90vw] bg-[var(--surface)] border border-[var(--border-strong)] rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Stage 1 Roster</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowRosterPopover(false);
                    onOpenKeys();
                  }}
                  className="text-[11px] text-[var(--accent-text)] hover:underline"
                >
                  Manage keys
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1">
                {allSelectableModels.map((ref) => {
                  const checked = rosterIds.has(ref.id);
                  return (
                    <label
                      key={ref.id}
                      className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[var(--surface-subtle)] cursor-pointer text-[11px] font-mono-tech"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleModel(ref)}
                        className="accent-[var(--accent)]"
                      />
                      <span className="text-[var(--ink-muted)] shrink-0">
                        {ref.provider}
                      </span>
                      <span className="truncate text-[var(--ink)]">{ref.model}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Chairman selector (includes out-of-roster configured models) */}
        <label className="inline-flex items-center gap-1.5 text-[var(--ink-muted)] min-w-0">
          <span className="hidden sm:inline">Chairman</span>
          <select
            aria-label="Chairman model"
            value={chairmanSelectValue}
            onChange={(e) => {
              const val = e.target.value;
              if (val === "__auto__") {
                onChangeChairman("auto", null);
              } else {
                const found = allSelectableModels.find((m) => m.id === val);
                if (found) onChangeChairman("pinned", found);
              }
            }}
            className="max-w-[175px] truncate font-mono-tech text-[11px] text-[var(--ink)] bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1"
          >
            <option value="__auto__">Auto (top ranked)</option>
            {allSelectableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.provider}: {m.model}
                {rosterIds.has(m.id) ? "" : " (solo)"}
              </option>
            ))}
          </select>
        </label>

        {/* Skills quick button */}
        <button
          type="button"
          onClick={onOpenSkills}
          className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)] underline decoration-[var(--border-strong)] underline-offset-4"
        >
          Skills ({attachedSkills.length})
        </button>

        {/* Rarely changed knobs popover */}
        <div className="relative" ref={knobsRef}>
          <button
            type="button"
            onClick={() => setShowKnobsPopover((v) => !v)}
            aria-label="Advanced run settings"
            className="p-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>

          {showKnobsPopover && (
            <div className="absolute right-0 sm:left-0 top-full mt-1.5 z-30 w-64 bg-[var(--surface)] border border-[var(--border-strong)] rounded-md p-3.5 space-y-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--ink-secondary)]">Stage 1 max_tokens</span>
                  <span className="font-mono-tech">{stage1MaxTokens}</span>
                </div>
                <input
                  type="range"
                  min={400}
                  max={2400}
                  step={100}
                  value={stage1MaxTokens}
                  onChange={(e) => onChangeStage1MaxTokens(Number(e.target.value))}
                  className="w-full accent-[var(--accent)]"
                />
              </div>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={compactDrafts}
                  onChange={(e) => onChangeCompactDrafts(e.target.checked)}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span>
                  <span className="block font-medium text-[var(--ink)]">
                    Compact drafts
                  </span>
                  <span className="text-[11px] text-[var(--ink-muted)] leading-snug">
                    Explicitly trim drafts to ~450 tok before Stage 2/3 for tight TPM caps.
                  </span>
                </span>
              </label>
            </div>
          )}
        </div>

        {/* Terse monospace pre-run estimate */}
        <span className="sm:ml-auto font-mono-tech text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
          {roster.length}m · {estimate.totalCalls} calls · ~{formatTok(estimate.totalInputTokens)} tok
        </span>
      </div>

      {/* Inline subtle warnings */}
      {(estimate.overflowWarning || estimate.singleProviderWarning) && (
        <div className="px-4 py-2 border-t border-[var(--border)] bg-[var(--surface-subtle)] flex flex-col gap-1 text-[11px] text-[var(--warn)]">
          {estimate.overflowWarning && (
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="w-3 h-3 shrink-0" />
              Per-call input estimate exceeds ~4K tok. Tight-TPM free tiers (e.g. Groq) may skip in Stage 2/3 — consider Fast mode or Compact drafts.
            </span>
          )}
          {estimate.singleProviderWarning && (
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="w-3 h-3 shrink-0" />
              {estimate.singleProviderWarning}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
