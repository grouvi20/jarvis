// Provider-agnostic LLM client. Talks to any OpenAI-compatible endpoint
// (OmniRoute, OpenAI, OpenRouter, Groq, local Ollama, etc.) — plus has a
// small adapter for Anthropic's native API.

import { TOOL_SCHEMAS, TOOL_LABEL, executeTool, type ToolResult } from "./tools";

export type ProviderId =
  | "omniroute"
  | "omniroute-hosted"
  | "openai"
  | "openrouter"
  | "groq"
  | "ollama"
  | "anthropic"
  | "custom";

export type ProviderPreset = {
  id: ProviderId;
  label: string;
  endpoint: string;
  defaultModel: string;
  needsKey: boolean;
  kind: "openai" | "anthropic";
  models: string[]; // suggested models
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "omniroute-hosted",
    label: "Мой OmniRoute (freelance-gid.online)",
    endpoint: "https://freelance-gid.online/v1",
    defaultModel: "openai/gpt-4o-mini",
    needsKey: true,
    kind: "openai",
    models: [
      "openai/gpt-4o-mini",
      "openai/gpt-4o",
      "anthropic/claude-3-5-sonnet",
      "anthropic/claude-3-5-haiku",
      "groq/llama-3.3-70b",
      "google/gemini-2.0-flash",
    ],
  },
  {
    id: "omniroute",
    label: "OmniRoute (локально, рекомендуется)",
    endpoint: "http://localhost:20128/v1",
    defaultModel: "openai/gpt-4o-mini",
    needsKey: false,
    kind: "openai",
    models: [
      "openai/gpt-4o-mini",
      "openai/gpt-4o",
      "anthropic/claude-3-5-sonnet",
      "anthropic/claude-3-5-haiku",
      "groq/llama-3.3-70b",
      "google/gemini-2.0-flash",
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    endpoint: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    needsKey: true,
    kind: "openai",
    models: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o1-mini"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    endpoint: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    needsKey: true,
    kind: "openai",
    models: [
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
      "meta-llama/llama-3.3-70b-instruct",
      "google/gemini-2.0-flash-exp:free",
    ],
  },
  {
    id: "groq",
    label: "Groq",
    endpoint: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    needsKey: true,
    kind: "openai",
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "mixtral-8x7b-32768"],
  },
  {
    id: "ollama",
    label: "Ollama (локально)",
    endpoint: "http://localhost:11434/v1",
    defaultModel: "llama3.1",
    needsKey: false,
    kind: "openai",
    models: ["llama3.1", "qwen2.5", "mistral", "phi3"],
  },
  {
    id: "anthropic",
    label: "Anthropic (нативно)",
    endpoint: "https://api.anthropic.com/v1",
    defaultModel: "claude-3-5-sonnet-latest",
    needsKey: true,
    kind: "anthropic",
    models: ["claude-3-5-sonnet-latest", "claude-3-5-haiku-latest", "claude-opus-4-7"],
  },
  {
    id: "custom",
    label: "Custom (свой endpoint)",
    endpoint: "",
    defaultModel: "",
    needsKey: true,
    kind: "openai",
    models: [],
  },
];

export function getPreset(id: string): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.id === id) || PROVIDER_PRESETS[0];
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type ChatRequest = {
  kind: "openai" | "anthropic";
  endpoint: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
};

export async function chatComplete(req: ChatRequest): Promise<string> {
  if (req.kind === "anthropic") return chatAnthropic(req);
  return chatOpenAI(req);
}

async function chatOpenAI(req: ChatRequest): Promise<string> {
  const url = req.endpoint.replace(/\/$/, "") + "/chat/completions";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (req.apiKey) headers["Authorization"] = `Bearer ${req.apiKey}`;
  const body = {
    model: req.model,
    messages: req.messages,
    temperature: 0.6,
    stream: false,
  };
  const r = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!r.ok) {
    const txt = await r.text().catch(() => "");
    throw new Error(`LLM error ${r.status}: ${txt.slice(0, 240)}`);
  }
  const data = await r.json();
  const msg = data?.choices?.[0]?.message?.content;
  if (!msg) throw new Error("Empty LLM response");
  return String(msg).trim();
}

async function chatAnthropic(req: ChatRequest): Promise<string> {
  const url = req.endpoint.replace(/\/$/, "") + "/messages";
  const system = req.messages.find((m) => m.role === "system")?.content;
  const messages = req.messages.filter((m) => m.role !== "system");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
    "x-api-key": req.apiKey,
    "anthropic-dangerous-direct-browser-access": "true",
  };
  const body = {
    model: req.model,
    system,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    max_tokens: 1024,
  };
  const r = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!r.ok) {
    const txt = await r.text().catch(() => "");
    throw new Error(`Anthropic error ${r.status}: ${txt.slice(0, 240)}`);
  }
  const data = await r.json();
  const msg = data?.content?.[0]?.text;
  if (!msg) throw new Error("Empty Anthropic response");
  return String(msg).trim();
}

