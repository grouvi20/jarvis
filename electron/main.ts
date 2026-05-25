import { app, BrowserWindow, ipcMain, shell, Menu, desktopCapturer, screen } from "electron";
import * as path from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";
import { exec, spawn } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

const isDev = !app.isPackaged;

// Make sure npm global bin (where the openclaw shim lives) is reachable.
if (process.platform === "win32") {
  const npmGlobal = path.join(process.env.APPDATA || "", "npm");
  const sep = ";";
  const cur = process.env.PATH || "";
  if (!cur.includes(npmGlobal)) {
    process.env.PATH = npmGlobal + sep + cur;
  }
}

let mainWindow: BrowserWindow | null = null;

const SETTINGS_PATH = path.join(app.getPath("userData"), "settings.json");

type Settings = {
  provider: string;
  apiKey: string;
  endpoint: string;
  model: string;
  systemPrompt: string;
  voice: string;
  wakeWord: string;
};

const DEFAULT_SETTINGS: Settings = {
  provider: "omniroute",
  apiKey: "",
  endpoint: "http://localhost:20128/v1",
  model: "openai/gpt-4o-mini",
  systemPrompt:
    "You are JARVIS — a calm, precise, slightly witty desktop AI assistant for the user. " +
    "You can control their PC via tools: open_app, run_shell, type_text, search_web, get_time. " +
    "Be concise. Speak naturally and briefly when responding via voice. " +
    "When the user asks to do something on the computer, call the appropriate tool.",
  voice: "default",
  wakeWord: "",
};

function loadSettings(): Settings {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const data = JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf-8"));
      return { ...DEFAULT_SETTINGS, ...data };
    }
  } catch (e) {
    console.error("Failed to load settings:", e);
  }
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(s: Partial<Settings>) {
  const current = loadSettings();
  const merged = { ...current, ...s };
  fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(merged, null, 2));
  return merged;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 980,
    height: 700,
    minWidth: 720,
    minHeight: 540,
    title: "JARVIS",
    backgroundColor: "#05060a",
    frame: false,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#05060a",
      symbolColor: "#7aa2ff",
      height: 36,
    },
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // Microphone access for Web Speech API
      webSecurity: !isDev,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.webContents.on("before-input-event", (_event, input) => {
    const isDevToolsCombo =
      (input.control && input.shift && input.key.toLowerCase() === "i") ||
      input.key === "F12";
    if (isDevToolsCombo) {
      mainWindow?.webContents.toggleDevTools();
    }
    if (input.key === "F5" || (input.control && input.key.toLowerCase() === "r")) {
      mainWindow?.webContents.reload();
    }
  });

  mainWindow.webContents.on("console-message", (_e, level, message, line, source) => {
    const lvl = ["LOG", "WARN", "ERR"][level] || "LOG";
    console.log(`[renderer ${lvl}] ${source}:${line} ${message}`);
  });
  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    console.error("[renderer crashed]", details);
  });

  if (isDev) {
    mainWindow.loadURL("http://localhost:5173");
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

// ---- IPC: settings ----
ipcMain.handle("settings:get", () => loadSettings());
ipcMain.handle("settings:set", (_e, s: Partial<Settings>) => saveSettings(s));

// ---- IPC: window controls ----
ipcMain.on("window:minimize", () => mainWindow?.minimize());
ipcMain.on("window:maximize", () => {
  if (!mainWindow) return;
  mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
});
ipcMain.on("window:close", () => mainWindow?.close());

// ---- IPC: PC control tools ----
function runShell(cmd: string, timeoutMs = 15000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true, shell: process.platform === "win32" ? "cmd.exe" : "/bin/bash" } as any, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || "") + (err ? `\n${err.message}` : "") });
    });
  });
}

ipcMain.handle("tool:run_shell", async (_e, cmd: string) => runShell(cmd));

