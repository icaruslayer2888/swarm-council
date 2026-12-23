import { describe, it, expect } from "vitest";
import { consumeSseStream, splitThinking } from "../sse";

describe("sse utilities", () => {
  it("extracts closed and in-progress <think> blocks cleanly", () => {
    expect(splitThinking("<think>step 1</think>Final answer")).toEqual({
      thinking: "step 1",
      content: "Final answer",
    });

    expect(splitThinking("<think>still reasoning")).toEqual({
      thinking: "still reasoning",
      content: "",
    });
  });

  it("handles split TCP chunks, CRLF, keep-alive comments, and reasoning_content", async () => {
    const chunks = [
      ": OPENROUTER PROCESSING\r\n\r\n",
      'data: {"choices":[{"delta":{"reasoning_content":"let me ',
      'check"}}]}\r\n\r\n',
      'data: {"choices":[{"delta":{"con',
      'tent":"Hello "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"world"}}]}\n\n',
      "data: [DONE]\n\n",
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        for (const chunk of chunks) {
          controller.enqueue(enc.encode(chunk));
        }
        controller.close();
      },
    });

    const updates: string[] = [];
    const result = await consumeSseStream(stream, (snap) => {
      updates.push(snap.content);
    });

    expect(result.thinking).toBe("let me check");
    expect(result.content).toBe("Hello world");
    expect(updates.at(-1)).toBe("Hello world");
  });
});
