import { useEffect, useState } from "react";
import { PROVIDER_PRESETS, type ProviderId, chatComplete } from "./llm";

export type SettingsShape = {
  provider: ProviderId;
  apiKey: string;
  endpoint: string;
  model: string;

  sttEndpoint: string;
  sttApiKey: string;
  sttModel: string;

  ttsEndpoint: string;
  ttsApiKey: string;
  ttsModel: string;
  ttsVoice: string;

  systemPrompt: string;
  wakeWords: string;
  continuousMode: boolean;
  conversationWindowSec: number;

  voice: string;
  language: string;

  openclawEnabled: boolean;
  openclawUrl: string;
  openclawToken: string;
};

interface Props {
  settings: SettingsShape;
  onChange: (s: SettingsShape) => void;
  onClose: () => void;
}

const TTS_VOICES = ["onyx", "echo", "fable", "alloy", "nova", "shimmer", "ash", "ballad", "coral", "sage"];

export default function SettingsModal({ settings, onChange, onClose }: Props) {
  const [draft, setDraft] = useState<SettingsShape>(settings);
  const [testStatus, setTestStatus] = useState("");
  const [openclawLog, setOpenclawLog] = useState<string[]>([]);
  const [openclawBusy, setOpenclawBusy] = useState(false);
  const [openclawStatus, setOpenclawStatus] = useState<{ installed: boolean; running: boolean } | null>(null);

  useEffect(() => setDraft(settings), [settings]);

  // Subscribe to install logs once
  useEffect(() => {
    const w = (window as any).jarvis;
    if (!w?.openclaw?.onLog) return;
    const off = w.openclaw.onLog((line: string) => {
      setOpenclawLog((l) => [...l, line].slice(-200));
      // Belt-and-braces: also parse "done" event directly
      try {
        const parsed = JSON.parse(line);
        if (parsed.event === "done") {
          setDraft((d) => ({
            ...d,
            openclawEnabled: true,
            openclawUrl: parsed.url || d.openclawUrl,
            openclawToken: parsed.token || d.openclawToken,
          }));
        }
      } catch {}
    });
    refreshStatus();
    return () => { try { off(); } catch {} };
  }, []);

  const refreshStatus = async () => {
    try {
      const w = (window as any).jarvis;
      const s = await w?.openclaw?.status?.();
      if (s) {
        setOpenclawStatus(s);
        if (s.running) {
          const url = s.url || "http://127.0.0.1:18789/v1";
          let tok = s.token || "";
          if (!tok) {
            try { const r = await w?.openclaw?.getEnvToken?.(); tok = r?.token || ""; } catch {}
          }
          setDraft((d) => ({
            ...d,
            openclawUrl: d.openclawUrl || url,
            openclawToken: d.openclawToken || tok,
          }));
        }
      }
    } catch {}
  };

  const update = <K extends keyof SettingsShape>(k: K, v: SettingsShape[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
  };

  const save = () => { onChange(draft); onClose(); };

  const preset = PROVIDER_PRESETS.find((p) => p.id === draft.provider);

  const selectProvider = (id: ProviderId) => {
    const p = PROVIDER_PRESETS.find((x) => x.id === id);
    setDraft((d) => ({
      ...d,
      provider: id,
      endpoint: id === "custom" ? d.endpoint || "" : p?.endpoint || d.endpoint,
      model: id === "custom" ? d.model : p?.defaultModel || d.model,
    }));
  };

  const testConnection = async () => {
    setTestStatus("⏳ Тестирую…");
    try {
      const reply = await chatComplete({
        kind: preset?.kind ?? "openai",
        endpoint: draft.endpoint,
        apiKey: draft.apiKey,
        model: draft.model,
        messages: [
          { role: "system", content: "Reply with the single word: pong" },
          { role: "user", content: "ping" },
        ],
      });
      setTestStatus(`✓ Ответ: ${reply.slice(0, 30)}`);
    } catch (e: any) {
      setTestStatus(`✗ ${String(e?.message || e).slice(0, 90)}`);
    }
  };

  const installOpenClaw = async () => {
    const w = (window as any).jarvis;
    if (!w?.openclaw?.install) return;
    const key = draft.sttApiKey || draft.apiKey; // reuse OpenAI key if present
    if (!key.startsWith("sk-")) {
      setOpenclawLog((l) => [...l, "⚠ Нужен валидный OpenAI ключ (sk-...). Заполни STT или Chat ключ и нажми снова."]);
      return;
    }
    setOpenclawBusy(true);
    setOpenclawLog(["▶ Запускаю установку OpenClaw…"]);
    try {
      const res = await w.openclaw.install({ openaiKey: key, port: 18789 });
      if (res.ok) {
        setOpenclawLog((l) => [...l, `✓ Готово. URL: ${res.url}`]);
        setDraft((d) => ({
          ...d,
          openclawEnabled: true,
          openclawUrl: res.url || d.openclawUrl,
          openclawToken: res.token || d.openclawToken,
        }));
      } else {
        setOpenclawLog((l) => [...l, `✗ Ошибка: ${res.error}`]);
      }
    } catch (e: any) {
      setOpenclawLog((l) => [...l, `✗ ${String(e?.message || e)}`]);
    }
    setOpenclawBusy(false);
    refreshStatus();
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal">
        <div className="modal-head">
          <h2>Настройки</h2>
          <button className="btn ghost" onClick={onClose}>×</button>
        </div>

        <div className="modal-body">

          {/* ===== OpenClaw ===== */}
          <section>
            <h3>OpenClaw — Агент-движок (рекомендуется)</h3>
            <label className="row toggle">
              <input
                type="checkbox"
                checked={draft.openclawEnabled}
                onChange={(e) => update("openclawEnabled", e.target.checked)}
              />
              <span>Использовать OpenClaw как backend для чата</span>
            </label>
            <div className="row-2col">
              <label className="row">
                <span>URL гейтвея</span>
                <input
                  value={draft.openclawUrl}
                  onChange={(e) => update("openclawUrl", e.target.value)}
                  placeholder="http://127.0.0.1:18789/v1"
                />
              </label>
              <label className="row">
                <span>Token</span>
                <input
                  type="password"
                  value={draft.openclawToken}
                  onChange={(e) => update("openclawToken", e.target.value)}
                  placeholder="(будет заполнен автоматически)"
                />
              </label>
            </div>
            <div className="row-actions">
              <button className="btn primary" onClick={installOpenClaw} disabled={openclawBusy}>
                {openclawBusy ? "Устанавливаю…" : "Установить и настроить OpenClaw"}
              </button>
              <button className="btn" disabled={openclawBusy || !draft.openclawUrl} onClick={async () => {
                const w = (window as any).jarvis;
                if (!w?.openclaw?.start) return;
                setOpenclawBusy(true);
                setOpenclawLog((l) => [...l, "▶ Запускаю OpenClaw…"]);
                try {
                  const res = await w.openclaw.start();
                  setOpenclawLog((l) => [
                    ...l,
                    `${res?.ok ? "✓ Запущен" : "✗ Не удалось запустить"}${res?.strategy ? " — " + res.strategy : ""}${res?.error ? " — " + res.error : ""}`,
                  ]);
                } catch (e: any) {
                  setOpenclawLog((l) => [...l, `✗ ${String(e?.message || e)}`]);
                }
                setOpenclawBusy(false);
                refreshStatus();
              }}>Запустить</button>
              <button className="btn" onClick={async () => {
                const w = (window as any).jarvis;
                if (!w?.openclaw?.doctor) return;
                setOpenclawLog((l) => [...l, "▶ Диагностика OpenClaw…"]);
                try {
                  const res = await w.openclaw.doctor();
                  const head = res?.ok ? "✓ Доктор:" : "✗ Доктор:";
                  const body = String(res?.output || res?.error || "").slice(0, 600);
                  setOpenclawLog((l) => [...l, `${head} ${body}`]);
                } catch (e: any) {
                  setOpenclawLog((l) => [...l, `✗ ${String(e?.message || e)}`]);
                }
              }}>Диагностика</button>
              <span className="test-status">
                {openclawStatus?.running ? "✓ Запущен" : openclawStatus?.installed ? "Установлен, не запущен" : "Не установлен"}
              </span>
            </div>
            {openclawLog.length > 0 && (
              <div className="install-log">
                {openclawLog.map((l, i) => <div key={i}>{l}</div>)}
              </div>
            )}
            <div className="row hint">
              OpenClaw — локальный агент-фреймворк (порт 18789). Подключается к OpenAI/Anthropic, выполняет твои тулы.
              Если включён — JARVIS отправляет чат-запросы туда. Скрипт сам поставит npm-пакет, сгенерирует токен и запустит демона.
            </div>
          </section>

          {/* ===== Chat provider ===== */}
          <section>
            <h3>Чат — LLM-провайдер</h3>
            <label className="row">
              <span>Провайдер</span>
              <select value={draft.provider} onChange={(e) => selectProvider(e.target.value as ProviderId)}>
                {PROVIDER_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </label>
            <label className="row">
              <span>Endpoint</span>
              <input
                value={draft.endpoint}
                onChange={(e) => update("endpoint", e.target.value)}
                placeholder="https://api.example.com/v1"
                disabled={draft.openclawEnabled}
              />
            </label>
            <label className="row">
              <span>API ключ</span>
              <input
                type="password"
                value={draft.apiKey}
                onChange={(e) => update("apiKey", e.target.value)}
                placeholder="sk-..."
                disabled={draft.openclawEnabled}
              />
            </label>
            <label className="row">
              <span>Модель</span>
              {preset && preset.models && preset.models.length > 0 ? (
                <select value={draft.model} onChange={(e) => update("model", e.target.value)}>
                  {[...new Set([draft.model, ...preset.models].filter(Boolean))].map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              ) : (
                <input value={draft.model} onChange={(e) => update("model", e.target.value)} placeholder="gpt-4o" />
              )}
            </label>
            <div className="row-actions">
              <button className="btn" onClick={testConnection}>Проверить связь</button>
              <span className="test-status">{testStatus}</span>
            </div>
          </section>

          {/* ===== STT ===== */}
          <section>
            <h3>Распознавание речи (STT, Whisper)</h3>
            <label className="row">
              <span>Endpoint</span>
              <input value={draft.sttEndpoint} onChange={(e) => update("sttEndpoint", e.target.value)} placeholder="https://api.openai.com/v1" />
            </label>
            <label className="row">
              <span>API ключ</span>
              <input type="password" value={draft.sttApiKey} onChange={(e) => update("sttApiKey", e.target.value)} placeholder="sk-..." />
            </label>
            <label className="row">
              <span>Модель</span>
              <input value={draft.sttModel} onChange={(e) => update("sttModel", e.target.value)} placeholder="whisper-1" />
            </label>
          </section>

          {/* ===== TTS ===== */}
          <section>
            <h3>Синтез речи (TTS)</h3>
            <label className="row">
              <span>Endpoint</span>
              <input value={draft.ttsEndpoint} onChange={(e) => update("ttsEndpoint", e.target.value)} placeholder="https://api.openai.com/v1" />
            </label>
            <label className="row">
              <span>API ключ</span>
              <input type="password" value={draft.ttsApiKey} onChange={(e) => update("ttsApiKey", e.target.value)} placeholder="sk-..." />
            </label>
            <div className="row-2col">
              <label className="row">
                <span>Модель</span>
                <select value={draft.ttsModel} onChange={(e) => update("ttsModel", e.target.value)}>
                  <option value="tts-1-hd">tts-1-hd (качество)</option>
                  <option value="tts-1">tts-1 (быстрее)</option>
                  <option value="gpt-4o-mini-tts">gpt-4o-mini-tts</option>
                </select>
              </label>
              <label className="row">
                <span>Голос</span>
                <select value={draft.ttsVoice} onChange={(e) => update("ttsVoice", e.target.value)}>
                  {TTS_VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
            </div>
            <div className="row hint">«onyx» — глубокий мужской, ближе всего к JARVIS из фильмов.</div>
          </section>

          {/* ===== Voice behavior ===== */}
          <section>
            <h3>Голосовой режим</h3>
            <label className="row">
              <span>Wake-words (через запятую)</span>
              <input value={draft.wakeWords} onChange={(e) => update("wakeWords", e.target.value)} placeholder="джарвис,jarvis" />
            </label>
            <div className="row-2col">
              <label className="row">
                <span>Язык распознавания</span>
                <select value={draft.language} onChange={(e) => update("language", e.target.value)}>
                  <option value="ru-RU">Русский</option>
                  <option value="en-US">English (US)</option>
                  <option value="uk-UA">Українська</option>
                </select>
              </label>
              <label className="row">
                <span>Окно «разговора», сек</span>
                <input type="number" value={draft.conversationWindowSec}
                  onChange={(e) => update("conversationWindowSec", parseInt(e.target.value) || 0)} />
              </label>
            </div>
          </section>

          {/* ===== Personality ===== */}
          <section>
            <h3>Личность</h3>
            <label className="row">
              <span>Системный промпт</span>
              <textarea
                value={draft.systemPrompt}
                onChange={(e) => update("systemPrompt", e.target.value)}
                rows={6}
              />
            </label>
          </section>
        </div>

        <div className="modal-foot">
          <button className="btn ghost" onClick={onClose}>Отмена</button>
          <button className="btn primary" onClick={save}>Сохранить</button>
        </div>
      </div>
    </div>
  );
}
