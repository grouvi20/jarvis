# Headless install + configure for OpenClaw Gateway, called from JARVIS.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File install-openclaw.ps1 -OpenAIKey "sk-..." [-Port 18789]
#
# Each meaningful step prints a single JSON line to stdout so JARVIS can
# render progress. Final line on success:
#   {"event":"done","url":"http://127.0.0.1:<port>/v1","token":"..."}

[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$OpenAIKey,
  [int]$Port = 18789
)

$ErrorActionPreference = "Stop"

function Emit([string]$event, [hashtable]$extra = $null) {
  $obj = [ordered]@{ event = $event; ts = (Get-Date).ToUniversalTime().ToString("o") }
  if ($extra) { foreach ($k in $extra.Keys) { $obj[$k] = $extra[$k] } }
  ($obj | ConvertTo-Json -Compress -Depth 6) | Write-Output
}

function Have-Cmd([string]$name) {
  return [bool](Get-Command $name -ErrorAction SilentlyContinue)
}

function Random-Token() {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
}

try {
  Emit "start" @{ port = $Port }

  # 1. Execution policy for this process
  Set-ExecutionPolicy -ExecutionPolicy Bypass -Scope Process -Force | Out-Null

  # 2. Make sure npm global bin is in PATH for THIS session
  $npmRoot = "$env:APPDATA\npm"
  if (Test-Path $npmRoot) { $env:Path = "$npmRoot;$env:Path" }

  # 3. Install OpenClaw if missing
  if (-not (Have-Cmd "openclaw")) {
    Emit "install_openclaw"
    & ([scriptblock]::Create((iwr -useb "https://openclaw.ai/install.ps1"))) -NoOnboard 2>&1 | ForEach-Object {
      Emit "log" @{ line = "$_" }
    }
    # Re-resolve PATH after install
    $npmRoot = "$env:APPDATA\npm"
    if (Test-Path $npmRoot) { $env:Path = "$npmRoot;$env:Path" }
    if (-not (Have-Cmd "openclaw")) { throw "openclaw CLI not found after install" }
  } else {
    Emit "openclaw_present"
  }

  # 4. Generate gateway token and persist as user env var
  $token = Random-Token
  [System.Environment]::SetEnvironmentVariable("OPENCLAW_GATEWAY_TOKEN", $token, "User")
  $env:OPENCLAW_GATEWAY_TOKEN = $token
  Emit "token_generated"

  # 5. Onboard non-interactively
  Emit "onboard"
  $args = @(
    "onboard","--non-interactive",
    "--mode","local",
    "--auth-choice","openai-api-key",
    "--openai-api-key", $OpenAIKey,
    "--secret-input-mode","plaintext",
    "--gateway-port", "$Port",
    "--gateway-bind","loopback",
    "--gateway-auth","token",
    "--gateway-token-ref-env","OPENCLAW_GATEWAY_TOKEN",
    "--install-daemon",
    "--daemon-runtime","node",
    "--skip-skills",
    "--skip-health",
    "--accept-risk"
  )
  & openclaw @args 2>&1 | ForEach-Object {
    Emit "log" @{ line = "$_" }
  }

  # 6. Bring the gateway up — try multiple strategies and probe between each.
  $url = "http://127.0.0.1:$Port"

  function Probe-Gateway {
    for ($i = 0; $i -lt 12; $i++) {
      try {
        $r = Invoke-WebRequest -Uri "$url/v1/models" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 2 -UseBasicParsing
        if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { return $true }
      } catch { Start-Sleep -Milliseconds 600 }
    }
    return $false
  }

  # 6a. Try `openclaw gateway install --force` (register/reset the service).
  Emit "gateway_start"
  & openclaw gateway install --force 2>&1 | ForEach-Object { Emit "log" @{ line = "$_" } }
  if (Probe-Gateway) { Emit "done" @{ url = "$url/v1"; token = $token; port = $Port } }

  # 6b. Try `openclaw gateway restart`.
  if (-not (Probe-Gateway)) {
    Emit "gateway_start"
    & openclaw gateway restart 2>&1 | ForEach-Object { Emit "log" @{ line = "$_" } }
    if (Probe-Gateway) { Emit "done" @{ url = "$url/v1"; token = $token; port = $Port } }
  }

  # 6c. Try `Start-Process openclaw gateway --port $Port -WindowStyle Hidden -PassThru` as a foreground fallback (detached hidden window).
  if (-not (Probe-Gateway)) {
    Emit "gateway_start"
    $p = Start-Process -FilePath "openclaw" -ArgumentList @("gateway","--port",$Port) -WindowStyle Hidden -PassThru
    if ($p) {
      Start-Sleep -Seconds 3
      if (Probe-Gateway) { Emit "done" @{ url = "$url/v1"; token = $token; port = $Port } }
    }
  }

  # 6d. Try `openclaw gateway --port $Port` via Start-Job as a final fallback.
  if (-not (Probe-Gateway)) {
    Emit "gateway_start"
    $j = Start-Job -ScriptBlock {
      & openclaw gateway --port $args[0]
    } -ArgumentList $Port
    if ($j) {
      Start-Sleep -Seconds 3
      if (Probe-Gateway) { Emit "done" @{ url = "$url/v1"; token = $token; port = $Port } }
    }
  }

  # 7. Probe gateway
  $ok = $false
  for ($i = 0; $i -lt 20; $i++) {
    try {
      $r = Invoke-WebRequest -Uri "$url/v1/models" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 2 -UseBasicParsing
      if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { $ok = $true; break }
    } catch { Start-Sleep -Milliseconds 600 }
  }
  if (-not $ok) { throw "Gateway did not become reachable on $url after install" }

  Emit "done" @{ url = "$url/v1"; token = $token; port = $Port }
}
catch {
  Emit "error" @{ message = "$($_.Exception.Message)" }
  exit 1
}
