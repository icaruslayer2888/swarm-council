import { useState, useRef, useMemo } from "react";
import {
  X,
  Upload,
  Pin,
  Trash2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Search,
} from "lucide-react";
import type { SkillCategory, SkillDefinition } from "../types";
import { buildSkillDefinition } from "../lib/skills";
import { MarkdownBlock } from "./MarkdownBlock";

interface SkillDrawerProps {
  open: boolean;
  onClose: () => void;
  skills: SkillDefinition[];
  pinnedIds: Set<string>;
  matchedIds: Set<string>;
  skillBudgetTokens: number;
  onChangeBudget: (tokens: number) => void;
  onToggleEnabled: (id: string) => void;
  onSetCategoryEnabled: (category: SkillCategory, enabled: boolean) => void;
  onTogglePin: (id: string) => void;
  onEnsureSkillBody: (id: string) => Promise<void>;
  onImportCustomSkill: (skill: SkillDefinition) => void;
  onDeleteCustomSkill: (id: string) => void;
}

const CATEGORIES: Array<{ id: "all" | SkillCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "core", label: "Core" },
  { id: "methodology", label: "Method" },
  { id: "engineering", label: "Eng" },
  { id: "marketing", label: "Marketing" },
  { id: "research", label: "Research" },
  { id: "custom", label: "Custom" },
];

const TEMPLATE_SKILL = `---
name: my-custom-skill
description: Short summary used for local zero-LLM matching against prompts.
tags: [tag1, tag2]
version: 1.0.0
---
# My Custom Skill

## Rules
1. Keep rules concrete and verifiable.
2. Specify the exact output format.

## Output Schema
- **Summary**
- **Steps**

## Worked Example
*Prompt:* Example input
*Output:* Example concise output.`;

