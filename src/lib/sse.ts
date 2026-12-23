import type { ProviderConfig, ProviderId } from "../types";
import { buildAuthHeaders, resolveEndpointUrl } from "./providers";

export interface SplitThinkingResult {
  thinking: string;
  content: string;
}

export function splitThinking(raw: string): SplitThinkingResult {
  if (!raw) return { thinking: "", content: "" };

  let remaining = raw;
  const thinkingParts: string[] = [];
  const contentParts: string[] = [];

  while (remaining.length > 0) {
    const startIdx = remaining.indexOf("<think>");
    if (startIdx === -1) {
      contentParts.push(remaining);
      break;
    }

    if (startIdx > 0) {
      contentParts.push(remaining.slice(0, startIdx));
    }

    const afterOpen = remaining.slice(startIdx + "<think>".length);
    const endIdx = afterOpen.indexOf("</think>");
    if (endIdx === -1) {
      thinkingParts.push(afterOpen);
      break;
    }

    thinkingParts.push(afterOpen.slice(0, endIdx));
    remaining = afterOpen.slice(endIdx + "</think>".length);
  }

  return {
    thinking: thinkingParts.join("\n").trim(),
    content: contentParts.join("").trim(),
  };
}

export class ChatCompletionError extends Error {
  status?: number;
  isCorsOrNetwork: boolean;
  isTimeout: boolean;

  constructor(
    message: string,
    options: { status?: number; isCorsOrNetwork?: boolean; isTimeout?: boolean } = {},
  ) {
    super(message);
    this.name = "ChatCompletionError";
    this.status = options.status;
    this.isCorsOrNetwork = Boolean(options.isCorsOrNetwork);
    this.isTimeout = Boolean(options.isTimeout);
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatCompletionRequest {
  provider: ProviderId;
  config: ProviderConfig;
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  stream?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDelta?: (snapshot: SplitThinkingResult) => void;
}

export interface ChatCompletionResponse {
  content: string;
  thinking: string;
  durationMs: number;
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > 0 && seconds <= 5) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0 && delta <= 5000) return delta;
  }
  return null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (!signal) return;
    if (signal.aborted) {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function extractDeltaText(parsed: unknown): { content: string; reasoning: string } {
  if (!parsed || typeof parsed !== "object") return { content: "", reasoning: "" };
  const record = parsed as {
    choices?: Array<{
      delta?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown };
      message?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown };
    }>;
  };
  const choice = record.choices?.[0];
  const source = choice?.delta ?? choice?.message;
  if (!source) return { content: "", reasoning: "" };

  const content = typeof source.content === "string" ? source.content : "";
  const reasoning =
    typeof source.reasoning_content === "string"
      ? source.reasoning_content
      : typeof source.reasoning === "string"
        ? source.reasoning
        : "";
  return { content, reasoning };
}

export async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  onUpdate?: (snapshot: SplitThinkingResult) => void,
): Promise<SplitThinkingResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let rawContent = "";
  let extraReasoning = "";

  const emit = () => {
    if (!onUpdate) return;
    const split = splitThinking(rawContent);
    const mergedThinking = [extraReasoning.trim(), split.thinking]
      .filter(Boolean)
      .join("\n\n");
    onUpdate({ thinking: mergedThinking, content: split.content });
  };

  const processLine = (line: string): boolean => {
    const trimmed = line.replace(/\r$/, "");
    if (!trimmed || trimmed.startsWith(":")) {
      return false; // keep-alive comment (e.g. : OPENROUTER PROCESSING)
    }
    if (!trimmed.startsWith("data:")) {
      return false;
    }
    const payload = trimmed.slice(5).trim();
    if (!payload) return false;
    if (payload === "[DONE]") return true;

    try {
      const parsed = JSON.parse(payload) as unknown;
      const { content, reasoning } = extractDeltaText(parsed);
      if (reasoning) {
        extraReasoning += reasoning;
      }
      if (content) {
        rawContent += content;
      }
      if (content || reasoning) {
        emit();
      }
    } catch {
      // Ignore malformed individual SSE data frames cleanly
    }
    return false;
  };

  try {
    let sawDone = false;
    while (!sawDone) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (processLine(line)) {
          sawDone = true;
          break;
        }
      }
    }
    buffer += decoder.decode();
    if (!sawDone && buffer.trim()) {
      processLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  const finalSplit = splitThinking(rawContent);
  return {
    thinking: [extraReasoning.trim(), finalSplit.thinking].filter(Boolean).join("\n\n"),
    content: finalSplit.content,
  };
}

