import { useState } from "react";
import { X, RefreshCw, Trash2, ExternalLink, Check, Plus } from "lucide-react";
import type {
  ModelRef,
  ProviderConfigMap,
  ProviderId,
  StorageMode,
} from "../types";
import {
  PROVIDERS,
  fetchProviderModels,
  isProviderReady,
  makeModelRef,
} from "../lib/providers";

interface KeysModalProps {
  open: boolean;
  onClose: () => void;
  configs: ProviderConfigMap;
  onUpdateConfig: (provider: ProviderId, patch: Partial<ProviderConfigMap[ProviderId]>) => void;
  storageMode: StorageMode;
  onChangeStorageMode: (mode: StorageMode) => void;
  roster: ModelRef[];
  onToggleModel: (ref: ModelRef) => void;
  onWipeAll: () => void;
}

type TestState = { status: "idle" | "loading" | "ok" | "error"; message?: string };

export function KeysModal({
  open,
  onClose,
  configs,
  onUpdateConfig,
  storageMode,
  onChangeStorageMode,
  roster,
  onToggleModel,
  onWipeAll,
}: KeysModalProps) {
  const [tests, setTests] = useState<Partial<Record<ProviderId, TestState>>>({});
  const [customModelInputs, setCustomModelInputs] = useState<Partial<Record<ProviderId, string>>>({});
  const [confirmWipe, setConfirmWipe] = useState(false);

  if (!open) return null;

  const rosterIds = new Set(roster.map((m) => m.id));

  const runTest = async (providerId: ProviderId) => {
    setTests((prev) => ({ ...prev, [providerId]: { status: "loading" } }));
    try {
      const models = await fetchProviderModels(providerId, configs[providerId]);
      onUpdateConfig(providerId, { discoveredModels: models });
      setTests((prev) => ({
        ...prev,
        [providerId]: {
          status: "ok",
          message: `${models.length} models loaded`,
        },
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Connection failed";
      setTests((prev) => ({
        ...prev,
        [providerId]: { status: "error", message: msg },
      }));
    }
  };

  const addCustomModel = (providerId: ProviderId) => {
    const raw = (customModelInputs[providerId] ?? "").trim();
    if (!raw) return;
    const ref = makeModelRef(providerId, raw);
    if (!rosterIds.has(ref.id)) {
      onToggleModel(ref);
    }
    setCustomModelInputs((prev) => ({ ...prev, [providerId]: "" }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="keys-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-[var(--surface)] border border-[var(--border)] rounded-md my-auto overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
          <div>
            <h2 id="keys-modal-title" className="text-sm font-semibold tracking-tight">
              API Keys & Providers
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
              Stored only in your browser. Requests pass through a stateless allowlist proxy only when CORS requires it.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keys dialog"
            className="p-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)] transition-colors duration-150"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto divide-y divide-[var(--border)]">
          {/* Storage mode bar */}
          <div className="px-5 py-3 bg-[var(--surface-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-[var(--ink-secondary)]">
                Key persistence
              </span>
              <div className="inline-flex border border-[var(--border-strong)] rounded overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => onChangeStorageMode("local")}
                  className={`px-2.5 py-1 transition-colors duration-150 ${
                    storageMode === "local"
                      ? "bg-[var(--ink)] text-[var(--surface)]"
                      : "bg-[var(--surface)] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                  }`}
                >
                  localStorage
                </button>
                <button
                  type="button"
                  onClick={() => onChangeStorageMode("session")}
                  className={`px-2.5 py-1 border-l border-[var(--border-strong)] transition-colors duration-150 ${
                    storageMode === "session"
                      ? "bg-[var(--ink)] text-[var(--surface)]"
                      : "bg-[var(--surface)] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                  }`}
                >
                  Session only
                </button>
              </div>
            </div>
            <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
              zero server key storage · no body logs
            </span>
          </div>

          {PROVIDERS.map((meta) => {
            const cfg = configs[meta.id];
            const ready = isProviderReady(meta.id, cfg);
            const test = tests[meta.id] ?? { status: "idle" };
            const availableModels = Array.from(
              new Set([
                ...(cfg.discoveredModels ?? []).slice(0, 12),
                ...meta.suggestedModels,
              ]),
            );
            const directLockedOn = !meta.proxyAllowed;
            const directLockedOff =
              meta.directCors === "no" || meta.directCors === "partial";

            return (
              <section key={meta.id} className="px-5 py-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: ready ? "var(--ok)" : "var(--border-strong)",
                        }}
                      />
                      <h3 className="text-sm font-medium">{meta.label}</h3>
                      <span className="font-mono-tech text-[11px] text-[var(--ink-muted)]">
                        {meta.id === "custom"
                          ? "direct only"
                          : cfg.directMode && meta.directCors === "yes"
                            ? "direct"
                            : "via proxy"}
                      </span>
                      {meta.privacyRisk === "trains" && (
                        <span className="text-[11px] text-[var(--warn)]">
                          may train on free tier
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                      {meta.quotaNote}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {!directLockedOn && !directLockedOff && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={cfg.directMode}
                          onChange={(e) =>
                            onUpdateConfig(meta.id, { directMode: e.target.checked })
                          }
                          className="accent-[var(--accent)]"
                        />
                        Direct browser
                      </label>
                    )}
                    {meta.signupUrl && (
                      <a
                        href={meta.signupUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-[var(--ink-secondary)] hover:text-[var(--accent-text)] transition-colors duration-150"
                      >
                        Get key
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>

                {meta.id === "custom" && (
                  <input
                    type="url"
                    value={cfg.customBaseUrl ?? ""}
                    onChange={(e) =>
                      onUpdateConfig("custom", { customBaseUrl: e.target.value })
                    }
                    placeholder="http://localhost:11434/v1"
                    className="w-full px-2.5 py-1.5 text-xs font-mono-tech bg-[var(--bg)] border border-[var(--border-strong)] rounded text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                )}

                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={cfg.apiKey}
                    onChange={(e) =>
                      onUpdateConfig(meta.id, { apiKey: e.target.value })
                    }
                    placeholder={meta.keyPlaceholder}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono-tech bg-[var(--bg)] border border-[var(--border-strong)] rounded text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                  <button
                    type="button"
                    disabled={!ready || test.status === "loading"}
                    onClick={() => runTest(meta.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[var(--border-strong)] rounded bg-[var(--surface)] hover:bg-[var(--surface-subtle)] disabled:opacity-45 disabled:cursor-not-allowed transition-colors duration-150 shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {test.status === "loading" ? "Testing..." : "Test & load"}
                  </button>
                </div>

                {test.status !== "idle" && test.message && (
                  <p
                    className="font-mono-tech text-[11px]"
                    style={{
                      color:
                        test.status === "ok"
                          ? "var(--ok)"
                          : test.status === "error"
                            ? "var(--err)"
                            : "var(--ink-muted)",
                    }}
                  >
                    {test.message}
                  </p>
                )}

                {ready && (
                  <div className="pt-1 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {availableModels.map((modelId) => {
                        const ref = makeModelRef(meta.id, modelId);
                        const selected = rosterIds.has(ref.id);
                        return (
                          <button
                            key={modelId}
                            type="button"
                            onClick={() => onToggleModel(ref)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono-tech border rounded transition-colors duration-150 max-w-full ${
                              selected
                                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                : "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {selected && <Check className="w-3 h-3 shrink-0" />}
                            <span className="truncate">{modelId}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={customModelInputs[meta.id] ?? ""}
                        onChange={(e) =>
                          setCustomModelInputs((prev) => ({
                            ...prev,
                            [meta.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addCustomModel(meta.id);
                          }
                        }}
                        placeholder="Add model ID manually (e.g. provider/model:free)"
                        className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono-tech bg-[var(--bg)] border border-[var(--border)] rounded text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                      />
                      <button
                        type="button"
                        onClick={() => addCustomModel(meta.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-[var(--border)] rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                      >
                        <Plus className="w-3 h-3" />
                        Add
                      </button>
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-[var(--ink-muted)]">{meta.privacyNote}</p>
              </section>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--surface-subtle)] flex flex-wrap items-center justify-between gap-3">
          {!confirmWipe ? (
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              className="inline-flex items-center gap-1.5 text-xs text-[var(--err)] hover:underline"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Wipe all keys & history
            </button>
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[var(--err)]">Delete everything locally?</span>
              <button
                type="button"
                onClick={() => {
                  onWipeAll();
                  setConfirmWipe(false);
                }}
                className="px-2 py-0.5 rounded bg-[var(--err)] text-white font-medium"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmWipe(false)}
                className="px-2 py-0.5 text-[var(--ink-secondary)] hover:text-[var(--ink)]"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white transition-colors duration-150"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