export function SkillDrawer({
  open,
  onClose,
  skills,
  pinnedIds,
  matchedIds,
  skillBudgetTokens,
  onChangeBudget,
  onToggleEnabled,
  onSetCategoryEnabled,
  onTogglePin,
  onEnsureSkillBody,
  onImportCustomSkill,
  onDeleteCustomSkill,
}: SkillDrawerProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<"all" | SkillCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [rawDraft, setRawDraft] = useState(TEMPLATE_SKILL);
  const [importError, setImportError] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredSkills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return skills.filter((s) => {
      const cat = s.category ?? (s.source === "bundled" ? "core" : "custom");
      if (categoryFilter !== "all" && cat !== categoryFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q)) ||
        (s.sourceRepo?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [skills, categoryFilter, searchQuery]);

  if (!open) return null;

  const handleToggleExpand = async (skill: SkillDefinition) => {
    if (expandedId === skill.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(skill.id);
    if (skill.bodyLoaded === false) {
      setLoadingId(skill.id);
      try {
        await onEnsureSkillBody(skill.id);
      } finally {
        setLoadingId(null);
      }
    }
  };

  const handleImportText = (text: string) => {
    setImportError(null);
    setImportWarnings([]);
    const built = buildSkillDefinition(text, "custom");
    if (!built.ok) {
      setImportError(built.error);
      return;
    }
    setImportWarnings(built.warnings);
    onImportCustomSkill(built.skill);
    setExpandedId(built.skill.id);
    setCategoryFilter("custom");
    if (built.warnings.length === 0) {
      setShowImport(false);
      setRawDraft(TEMPLATE_SKILL);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawDraft(text);
    setShowImport(true);
    handleImportText(text);
    e.target.value = "";
  };

  const activeCategoryAllEnabled =
    categoryFilter !== "all" &&
    filteredSkills.length > 0 &&
    filteredSkills.every((s) => s.enabled);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/30"
      role="dialog"
      aria-modal="true"
      aria-labelledby="skill-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-xl h-full bg-[var(--surface)] border-l border-[var(--border)] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
          <div>
            <h2 id="skill-drawer-title" className="text-sm font-semibold tracking-tight">
              SKILL.md Library
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
              <span className="font-mono-tech">{skills.length}</span> skills indexed · zero-LLM routing attaches 0–3 per run.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close skill library"
            className="p-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Budget & Import bar */}
        <div className="px-5 py-2.5 border-b border-[var(--border)] bg-[var(--surface-subtle)] flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
            Budget
            <select
              value={skillBudgetTokens}
              onChange={(e) => onChangeBudget(Number(e.target.value))}
              className="font-mono-tech text-xs bg-[var(--surface)] border border-[var(--border-strong)] rounded px-2 py-1 text-[var(--ink)]"
            >
              <option value={800}>800 tok</option>
              <option value={1500}>1,500 tok</option>
              <option value={2000}>2,000 tok</option>
              <option value={3000}>3,000 tok</option>
              <option value={4000}>4,000 tok</option>
            </select>
          </label>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.txt"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border border-[var(--border-strong)] rounded bg-[var(--surface)] hover:bg-[var(--bg)]"
            >
              <Upload className="w-3 h-3" />
              Import .md
            </button>
            <button
              type="button"
              onClick={() => setShowImport((v) => !v)}
              className="px-2.5 py-1 text-xs font-medium rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
            >
              {showImport ? "Hide paste" : "Paste SKILL.md"}
            </button>
          </div>
        </div>

        {/* Search + category tabs */}
        <div className="px-5 pt-3 border-b border-[var(--border)] space-y-2.5">
          <div className="flex items-center gap-2 px-2.5 py-1.5 border border-[var(--border)] rounded bg-[var(--bg)]">
            <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter skills by name, tag, or repo..."
              className="flex-1 min-w-0 bg-transparent text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between gap-2 overflow-x-auto">
            <div className="flex items-center gap-4 text-xs">
              {CATEGORIES.map((cat) => {
                const active = categoryFilter === cat.id;
                const count =
                  cat.id === "all"
                    ? skills.length
                    : skills.filter(
                        (s) =>
                          (s.category ?? (s.source === "bundled" ? "core" : "custom")) ===
                          cat.id,
                      ).length;
                if (cat.id === "custom" && count === 0) return null;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={`pb-2 -mb-px border-b-2 whitespace-nowrap transition-colors duration-150 ${
                      active
                        ? "border-[var(--accent)] text-[var(--ink)] font-medium"
                        : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {cat.label}
                    <span className="ml-1 font-mono-tech text-[10px] text-[var(--ink-muted)]">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {categoryFilter !== "all" && filteredSkills.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onSetCategoryEnabled(categoryFilter, !activeCategoryAllEnabled)
                }
                className="pb-2 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] whitespace-nowrap shrink-0"
              >
                {activeCategoryAllEnabled ? "Disable all" : "Enable all"}
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border)]">
          {showImport && (
            <div className="p-4 bg-[var(--surface-subtle)] space-y-2.5">
              <textarea
                value={rawDraft}
                onChange={(e) => setRawDraft(e.target.value)}
                rows={10}
                spellCheck={false}
                className="w-full p-2.5 font-mono-tech text-xs bg-[var(--surface)] border border-[var(--border-strong)] rounded text-[var(--ink)] resize-y"
              />
              {importError && (
                <p className="text-xs text-[var(--err)]">{importError}</p>
              )}
              {importWarnings.map((w, idx) => (
                <p key={idx} className="text-xs text-[var(--warn)]">
                  {w}
                </p>
              ))}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowImport(false);
                    setImportError(null);
                  }}
                  className="px-2.5 py-1 text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleImportText(rawDraft)}
                  className="px-3 py-1 text-xs font-medium rounded bg-[var(--ink)] text-[var(--surface)] hover:opacity-90"
                >
                  Validate & save
                </button>
              </div>
            </div>
          )}

          {filteredSkills.length === 0 ? (
            <p className="px-5 py-10 text-xs text-[var(--ink-muted)] text-center">
              No skills match this filter.
            </p>
          ) : (
            filteredSkills.map((skill) => {
              const expanded = expandedId === skill.id;
              const loading = loadingId === skill.id;
              const pinned = pinnedIds.has(skill.id);
              const matched = matchedIds.has(skill.id);

              return (
                <div key={skill.id} className="px-5 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={skill.enabled}
                        onChange={() => onToggleEnabled(skill.id)}
                        aria-label={`Enable ${skill.name}`}
                        className="mt-1 accent-[var(--accent)]"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleExpand(skill)}
                            className="inline-flex items-center gap-1 font-mono-tech text-xs font-medium text-[var(--ink)] hover:text-[var(--accent-text)]"
                          >
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            )}
                            {skill.name}
                          </button>
                          <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                            ~{skill.estimatedTokens} tok
                          </span>
                          {skill.excerpted && (
                            <span className="text-[10px] text-[var(--ink-muted)]">
                              excerpt
                            </span>
                          )}
                          {pinned && (
                            <span className="text-[11px] font-medium text-[var(--accent-text)]">
                              pinned
                            </span>
                          )}
                          {!pinned && matched && (
                            <span className="text-[11px] text-[var(--ok)]">
                              matched
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--ink-secondary)] mt-0.5 leading-relaxed line-clamp-2">
                          {skill.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 font-mono-tech text-[10px] text-[var(--ink-muted)]">
                          {skill.sourceRepo ? (
                            <a
                              href={skill.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 hover:text-[var(--accent-text)]"
                            >
                              {skill.sourceRepo} · {skill.license ?? "MIT"}
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ) : (
                            <span>{skill.source === "bundled" ? "core built-in" : "custom local"}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onTogglePin(skill.id)}
                        disabled={!skill.enabled}
                        title={pinned ? "Unpin skill" : "Pin to next run"}
                        className={`p-1.5 rounded transition-colors duration-150 disabled:opacity-35 ${
                          pinned
                            ? "text-[var(--accent-text)] bg-[var(--accent-soft)]"
                            : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                      {skill.source === "custom" && (
                        <button
                          type="button"
                          onClick={() => onDeleteCustomSkill(skill.id)}
                          title="Delete custom skill"
                          className="p-1.5 rounded text-[var(--ink-muted)] hover:text-[var(--err)] hover:bg-[var(--surface-subtle)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-3 ml-6 p-3.5 border border-[var(--border)] rounded bg-[var(--bg)] space-y-2">
                      <div className="font-mono-tech text-[11px] text-[var(--ink-muted)] pb-2 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
                        <span>
                          name: {skill.name}
                          {skill.commitSha ? ` · @${skill.commitSha}` : ""}
                          {skill.version ? ` · v${skill.version}` : ""}
                          {skill.excerpted && skill.fullTokens
                            ? ` · injected ~${skill.estimatedTokens} of ~${skill.fullTokens} tok`
                            : ""}
                        </span>
                        {skill.sourceUrl && (
                          <a
                            href={skill.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                          >
                            Source on GitHub
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      {loading ? (
                        <p className="font-mono-tech text-xs text-[var(--ink-muted)]">
                          Loading skill body from backend...
                        </p>
                      ) : skill.body ? (
                        <MarkdownBlock content={skill.body} className="text-xs" />
                      ) : (
                        <p className="text-xs text-[var(--ink-muted)]">
                          Could not load skill body.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-2.5 border-t border-[var(--border)] bg-[var(--surface-subtle)] text-[11px] text-[var(--ink-muted)]">
          Pre-loaded skills come exclusively from MIT-licensed GitHub repositories, lazy-loaded on demand via <span className="font-mono-tech">/api/skills</span>.
        </div>
      </aside>
    </div>
  );
}
