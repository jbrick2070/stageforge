<#
Read-only wave-end cross-family review for StageForge.
Default reviewer: Antigravity (`gemini-4-neon-high`) for 3rd-family independence over Codex Sol + Sonnet QA.

Examples:
  scripts\wave-review.ps1 -Base f0e27e6 -Label "Wave A"
  scripts\wave-review.ps1 -Base f0e27e6 -Label "Wave A" -Reviewer astra
  scripts\wave-review.ps1 -Base f0e27e6 -Label "Wave A" -Reviewer opus
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Base,
  [string]$Label = 'wave',
  [ValidateSet('agy', 'astra', 'opus')]
  [string]$Reviewer = 'agy',
  [string]$AgyModel = 'gemini-4-neon-high',
  [string]$AstraModel = 'gpt-6.3-astra',
  [string]$OpusModel = 'claude-opus-5-5'
)

# Windows PowerShell turns native stderr progress into error records.
$ErrorActionPreference = 'Continue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$qaDir = Join-Path $env:TEMP 'stageforge-qa'
New-Item -ItemType Directory -Force $qaDir | Out-Null

$head = (git rev-parse --short HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Git could not prepare the review range.' }
$slug = ($Label -replace '[^a-zA-Z0-9_-]', '-').ToLowerInvariant()
$reportFile = Join-Path $qaDir "$slug-$Reviewer-$head.md"
$commits = (git log --oneline "$Base..HEAD" 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Git could not prepare the review range.' }
$stat = (git diff --stat "$Base..HEAD" 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Git could not prepare the review range.' }

$prompt = @"
Read-only wave review of StageForge for **$Label** (``$Base..$head``).
Do NOT edit files, commit, push, or run browsers/Electron. Use git diff/show/log and targeted file reads only.
Never read HANDOFF.md, src/App.tsx, or src/engine/StageEngine.ts whole.

## Commits
$commits

## Diff Stat
$stat

Look specifically for cross-sprint integration regressions across this wave:
1. Unsaved-work/recovery/tab-lease races, stale revisions, or silent data loss
2. Physical-DMX/laser/CO2 interlocks, Pitch Viewer read-only leaks, Electron CSP/preload gaps
3. Startup ``/stageforge/`` bundle regressions, lazy-chunk breaks, offline PWA precache gaps
4. Quest 3S XR budget leaks (geometry loaded while ``xrShowLighting``/WebXR active)
5. Frozen schema/digest violations or missing regression coverage

Report only real Blockers / High / Medium / Low with ``file:line`` and concrete failure scenario.
End with ``VERDICT: NO BLOCKERS`` or ``VERDICT: BLOCKERS (<ids>)``.
"@

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$reply = ''
switch ($Reviewer) {
  'agy' {
    $raw = (& agy --mode plan -p $prompt --model $AgyModel --output-format json --print-timeout 0 2>&1 | Out-String)
    $jsonLine = ($raw -split "`r?`n" | Where-Object { $_ -match '^\s*\{' } | Select-Object -Last 1)
    if ($jsonLine) {
      try { $reply = ($jsonLine | ConvertFrom-Json).response } catch { $reply = $raw }
    } else { $reply = $raw }
    $usedModel = $AgyModel
  }
  'astra' {
    if (Test-Path $reportFile) { Remove-Item -LiteralPath $reportFile -ErrorAction Stop }
    $null = ($prompt | & codex exec -m $AstraModel -c 'model_reasoning_effort=high' -s read-only --skip-git-repo-check --ephemeral -C $repo -o $reportFile - 2>&1 | Out-String)
    $reply = if (Test-Path $reportFile) { Get-Content $reportFile -Raw -Encoding utf8 } else { '' }
    $usedModel = $AstraModel
  }
  'opus' {
    $reply = ($prompt | & claude -p --model $OpusModel --permission-mode plan --allowedTools 'Bash(git diff:*),Bash(git status:*),Bash(git log:*),Bash(git show:*),Read,Grep,Glob' 2>&1 | Out-String)
    $usedModel = $OpusModel
  }
}
$code = $LASTEXITCODE
$sw.Stop()

[IO.File]::WriteAllText($reportFile, "$reply", $utf8)
$verdict = ("$reply" -split "`r?`n" | Where-Object { $_ -match '^VERDICT:' } | Select-Object -Last 1)
if (-not $verdict) { $verdict = 'VERDICT: UNPARSED (inspect REVIEW_FILE)' }

Write-Output "REVIEW_MODEL: $usedModel"
Write-Output "REVIEW_DURATION: $([math]::Round($sw.Elapsed.TotalSeconds, 1))s"
Write-Output "REVIEW_FILE: $reportFile"
Write-Output $verdict

if ($code -ne 0) { exit $code }