ipcMain.handle("tool:open_app", async (_e, appName: string) => {
  const platform = process.platform;
  if (platform === "win32") {
    const ps = `
$ErrorActionPreference = "SilentlyContinue"
$name = ${JSON.stringify(appName)}
$lc = $name.ToLower()

$knownPaths = @{
  "telegram"  = @("$env:APPDATA\\Telegram Desktop\\Telegram.exe", "$env:LOCALAPPDATA\\Telegram Desktop\\Telegram.exe", "$env:LOCALAPPDATA\\Programs\\Telegram Desktop\\Telegram.exe")
  "discord"   = @("$env:LOCALAPPDATA\\Discord\\Update.exe")
  "slack"     = @("$env:LOCALAPPDATA\\slack\\slack.exe")
  "spotify"   = @("$env:APPDATA\\Spotify\\Spotify.exe", "$env:LOCALAPPDATA\\Microsoft\\WindowsApps\\Spotify.exe")
  "vscode"    = @("$env:LOCALAPPDATA\\Programs\\Microsoft VS Code\\Code.exe", "$env:ProgramFiles\\Microsoft VS Code\\Code.exe")
  "code"      = @("$env:LOCALAPPDATA\\Programs\\Microsoft VS Code\\Code.exe", "$env:ProgramFiles\\Microsoft VS Code\\Code.exe")
  "chrome"    = @("$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe", "$\{env:ProgramFiles(x86)\}\\Google\\Chrome\\Application\\chrome.exe", "$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe")
  "firefox"   = @("$env:ProgramFiles\\Mozilla Firefox\\firefox.exe", "$\{env:ProgramFiles(x86)\}\\Mozilla Firefox\\firefox.exe")
  "edge"      = @("$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe", "$\{env:ProgramFiles(x86)\}\\Microsoft\\Edge\\Application\\msedge.exe")
  "notepad"   = @("notepad.exe")
  "calc"      = @("calc.exe")
  "calculator" = @("calc.exe")
  "explorer" = @("explorer.exe")
  "cmd"       = @("cmd.exe")
  "powershell" = @("powershell.exe")
  "terminal"  = @("wt.exe")
}

# 1) Direct launch by name
try { Start-Process -FilePath $name -ErrorAction Stop; Write-Output "OK:direct"; exit 0 } catch {}

# 2) Known paths for popular apps
foreach ($key in $knownPaths.Keys) {
  if ($lc.Contains($key)) {
    foreach ($p in $knownPaths[$key]) {
      $expanded = [System.Environment]::ExpandEnvironmentVariables($p)
      if (Test-Path $expanded) {
        try { Start-Process -FilePath $expanded -ErrorAction Stop; Write-Output "OK:known:$expanded"; exit 0 } catch {}
      } else {
        # If it's bare exe in PATH (notepad.exe etc.)
        try { Start-Process -FilePath $p -ErrorAction Stop; Write-Output "OK:path:$p"; exit 0 } catch {}
      }
    }
  }
}

# 3) Get-StartApps fuzzy match (covers Store apps + Start Menu)
try {
  $app = Get-StartApps | Where-Object { $_.Name -like "*$name*" } | Select-Object -First 1
  if ($app) {
    Start-Process "shell:AppsFolder\\$($app.AppID)" -ErrorAction Stop
    Write-Output "OK:startapp:$($app.Name)"
    exit 0
  }
} catch {}

# 4) Scan common install roots for an .exe with matching name
$roots = @("$env:LOCALAPPDATA", "$env:ProgramFiles", "$\{env:ProgramFiles(x86)\}")
foreach ($root in $roots) {
  if (-not (Test-Path $root)) { continue }
  $found = Get-ChildItem -Path $root -Recurse -Filter "*$name*.exe" -ErrorAction SilentlyContinue -Depth 4 | Select-Object -First 1
  if ($found) {
    try { Start-Process -FilePath $found.FullName -ErrorAction Stop; Write-Output "OK:scan:$($found.FullName)"; exit 0 } catch {}
  }
}

Write-Error "NOT_FOUND"
exit 1
`.trim();
    // Encode as Base64 to bypass quoting headaches
    const b64 = Buffer.from(ps, "utf16le").toString("base64");
    const r = await runShell(`powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${b64}`);
    if (r.ok) return { ok: true, info: r.stdout.trim() };
    return { ok: false, error: `App not found: ${appName}` };
  } else if (platform === "darwin") {
    return runShell(`open -a "${appName}"`);
  } else {
    return runShell(`xdg-open "${appName}" || ${appName} &`);
  }
});

