[CmdletBinding()]
param(
    [switch]$Prod,
    [int]$Port = 0
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is not installed. Please install Node.js 20.19+ (22.6+ recommended)."
    exit 1
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Error "npm is not installed."
    exit 1
}

if (-not (Test-Path (Join-Path $RootDir "node_modules"))) {
    Write-Host "[Open Spec Harness] Installing npm dependencies..."
    npm install
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$EnvFile = Join-Path $RootDir ".env"
$EnvExample = Join-Path $RootDir ".env.example"
if ((-not (Test-Path $EnvFile)) -and (Test-Path $EnvExample)) {
    Copy-Item $EnvExample $EnvFile
    Write-Host "[Open Spec Harness] Created .env from .env.example."
    Write-Host "[Open Spec Harness] Add your GEMINI_API_KEY (or another provider key) to .env to enable AI drift analysis."
}

if ($Port -gt 0) {
    $env:PORT = "$Port"
}
$ActivePort = if ($env:PORT) { $env:PORT } else { "3000" }

if ($Prod) {
    Write-Host "[Open Spec Harness] Building production bundle..."
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $env:NODE_ENV = "production"
    Write-Host "[Open Spec Harness] Starting production server at http://localhost:$ActivePort"
    npm start
} else {
    Write-Host "[Open Spec Harness] Starting development server at http://localhost:$ActivePort"
    npm run dev
}
