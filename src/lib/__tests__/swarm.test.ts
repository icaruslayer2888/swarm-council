import { describe, it, expect, vi, afterEach } from "vitest";
import {
  aggregateRankings,
  estimateSwarmRun,
  parseReviewOutput,
  runSwarm,
} from "../swarm";
import { defaultProviderConfigs, makeModelRef } from "../providers";
import type { DraftResult, ReviewResult } from "../../types";

describe("swarm engine", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("parses valid fenced JSON rankings and degrades gracefully on prose", () => {
    const ok = parseReviewOutput(
      'Here is my review:\n```json\n{"rankings":[{"label":"Response B","rank":1,"score":9,"note":"clear"},{"label":"A","rank":2,"score":6,"note":"thin"}],"summary":"B wins"}\n```',
      ["A", "B"],
    );
    expect(ok.parsed).toBe(true);
    expect(ok.rankings[0].label).toBe("B");
    expect(ok.summary).toBe("B wins");

    const bad = parseReviewOutput("I liked B slightly better than A overall.", [
      "A",
      "B",
    ]);
    expect(bad.parsed).toBe(false);
    expect(bad.rankings).toEqual([]);
    expect(bad.summary).toContain("liked B");
  });

  it("aggregates Borda points and handles independent Chairman single-provider check", () => {
    const refA = makeModelRef("openrouter", "model-a");
    const refB = makeModelRef("groq", "model-b");
    const drafts: DraftResult[] = [
      { ref: refA, label: "A", status: "done", content: "draft a", thinking: "" },
      { ref: refB, label: "B", status: "done", content: "draft b", thinking: "" },
    ];
    const reviews: ReviewResult[] = [
      {
        reviewer: refA,
        status: "done",
        rawText: "",
        thinking: "",
        parsed: true,
        rankings: [
          { label: "B", rank: 1, score: 9 },
          { label: "A", rank: 2, score: 6 },
        ],
        summary: "ok",
        labelOrder: ["A", "B"],
      },
      {
        reviewer: refB,
        status: "done",
        rawText: "",
        thinking: "",
        parsed: true,
        rankings: [
          { label: "B", rank: 1, score: 8 },
          { label: "A", rank: 2, score: 7 },
        ],
        summary: "ok",
        labelOrder: ["B", "A"],
      },
    ];
    const agg = aggregateRankings(drafts, reviews);
    expect(agg[0].label).toBe("B");
    expect(agg[0].bordaPoints).toBe(2);
    expect(agg[0].meanScore).toBe(8.5);

    const est = estimateSwarmRun({
      prompt: "Compare caching options",
      mode: "council",
      roster: [makeModelRef("openrouter", "m1"), makeModelRef("openrouter", "m2")],
      chairmanMode: "pinned",
      pinnedChairman: makeModelRef("openrouter", "m3"),
      stage1MaxTokens: 1200,
      compactDrafts: false,
      attachedSkills: [],
    });
    expect(est.totalCalls).toBe(5);
    expect(est.singleProviderWarning).toContain("OpenRouter");
  });

  it("handles 1 surviving draft with independent pinned Chairman without auto-burning Chairman call", async () => {
    const configs = defaultProviderConfigs();
    configs.openrouter.apiKey = "test-or";
    configs.groq.apiKey = "test-groq";
    configs.gemini.apiKey = "test-gem";

    const calledUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      calledUrls.push(String(input));
      const body = JSON.parse(String(init?.body)) as { model: string };
      if (body.model === "m1") {
        return new Response("rate limited", { status: 429 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "Solo draft OK" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const run = await runSwarm({
      prompt: "Hello",
      mode: "council",
      roster: [makeModelRef("openrouter", "m1"), makeModelRef("groq", "m2")],
      providerConfigs: configs,
      chairmanMode: "pinned",
      pinnedChairman: makeModelRef("gemini", "gemini-2.5-flash"),
      stage1MaxTokens: 800,
      compactDrafts: false,
      skillBudgetTokens: 2000,
      attachedSkills: [],
      signal: new AbortController().signal,
      onUpdate: () => {},
    });

    expect(run.phase).toBe("done");
    expect(run.awaitingIndependentChairmanRefine).toBe(true);
    expect(run.synthesis.content).toBe("Solo draft OK");
    // Must NOT have called Gemini proxy automatically
    expect(calledUrls.some((u) => u.includes("/gemini/"))).toBe(false);
  });

  it("runs full 3-stage Council with non-streaming JSON fallback and Chairman fallback", async () => {
    const configs = defaultProviderConfigs();
    configs.openrouter.apiKey = "test-or";
    configs.cerebras.apiKey = "test-cb";

    let geminiAttempts = 0;
    configs.gemini.apiKey = "test-gem";

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      if (url.includes("/gemini/")) {
        geminiAttempts++;
        return new Response("limit", { status: 429 });
      }
      const sys = body.messages[0]?.content ?? "";
      if (sys.includes("blind peer review")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '{"rankings":[{"label":"A","rank":1,"score":9,"note":"great"},{"label":"B","rank":2,"score":7,"note":"ok"}],"summary":"A leads"}',
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (sys.includes("Chairman synthesizing")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "Final synthesized answer." } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: `Draft from ${body.model}` } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const run = await runSwarm({
      prompt: "Compare A vs B",
      mode: "council",
      roster: [makeModelRef("openrouter", "m1"), makeModelRef("cerebras", "m2")],
      providerConfigs: configs,
      chairmanMode: "pinned",
      pinnedChairman: makeModelRef("gemini", "gemini-2.5-flash"),
      stage1MaxTokens: 800,
      compactDrafts: false,
      skillBudgetTokens: 2000,
      attachedSkills: [],
      signal: new AbortController().signal,
      onUpdate: () => {},
    });

    expect(geminiAttempts).toBe(1);
    expect(run.phase).toBe("done");
    expect(run.reviews).toHaveLength(2);
    expect(run.aggregateScores).toHaveLength(2);
    expect(run.synthesis.usedFallback).toBe(true);
    expect(run.synthesis.content).toBe("Final synthesized answer.");
  });
});
