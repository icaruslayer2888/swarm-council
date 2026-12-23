import { useState, useEffect, useMemo, useRef } from "react";
import { KeyRound, BookOpen, History, Moon, Sun, ArrowRight } from "lucide-react";
import type {
  ModelRef,
  ProviderConfigMap,
  ProviderId,
  SkillCategory,
  SkillDefinition,
  StorageMode,
  SwarmMode,
  SwarmRunRecord,
} from "./types";
import {
  PROVIDERS, buildStarterRoster,
  isProviderReady,
  loadProviderConfigs,
  loadStorageMode,
  loadTheme,
  makeModelRef,
  saveProviderConfigs,
  saveTheme,
  wipeStoredKeys,
} from "./lib/providers";
import {
  fetchBackendSkillBody,
  fetchBackendSkillsIndex,
  loadBundledSkills,
  matchSkills,
} from "./lib/skills";
import {
  estimateSwarmRun,
  runIndependentChairmanRefine,
  runSwarm,
} from "./lib/swarm";
import {
  clearAllRuns,
  clearAllStorageData,
  deleteCustomSkill,
  deleteRun,
  isUsingMemoryFallback,
  listCustomSkills,
  listSavedRuns,
  saveCustomSkill,
  saveRun,
} from "./lib/storage";
import { Composer } from "./components/Composer";
import { RunView } from "./components/RunView";
import { KeysModal } from "./components/KeysModal";
import { SkillDrawer } from "./components/SkillDrawer";
import { HistorySidebar } from "./components/HistorySidebar";

const ROSTER_STORAGE_KEY = "swarm-council.roster.v1";

const STARTER_PROMPTS = [
  "Compare SQLite, DuckDB, and Postgres for a local-first analytics app using weighted criteria.",
  "Review the hidden assumptions and top failure modes of hosting a free public LLM proxy.",
  "Explain how TLS 1.3 reduces handshake latency compared to TLS 1.2 without fluff.",
];

function loadSavedRoster(): ModelRef[] {
  try {
    const raw = window.localStorage.getItem(ROSTER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is ModelRef =>
        Boolean(x) &&
        typeof x === "object" &&
        typeof (x as ModelRef).id === "string" &&
        typeof (x as ModelRef).provider === "string" &&
        typeof (x as ModelRef).model === "string",
    );
  } catch {
    return [];
  }
}

