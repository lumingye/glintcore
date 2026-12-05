$ErrorActionPreference = "Stop"
if (-not $env:GLINT_CORE_DATA_DIR) { $env:GLINT_CORE_DATA_DIR = (Join-Path (Get-Location) ".work\data") }
if (-not $env:GLINT_CORE_PORT) { $env:GLINT_CORE_PORT = "4317" }
node server/index.mjs
