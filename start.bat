@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Error: Node.js is not installed. Please install Node.js 20.19+ ^(22.6+ recommended^).
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo Error: npm is not installed.
  exit /b 1
)

if not exist "node_modules" (
  echo [Open Spec Harness] Installing npm dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)

if not exist ".env" (
  if exist ".env.example" (
    copy ".env.example" ".env" >nul
    echo [Open Spec Harness] Created .env from .env.example.
    echo [Open Spec Harness] Add your GEMINI_API_KEY ^(or another provider key^) to .env to enable AI drift analysis.
  )
)

set "MODE=dev"
if /i "%~1"=="--prod" set "MODE=prod"
if /i "%~1"=="--production" set "MODE=prod"

if "%PORT%"=="" set "PORT=3000"

if "%MODE%"=="prod" (
  echo [Open Spec Harness] Building production bundle...
  call npm run build
  if errorlevel 1 exit /b 1
  set "NODE_ENV=production"
  echo [Open Spec Harness] Starting production server at http://localhost:%PORT%
  call npm start
) else (
  echo [Open Spec Harness] Starting development server at http://localhost:%PORT%
  call npm run dev
)
