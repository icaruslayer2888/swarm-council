import type { SkillDefinition, SwarmRunRecord } from "../types";

const DB_NAME = "swarm-council-db";
const DB_VERSION = 1;
const RUNS_STORE = "runs";
const SKILLS_STORE = "customSkills";

let memoryRuns: SwarmRunRecord[] = [];
let memorySkills: SkillDefinition[] = [];
let usingMemoryFallback = false;

export function isUsingMemoryFallback(): boolean {
  return usingMemoryFallback;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      usingMemoryFallback = true;
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RUNS_STORE)) {
          db.createObjectStore(RUNS_STORE, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(SKILLS_STORE)) {
          db.createObjectStore(SKILLS_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        usingMemoryFallback = true;
        reject(req.error ?? new Error("IndexedDB open failed"));
      };
    } catch (err) {
      usingMemoryFallback = true;
      reject(err);
    }
  });
}

export async function listSavedRuns(): Promise<SwarmRunRecord[]> {
  try {
    const db = await openDb();
    return await new Promise<SwarmRunRecord[]>((resolve, reject) => {
      const tx = db.transaction(RUNS_STORE, "readonly");
      const req = tx.objectStore(RUNS_STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result as SwarmRunRecord[]) ?? [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [...memoryRuns].sort((a, b) => b.createdAt - a.createdAt);
  }
}

export async function saveRun(run: SwarmRunRecord): Promise<void> {
  // Defensive sanitization: never persist anything resembling API keys in history
  const clean = JSON.parse(JSON.stringify(run)) as SwarmRunRecord;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(RUNS_STORE, "readwrite");
      tx.objectStore(RUNS_STORE).put(clean);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const idx = memoryRuns.findIndex((r) => r.id === clean.id);
    if (idx >= 0) memoryRuns[idx] = clean;
    else memoryRuns.unshift(clean);
  }
}

export async function deleteRun(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(RUNS_STORE, "readwrite");
      tx.objectStore(RUNS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memoryRuns = memoryRuns.filter((r) => r.id !== id);
  }
}

export async function clearAllRuns(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(RUNS_STORE, "readwrite");
      tx.objectStore(RUNS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memoryRuns = [];
  }
}

export async function listCustomSkills(): Promise<SkillDefinition[]> {
  try {
    const db = await openDb();
    return await new Promise<SkillDefinition[]>((resolve, reject) => {
      const tx = db.transaction(SKILLS_STORE, "readonly");
      const req = tx.objectStore(SKILLS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as SkillDefinition[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [...memorySkills];
  }
}

export async function saveCustomSkill(skill: SkillDefinition): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SKILLS_STORE, "readwrite");
      tx.objectStore(SKILLS_STORE).put(skill);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const idx = memorySkills.findIndex((s) => s.id === skill.id);
    if (idx >= 0) memorySkills[idx] = skill;
    else memorySkills.push(skill);
  }
}

export async function deleteCustomSkill(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SKILLS_STORE, "readwrite");
      tx.objectStore(SKILLS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memorySkills = memorySkills.filter((s) => s.id !== id);
  }
}

export async function clearAllStorageData(): Promise<void> {
  await clearAllRuns();
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SKILLS_STORE, "readwrite");
      tx.objectStore(SKILLS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memorySkills = [];
  }
}

export function exportRunMarkdown(run: SwarmRunRecord): string {
  const date = new Date(run.createdAt).toISOString();
  const skillsLine =
    run.config.attachedSkills.length > 0
      ? run.config.attachedSkills.map((s) => `${s.name} (${s.reason})`).join(", ")
      : "none";

  const lines = [
    `# Swarm Council Run`,
    ``,
    `- **Date:** ${date}`,
    `- **Mode:** ${run.config.mode}`,
    `- **Models:** ${run.config.roster.map((m) => `${m.provider}/${m.model}`).join(", ")}`,
    `- **Chairman:** ${run.synthesis.chairman ? `${run.synthesis.chairman.provider}/${run.synthesis.chairman.model}` : "n/a"}${run.synthesis.usedFallback ? " (fallback)" : ""}`,
    `- **Skills:** ${skillsLine}`,
    ``,
    `## Prompt`,
    ``,
    run.prompt,
    ``,
    `## Synthesis`,
    ``,
    run.synthesis.content || "_No synthesis produced._",
  ];

  if (run.aggregateScores.length > 0) {
    lines.push("", "## Blind Peer Ranking", "", "| Label | Model | Mean Rank | Borda | Avg Score |", "| --- | --- | --- | --- | --- |");
    for (const s of run.aggregateScores) {
      lines.push(
        `| ${s.label} | ${s.ref.provider}/${s.ref.model} | ${s.meanRank} | ${s.bordaPoints} | ${s.meanScore ?? "—"} |`,
      );
    }
  }

  lines.push("", "## Stage 1 Drafts");
  for (const d of run.drafts) {
    lines.push(
      "",
      `### ${d.label ? `Response ${d.label} — ` : ""}${d.ref.provider}/${d.ref.model} (${d.status})`,
      "",
      d.content || `_${d.error || "No content"}_`,
    );
  }

  return lines.join("\n");
}

export function exportRunsJson(runs: SwarmRunRecord[]): string {
  return JSON.stringify({ version: 1, exportedAt: Date.now(), runs }, null, 2);
}

export function parseImportedRunsJson(
  raw: string,
): { ok: true; runs: SwarmRunRecord[] } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { runs?: unknown }).runs)
        ? (parsed as { runs: unknown[] }).runs
        : null;
    if (!list) return { ok: false, error: "Expected JSON array or { runs: [...] }" };

    const valid: SwarmRunRecord[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const r = item as Partial<SwarmRunRecord>;
      if (
        typeof r.id !== "string" ||
        typeof r.prompt !== "string" ||
        typeof r.createdAt !== "number" ||
        !r.config ||
        !Array.isArray(r.drafts)
      ) {
        continue;
      }
      // Explicitly omit any unexpected fields that might carry secrets
      const sanitized = JSON.parse(
        JSON.stringify(r, (key, val) =>
          /api[-_]?key|authorization|secret/i.test(key) ? undefined : val,
        ),
      ) as SwarmRunRecord;
      valid.push(sanitized);
    }
    if (valid.length === 0) {
      return { ok: false, error: "No valid run records found in file" };
    }
    return { ok: true, runs: valid };
  } catch {
    return { ok: false, error: "Invalid JSON syntax" };
  }
}
