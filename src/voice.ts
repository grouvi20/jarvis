// JARVIS voice subsystem.
//
// Two ways to capture audio:
//   1) PushToTalk — rock-solid: start() begins recording, stop() returns the
//      transcript. Used by the mic button. Always available, no extra assets.
//   2) AlwaysListener — VAD-based continuous mode (Silero VAD). Triggers on
//      speech end, transcribes, calls back. Used in continuous mode.
//
// TTS: OpenAI /audio/speech (tts-1-hd, voice=onyx) → plays MP3. Falls back
// to the local SpeechSynthesis API if no key is configured.

// ---------- Shared: Whisper transcription ----------

export type STTConfig = {
  endpoint: string;
  apiKey: string;
  model: string;
  language?: string;
};

export async function transcribe(blob: Blob, cfg: STTConfig): Promise<string> {
  if (!cfg.endpoint || !cfg.apiKey) throw new Error("STT endpoint/key not set");
  const url = cfg.endpoint.replace(/\/+$/, "") + "/audio/transcriptions";
  const fd = new FormData();
  const ext = blob.type.includes("webm") ? "webm" : blob.type.includes("ogg") ? "ogg" : "mp4";
  fd.append("file", blob, `audio.${ext}`);
  fd.append("model", cfg.model || "whisper-1");
  if (cfg.language) fd.append("language", cfg.language);
  fd.append("response_format", "json");
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
    body: fd,
  });
  if (!r.ok) {
    const txt = await r.text().catch(() => "");
    throw new Error(`Whisper ${r.status}: ${txt.slice(0, 200)}`);
  }
  const data = await r.json();
  return String(data.text || "").trim();
}

// ---------- Push-to-talk recorder (the reliable one) ----------

export class PushToTalk {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private ctx: AudioContext | null = null;
  private rafId: number | null = null;
  private levelCb: ((l: number) => void) | null = null;

  async start(onLevel?: (level: number) => void): Promise<void> {
    if (this.mediaRecorder) return;
    this.chunks = [];
    this.levelCb = onLevel ?? null;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });

    // Level metering for the orb
    this.ctx = new AudioContext();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    src.connect(this.analyser);
    const buf = new Uint8Array(this.analyser.frequencyBinCount);
    const tick = () => {
      if (!this.analyser) return;
      this.analyser.getByteTimeDomainData(buf as any);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      this.levelCb?.(Math.min(1, rms * 5.5));
      this.rafId = requestAnimationFrame(tick);
    };
    tick();

    // Recorder
    const mime = pickMimeType();
    this.mediaRecorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.mediaRecorder.start(250);
  }

  async stop(): Promise<Blob | null> {
    return new Promise((resolve) => {
      const finish = () => {
        const mime = this.mediaRecorder?.mimeType || "audio/webm";
        const blob = this.chunks.length ? new Blob(this.chunks, { type: mime }) : null;
        this.cleanup();
        resolve(blob);
      };
      if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
        this.mediaRecorder.onstop = finish;
        this.mediaRecorder.stop();
      } else {
        finish();
      }
    });
  }

  cancel(): void {
    this.cleanup();
  }

  isRecording(): boolean {
    return !!this.mediaRecorder && this.mediaRecorder.state === "recording";
  }

  private cleanup() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.levelCb?.(0);
    this.levelCb = null;
    try { this.mediaRecorder?.stream?.getTracks().forEach((t) => t.stop()); } catch {}
    try { this.stream?.getTracks().forEach((t) => t.stop()); } catch {}
    try { this.ctx?.close(); } catch {}
    this.mediaRecorder = null;
    this.stream = null;
    this.analyser = null;
    this.ctx = null;
  }
}

function pickMimeType(): string | null {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c)) return c;
  }
  return null;
}

// ---------- Always-listening (VAD) — optional, used in continuous mode ----------

export type AlwaysListenerHandlers = {
  onLevel: (l: number) => void;
  onSpeechStart: () => void;
  onTranscript: (text: string) => void;
  onError: (msg: string) => void;
};

