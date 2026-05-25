import { contextBridge, ipcRenderer } from "electron";

const api = {
  getVadBaseUrl: () => ipcRenderer.invoke("app:get_vad_base_url") as Promise<string>,
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (s: Record<string, unknown>) => ipcRenderer.invoke("settings:set", s),
  },
  window: {
    minimize: () => ipcRenderer.send("window:minimize"),
    maximize: () => ipcRenderer.send("window:maximize"),
    close: () => ipcRenderer.send("window:close"),
  },
  tools: {
    runShell: (cmd: string) => ipcRenderer.invoke("tool:run_shell", cmd),
    openApp: (name: string) => ipcRenderer.invoke("tool:open_app", name),
    openUrl: (url: string) => ipcRenderer.invoke("tool:open_url", url),
    typeText: (text: string) => ipcRenderer.invoke("tool:type_text", text),
    pressKeys: (combo: string) => ipcRenderer.invoke("tool:press_keys", combo),
    mouseClick: (args: { x: number; y: number; button?: "left" | "right"; double?: boolean }) =>
      ipcRenderer.invoke("tool:mouse_click", args),
    mouseMove: (args: { x: number; y: number }) =>
      ipcRenderer.invoke("tool:mouse_move", args),
    wait: (ms: number) => ipcRenderer.invoke("tool:wait", { ms }),
    screenshot: () => ipcRenderer.invoke("tool:screenshot"),
    listWindows: () => ipcRenderer.invoke("tool:list_windows"),
    focusWindow: (title: string) => ipcRenderer.invoke("tool:focus_window", title),
  },
  openclaw: {
    status: () => ipcRenderer.invoke("openclaw:status"),
    install: (args: { openaiKey: string; port?: number }) => ipcRenderer.invoke("openclaw:install", args),
    start: () => ipcRenderer.invoke("openclaw:start"),
    stop: () => ipcRenderer.invoke("openclaw:stop"),
    doctor: () => ipcRenderer.invoke("openclaw:doctor"),
    getEnvToken: () => ipcRenderer.invoke("openclaw:get_env_token"),
    onLog: (cb: (line: string) => void) => {
      const handler = (_: unknown, line: string) => cb(line);
      ipcRenderer.on("openclaw:install:log", handler);
      return () => ipcRenderer.removeListener("openclaw:install:log", handler);
    },
  },
};

contextBridge.exposeInMainWorld("jarvis", api);
export type JarvisAPI = typeof api;
