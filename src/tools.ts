// JARVIS built-in tool registry — OpenAI function-calling schema + runtime
// implementations that route through Electron preload IPC.
//
// These give the assistant real hands & eyes on the user's PC:
//   - open_app / open_url / focus_window / list_windows
//   - run_shell / type_text
//   - screenshot (vision)
//   - get_system_info, get_time

declare global {
  interface Window {
    jarvis?: any;
  }
}

export type ToolSchema = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, any>;
      required?: string[];
    };
  };
};

/** Definitions sent to the LLM (OpenAI tools/functions format). */
export const TOOL_SCHEMAS: ToolSchema[] = [
  {
    type: "function",
    function: {
      name: "open_app",
      description:
        "Launch an application on the user's PC by its name or executable path. " +
        "Examples: 'notepad', 'calc', 'chrome', 'telegram', 'spotify', 'cmd', " +
        "or a full path. On Windows uses `start \"\" <name>`.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "App name or executable" },
        },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "open_url",
      description: "Open a URL in the user's default browser.",
      parameters: {
        type: "object",
        properties: { url: { type: "string" } },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "type_text",
      description:
        "Type the given text at the current focused input (uses SendKeys on Windows). " +
        "Useful for pasting text, filling fields, or sending messages after focusing a window.",
      parameters: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "press_keys",
      description:
        "Send a keyboard combination or special key to the focused window. " +
        "Use this AFTER focusing a window. Combos use '+' separator. " +
        "Examples: 'Ctrl+S' (save), 'Alt+Tab' (switch window), 'Ctrl+T' (new tab), " +
        "'Enter', 'Esc', 'Tab', 'F5', 'Win+R' (run dialog), 'Ctrl+Shift+T'.",
      parameters: {
        type: "object",
        properties: { combo: { type: "string", description: "e.g. 'Ctrl+C', 'Enter', 'Alt+F4'" } },
        required: ["combo"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "mouse_click",
      description:
        "Click the mouse at absolute screen coordinates (x, y). " +
        "Use this AFTER calling screenshot to know where things are on screen. " +
        "Coordinate (0,0) is the top-left of the primary monitor.",
      parameters: {
        type: "object",
        properties: {
          x: { type: "number", description: "X pixel coordinate" },
          y: { type: "number", description: "Y pixel coordinate" },
          button: { type: "string", enum: ["left", "right"], description: "default left" },
          double: { type: "boolean", description: "double-click if true" },
        },
        required: ["x", "y"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "mouse_move",
      description: "Move the mouse cursor to absolute screen coordinates without clicking.",
      parameters: {
        type: "object",
        properties: { x: { type: "number" }, y: { type: "number" } },
        required: ["x", "y"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "wait",
      description:
        "Pause for the given number of milliseconds (max 20000). " +
        "Use to let an app finish loading before taking the next screenshot/click.",
      parameters: {
        type: "object",
        properties: { ms: { type: "number" } },
        required: ["ms"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_shell",
      description:
        "Run a single shell command on the user's PC (cmd.exe on Windows). " +
        "Use for system queries (`tasklist`, `ipconfig`, `dir`), file ops, or chaining commands. " +
        "Returns stdout/stderr/exit. Do NOT use for destructive ops without explaining.",
      parameters: {
        type: "object",
        properties: { command: { type: "string" } },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_windows",
      description: "List currently open windows with their titles and process names.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "focus_window",
      description:
        "Bring a window to the foreground by matching a substring of its title. " +
        "Use after list_windows if needed.",
      parameters: {
        type: "object",
        properties: { title: { type: "string", description: "Window title substring" } },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "screenshot",
      description:
        "Capture the current screen as an image and analyze it. Use this when the user asks " +
        "what is on screen, to read text from the screen, to find/describe a window, or before " +
        "performing GUI actions. The image is automatically sent back to you as vision input.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "gui_task",
      description:
        "Delegate a complex UI task to a sub-agent that takes screenshots and performs clicks/keystrokes in a loop. Use for multi-step actions inside any application — searching for a contact in Telegram, navigating settings, filling forms — anything that requires SEEING the screen and clicking widgets. Provide a clear single-sentence instruction.",
      parameters: {
        type: "object",
        properties: { instruction: { type: "string" } },
        required: ["instruction"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_system_info",
      description: "Return basic system info: platform, CPU, RAM, hostname, uptime, current time.",
      parameters: { type: "object", properties: {} },
    },
  },
];

/** Pretty short label per tool — used to show what JARVIS is doing in the UI. */
export const TOOL_LABEL: Record<string, (args: any) => string> = {
  open_app: (a) => `Открываю «${a?.name ?? "?"}»`,
  open_url: (a) => `Открываю ${a?.url ?? "?"}`,
  type_text: (a) => `Печатаю: ${String(a?.text ?? "").slice(0, 40)}…`,
  press_keys: (a) => `Нажимаю ${a?.combo ?? "?"}`,
  mouse_click: (a) => `Клик в (${a?.x ?? "?"}, ${a?.y ?? "?"})${a?.double ? " ×2" : ""}`,
  mouse_move: (a) => `Двигаю мышь в (${a?.x ?? "?"}, ${a?.y ?? "?"})`,
  wait: (a) => `Жду ${a?.ms ?? 0}мс`,
  run_shell: (a) => `Выполняю: ${String(a?.command ?? "").slice(0, 60)}`,
  list_windows: () => `Смотрю список окон`,
  focus_window: (a) => `Активирую окно «${a?.title ?? "?"}»`,
  screenshot: () => `Делаю скриншот экрана…`,
  get_system_info: () => `Снимаю системную информацию`,
  gui_task: (a) => `Запускаю GUI-агента: «${String(a?.instruction ?? "").slice(0, 60)}»`,
};

/** Result returned to the LLM after executing a tool. */
export type ToolResult =
  | { type: "text"; text: string }
  | { type: "image"; dataUrl: string; text?: string };

/** Execute a tool call via preload IPC. */
export async function executeTool(name: string, rawArgs: string | object): Promise<ToolResult> {
  const args =
    typeof rawArgs === "string"
      ? (rawArgs ? JSON.parse(rawArgs) : {})
      : (rawArgs ?? {});
  const api = (window as any).jarvis?.tools;
  if (!api) {
    return { type: "text", text: "ERROR: tools bridge unavailable (not in Electron)." };
  }

  try {
    switch (name) {
      case "open_app": {
        const r = await api.openApp(String(args.name ?? ""));
        return { type: "text", text: r?.ok ? `OK: launched ${args.name}` : `FAIL: ${r?.stderr || r?.stdout || "unknown"}` };
      }
      case "open_url": {
        await api.openUrl(String(args.url ?? ""));
        return { type: "text", text: `OK: opened ${args.url}` };
      }
      case "type_text": {
        const r = await api.typeText(String(args.text ?? ""));
        return { type: "text", text: r?.ok ? "OK: typed" : `FAIL: ${r?.stderr || "unknown"}` };
      }
      case "press_keys": {
        const r = await api.pressKeys(String(args.combo || ""));
        return { type: "text", text: r?.ok ? "ok" : `FAIL: ${r?.stderr || r?.stdout || "unknown"}` };
      }
      case "mouse_click": {
        const r = await api.mouseClick({
          x: Number(args.x), y: Number(args.y),
          button: args.button === "right" ? "right" : "left",
          double: !!args.double,
        });
        return { type: "text", text: r?.ok ? "ok" : `FAIL: ${r?.stderr || r?.stdout || "unknown"}` };
      }
      case "mouse_move": {
        const r = await api.mouseMove({ x: Number(args.x), y: Number(args.y) });
        return { type: "text", text: r?.ok ? "ok" : `FAIL: ${r?.stderr || r?.stdout || "unknown"}` };
      }
      case "wait": {
        const r = await api.wait(Number(args.ms) || 0);
        return { type: "text", text: r?.ok ? "ok" : `FAIL: ${r?.stderr || r?.stdout || "unknown"}` };
      }
      case "run_shell": {
        const r = await api.runShell(String(args.command ?? ""));
        const stdout = String(r?.stdout || "").slice(0, 2000);
        const stderr = String(r?.stderr || "").slice(0, 500);
        return {
          type: "text",
          text:
            `exit=${r?.ok ? 0 : 1}\n--- stdout ---\n${stdout}` +
            (stderr ? `\n--- stderr ---\n${stderr}` : ""),
        };
      }
      case "list_windows": {
        const r = await api.listWindows();
        if (!r?.ok) return { type: "text", text: `FAIL: ${r?.error || "could not list windows"}` };
        const lines = (r.windows || [])
          .slice(0, 60)
          .map((w: any, i: number) => `${i + 1}. ${w.title} [${w.process}]`)
          .join("\n");
        return { type: "text", text: lines || "(no visible windows)" };
      }
      case "focus_window": {
        const r = await api.focusWindow(String(args.title ?? ""));
        return { type: "text", text: r?.ok ? `OK: focused` : `FAIL: ${r?.error || "no match"}` };
      }
      case "screenshot": {
        const r = await api.screenshot();
        if (!r?.ok || !r.dataUrl) return { type: "text", text: `FAIL: screenshot failed` };
        return { type: "image", dataUrl: r.dataUrl, text: "Скриншот экрана пользователя." };
      }
      case "gui_task": {
        try {
          const w: any = (globalThis as any).window;
          const settings = w?.__jarvisSettings;
          if (!settings) {
            return { type: "text", text: "FAIL: GUI agent not initialized (no settings)" };
          }
          const { runGUIAgent } = await import("./guiAgent");
          const res = await runGUIAgent({
            instruction: String(args.instruction || ""),
            endpoint: settings.endpoint,
            apiKey: settings.apiKey,
            model: settings.model || "gpt-4o",
          });
          return { type: "text", text: `OK: GUI task — ${res}` };
        } catch (e: any) {
          return { type: "text", text: `ERROR executing gui_task: ${e?.message || e}` };
        }
      }
      case "get_system_info": {
        const info = await api.systemInfo();
        return { type: "text", text: JSON.stringify(info, null, 2) };
      }
      default:
        return { type: "text", text: `ERROR: unknown tool ${name}` };
    }
  } catch (e: any) {
    return { type: "text", text: `ERROR executing ${name}: ${e?.message || e}` };
  }
}