export type AlwaysListenerConfig = STTConfig & {
  baseAssetPath?: string;
};

export class AlwaysListener {
  private vad: any = null;
  private h: AlwaysListenerHandlers | null = null;

  isRunning(): boolean { return !!this.vad; }

  async start(cfg: AlwaysListenerConfig, handlers: AlwaysListenerHandlers): Promise<void> {
    if (this.vad) return;
    this.h = handlers;
    const base = cfg.baseAssetPath || "./vad/";
    try {
      const { MicVAD, utils } = await import("@ricky0123/vad-web");
      this.vad = await MicVAD.new({
        positiveSpeechThreshold: 0.55,
        negativeSpeechThreshold: 0.35,
        redemptionMs: 800,
        minSpeechMs: 150,
        preSpeechPadMs: 250,
        baseAssetPath: base,
        onnxWASMBasePath: base,
        onFrameProcessed: (probs: any) => {
          handlers.onLevel(Math.min(1, (probs?.isSpeech ?? 0) * 0.9 + 0.1));
        },
        onSpeechStart: () => handlers.onSpeechStart(),
        onSpeechEnd: async (audio: Float32Array) => {
          try {
            const wavBlob = float32ToWavBlob(audio, 16000);
            const text = await transcribe(wavBlob, cfg);
            if (text) handlers.onTranscript(text);
          } catch (e: any) {
            handlers.onError(String(e?.message || e));
          }
        },
      });
      this.vad.start();
    } catch (e: any) {
      this.h?.onError("VAD init failed: " + String(e?.message || e));
      this.vad = null;
    }
  }

  async stop(): Promise<void> {
    try { this.vad?.pause(); } catch {}
    try { this.vad?.destroy?.(); } catch {}
    this.vad = null;
  }
}

function float32ToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export function stripWakeWord(text: string, wakeWords: string[]): { matched: boolean; cleaned: string } {
  const norm = text.toLowerCase().replace(/[.,!?;:]+/g, " ").trim();
  for (const w of wakeWords) {
    const ww = w.toLowerCase().trim();
    if (!ww) continue;
    if (norm.startsWith(ww)) {
      const rest = norm.slice(ww.length).trim();
      return { matched: true, cleaned: rest || text };
    }
  }
  return { matched: false, cleaned: text };
}

// ---------- TTS ----------

export type TTSConfig = {
  endpoint?: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  language?: string;
  fallbackVoice?: string;
};

export class TTS {
  private audio: HTMLAudioElement | null = null;
  private currentUrl: string | null = null;
  private analyser: AnalyserNode | null = null;
  private ctx: AudioContext | null = null;
  private rafId: number | null = null;
  private levelCb: ((l: number) => void) | null = null;
  private queue: Array<{ text: string; cfg: TTSConfig }> = [];
  private playing = false;

  enqueue(text: string, cfg: TTSConfig): void {
    const t = (text || "").trim();
    if (!t) return;
    this.queue.push({ text: t, cfg });
    this.pumpQueue();
  }

  isBusy(): boolean {
    return this.playing || this.queue.length > 0 || (!!this.audio && !this.audio.paused && !this.audio.ended);
  }

  private async pumpQueue(): Promise<void> {
    if (this.playing) return;
    this.playing = true;
    while (this.queue.length > 0) {
      const item = this.queue.shift()!;
      try {
        await this.speakInternal(item.text, item.cfg);
      } catch (e) {
        console.warn("TTS queue item failed:", e);
      }
    }
    this.playing = false;
  }

