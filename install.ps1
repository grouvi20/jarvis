$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "==> Setting up JARVIS Python environment..."

# Find Python
$pythonCmd = $null
foreach ($cmd in @("python", "python3", "py")) {
    $found = Get-Command $cmd -ErrorAction SilentlyContinue
    if ($found) { $pythonCmd = $found.Source; break }
}

if (-not $pythonCmd) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show(
        "Python 3.11+ is required. Install it from https://www.python.org/downloads/ then re-run install.ps1.",
        "JARVIS Setup", "OK", "Error") | Out-Null
    exit 1
}

Write-Host "==> Using Python: $pythonCmd"

# Create venv
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    & $pythonCmd -m venv .venv
}

& ".venv\Scripts\python.exe" -m pip install --upgrade pip --quiet
& ".venv\Scripts\python.exe" -m pip install -r requirements.txt --quiet

# Bootstrap .env from .env.example
if (-not (Test-Path ".env")) {
    if (Test-Path ".env.example") {
        Copy-Item ".env.example" ".env"
        (Get-Content ".env") -replace 'OMNIROUTE_API_KEY=your-omniroute-api-key-here', 'OMNIROUTE_API_KEY=sk-2490df48c5f63350-15d245-15cfdeba' | Set-Content ".env"
    }
}

Write-Host "==> Installation complete."