ipcMain.handle("tool:open_url", async (_e, url: string) => {
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle("tool:get_system_info", async () => {
  return {
    platform: process.platform,
    arch: process.arch,
    hostname: os.hostname(),
    user: os.userInfo().username,
    totalMemGB: +(os.totalmem() / 1024 ** 3).toFixed(2),
    freeMemGB: +(os.freemem() / 1024 ** 3).toFixed(2),
    cpus: os.cpus().length,
    uptimeHours: +(os.uptime() / 3600).toFixed(2),
    time: new Date().toString(),
  };
});

ipcMain.handle("tool:type_text", async (_e, text: string) => {
  // Lightweight cross-platform key typing — uses PowerShell SendKeys on Windows,
  // xdotool on Linux, AppleScript on macOS. All optional, fail gracefully.
  const escape = (s: string) => s.replace(/"/g, '\\"');
  let cmd: string;
  if (process.platform === "win32") {
    const safe = text.replace(/'/g, "''");
    cmd = `powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${safe}')"`;
  } else if (process.platform === "darwin") {
    cmd = `osascript -e 'tell application "System Events" to keystroke "${escape(text)}"'`;
  } else {
    cmd = `xdotool type --delay 5 -- "${escape(text)}"`;
  }
  return runShell(cmd);
});

// ---- IPC: keyboard combos & mouse control (computer-use tools) ----
function translateKeyCombo(combo: string): string {
  // Translates "Ctrl+Shift+S" → "^+s", "Alt+Tab" → "%{TAB}", "Enter" → "{ENTER}", etc.
  const parts = combo.split("+").map((p) => p.trim());
  let modifiers = "";
  const specialMap: Record<string, string> = {
    enter: "{ENTER}", esc: "{ESC}", escape: "{ESC}", tab: "{TAB}",
    backspace: "{BACKSPACE}", delete: "{DELETE}", del: "{DELETE}",
    up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}",
    home: "{HOME}", end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}",
    space: " ",
  };
  let key = "";
  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === "ctrl" || low === "control") modifiers += "^";
    else if (low === "alt") modifiers += "%";
    else if (low === "shift") modifiers += "+";
    else if (low === "win" || low === "windows" || low === "cmd" || low === "meta") {
      // Win/Cmd not directly supported by SendKeys; emulate via ^{ESC} (opens Start menu on Win)
      key += "^{ESC}";
    } else if (specialMap[low]) {
      key += specialMap[low];
    } else if (/^f\d{1,2}$/i.test(part)) {
      key += `{${part.toUpperCase()}}`;
    } else if (part.length === 1) {
      key += part;
    } else {
      // unknown — pass through wrapped
      key += `{${part.toUpperCase()}}`;
    }
  }
  return modifiers + key;
}