  private async speakInternal(text: string, cfg: TTSConfig): Promise<void> {
    if (cfg.endpoint && cfg.apiKey) {
      try {
        const url = cfg.endpoint.replace(/\/+$/, "") + "/audio/speech";
        const r = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: cfg.model || "tts-1-hd",
            voice: cfg.voice || "onyx",
            input: text,
            response_format: "mp3",
          }),
        });
        if (!r.ok) throw new Error(`TTS ${r.status}`);
        const blob = await r.blob();
        const objUrl = URL.createObjectURL(blob);
        const audio = new Audio(objUrl);
        this.attachLevelMeter(audio);
        return new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error("audio error"));
          audio.play();
        });
      } catch (e) {
        // fall through to local TTS
        console.warn("TTS API failed, falling back:", e);
      }
    }

    // Fallback: local SpeechSynthesis
    if (typeof window !== "undefined" && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = cfg.language || "ru-RU";
      const voices = window.speechSynthesis.getVoices();
      const picked = cfg.fallbackVoice
        ? voices.find((v) => v.name === cfg.fallbackVoice)
        : voices.find((v) => v.lang?.startsWith(u.lang)) || voices[0];
      if (picked) u.voice = picked;
      u.rate = 1.0;
      u.pitch = 0.85;
      const fake = () => {
        const t = performance.now() / 1000;
        this.levelCb?.(0.35 + 0.3 * Math.abs(Math.sin(t * 6)));
        this.rafId = requestAnimationFrame(fake);
      };
      fake();
      u.onend = () => {
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this.rafId = null;
        this.levelCb?.(0);
      };
      window.speechSynthesis.speak(u);
      return;
    }
  }

  async speak(
    text: string,
    cfg: TTSConfig,
    onLevel?: (l: number) => void,
    onEnd?: () => void
  ): Promise<void> {
    this.stop();
    this.levelCb = onLevel ?? null;

    // Prefer high-quality OpenAI TTS when configured.
    if (cfg.endpoint && cfg.apiKey) {
      try {
        const url = cfg.endpoint.replace(/\/+$/, "") + "/audio/speech";
        const r = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: cfg.model || "tts-1-hd",
            voice: cfg.voice || "onyx",
            input: text,
            response_format: "mp3",
          }),
        });
        if (!r.ok) throw new Error(`TTS ${r.status}`);
        const blob = await r.blob();
        const objUrl = URL.createObjectURL(blob);
        this.currentUrl = objUrl;
        const audio = new Audio(objUrl);
        this.audio = audio;
        this.attachLevelMeter(audio);
        audio.onended = () => {
          this.stop();
          onEnd?.();
        };
        await audio.play();
        return;
      } catch (e) {
        // fall through to local TTS
        console.warn("TTS API failed, falling back:", e);
      }
    }

    // Fallback: local SpeechSynthesis
    if (typeof window !== "undefined" && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = cfg.language || "ru-RU";
      const voices = window.speechSynthesis.getVoices();
      const picked = cfg.fallbackVoice
        ? voices.find((v) => v.name === cfg.fallbackVoice)
        : voices.find((v) => v.lang?.startsWith(u.lang)) || voices[0];
      if (picked) u.voice = picked;
      u.rate = 1.0;
      u.pitch = 0.85;
      const fake = () => {
        const t = performance.now() / 1000;
        this.levelCb?.(0.35 + 0.3 * Math.abs(Math.sin(t * 6)));
        this.rafId = requestAnimationFrame(fake);
      };
      fake();
      u.onend = () => {
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this.rafId = null;
        this.levelCb?.(0);
        onEnd?.();
      };
      window.speechSynthesis.speak(u);
      return;
    }
    onEnd?.();
  }

  stop() {
    try { this.audio?.pause(); } catch {}
    if (this.currentUrl) URL.revokeObjectURL(this.currentUrl);
    this.currentUrl = null;
    this.audio = null;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    try { this.ctx?.close(); } catch {}
    this.ctx = null;
    this.analyser = null;
    this.levelCb?.(0);
    this.levelCb = null;
    try { window.speechSynthesis?.cancel(); } catch {}
    this.queue = [];
  }

  private attachLevelMeter(audio: HTMLAudioElement) {
    try {
      this.ctx = new AudioContext();
      const src = this.ctx.createMediaElementSource(audio);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      src.connect(this.ctx.destination);
      this.analyser = analyser;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!this.analyser) return;
        this.analyser.getByteTimeDomainData(buf as any);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        this.levelCb?.(Math.min(1, rms * 4.5));
        this.rafId = requestAnimationFrame(tick);
      };
      tick();
    } catch {}
  }
}
