import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Orb from "./Orb";
import { PushToTalk, AlwaysListener, TTS, transcribe, stripWakeWord } from "./voice";
import { runAgent, type AgentStep, type ChatMessage } from "./llm";
import SettingsModal, { type SettingsShape } from "./Settings";

type OrbState = "idle" | "wake" | "listening" | "thinking" | "speaking";

const DEFAULTS: SettingsShape = {
  provider: "omniroute-hosted",
  apiKey: "",
  endpoint: "https://freelance-gid.online/v1",
  model: "openai/gpt-4o",

  sttEndpoint: "https://api.openai.com/v1",
  sttApiKey: "",
  sttModel: "whisper-1",

  ttsEndpoint: "https://api.openai.com/v1",
  ttsApiKey: "",
  ttsModel: "tts-1-hd",
  ttsVoice: "onyx",

  systemPrompt:
    "Ты — JARVIS, личный AI-помощник на ПК пользователя (Windows). " +
    "Отвечай кратко, по делу, в стиле спокойного дворецкого. Без markdown — только проза. " +
    "Инструменты: open_app (открыть приложение), run_shell (команда cmd), type_text (ввести текст в активное окно), " +
    "press_keys (горячая клавиша), mouse_click/mouse_move/wait (точечные действия), focus_window, list_windows, screenshot, get_system_info. " +
    "ОСОБО ВАЖНО: для любых **сложных** действий внутри приложения (отправить сообщение в Telegram, " +
    "заполнить форму, найти контакт, переключить вкладку, нажать кнопку в UI) — НЕ пытайся делать это " +
    "набором одиночных кликов, а вызови инструмент gui_task с понятной инструкцией. " +
    "Он сам поэтапно посмотрит на экран и сделает всё что нужно. " +
    "Когда пользователь просит сделать действие — делай, не задавай лишних вопросов. " +
    "После выполнения коротко сообщи результат.",

  wakeWords: "джарвис,jarvis",
  continuousMode: false,
  conversationWindowSec: 30,

  voice: "",
  language: "ru-RU",

  openclawEnabled: false,
  openclawUrl: "http://127.0.0.1:18789/v1",
  openclawToken: "",
};