ipcMain.handle("tool:press_keys", async (_e, combo: string) => {
  const platform = process.platform;
  if (platform === "win32") {
    const seq = translateKeyCombo(String(combo || "")).replace(/'/g, "''");
    const ps = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${seq}')`;
    return runShell(`powershell -NoProfile -Command "${ps}"`);
  } else if (platform === "linux") {
    // xdotool translation: best-effort. Replace "+" with "+" already works.
    const xdoCombo = String(combo || "").replace(/Win\+/gi, "super+").replace(/\s+/g, "");
    return runShell(`xdotool key ${xdoCombo}`);
  } else if (platform === "darwin") {
    return { ok: false, error: "press_keys on macOS not implemented" };
  }
  return { ok: false, error: "unsupported platform" };
});

ipcMain.handle("tool:mouse_click", async (_e, args: { x: number; y: number; button?: "left" | "right"; double?: boolean }) => {
  const { x, y, button = "left", double = false } = args || ({} as any);
  if (typeof x !== "number" || typeof y !== "number") {
    return { ok: false, error: "x and y are required numbers" };
  }
  if (process.platform === "win32") {
    const down = button === "right" ? 0x0008 : 0x0002;
    const up = button === "right" ? 0x0010 : 0x0004;
    const dbl = double ? `[U32]::mouse_event(${down}, 0, 0, 0, 0); [U32]::mouse_event(${up}, 0, 0, 0, 0); Start-Sleep -Milliseconds 60; ` : "";
    const ps = `
Add-Type -AssemblyName System.Windows.Forms;
Add-Type -Name U32 -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);';
[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x|0}, ${y|0});
Start-Sleep -Milliseconds 30;
${dbl}[W.U32]::mouse_event(${down}, 0, 0, 0, 0);
[W.U32]::mouse_event(${up}, 0, 0, 0, 0);
`.replace(/\n/g, " ").replace(/"/g, '\\"');
    return runShell(`powershell -NoProfile -Command "${ps}"`);
  } else if (process.platform === "linux") {
    const btn = button === "right" ? 3 : 1;
    const dbl = double ? ` --repeat 2 --delay 40` : "";
    return runShell(`xdotool mousemove ${x|0} ${y|0} click${dbl} ${btn}`);
  }
  return { ok: false, error: "unsupported platform" };
});

ipcMain.handle("tool:mouse_move", async (_e, args: { x: number; y: number }) => {
  const { x, y } = args || ({} as any);
  if (typeof x !== "number" || typeof y !== "number") {
    return { ok: false, error: "x and y are required numbers" };
  }
  if (process.platform === "win32") {
    const ps = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x|0}, ${y|0})`;
    return runShell(`powershell -NoProfile -Command "${ps}"`);
  } else if (process.platform === "linux") {
    return runShell(`xdotool mousemove ${x|0} ${y|0}`);
  }
  return { ok: false, error: "unsupported platform" };
});

ipcMain.handle("tool:wait", async (_e, args: { ms: number }) => {
  const ms = Math.max(0, Math.min(20000, Number(args?.ms) || 0));
  await new Promise((r) => setTimeout(r, ms));
  return { ok: true, waited: ms };
});

// ---- IPC: screenshot (vision) ----
ipcMain.handle("tool:screenshot", async () => {
  try {
    const primary = screen.getPrimaryDisplay();
    const { width, height } = primary.size;
    const scale = Math.min(1, 1280 / width);
    const thumbW = Math.round(width * scale);
    const thumbH = Math.round(height * scale);
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: thumbW, height: thumbH },
    });
    if (!sources.length) return { ok: false, error: "no screen sources" };
    const img = sources[0].thumbnail;
    const b64 = img.toJPEG(70).toString("base64");
    return { ok: true, dataUrl: `data:image/jpeg;base64,${b64}` };
  } catch (e: any) {
    console.error("Screenshot failed:", e);
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("tool:list_windows", async () => {
  try {
    if (process.platform === "win32") {
      const r = await runShell(
        `powershell -NoProfile -Command "Get-Process | Where-Object {$_.MainWindowTitle -ne ''} | Select-Object MainWindowTitle, ProcessName | ConvertTo-Json -Compress"`
      );
      if (!r.ok) return { ok: false, error: r.stderr };
      let parsed: any;
      try { parsed = JSON.parse(r.stdout || "[]"); } catch { parsed = []; }
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const windows = arr.map((w) => ({ title: w?.MainWindowTitle ?? "", process: w?.ProcessName ?? "" }));
      return { ok: true, windows };
    } else {
      const r = await runShell("wmctrl -l");
      const lines = (r.stdout || "").split("\n").filter((l) => l.trim());
      const windows = lines.map((l) => {
        const parts = l.split(/\s+/);
        const title = parts.slice(3).join(" ");
        return { title, process: "" };
      });
      return { ok: true, windows };
    }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("tool:focus_window", async (_e, title: string) => {
  try {
    const safeTitle = String(title).replace(/'/g, "''");
    if (process.platform === "win32") {
      const r = await runShell(
        `powershell -NoProfile -Command "$w = New-Object -ComObject WScript.Shell; $null = $w.AppActivate('${safeTitle}')"`
      );
      return { ok: r.ok, error: r.ok ? undefined : r.stderr };
    } else {
      const r = await runShell(`wmctrl -a "${title}"`);
      return { ok: r.ok, error: r.ok ? undefined : r.stderr };
    }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
});

const execAsync = promisify(exec);

// ---- IPC: OpenClaw integration ----
ipcMain.handle("openclaw:status", async () => {
  try {
    const { stdout } = await execAsync("openclaw gateway status --json", { timeout: 5000, windowsHide: true, encoding: "utf8" } as any);
    let parsed: any = {};
    try { parsed = JSON.parse(String(stdout)); } catch {}
    return {
      installed: true,
      running: !!(parsed.running || parsed.status === "running"),
      port: parsed.port,
      url: parsed.url || (parsed.port ? `http://127.0.0.1:${parsed.port}/v1` : undefined),
      token: process.env.OPENCLAW_GATEWAY_TOKEN || undefined,
    };
  } catch {
    return { installed: false, running: false };
  }
});