// ===========================================================
//   Agentic tool-calling loop (OpenAI compatible).
// ===========================================================

export type AgentStep =
  | { kind: "tool_start"; name: string; args: any; label: string }
  | { kind: "tool_result"; name: string; ok: boolean; brief: string }
  | { kind: "delta"; text: string }
  | { kind: "assistant_text"; text: string };

export type AgentRequest = {
  endpoint: string;
  apiKey: string;
  model: string;
  messages: any[];                // OpenAI message shape (system/user/assistant/tool with optional multimodal content)
  maxSteps?: number;              // default 6
  onStep?: (step: AgentStep) => void;
  signal?: AbortSignal;
  extraHeaders?: Record<string, string>;
};

export async function runAgent(req: AgentRequest): Promise<string> {
  const url = req.endpoint.replace(/\/$/, "") + "/chat/completions";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(req.extraHeaders || {}),
  };
  if (req.apiKey) headers["Authorization"] = `Bearer ${req.apiKey}`;

  const messages = req.messages.slice();
  const maxSteps = req.maxSteps ?? 6;
  let finalText = "";

  for (let step = 0; step < maxSteps; step++) {
    const body = {
      model: req.model,
      messages,
      tools: TOOL_SCHEMAS,
      tool_choice: "auto",
      temperature: 0.5,
      stream: true,
    };

    const r = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!r.ok || !r.body) {
      const txt = await r.text().catch(() => "");
      throw new Error(`LLM error ${r.status}: ${txt.slice(0, 280)}`);
    }

    let accText = "";
    const toolCallsByIdx: Record<number, { id: string; type: string; function: { name: string; arguments: string } }> = {};

    const reader = (r.body as any).getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let done = false;
    while (!done) {
      const { value, done: rd } = await reader.read();
      if (rd) { done = true; break; }
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let parsed: any;
        try { parsed = JSON.parse(payload); } catch { continue; }
        const delta = parsed?.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === "string" && delta.content.length) {
          accText += delta.content;
          req.onStep?.({ kind: "delta", text: delta.content });
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const t of delta.tool_calls) {
            const idx = typeof t.index === "number" ? t.index : 0;
            if (!toolCallsByIdx[idx]) {
              toolCallsByIdx[idx] = {
                id: t.id || "",
                type: t.type || "function",
                function: { name: "", arguments: "" },
              };
            }
            const slot = toolCallsByIdx[idx];
            if (t.id) slot.id = t.id;
            if (t.type) slot.type = t.type;
            if (t.function?.name) slot.function.name = t.function.name;
            if (typeof t.function?.arguments === "string") slot.function.arguments += t.function.arguments;
          }
        }
      }
    }

    const toolCalls = Object.keys(toolCallsByIdx)
      .map((k) => parseInt(k, 10))
      .sort((a, b) => a - b)
      .map((i) => toolCallsByIdx[i]);

    // Append the assistant turn (verbatim shape that OpenAI expects).
    messages.push({
      role: "assistant",
      content: accText || "",
      ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    });

    if (toolCalls.length === 0) {
      finalText = accText.trim();
      if (finalText) req.onStep?.({ kind: "assistant_text", text: finalText });
      return finalText;
    }

    // Execute every tool call sequentially.
    for (const tc of toolCalls) {
      const name = tc.function?.name as string;
      const rawArgs = tc.function?.arguments as string;
      let parsedArgs: any = {};
      try { parsedArgs = rawArgs ? JSON.parse(rawArgs) : {}; } catch { parsedArgs = { _raw: rawArgs }; }
      const label = TOOL_LABEL[name]?.(parsedArgs) ?? `Использую ${name}`;
      req.onStep?.({ kind: "tool_start", name, args: parsedArgs, label });

      const result: ToolResult = await executeTool(name, parsedArgs);

      if (result.type === "image") {
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: result.text || "Screenshot captured.",
        });
        messages.push({
          role: "user",
          content: [
            { type: "text", text: "Here is the screenshot you requested:" },
            { type: "image_url", image_url: { url: result.dataUrl } },
          ],
        });
        req.onStep?.({ kind: "tool_result", name, ok: true, brief: "📸 screenshot" });
      } else {
        const text = result.text || "";
        messages.push({ role: "tool", tool_call_id: tc.id, content: text });
        req.onStep?.({
          kind: "tool_result",
          name,
          ok: !text.startsWith("FAIL") && !text.startsWith("ERROR"),
          brief: text.slice(0, 100),
        });
      }
    }
  }

  return finalText || "(агент превысил лимит шагов)";
}