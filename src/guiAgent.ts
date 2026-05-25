// JARVIS GUI Agent — vision-driven computer-use loop (UI-TARS style).
//
//   loop:
//     1) screenshot the desktop
//     2) ask the vision model "given this image and goal G, what's
//        the next action?" — using a small action schema as tools
//     3) execute the action via window.jarvis.tools.*
//     4) repeat until model emits {kind: "done", result: "..."} or
//        maxSteps reached
//
// The vision model must support image input. We call OpenAI-compatible
// `/chat/completions` with `content` as an array of text + image_url parts.

type ActionKind =
  | { kind: "click"; x: number; y: number; button?: "left" | "right"; double?: boolean; reason?: string }
  | { kind: "move"; x: number; y: number; reason?: string }
  | { kind: "type"; text: string; reason?: string }
  | { kind: "keys"; combo: string; reason?: string }
  | { kind: "wait"; ms: number; reason?: string }
  | { kind: "done"; result: string };

export type GUIAgentStep =
  | { kind: "step_start"; n: number; thought?: string }
  | { kind: "action"; action: ActionKind }
  | { kind: "action_result"; ok: boolean; brief: string }
  | { kind: "done"; result: string }
  | { kind: "abort"; reason: string };

export interface GUIAgentRequest {
  /** Plain-language goal, e.g. "open telegram and send Hi to Mom". */
  instruction: string;
  /** Settings — we use sttEndpoint/sttApiKey path for the vision model. */
  endpoint: string;
  apiKey: string;
  /** Model name. Must support vision (gpt-4o, gpt-4o-mini, claude-3.5-sonnet via OAI-proxy). */
  model: string;
  /** Max iterations before giving up. */
  maxSteps?: number;
  signal?: AbortSignal;
  onStep?: (s: GUIAgentStep) => void;
}