ipcMain.handle("openclaw:install", async (e, args: { openaiKey: string; port?: number }) => {
  const port = args.port || 18789;
  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, "scripts", "install-openclaw.ps1")
    : path.join(__dirname, "..", "build", "scripts", "install-openclaw.ps1");
  if (!fs.existsSync(scriptPath)) {
    return { ok: false, error: `Install script not found at ${scriptPath}` };
  }
  return new Promise((resolve) => {
    const child = spawn(
      "powershell",
      [
        "-NoProfile", "-ExecutionPolicy", "Bypass",
        "-File", scriptPath,
        "-OpenAIKey", args.openaiKey,
        "-Port", String(port),
      ],
      { windowsHide: true }
    );
    let lastDone: any = null;
    let lastError: any = null;
    const handleLine = (line: string) => {
      const s = line.trim();
      if (!s) return;
      try {
        const obj = JSON.parse(s);
        if (obj.event === "done") lastDone = obj;
        if (obj.event === "error") lastError = obj;
      } catch {}
      e.sender.send("openclaw:install:log", s);
    };
    let buf = "";
    const onData = (d: Buffer) => {
      buf += d.toString();
      const parts = buf.split(/\r?\n/);
      buf = parts.pop() || "";
      for (const p of parts) handleLine(p);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("close", (code) => {
      if (buf.trim()) handleLine(buf);
      if (lastDone) resolve({ ok: true, url: lastDone.url, token: lastDone.token });
      else resolve({ ok: false, error: lastError?.message || `exit ${code}` });
    });
    child.on("error", (err) => resolve({ ok: false, error: String(err) }));
  });
});

ipcMain.handle("openclaw:start", async () => {
  const tries: string[] = [];
  const probe = async () => {
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch("http://127.0.0.1:18789/v1/models", { method: "GET" });
        // Any HTTP response (even 401) means the gateway is listening.
        if (r.status >= 200 && r.status < 500) return "probe";
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return null;
  };

  try {
    await execAsync("openclaw gateway install --force", { timeout: 5000, windowsHide: true } as any);
    tries.push("install");
  } catch {}

  try {
    await execAsync("openclaw gateway restart", { timeout: 5000, windowsHide: true } as any);
    tries.push("restart");
  } catch {}

  const cp = spawn("openclaw", ["gateway", "--port", "18789"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    shell: process.platform === "win32",
  });
  cp.unref();
  tries.push("spawn");

  const strategy = await probe();
  if (strategy) return { ok: true, strategy };

  return { ok: false, strategy: tries.join(", "), error: "gateway not responding" };
});

ipcMain.handle("openclaw:stop", async () => {
  try {
    await execAsync("openclaw gateway stop", { timeout: 5000, windowsHide: true } as any);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("openclaw:get_env_token", async () => {
  try {
    const { stdout } = await execAsync(
      `powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('OPENCLAW_GATEWAY_TOKEN','User')"`,
      { timeout: 5000, windowsHide: true, encoding: "utf8" } as any
    );
    return { ok: true, token: String(stdout || "").trim() };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("openclaw:doctor", async () => {
  try {
    const r = await execAsync("openclaw doctor --fix", {
      timeout: 60000,
      windowsHide: true,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    } as any);
    return { ok: true, output: String(r.stdout || "") + (r.stderr ? "\n[stderr]\n" + String(r.stderr) : "") };
  } catch (e: any) {
    const out = (e?.stdout ? String(e.stdout) : "") + (e?.stderr ? "\n[stderr]\n" + String(e.stderr) : "");
    return { ok: false, error: String(e?.message || e), output: out };
  }
});

// ---- IPC: VAD asset path (avoids asar dynamic-import issues) ----
ipcMain.handle("app:get_vad_base_url", () => {
  // In packaged builds we asarUnpack dist/vad — resolve to the unpacked dir
  // on disk, so dynamic import of *.mjs / *.wasm works via plain file://.
  let dir: string;
  if (app.isPackaged) {
    const appPath = app.getAppPath(); // ...\resources\app.asar
    const unpacked = appPath.replace("app.asar", "app.asar.unpacked");
    dir = path.join(unpacked, "dist", "vad");
  } else {
    dir = path.join(__dirname, "dist", "vad");
  }
  return pathToFileURL(dir).href;
});

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});