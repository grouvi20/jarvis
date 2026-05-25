# JARVIS

Голосовой десктопный AI-ассистент. Электрическая сфера в центре, пульсирующая в такт голосу, чат, голосовой ввод (STT) и вывод (TTS), поддержка любого OpenAI-совместимого LLM (OmniRoute, OpenAI, OpenRouter, Groq, Ollama, Anthropic, кастомный).

## Скачать готовые сборки

- **Windows installer:** [JARVIS-Setup-0.1.0.exe](https://zo.pub/fondbloom/jarvis/JARVIS-Setup-0.1.0.exe) (≈80 МБ, NSIS, x64)
- **Linux AppImage:** [JARVIS-0.1.0.AppImage](https://zo.pub/fondbloom/jarvis/JARVIS-0.1.0.AppImage) (≈109 МБ)
- Все артефакты лежат в `release/`.

## Что внутри

| Слой | Технология |
|---|---|
| Окно/процессы | Electron 32 (frameless, custom titlebar) |
| UI | React 18 + Vite + TypeScript |
| Сфера | Three.js, кастомный шейдер на simplex noise, реактивный на уровень микрофона |
| Голосовой ввод (STT) | Web Speech API (нативно в Chromium → Electron на Windows/macOS) |
| Голосовой вывод (TTS) | `speechSynthesis` (системные голоса) |
| LLM | OpenAI-совместимый клиент + нативный адаптер для Anthropic |
| Локальное PC-управление | IPC из renderer в main: `open_url`, `open_app`, `run_shell`, `type_text`, `get_system_info` |
| Хранение настроек | `app.getPath('userData')/settings.json` |

## Настройки (⚙ в правом верхнем углу)

- **Провайдер** — дропдаун: «Мой OmniRoute (freelance-gid.online)», локальный OmniRoute, OpenAI, OpenRouter, Groq, Ollama, Anthropic, **Custom (свой endpoint)**.
- **Endpoint** — редактируется вручную, авто-подставляется при смене провайдера.
- **API ключ** — пароль-поле, лежит на диске пользователя.
- **Модель** — выпадающий список из пресета + ручной ввод любой строки.
- **Кнопка «Проверить связь»** — отправляет `ping` → `pong`, показывает ответ.
- **Язык распознавания** (ru-RU / en-US / …), **голос синтеза** из системных.
- **Системный промпт** — задаёт характер ассистента.

## Сборка из исходников

```bash
bun install            # или npm install
bun run build          # vite + tsc для main
bun run electron:dev   # дев-режим с hot-reload
```

### Сборка установщиков

```bash
# Linux AppImage
bunx electron-builder --linux AppImage --x64

# Windows .exe (NSIS) — на Windows
npm run electron:build:win

# Windows .exe (NSIS) — на Linux БЕЗ wine (используется нативный makensis)
bunx vite build && bunx tsc -p tsconfig.electron.json
CSC_IDENTITY_AUTO_DISCOVERY=false WIN_CSC_LINK="" \
  bunx electron-builder --win zip --x64 -c.win.signAndEditExecutable=false
cd build && makensis installer.nsi
```

Установщик ляжет в `release/JARVIS-Setup-<version>.exe`.

## Структура

```
jarvis/
├── electron/
│   ├── main.ts        # Electron main: окно, IPC, settings, tools
│   └── preload.ts     # Безопасный мост renderer ↔ main
├── src/
│   ├── App.tsx        # Главный компонент: чат, голос, орб
│   ├── Orb.tsx        # Three.js сфера с шейдером
│   ├── Settings.tsx   # Модалка с настройками провайдера
│   ├── llm.ts         # OpenAI/Anthropic клиент + пресеты
│   ├── voice.ts       # STT + TTS обёртки
│   └── styles.css
├── build/
│   ├── icon.png/.ico  # Иконки приложения
│   └── installer.nsi  # NSIS-скрипт установщика
├── package.json
└── vite.config.ts
```

## Что дальше

- Function-calling (агентский режим): научить модель вызывать `open_url`, `run_shell` и т.д. через tool-use API.
- Глобальный hotkey (Push-to-talk) через `globalShortcut`.
- Wake-word ("Джарвис...") через локальный VAD.
- Replace Web Speech STT на локальный whisper.cpp (для офлайна).