export function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => loadTheme());
  const [storageMode, setStorageMode] = useState<StorageMode>(() => loadStorageMode());
  const [providerConfigs, setProviderConfigs] = useState<ProviderConfigMap>(() =>
    loadProviderConfigs(loadStorageMode()),
  );
  const [roster, setRoster] = useState<ModelRef[]>(() => loadSavedRoster()); const starterSeededRef = useRef(false); useEffect(() => { if (starterSeededRef.current) return; if (roster.length) { starterSeededRef.current = true; return; } const starter = buildStarterRoster(providerConfigs); if (starter.length) { starterSeededRef.current = true; setRoster(starter); } }, [providerConfigs, roster.length]); // one-key onboarding
  const [chairmanMode, setChairmanMode] = useState<"auto" | "pinned">("auto");
  const [pinnedChairman, setPinnedChairman] = useState<ModelRef | null>(null);

  const [prompt, setPrompt] = useState("");
  const [continuedFromRunId, setContinuedFromRunId] = useState<string | undefined>();
  const [mode, setMode] = useState<SwarmMode>("council");
  const [stage1MaxTokens, setStage1MaxTokens] = useState(1200);
  const [compactDrafts, setCompactDrafts] = useState(false);

  const [skills, setSkills] = useState<SkillDefinition[]>(() => loadBundledSkills());
  const [pinnedSkillIds, setPinnedSkillIds] = useState<Set<string>>(() => new Set());
  const [excludedSkillIds, setExcludedSkillIds] = useState<Set<string>>(() => new Set());
  const [skillBudgetTokens, setSkillBudgetTokens] = useState(2000);

  const [runs, setRuns] = useState<SwarmRunRecord[]>([]);
  const [activeRun, setActiveRun] = useState<SwarmRunRecord | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const [keysOpen, setKeysOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Sync theme attribute on root element
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    saveTheme(theme);
  }, [theme]);

  // Persist roster
  useEffect(() => {
    try {
      window.localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(roster));
    } catch {
      // ignore
    }
  }, [roster]);

  // Load IndexedDB history, custom skills, and backend MIT skill index on mount
  useEffect(() => {
    void (async () => {
      const [savedRuns, customSkills, backendSkills] = await Promise.all([
        listSavedRuns(),
        listCustomSkills(),
        fetchBackendSkillsIndex(),
      ]);
      setRuns(savedRuns);
      setSkills((prev) => {
        const bundled = prev.filter((s) => s.source === "bundled");
        return [...bundled, ...backendSkills, ...customSkills];
      });
    })();
  }, []);

  const ensureSkillBodies = async (
    ids: string[],
  ): Promise<Map<string, SkillDefinition>> => {
    const byId = new Map(skills.map((s) => [s.id, s]));
    const missing = ids.filter((id) => {
      const skill = byId.get(id);
      return skill && skill.source === "github" && skill.bodyLoaded === false;
    });
    if (missing.length === 0) return byId;

    const fetched = await Promise.all(
      missing.map(async (id) => ({ id, data: await fetchBackendSkillBody(id) })),
    );
    const patches = new Map<string, SkillDefinition>();
    for (const { id, data } of fetched) {
      const existing = byId.get(id);
      if (existing && data) {
        const updated: SkillDefinition = {
          ...existing,
          body: data.body,
          rawMarkdown: data.rawMarkdown,
          estimatedTokens: data.estimatedTokens,
          bodyLoaded: true,
        };
        patches.set(id, updated);
        byId.set(id, updated);
      }
    }
    if (patches.size > 0) {
      setSkills((prev) => prev.map((s) => patches.get(s.id) ?? s));
    }
    return byId;
  };

  // Auto-seed sensible first free model whenever a provider gets its first key
  const handleUpdateProviderConfig = (
    provider: ProviderId,
    patch: Partial<ProviderConfigMap[ProviderId]>,
  ) => {
    setProviderConfigs((prev) => {
      const wasReady = isProviderReady(provider, prev[provider]);
      const next: ProviderConfigMap = {
        ...prev,
        [provider]: { ...prev[provider], ...patch },
      };
      saveProviderConfigs(next, storageMode);
      const nowReady = isProviderReady(provider, next[provider]);

      if (!wasReady && nowReady) {
        const meta = PROVIDERS.find((p) => p.id === provider);
        const firstModel =
          next[provider].discoveredModels?.[0] ?? meta?.suggestedModels[0];
        if (firstModel) {
          const ref = makeModelRef(provider, firstModel);
          setRoster((curr) =>
            curr.some((m) => m.id === ref.id) ? curr : [...curr, ref],
          );
        }
      }
      return next;
    });
  };

  const handleChangeStorageMode = (nextMode: StorageMode) => {
    setStorageMode(nextMode);
    saveProviderConfigs(providerConfigs, nextMode);
  };

  const handleToggleModel = (ref: ModelRef) => {
    setRoster((prev) =>
      prev.some((m) => m.id === ref.id)
        ? prev.filter((m) => m.id !== ref.id)
        : [...prev, ref],
    );
  };

  const readyProviderCount = useMemo(
    () => PROVIDERS.filter((p) => isProviderReady(p.id, providerConfigs[p.id])).length,
    [providerConfigs],
  );

  // Zero-LLM Tier 1 local skill matching
  const attachedSkills = useMemo(
    () =>
      matchSkills(prompt, skills, {
        pinnedIds: pinnedSkillIds,
        excludedIds: excludedSkillIds,
        budgetTokens: skillBudgetTokens,
      }),
    [prompt, skills, pinnedSkillIds, excludedSkillIds, skillBudgetTokens],
  );

  const matchedIds = useMemo(
    () =>
      new Set(
        attachedSkills.filter((m) => m.reason === "matched").map((m) => m.skill.id),
      ),
    [attachedSkills],
  );

  const estimate = useMemo(
    () =>
      estimateSwarmRun({
        prompt,
        mode,
        roster,
        chairmanMode,
        pinnedChairman,
        stage1MaxTokens,
        compactDrafts,
        attachedSkills,
      }),
    [
      prompt,
      mode,
      roster,
      chairmanMode,
      pinnedChairman,
      stage1MaxTokens,
      compactDrafts,
      attachedSkills,
    ],
  );

  const handleRun = async () => {
    if (!prompt.trim() || roster.length === 0 || isRunning) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);

    try {
      // Tier 2 lazy fetch: load full SKILL.md bodies only for the 0–3 matched/pinned skills
      const hydratedMap = await ensureSkillBodies(
        attachedSkills.map((m) => m.skill.id),
      );
      const hydratedAttached = attachedSkills.map((m) => ({
        ...m,
        skill: hydratedMap.get(m.skill.id) ?? m.skill,
      }));

      const result = await runSwarm({
        prompt: prompt.trim(),
        continuedFromRunId,
        mode,
        roster,
        providerConfigs,
        chairmanMode,
        pinnedChairman,
        stage1MaxTokens,
        compactDrafts,
        skillBudgetTokens,
        attachedSkills: hydratedAttached,
        signal: controller.signal,
        onUpdate: (snapshot) => setActiveRun(snapshot),
      });
      setActiveRun(result);
      setContinuedFromRunId(undefined);
      await saveRun(result);
      setRuns(await listSavedRuns());
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleRefineWithPinnedChairman = async (run: SwarmRunRecord) => {
    if (isRunning) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    try {
      const hydratedMap = await ensureSkillBodies(
        attachedSkills.map((m) => m.skill.id),
      );
      const hydratedAttached = attachedSkills.map((m) => ({
        ...m,
        skill: hydratedMap.get(m.skill.id) ?? m.skill,
      }));
      const refined = await runIndependentChairmanRefine({
        run,
        providerConfigs,
        skills: hydratedAttached,
        signal: controller.signal,
        onUpdate: (snapshot) => setActiveRun(snapshot),
      });
      setActiveRun(refined);
      await saveRun(refined);
      setRuns(await listSavedRuns());
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleContinueFromSynthesis = (text: string, runId: string) => {
    const trimmed = text.length > 2400 ? `${text.slice(0, 2400)}...` : text;
    setPrompt(`Follow-up based on previous synthesis:\n\n> ${trimmed.replace(/\n/g, "\n> ")}\n\n`);
    setContinuedFromRunId(runId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleToggleSkillEnabled = (id: string) => {
    setSkills((prev) =>
      prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)),
    );
  };

  const handleSetCategoryEnabled = (category: SkillCategory, enabled: boolean) => {
    setSkills((prev) =>
      prev.map((s) => {
        const cat = s.category ?? (s.source === "bundled" ? "core" : "custom");
        return cat === category ? { ...s, enabled } : s;
      }),
    );
  };

  const handleToggleSkillPin = (id: string) => {
    setExcludedSkillIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setPinnedSkillIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRemoveAttachedSkill = (id: string) => {
    setPinnedSkillIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setExcludedSkillIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const handleImportCustomSkill = async (skill: SkillDefinition) => {
    setSkills((prev) => {
      const withoutDup = prev.filter((s) => s.id !== skill.id);
      return [...withoutDup, skill];
    });
    await saveCustomSkill(skill);
  };

  const handleDeleteCustomSkill = async (id: string) => {
    setSkills((prev) => prev.filter((s) => s.id !== id));
    setPinnedSkillIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    await deleteCustomSkill(id);
  };

  const handleDeleteRun = async (id: string) => {
    await deleteRun(id);
    setRuns(await listSavedRuns());
    if (activeRun?.id === id) setActiveRun(null);
  };

  const handleImportRuns = async (imported: SwarmRunRecord[]) => {
    for (const r of imported) {
      await saveRun(r);
    }
    setRuns(await listSavedRuns());
  };

  const handleClearRuns = async () => {
    await clearAllRuns();
    setRuns([]);
  };

  const handleWipeAll = async () => {
    wipeStoredKeys();
    await clearAllStorageData();
    window.localStorage.removeItem(ROSTER_STORAGE_KEY);
    setProviderConfigs(loadProviderConfigs(storageMode));
    setRoster([]);
    setChairmanMode("auto");
    setPinnedChairman(null);
    setRuns([]);
    setActiveRun(null);
    setSkills(loadBundledSkills());
    setPinnedSkillIds(new Set());
    setExcludedSkillIds(new Set());
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--ink)]">
      {/* Quiet hairline header */}
      <header className="sticky top-0 z-20 bg-[var(--bg)] border-b border-[var(--border)]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-13 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-block w-2.5 h-2.5 bg-[var(--accent)] shrink-0" />
            <h1 className="text-sm font-semibold tracking-tight truncate">
              Swarm Council
            </h1>
            <span className="hidden sm:inline font-mono-tech text-[11px] text-[var(--ink-muted)]">
              byok · free-tier panel
            </span>
          </div>

          <nav className="flex items-center gap-1 sm:gap-2 text-xs">
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)] transition-colors duration-150"
            >
              <History className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">History</span>
              {runs.length > 0 && (
                <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                  {runs.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSkillsOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)] transition-colors duration-150"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Skills</span>
              <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                {skills.filter((s) => s.enabled).length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setKeysOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)] transition-colors duration-150"
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor:
                    readyProviderCount > 0 ? "var(--ok)" : "var(--warn)",
                }}
              />
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keys</span>
              {readyProviderCount > 0 && (
                <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                  {readyProviderCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
              aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
              className="p-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)] transition-colors duration-150"
            >
              {theme === "light" ? (
                <Moon className="w-3.5 h-3.5" />
              ) : (
                <Sun className="w-3.5 h-3.5" />
              )}
            </button>
          </nav>
        </div>
      </header>

      {/* Main tool-first workbench */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <Composer
          prompt={prompt}
          onChangePrompt={(val) => {
            setPrompt(val);
            if (!val.trim()) setExcludedSkillIds(new Set());
          }}
          mode={mode}
          onChangeMode={setMode}
          roster={roster}
          onToggleModel={handleToggleModel}
          providerConfigs={providerConfigs}
          chairmanMode={chairmanMode}
          pinnedChairman={pinnedChairman}
          onChangeChairman={(nextMode, ref) => {
            setChairmanMode(nextMode);
            setPinnedChairman(ref);
          }}
          stage1MaxTokens={stage1MaxTokens}
          onChangeStage1MaxTokens={setStage1MaxTokens}
          compactDrafts={compactDrafts}
          onChangeCompactDrafts={setCompactDrafts}
          attachedSkills={attachedSkills}
          onRemoveSkill={handleRemoveAttachedSkill}
          onOpenSkills={() => setSkillsOpen(true)}
          onOpenKeys={() => setKeysOpen(true)}
          estimate={estimate}
          isRunning={isRunning}
          onRun={() => void handleRun()}
          onStop={handleStop}
        />

        {activeRun ? (
          <RunView
            run={activeRun}
            isRunning={isRunning}
            onContinueFromSynthesis={handleContinueFromSynthesis}
            onRefineWithPinnedChairman={(r) => void handleRefineWithPinnedChairman(r)}
          />
        ) : (
          <section className="pt-2 space-y-6">
            {readyProviderCount === 0 && (
              <div className="px-5 py-4 bg-[var(--surface)] border border-[var(--border)] rounded-md flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 max-w-xl">
                  <h2 className="text-sm font-medium">
                    Connect free-tier API keys to run a panel
                  </h2>
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                    Add keys for OpenRouter (<span className="font-mono-tech">:free</span>), Google Gemini, Groq, Cerebras, Mistral, or a local OpenAI-compatible server. Keys remain in your browser.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setKeysOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded bg-[var(--ink)] text-[var(--surface)] hover:opacity-90 shrink-0"
                >
                  Configure keys
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
              <div className="space-y-2.5">
                <h3 className="text-xs font-medium text-[var(--ink-secondary)] uppercase tracking-wider">
                  Pipeline
                </h3>
                <ol className="space-y-2 text-xs text-[var(--ink-secondary)] leading-relaxed border-t border-[var(--border)] pt-3">
                  <li className="flex gap-3">
                    <span className="font-mono-tech text-[var(--ink-muted)] shrink-0">01</span>
                    <span>
                      <strong className="font-medium text-[var(--ink)]">Parallel drafts</strong> — dispatches prompt plus up to 3 matched <span className="font-mono-tech">SKILL.md</span> files to your roster; skips rate-limited models cleanly.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="font-mono-tech text-[var(--ink-muted)] shrink-0">02</span>
                    <span>
                      <strong className="font-medium text-[var(--ink)]">Blind peer review</strong> — shuffles and anonymizes drafts so models critique and rank without vendor bias. Skipped in Fast mode.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="font-mono-tech text-[var(--ink-muted)] shrink-0">03</span>
                    <span>
                      <strong className="font-medium text-[var(--ink)]">Chairman synthesis</strong> — reconciles disagreements using drafts and peer critiques. Supports pinning an out-of-roster model.
                    </span>
                  </li>
                </ol>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-medium text-[var(--ink-secondary)] uppercase tracking-wider">
                  Example prompts
                </h3>
                <div className="border-t border-[var(--border)] divide-y divide-[var(--border)]">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setPrompt(item)}
                      className="w-full py-2.5 text-left text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)] transition-colors duration-150 flex items-center justify-between gap-3"
                    >
                      <span className="leading-snug">{item}</span>
                      <span className="font-mono-tech text-[11px] text-[var(--ink-muted)] shrink-0">
                        load
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-[var(--border)] py-3.5 mt-auto">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
          <span>
            Keys stay in browser storage · Proxy enforces exact provider allowlist and logs metadata only
          </span>
          <span className="font-mono-tech">
            swarm-council · serverless edge proxy
          </span>
        </div>
      </footer>

      <KeysModal
        open={keysOpen}
        onClose={() => setKeysOpen(false)}
        configs={providerConfigs}
        onUpdateConfig={handleUpdateProviderConfig}
        storageMode={storageMode}
        onChangeStorageMode={handleChangeStorageMode}
        roster={roster}
        onToggleModel={handleToggleModel}
        onWipeAll={() => void handleWipeAll()}
      />

      <SkillDrawer
        open={skillsOpen}
        onClose={() => setSkillsOpen(false)}
        skills={skills}
        pinnedIds={pinnedSkillIds}
        matchedIds={matchedIds}
        skillBudgetTokens={skillBudgetTokens}
        onChangeBudget={setSkillBudgetTokens}
        onToggleEnabled={handleToggleSkillEnabled}
        onSetCategoryEnabled={handleSetCategoryEnabled}
        onTogglePin={handleToggleSkillPin}
        onEnsureSkillBody={async (id) => {
          await ensureSkillBodies([id]);
        }}
        onImportCustomSkill={(s) => void handleImportCustomSkill(s)}
        onDeleteCustomSkill={(id) => void handleDeleteCustomSkill(id)}
      />

      <HistorySidebar
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        runs={runs}
        activeRunId={activeRun?.id ?? null}
        memoryFallback={isUsingMemoryFallback()}
        onSelectRun={setActiveRun}
        onDeleteRun={(id) => void handleDeleteRun(id)}
        onImportRuns={(imported) => void handleImportRuns(imported)}
        onClearRuns={() => void handleClearRuns()}
      />
    </div>
  );
}
export default App;