export default function App() {
  const [settings, setSettings] = useState<SettingsShape>(DEFAULTS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [state, setState] = useState<OrbState>("idle");
  const [level, setLevel] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toolTrail, setToolTrail] = useState<string[]>([]);
  const [streaming, setStreaming] = useState<string>("");

  // Continuous (always-on) listening state
  const [continuousOn, setContinuousOn] = useState(false);
  // Within this window after wake-word, follow-ups don't need the wake-word
  const conversationUntil = useRef<number>(0);

  const pttRef = useRef<PushToTalk | null>(null);
  const listenerRef = useRef<AlwaysListener | null>(null);
  const ttsRef = useRef<TTS | null>(null);
  const cancelRef = useRef<AbortController | null>(null);
  const streamBufRef = useRef<string>("");
  const ttsCfgRef = useRef<any>(null);

  // ---- init ----
  useEffect(() => {
    (async () => {
      try {
        const w = (window as any).jarvis;
        if (w?.settings?.get) {
          const s = await w.settings.get();
          if (s && typeof s === "object") {
            const merged = { ...DEFAULTS, ...s };
            setSettings(merged);
            // If OpenClaw is the active backend but gateway isn't responding,
            // ask main to start it in the background.
            if (merged.openclawEnabled && merged.openclawUrl) {
              (async () => {
                try {
                  const ctrl = new AbortController();
                  const t = setTimeout(() => ctrl.abort(), 2000);
                  const ping = await fetch(merged.openclawUrl + "/models", {
                    headers: merged.openclawToken
                      ? { Authorization: `Bearer ${merged.openclawToken}` }
                      : {},
                    signal: ctrl.signal,
                  }).catch(() => null);
                  clearTimeout(t);
                  if (!ping || !ping.ok) {
                    (window as any).jarvis?.openclaw?.start?.();
                  }
                } catch {
                  (window as any).jarvis?.openclaw?.start?.();
                }
              })();
            }
            if (!merged.apiKey && !merged.openclawEnabled) setSettingsOpen(true);
          } else {
            setSettingsOpen(true);
          }
        }
      } catch {}
    })();
    pttRef.current = new PushToTalk();
    listenerRef.current = new AlwaysListener();
    ttsRef.current = new TTS();
    return () => {
      pttRef.current?.cancel();
      listenerRef.current?.stop();
      ttsRef.current?.stop();
    };
  }, []);

  // Expose settings to non-React modules (tools.ts -> guiAgent).
  useEffect(() => {
    (window as any).__jarvisSettings = settings;
  }, [settings]);

  // Ctrl+, opens settings
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const saveSettings = useCallback(async (s: SettingsShape) => {
    setSettings(s);
    try { await (window as any).jarvis?.settings?.set?.(s); } catch {}
  }, []);

  // ---- effective LLM endpoint (OpenClaw or normal) ----
  const llmConfig = useMemo(() => {
    if (settings.openclawEnabled && settings.openclawUrl) {
      return {
        endpoint: settings.openclawUrl,
        apiKey: settings.openclawToken || "x",
        model: settings.model || "gpt-4o",
      };
    }
    return {
      endpoint: settings.endpoint,
      apiKey: settings.apiKey,
      model: settings.model,
    };
  }, [settings]);

  // ---- the brain: send text → agent → speak ----
  const handleQuery = useCallback(async (text: string) => {
    text = text.trim();
    if (!text) return;
    setError(null);
    setToolTrail([]);
    setInput("");

    const userMsg: ChatMessage = { role: "user", content: text };
    const history: ChatMessage[] = [
      { role: "system", content: settings.systemPrompt },
      ...messages,
      userMsg,
    ];
    setMessages((m) => [...m, userMsg]);
    setState("thinking");

    cancelRef.current?.abort();
    cancelRef.current = new AbortController();
    streamBufRef.current = "";
    setStreaming("");
    ttsCfgRef.current = {
      endpoint: settings.ttsEndpoint,
      apiKey: settings.ttsApiKey,
      model: settings.ttsModel,
      voice: settings.ttsVoice,
      language: settings.language,
      fallbackVoice: settings.voice,
    };

    try {
      const reply = await runAgent({
        endpoint: llmConfig.endpoint,
        apiKey: llmConfig.apiKey,
        model: llmConfig.model,
        messages: history,
        signal: cancelRef.current.signal,
        onStep: (step: AgentStep) => {
          if (step.kind === "tool_start") {
            setToolTrail((t) => [...t, `▶ ${step.label}`]);
          } else if (step.kind === "tool_result") {
            setToolTrail((t) => [...t.slice(0, -1), `${step.ok ? "✓" : "✗"} ${step.name} — ${step.brief}`]);
          } else if (step.kind === "delta") {
            streamBufRef.current += step.text;
            setStreaming(streamBufRef.current);
            const re = /([^.!?…]+[.!?…]+\s+)/g;
            let match: RegExpExecArray | null;
            let lastIdx = 0;
            while ((match = re.exec(streamBufRef.current)) !== null) {
              ttsRef.current?.enqueue(match[0].trim(), ttsCfgRef.current);
              lastIdx = re.lastIndex;
            }
            if (lastIdx > 0) {
              streamBufRef.current = streamBufRef.current.slice(lastIdx);
            }
          }
        },
      });

      const assistantMsg: ChatMessage = { role: "assistant", content: reply };
      setMessages((m) => [...m, assistantMsg]);

      // Flush any trailing text (no terminator) into the TTS queue.
      if (streamBufRef.current.trim()) {
        ttsRef.current?.enqueue(streamBufRef.current.trim(), ttsCfgRef.current);
        streamBufRef.current = "";
      }
      setStreaming("");
      setState("speaking");
      // Wait until the TTS queue drains before going idle.
      await new Promise<void>((resolve) => {
        const tick = () => {
          if (!ttsRef.current?.isBusy?.()) { resolve(); return; }
          setTimeout(tick, 150);
        };
        tick();
      });
      setState(continuousOn ? "wake" : "idle");
      setLevel(0);

      // Open a conversation window so follow-ups don't need the wake-word.
      conversationUntil.current = Date.now() + (settings.conversationWindowSec || 0) * 1000;
    } catch (e: any) {
      console.error(e);
      setError(String(e?.message || e));
      setState("idle");
      setLevel(0);
    }
  }, [messages, settings, llmConfig, continuousOn]);

  // ---- push-to-talk (mic button) ----
  const onMicClick = useCallback(async () => {
    if (!pttRef.current) return;
    if (state === "listening") {
      // stop and transcribe
      const blob = await pttRef.current.stop();
      setState("thinking");
      setLevel(0);
      if (!blob) { setState("idle"); return; }
      if (!settings.sttApiKey || !settings.sttEndpoint) {
        setError("Заполни STT endpoint и ключ в настройках (⚙)");
        setState("idle");
        return;
      }
      try {
        const text = await transcribe(blob, {
          endpoint: settings.sttEndpoint,
          apiKey: settings.sttApiKey,
          model: settings.sttModel,
          language: (settings.language || "ru").slice(0, 2),
        });
        if (text) handleQuery(text);
        else setState("idle");
      } catch (e: any) {
        setError(String(e?.message || e));
        setState("idle");
      }
    } else {
      try {
        setError(null);
        await pttRef.current.start((l) => setLevel(l));
        setState("listening");
      } catch (e: any) {
        setError("Микрофон: " + String(e?.message || e));
      }
    }
  }, [state, settings, handleQuery]);

  // ---- continuous (always-on with wake-word) ----
  const toggleContinuous = useCallback(async () => {
    if (continuousOn) {
      await listenerRef.current?.stop();
      setContinuousOn(false);
      setState("idle");
      setLevel(0);
      return;
    }
    if (!settings.sttApiKey) {
      setError("Заполни STT ключ в настройках");
      return;
    }
    const wakeList = settings.wakeWords.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
    let vadBase = "./vad/";
    try {
      const got = await (window as any).jarvis?.getVadBaseUrl?.();
      if (typeof got === "string" && got) vadBase = got;
    } catch {}
    await listenerRef.current?.start(
      {
        endpoint: settings.sttEndpoint,
        apiKey: settings.sttApiKey,
        model: settings.sttModel,
        language: (settings.language || "ru").slice(0, 2),
        baseAssetPath: vadBase,
      },
      {
        onLevel: (l) => setLevel(l),
        onSpeechStart: () => setState((s) => (s === "wake" ? "listening" : s)),
        onTranscript: (text) => {
          const inWindow = Date.now() < conversationUntil.current;
          const { matched, cleaned } = stripWakeWord(text, wakeList);
          if (matched || inWindow) {
            handleQuery(cleaned);
          } else {
            // ignore
            setState("wake");
          }
        },
        onError: (msg) => {
          setError("VAD: " + msg);
          setContinuousOn(false);
          setState("idle");
        },
      }
    );
    setContinuousOn(true);
    setState("wake");
  }, [continuousOn, settings, handleQuery]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim()) handleQuery(input);
  };

  const statusText = useMemo(() => {
    if (continuousOn && state === "wake") return `Жду «${settings.wakeWords.split(",")[0]}…»`;
    switch (state) {
      case "listening": return "Слушаю…";
      case "thinking": return "Думаю…";
      case "speaking": return "Отвечаю…";
      default: return "Готов";
    }
  }, [state, continuousOn, settings.wakeWords]);

  return (
    <div className="app">
      <div className="titlebar">
        <div className="titlebar-drag" />
        <div className="titlebar-title">JARVIS</div>
        <div className="titlebar-buttons">
          <button className="tb-btn" onClick={() => (window as any).jarvis?.window?.minimize?.()} title="Свернуть" aria-label="Minimize">
            <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 6 H9.5" stroke="currentColor" strokeWidth="1.4"/></svg>
          </button>
          <button className="tb-btn" onClick={() => (window as any).jarvis?.window?.maximize?.()} title="Развернуть" aria-label="Maximize">
            <svg width="12" height="12" viewBox="0 0 12 12"><rect x="2.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" strokeWidth="1.2"/></svg>
          </button>
          <button className="tb-btn tb-close" onClick={() => (window as any).jarvis?.window?.close?.()} title="Закрыть" aria-label="Close">
            <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5" stroke="currentColor" strokeWidth="1.4"/></svg>
          </button>
        </div>
      </div>

      <div className="stage">
        <button className="fab-settings" onClick={() => setSettingsOpen(true)} title="Настройки (Ctrl+,)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
          <span>Настройки</span>
        </button>

        <button
          className={"fab-continuous " + (continuousOn ? "on" : "off")}
          onClick={toggleContinuous}
          title="Постоянное прослушивание с wake-word"
        >
          {continuousOn ? "● Слушаю всегда" : "○ Wake-word OFF"}
        </button>

        <div className="orb-wrap">
          <Orb state={state} level={level} />
        </div>
        <div className="status">{statusText}</div>
        {toolTrail.length > 0 && (
          <div className="tool-trail">
            {toolTrail.map((t, i) => <div key={i} className="tool-trail-line">{t}</div>)}
          </div>
        )}
        {error && <div className="error">{error}</div>}
      </div>

      <div className="chatlog">
        {messages.slice(-4).map((m, i) => (
          <div key={i} className={"bubble " + m.role}>
            <div className="role">{m.role === "user" ? "Вы" : "JARVIS"}</div>
            <div className="text">{m.content}</div>
          </div>
        ))}
      </div>

      <form className="composer" onSubmit={onSubmit}>
        <button
          type="button"
          className={"mic " + (state === "listening" ? "active" : "")}
          onClick={onMicClick}
          title={state === "listening" ? "Остановить запись" : "Записать (нажми ещё раз чтобы отправить)"}
          aria-label="Microphone"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="3" width="6" height="12" rx="3"/>
            <path d="M5 11a7 7 0 0 0 14 0"/>
            <line x1="12" y1="18" x2="12" y2="22"/>
          </svg>
        </button>
        <input
          className="text-input"
          placeholder='Скажи или напиши: «Открой Telegram», «Что на экране?»…'
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="send" disabled={!input.trim() || state === "thinking"}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13"/>
            <polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
        </button>
      </form>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={saveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