const SYSTEM_PROMPT = `You are JARVIS GUI-Agent. The user has a desktop computer running Windows.
You see the screen via screenshots. Each turn you receive the LATEST screenshot
and must decide the SINGLE next action that progresses the goal.

You MUST call exactly one of these tools per turn:
- click(x, y, button?, double?)  — click at PIXEL coordinates (origin top-left)
- move(x, y)                     — move cursor without clicking
- type(text)                     — type into the currently focused field
- keys(combo)                    — press a hotkey like "Ctrl+S", "Alt+Tab", "Enter", "Win+R"
- wait(ms)                       — pause (e.g. waiting for a window to open)
- done(result)                   — task completed; "result" is a short status

Rules:
- Read coordinates from the screenshot. The image is the SAME resolution as the user's screen.
- Prefer keyboard shortcuts over mouse when possible (faster, more reliable).
- After opening an app, ALWAYS wait(800-1500ms) before clicking inside it.
- If you cannot find what you need, scroll or take another screenshot (just emit wait).
- When the goal is fully achieved, emit done().
- NEVER chat. Always emit a tool call. Be concise in "reason" (1-line thought).`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "click",
      description: "Click at pixel coordinates on the screen.",
      parameters: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          button: { type: "string", enum: ["left", "right"] },
          double: { type: "boolean" },
          reason: { type: "string", description: "1-line rationale" },
        },
        required: ["x", "y"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "move",
      description: "Move cursor without clicking.",
      parameters: {
        type: "object",
        properties: { x: { type: "number" }, y: { type: "number" }, reason: { type: "string" } },
        required: ["x", "y"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "type",
      description: "Type text into focused field.",
      parameters: {
        type: "object",
        properties: { text: { type: "string" }, reason: { type: "string" } },
        required: ["text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "keys",
      description: 'Press a keyboard combination, e.g. "Ctrl+S", "Alt+Tab", "Enter".',
      parameters: {
        type: "object",
        properties: { combo: { type: "string" }, reason: { type: "string" } },
        required: ["combo"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "wait",
      description: "Pause for N ms — use after opening apps or before retrying.",
      parameters: {
        type: "object",
        properties: { ms: { type: "number" }, reason: { type: "string" } },
        required: ["ms"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "done",
      description: "Goal achieved. Provide a 1-sentence status for the user.",
      parameters: {
        type: "object",
        properties: { result: { type: "string" } },
        required: ["result"],
      },
    },
  },
];

async function grabScreenshot(): Promise<string> {
  const w: any = (globalThis as any).window;
  if (!w?.jarvis?.tools?.screenshot) throw new Error("screenshot tool unavailable");
  const r = await w.jarvis.tools.screenshot();
  if (!r?.ok || !r?.dataUrl) throw new Error(r?.error || "screenshot failed");
  return r.dataUrl as string;
}

async function executeAction(action: ActionKind): Promise<{ ok: boolean; brief: string }> {
  const w: any = (globalThis as any).window;
  const t = w?.jarvis?.tools;
  if (!t) return { ok: false, brief: "tools bridge missing" };

  switch (action.kind) {
    case "click": {
      const r = await t.mouseClick({ x: action.x, y: action.y, button: action.button, double: action.double });
      return { ok: !!r?.ok, brief: `click(${action.x},${action.y})${action.double ? " ×2" : ""}` };
    }
    case "move": {
      const r = await t.mouseMove({ x: action.x, y: action.y });
      return { ok: !!r?.ok, brief: `move(${action.x},${action.y})` };
    }
    case "type": {
      const r = await t.typeText(action.text);
      return { ok: !!r?.ok, brief: `type "${action.text.slice(0, 40)}"` };
    }
    case "keys": {
      const r = await t.pressKeys(action.combo);
      return { ok: !!r?.ok, brief: `keys ${action.combo}` };
    }
    case "wait": {
      const r = await t.wait(action.ms);
      return { ok: !!r?.ok, brief: `wait ${action.ms}ms` };
    }
    case "done":
      return { ok: true, brief: "done" };
  }
}

export async function runGUIAgent(req: GUIAgentRequest): Promise<string> {
  const maxSteps = req.maxSteps ?? 25;
  const history: any[] = [{ role: "system", content: SYSTEM_PROMPT }];

  history.push({
    role: "user",
    content: [
      {
        type: "text",
        text:
          `Goal: ${req.instruction}\n\n` +
          `You will receive screenshots after each action. Begin.`,
      },
    ],
  });

  let lastResult = "";

  for (let step = 1; step <= maxSteps; step++) {
    if (req.signal?.aborted) {
      req.onStep?.({ kind: "abort", reason: "user cancelled" });
      return "aborted";
    }

    // 1) screenshot
    let dataUrl: string;
    try {
      dataUrl = await grabScreenshot();
    } catch (e: any) {
      req.onStep?.({ kind: "abort", reason: `screenshot failed: ${e?.message || e}` });
      return "screenshot failed";
    }

    // 2) append latest screenshot as user-vision message
    history.push({
      role: "user",
      content: [
        { type: "text", text: `Step ${step}. Latest screenshot below.` },
        { type: "image_url", image_url: { url: dataUrl } },
      ],
    });

    // Keep history slim — last 8 messages plus system
    const slim = [history[0], ...history.slice(-8)];

    // 3) call the vision model
    const url = req.endpoint.replace(/\/+$/, "") + "/chat/completions";
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${req.apiKey}`,
        },
        body: JSON.stringify({
          model: req.model,
          messages: slim,
          tools: TOOLS,
          tool_choice: "required",
          temperature: 0.2,
        }),
        signal: req.signal,
      });
    } catch (e: any) {
      req.onStep?.({ kind: "abort", reason: `model call failed: ${e?.message || e}` });
      return "network";
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      req.onStep?.({ kind: "abort", reason: `model ${resp.status}: ${txt.slice(0, 200)}` });
      return `http ${resp.status}`;
    }
    const json: any = await resp.json();
    const msg = json?.choices?.[0]?.message;
    if (!msg) {
      req.onStep?.({ kind: "abort", reason: "empty completion" });
      return "empty";
    }
    history.push({ role: "assistant", content: msg.content ?? "", tool_calls: msg.tool_calls });

    const calls: any[] = msg.tool_calls || [];
    if (calls.length === 0) {
      // model just chatted instead of acting — nudge it.
      req.onStep?.({ kind: "step_start", n: step, thought: String(msg.content || "").slice(0, 200) });
      history.push({ role: "user", content: "Call a tool. Do not chat." });
      continue;
    }

    // 4) execute first tool call
    const call = calls[0];
    let args: any = {};
    try {
      args = JSON.parse(call.function?.arguments || "{}");
    } catch {}

    const name = call.function?.name as ActionKind["kind"];
    const action = { kind: name, ...args } as ActionKind;

    req.onStep?.({ kind: "step_start", n: step, thought: args?.reason });
    req.onStep?.({ kind: "action", action });

    if (name === "done") {
      lastResult = String(args?.result ?? "ok");
      req.onStep?.({ kind: "done", result: lastResult });
      return lastResult;
    }

    const result = await executeAction(action);
    req.onStep?.({ kind: "action_result", ok: result.ok, brief: result.brief });

    // 5) feed the tool result back so the model knows what we did
    history.push({
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify({ ok: result.ok, brief: result.brief }),
    });

    // Small built-in pause so UI can settle before the next screenshot.
    await new Promise((r) => setTimeout(r, 350));
  }

  req.onStep?.({ kind: "abort", reason: `hit maxSteps=${maxSteps}` });
  return lastResult || "out of steps";
}
