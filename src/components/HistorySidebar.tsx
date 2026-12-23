import { useRef, useState } from "react";
import { X, Download, Upload, Trash2 } from "lucide-react";
import type { SwarmRunRecord } from "../types";
import { exportRunsJson, parseImportedRunsJson } from "../lib/storage";

interface HistorySidebarProps {
  open: boolean;
  onClose: () => void;
  runs: SwarmRunRecord[];
  activeRunId: string | null;
  memoryFallback: boolean;
  onSelectRun: (run: SwarmRunRecord) => void;
  onDeleteRun: (id: string) => void;
  onImportRuns: (runs: SwarmRunRecord[]) => void;
  onClearRuns: () => void;
}

function formatRelative(ts: number): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function HistorySidebar({
  open,
  onClose,
  runs,
  activeRunId,
  memoryFallback,
  onSelectRun,
  onDeleteRun,
  onImportRuns,
  onClearRuns,
}: HistorySidebarProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);

  if (!open) return null;

  const handleExport = () => {
    const blob = new Blob([exportRunsJson(runs)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `swarm-council-history-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const parsed = parseImportedRunsJson(await file.text());
    if (!parsed.ok) {
      setImportError(parsed.error);
    } else {
      onImportRuns(parsed.runs);
    }
    e.target.value = "";
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-start bg-black/30"
      role="dialog"
      aria-modal="true"
      aria-labelledby="history-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-sm h-full bg-[var(--surface)] border-r border-[var(--border)] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-[var(--border)]">
          <div>
            <h2 id="history-title" className="text-sm font-semibold tracking-tight">
              Run History
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              {runs.length} saved locally {memoryFallback ? "(in-memory only)" : "(IndexedDB)"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history"
            className="p-1.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--surface-subtle)] flex items-center gap-2">
          <button
            type="button"
            disabled={runs.length === 0}
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border border-[var(--border-strong)] rounded bg-[var(--surface)] hover:bg-[var(--bg)] disabled:opacity-40"
          >
            <Download className="w-3 h-3" />
            Export
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleImport}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border border-[var(--border-strong)] rounded bg-[var(--surface)] hover:bg-[var(--bg)]"
          >
            <Upload className="w-3 h-3" />
            Import
          </button>
          {runs.length > 0 && (
            <button
              type="button"
              onClick={onClearRuns}
              className="ml-auto text-xs text-[var(--err)] hover:underline"
            >
              Clear
            </button>
          )}
        </div>

        {importError && (
          <div className="px-4 py-2 text-xs text-[var(--err)] border-b border-[var(--border)]">
            {importError}
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border)]">
          {runs.length === 0 ? (
            <p className="px-4 py-8 text-xs text-[var(--ink-muted)] text-center">
              No runs yet. Completed runs are saved locally in your browser without API keys.
            </p>
          ) : (
            runs.map((run) => {
              const active = run.id === activeRunId;
              return (
                <div
                  key={run.id}
                  className={`group flex items-start gap-2 px-4 py-3 transition-colors duration-150 ${
                    active ? "bg-[var(--accent-soft)]/50" : "hover:bg-[var(--surface-subtle)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectRun(run);
                      onClose();
                    }}
                    className="flex-1 min-w-0 text-left"
                  >
                    <p className="text-xs font-medium text-[var(--ink)] line-clamp-2 leading-snug">
                      {run.prompt}
                    </p>
                    <p className="font-mono-tech text-[11px] text-[var(--ink-muted)] mt-1">
                      {run.config.mode} · {run.config.roster.length} models · {formatRelative(run.createdAt)}
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label="Delete run"
                    onClick={() => onDeleteRun(run.id)}
                    className="p-1 rounded text-[var(--ink-muted)] opacity-70 hover:opacity-100 hover:text-[var(--err)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
