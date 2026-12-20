<#
Token-saving gate + Pages `/stageforge/` bundle verifier for StageForge.
Saves full output to %TEMP%\stageforge-overnight\ and prints only step summaries (or failure tail)
so coding agents do not burn tens of thousands of tokens ingesting passing test logs.
The fast gate reruns up to 35 four-worker overload failures alone at one worker
and prints `overload-rerun` lines with each test's name and final outcome.

Examples:
  scripts\check-sprint.ps1 -Gate fast
  scripts\check-sprint.ps1 -Gate wave
  scripts\check-sprint.ps1 -Gate wave -From perf
  scripts\check-sprint.ps1 -Gate fast -SkipPagesCheck
#>
param(
  [ValidateSet('fast', 'wave', 'ship', 'nightly')]
  [string]$Gate = 'fast',
  [string]$From = '',
  [switch]$SkipPagesCheck
)

$ErrorActionPreference = 'Continue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$logDir = Join-Path $env:TEMP 'stageforge-overnight'
New-Item -ItemType Directory -Force $logDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$logFile = Join-Path $logDir "gate-$Gate-$stamp.log"

$npmArgs = @('run', "gate:$Gate")
if ($From) { $npmArgs += @('--', '--from', $From) }

Write-Output "=== Running npm $($npmArgs -join ' ') (full log: $logFile) ==="
$gateSw = [System.Diagnostics.Stopwatch]::StartNew()
& npm @npmArgs 2>&1 | Tee-Object -FilePath $logFile | ForEach-Object {
  $line = "$_"
  if ($line -match '^(> |\[.+\] (passed|FAILED|ready)|=== Gate Timing Summary ===|\s+(typecheck|unit|build|bundle|browser|perf|desktop|safety|safety-serial|browser-sources|TOTAL)\s+|\s*\d+\s+(passed|failed|skipped)|# (tests|pass|fail|skipped))') {
    Write-Output $line
  }
}
$gateCode = $LASTEXITCODE
$gateSw.Stop()

if ($gateCode -ne 0) {
  Write-Output "=== GATE FAILED (exit $gateCode in $([math]::Round($gateSw.Elapsed.TotalSeconds, 1))s) — tail 80 lines ==="
  Get-Content -Path $logFile -Tail 80 -Encoding utf8
  Write-Output "FULL_LOG: $logFile"
  exit $gateCode
}
Write-Output "GATE_PASS: $Gate ($([math]::Round($gateSw.Elapsed.TotalSeconds, 1))s)"

if (-not $SkipPagesCheck) {
  $pagesLog = Join-Path $logDir "pages-bundle-$stamp.log"
  Write-Output '=== Running Pages /stageforge/ bundle check ==='
  try {
    & npm run build:web -- --base=/stageforge/ *> $pagesLog
    $bCode = $LASTEXITCODE
    if ($bCode -ne 0) {
      Write-Output '=== PAGES BUILD FAILED ==='
      Get-Content -Path $pagesLog -Tail 50 -Encoding utf8
      exit $bCode
    }
    $bundleOut = (& node scripts/check-bundle.mjs dist --expect-base=/stageforge/ 2>&1 | Out-String)
    $cCode = $LASTEXITCODE
    Add-Content -Path $pagesLog -Value $bundleOut -Encoding utf8
    $bundleOut.Trim()
    if ($cCode -ne 0) {
      Write-Output "PAGES_BUNDLE_FAIL (log: $pagesLog)"
      exit $cCode
    }
    Write-Output 'PAGES_BUNDLE_PASS'
  } finally {
    $restoreLog = Join-Path $logDir "restore-$stamp.log"
    & npm run build:web *> $restoreLog
    if ($LASTEXITCODE -ne 0) { throw "Default build failed. See $restoreLog" }
  }
}
