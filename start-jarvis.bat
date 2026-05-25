@echo off
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  powershell -ExecutionPolicy Bypass -NoProfile -File "%~dp0install.ps1"
)

start "" http://localhost:8340
".venv\Scripts\python.exe" server.py --host 127.0.0.1 --port 8340