function humanHttpError(status: number, viaProxy: boolean): string {
  if (status === 401 || status === 403) {
    return viaProxy
      ? `Auth/origin rejected (${status})`
      : `Auth error (${status})`;
  }
  if (status === 413) return "Payload too large (413)";
  if (status === 429) return "Rate limited (429)";
  if (status === 502 || status === 503 || status === 504) {
    return `Upstream unavailable (${status})`;
  }
  return `HTTP ${status}`;
}

export async function fetchChatCompletion(
  req: ChatCompletionRequest,
): Promise<ChatCompletionResponse> {
  const startedAt = Date.now();
  const { url, viaProxy } = resolveEndpointUrl(
    req.provider,
    req.config,
    "chat/completions",
  );
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: req.stream === false ? "application/json" : "text/event-stream",
    ...buildAuthHeaders(req.provider, req.config, viaProxy),
  };

  const bodyPayload: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    stream: req.stream !== false,
  };
  if (typeof req.maxTokens === "number" && req.maxTokens > 0) {
    bodyPayload.max_tokens = req.maxTokens;
  }
  if (typeof req.temperature === "number") {
    bodyPayload.temperature = req.temperature;
  }

  const timeoutMs = req.timeoutMs ?? 60_000;
  const maxAttempts = 2; // 1 retry max when Retry-After <= 5s

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => controller.abort();
    if (req.signal) {
      if (req.signal.aborted) {
        clearTimeout(timer);
        throw new DOMException("Aborted", "AbortError");
      }
      req.signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const retryable = response.status === 429 || response.status === 503;
        const retryAfterMs = retryable
          ? parseRetryAfterMs(response.headers.get("Retry-After"))
          : null;

        if (attempt < maxAttempts && retryAfterMs !== null) {
          clearTimeout(timer);
          const jitter = Math.floor(Math.random() * 250);
          await sleep(retryAfterMs + jitter, req.signal);
          continue;
        }

        throw new ChatCompletionError(humanHttpError(response.status, viaProxy), {
          status: response.status,
        });
      }

      const contentType = response.headers.get("Content-Type")?.toLowerCase() ?? "";
      let result: SplitThinkingResult;

      if (contentType.includes("text/event-stream") && response.body) {
        result = await consumeSseStream(response.body, req.onDelta);
      } else {
        const text = await response.text();
        if (text.trimStart().startsWith("data:")) {
          const fakeStream = new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(new TextEncoder().encode(text));
              c.close();
            },
          });
          result = await consumeSseStream(fakeStream, req.onDelta);
        } else {
          const json = JSON.parse(text) as unknown;
          const { content, reasoning } = extractDeltaText(json);
          const split = splitThinking(content);
          result = {
            thinking: [reasoning.trim(), split.thinking].filter(Boolean).join("\n\n"),
            content: split.content,
          };
          req.onDelta?.(result);
        }
      }

      if (!result.content && !result.thinking) {
        throw new ChatCompletionError("Empty response from model");
      }

      return {
        ...result,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (error instanceof ChatCompletionError) {
        throw error;
      }
      if (timedOut) {
        throw new ChatCompletionError(`Timeout (${Math.round(timeoutMs / 1000)}s)`, {
          isTimeout: true,
        });
      }
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      if (error instanceof SyntaxError) {
        throw new ChatCompletionError("Invalid JSON response");
      }
      const message =
        !viaProxy && req.provider === "custom"
          ? "Connection/CORS failed — check URL & server CORS headers"
          : !viaProxy
            ? "Network/CORS failed — try switching off Direct browser mode"
            : "Network error reaching proxy";
      throw new ChatCompletionError(message, { isCorsOrNetwork: true });
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  throw new ChatCompletionError("Request failed");
}
