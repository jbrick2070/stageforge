<#
Mandatory read-only diff QA using Claude Sonnet 5.5.
Works both inside `scripts/overnight.ps1` and standalone after interactive Codex/Sol coding.

Examples:
  scripts\qa-diff.ps1 -Base f0e27e6 -Label "Sprint 69"
  scripts\qa-diff.ps1 -Base f0e27e6 -Label "Sprint 69" -Recheck
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Base,
  [string]$Label = 'sprint',
  [string]$Model = 'sonnet',          # Claude Sonnet 5.5
  [string]$Focus = '',
  [switch]$Recheck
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
$suffix = if ($Recheck) { "recheck-$head" } else { "qa-$head" }
$promptFile = Join-Path $qaDir "$slug-$suffix-prompt.md"
$reportFile = Join-Path $qaDir "$slug-$suffix.md"

$stat = (git diff --stat "$Base..HEAD" 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Git could not prepare the review range.' }
$dirty = (git status --short 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Git could not prepare the review range.' }
$commits = (git log --oneline "$Base..HEAD" 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Git could not prepare the review range.' }

$modeNote = if ($Recheck) {
  'This is a targeted RE-CHECK after Critical/High fixes. Confirm whether prior Critical/High findings are fully resolved without regressions.'
} else {
  'Review the complete sprint diff thoroughly for real bugs, regressions, security/safety flaws, and missing test coverage.'
}

$prompt = @"
You are reviewing StageForge changes for **$Label** (``$Base..$head``$(if ($dirty) { ' + working tree' } else { '' })).
READ ONLY: do NOT edit files, commit, push, or run Playwright/Electron.
Use only read-only file tools and git diff/status/log/show.
NEVER read HANDOFF.md, src/App.tsx, or src/engine/StageEngine.ts whole — inspect only the diff and targeted line slices around changed code.

$modeNote

## Commits
$commits

## Diff Stat
$stat
$(if ($dirty) { "`n## Uncommitted Changes`n$dirty" } else { '' })
$(if ($Focus) { "`n## Extra Focus`n$Focus" } else { '' })

## Required Checks
- Check Non-negotiables: v1–v24 backward compatibility, frozen schemas & SHA-256 digests (``tests/f6-lagoon.test.mjs``), startup ``/stageforge/`` bundle headroom (+1,536 B), Quest 3S XR gate (``xrShowLighting`` / WebXR active), Electron sandbox/CSP/preload validation, physical-DMX/laser interlocks (``stopLiveOutputBeforeStructuralChange``), Pitch Viewer read-only isolation, MIT/ISC/BSD/Apache-2.0 licences only, and zero stray files.
- Report findings grouped strictly by **Critical / High / Medium / Low**.
- Every finding MUST include: ``file:line``, concrete failure scenario (``input -> wrong result``), and concise fix. Skip style nits.
- List any missing regression tests.
- End your response with EXACTLY one verdict line on its own line:
  ``VERDICT: CLEAN`` (if 0 Critical, 0 High, 0 Medium)
  or
  ``VERDICT: FINDINGS (Critical: X, High: Y, Medium: Z, Low: W)``
"@

[IO.File]::WriteAllText($promptFile, $prompt, $utf8)

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$reply = (Get-Content -Path $promptFile -Raw -Encoding utf8 | & claude -p --model $Model --permission-mode plan --allowedTools 'Bash(git diff:*),Bash(git status:*),Bash(git log:*),Bash(git show:*),Read,Grep,Glob' 2>&1 | Out-String)
$code = $LASTEXITCODE
$sw.Stop()

[IO.File]::WriteAllText($reportFile, $reply, $utf8)

$verdictLine = ($reply -split "`r?`n" | Where-Object { $_ -match '^VERDICT:' } | Select-Object -Last 1)
if (-not $verdictLine) {
  $verdictLine = if ($code -eq 0) { 'VERDICT: UNPARSED (inspect QA_FILE)' } else { "VERDICT: ERROR (exit $code)" }
}

Write-Output "QA_MODEL: $Model"
Write-Output "QA_DURATION: $([math]::Round($sw.Elapsed.TotalSeconds, 1))s"
Write-Output "QA_FILE: $reportFile"
Write-Output $verdictLine

if ($code -ne 0) { exit $code }
