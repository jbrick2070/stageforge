<#
StageForge maximum-efficiency overnight runner.

Architecture:
  - Main coder:      Codex CLI (`gpt-6.2-sol`, auto `medium` / `high` reasoning per sprint)
  - Diff QA:         Claude Sonnet 5.5 (`scripts/qa-diff.ps1`, read-only, mandatory every sprint)
  - Tough advisor:   Claude Opus 5.5 or GPT-6.3 Astra (`scripts/ask-advisor.ps1`, read-only, on demand)
  - Quiet gates:     `scripts/check-sprint.ps1` (logs full output to %TEMP%, prints compact summary only)

Efficiency features:
  - Pre-slices ONLY the active sprint spec + wave row from HANDOFF.md into a tiny ~3 KB brief so Sol
    never ingests hundreds of KB of unrelated sprint specs or logs.
  - Auto-selects `medium` vs `high` reasoning effort by sprint risk (overridable via -ReasoningEffort).
  - Runs preflight CLI probes BEFORE touching git push guards.
  - Runs `scripts/qa-diff.ps1` automatically if Sol committed code without a recorded Sonnet QA receipt,
    feeding only verified findings into Follow-up 1.
  - Stops cleanly after `-Sprints` unless `-AllowSelfDirected` is explicitly passed.

Examples:
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Sprints 69 -Hours 3
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Sprints 83,73,74 -Hours 9
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Sprints 67,68,70 -ReasoningEffort high -Hours 9
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Sprints 69 -DryRun

Stop early:        New-Item "$env:TEMP\stageforge-overnight\STOP" -ItemType File -Force
Emergency unguard: scripts\unguard-push.ps1
#>
param(
  [string[]]$Sprints = @('69'),
  [double]$Hours = 10,                                             # 0 = no deadline
  [int]$FollowUps = 2,
  [string]$Model = 'gpt-6.2-sol',                                  # Main Codex coding model
  [ValidateSet('auto', 'low', 'medium', 'high', 'xhigh', 'max')]
  [string]$ReasoningEffort = 'auto',                               # auto = high on risky sprints, medium otherwise
  [string]$QaModel = 'sonnet',                                     # Claude Sonnet 5.5
  [string]$OpusAdvisor = 'claude-opus-5-5',
  [string]$AstraAdvisor = 'gpt-6.3-astra',
  [switch]$AllowSelfDirected,
  [switch]$UpdateClaude,
  [switch]$DryRun
)

$Sprints = @($Sprints -split ',' | ForEach-Object {
  if ($_.Trim() -notmatch '^[1-9]\d{0,2}$') { throw "Invalid sprint: $_" }
  [int]$_
})
$ErrorActionPreference = 'Continue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$logDir = Join-Path $env:TEMP 'stageforge-overnight'
$qaDir = Join-Path $env:TEMP 'stageforge-qa'
New-Item -ItemType Directory -Force $logDir, $qaDir | Out-Null
$runnerLog = Join-Path $logDir 'runner.log'
$stopFile = Join-Path $logDir 'STOP'
$hookFile = Join-Path $repo '.git\hooks\pre-push'
$hookMarker = 'StageForge overnight run'

# High-risk sprints (Electron IPC/file transactions, PWA/SW, MVR/GLB/CSP codecs, XR budget, core shaders/grounding, OSC/recording)
$highRiskSprints = @(46, 66, 67, 68, 70, 71, 72, 73, 74, 75, 76, 79, 80, 81, 82, 84, 85, 96, 97, 100)

$script:qaStatus = $null
$script:advisorStatus = $null
$script:opusStatus = $null

function Write-RunLog([string]$message) {
  $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $message
  Write-Host $line
  Add-Content -Path $runnerLog -Value $line -Encoding utf8
}

function Stop-RepoProcesses {
  Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='electron.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*$repo*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Resolve-SprintEffort([int]$sprintNum) {
  if ($ReasoningEffort -ne 'auto') { return $ReasoningEffort }
  if ($highRiskSprints -contains $sprintNum) { return 'high' }
  return 'medium'
}

function Restore-RunnerFiles {
  New-Item -ItemType Directory -Force $logDir, $qaDir | Out-Null
  if ($script:qaStatus) {
    $p = Join-Path $logDir 'qa-status.txt'
    if (-not (Test-Path $p)) { [IO.File]::WriteAllText($p, $script:qaStatus, $utf8) }
  }
  if ($script:advisorStatus) {
    $p = Join-Path $logDir 'advisor-status.txt'
    if (-not (Test-Path $p)) { [IO.File]::WriteAllText($p, $script:advisorStatus, $utf8) }
  }
  if ($script:opusStatus) {
    $p = Join-Path $logDir 'opus-status.txt'
    if (-not (Test-Path $p)) { [IO.File]::WriteAllText($p, $script:opusStatus, $utf8) }
  }
}

# Pre-slice ONLY the target sprint spec + wave row from HANDOFF.md so Sol starts with ~3 KB instead of ~690 KB.
function Write-SprintBrief([int]$sprintNum, [string]$baseSha, [string]$briefPath) {
  $handoffPath = Join-Path $repo 'HANDOFF.md'
  $lines = if (Test-Path $handoffPath) { Get-Content -Path $handoffPath -Encoding utf8 } else { @() }

  $waveLine = ($lines | Where-Object { $_ -match '^\|' -and $_ -match "\b$sprintNum\b" } | Select-Object -First 1)
  $gateTier = 'fast'
  if ($waveLine) {
    $cols = $waveLine.Trim('|') -split '\|'
    if ($cols.Count -ge 5 -and $cols[4] -match "\b$sprintNum\b") { $gateTier = 'wave' }
  }

  $specLines = New-Object System.Collections.Generic.List[string]
  $inSpec = $false
  foreach ($l in $lines) {
    if (-not $inSpec) {
      if ($l -match "^#{3,4}\s+Sprint\s+$sprintNum\b") {
        $inSpec = $true
        $specLines.Add($l)
      }
    } else {
      if ($l -match '^#{2,4}\s+') { break }
      $specLines.Add($l)
    }
  }

  $specText = if ($specLines.Count -gt 0) { $specLines -join "`n" } else { "(No matching ``#### Sprint $sprintNum`` heading found in HANDOFF.md; locate via ``rg -n `"Sprint $sprintNum`" HANDOFF.md``.)" }
  $brief = @"
# Auto-Extracted Brief — Sprint $sprintNum

- **Base HEAD:** ``$baseSha``
- **Wave table row:** $(if ($waveLine) { $waveLine } else { '(not found in Waves table)' })
- **Default pre-push gate:** ``scripts\check-sprint.ps1 -Gate $gateTier`` (promote to ``-Gate wave`` if diff touches DMX/output interlocks, Electron CSP/preload, Service Worker, shared schema loader, or gate infra)
- **QA helper:** ``scripts\qa-diff.ps1 -Base $baseSha -Label "Sprint $sprintNum"``
- **Advisor helper (tough decisions ONLY):** ``scripts\ask-advisor.ps1 -Advisor auto -QuestionFile "$qaDir\sprint-$sprintNum-design.md"``

## Sprint $sprintNum Specification (from HANDOFF.md)

$specText
"@
  [IO.File]::WriteAllText($briefPath, $brief, $utf8)
  return $gateTier
}

function Invoke-Codex([string]$prompt, [string]$threadId, [string]$effort, [string]$logFile, [string]$lastMsgFile) {
  Restore-RunnerFiles
  if (Test-Path $lastMsgFile) { Remove-Item $lastMsgFile -Force -ErrorAction SilentlyContinue }

  if ($threadId) {
    $codexArgs = @(
      'exec',
      '--dangerously-bypass-approvals-and-sandbox',
      '--json',
      '-C', $repo,
      '-o', $lastMsgFile,
      'resume', $threadId,
      '-'
    )
  } else {
    $codexArgs = @(
      'exec',
      '-m', $Model,
      '-c', "model_reasoning_effort=$effort",
      '--dangerously-bypass-approvals-and-sandbox',
      '--json',
      '-C', $repo,
      '-o', $lastMsgFile,
      '-'
    )
  }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $raw = ($prompt | & codex @codexArgs 2>&1 | Out-String)
  $exitCode = $LASTEXITCODE
  $sw.Stop()

  Add-Content -Path $logFile -Value $raw -Encoding utf8

  $detectedThreadId = $threadId
  $lastAgentText = ''
  $turnFailed = $false
  foreach ($line in ($raw -split "`r?`n")) {
    if ($line -notmatch '^\s*\{') { continue }
    try {
      $evt = $line | ConvertFrom-Json
      if ($evt.type -eq 'thread.started' -and $evt.thread_id) {
        $detectedThreadId = [string]$evt.thread_id
      } elseif ($evt.type -eq 'turn.failed' -or $evt.type -eq 'error') {
        $turnFailed = $true
      } elseif ($evt.type -eq 'item.completed' -and $evt.item -and $evt.item.type -eq 'agent_message' -and $evt.item.text) {
        $lastAgentText = [string]$evt.item.text
      }
    } catch { }
  }

  $reply = ''
  if (Test-Path $lastMsgFile) { $reply = (Get-Content -Path $lastMsgFile -Raw -Encoding utf8) }
  if (-not $reply) { $reply = $lastAgentText }
  if (-not $reply) { $reply = $raw }

  $status = if ($exitCode -eq 0 -and -not $turnFailed) { 'SUCCESS' } else { "FAILED($exitCode)" }
  return [pscustomobject]@{
    status           = $status
    exit_code        = $exitCode
    duration_seconds = $sw.Elapsed.TotalSeconds
    thread_id        = $detectedThreadId
    response         = "$reply"
  }
}

if (-not $DryRun -and (git status --porcelain)) {
  Write-RunLog 'The working tree has uncommitted changes. Commit or stash them, then run this again.'
  exit 1
}
if (-not $DryRun -and (git branch --show-current) -ne 'main') {
  Write-RunLog "Not on main (on '$(git branch --show-current)'). Switch to main, then run this again."
  exit 1
}

$deadline = if ($Hours -gt 0) { (Get-Date).AddHours($Hours) } else { [datetime]::MaxValue }
$baseline = (git ls-remote origin main 2>$null) -split "\s+" | Select-Object -First 1
$shortBase = if ($baseline) { $baseline.Substring(0, [Math]::Min(7, $baseline.Length)) } else { 'unknown' }
Write-RunLog "Overnight run (Codex $Model [effort=$ReasoningEffort] | QA: $QaModel | Advisors: $OpusAdvisor/$AstraAdvisor): sprints $($Sprints -join ', '). Deadline: $(if ($Hours -gt 0) { $deadline.ToString('yyyy-MM-dd HH:mm') } else { 'none' }). origin/main is $shortBase."
if (-not $DryRun -and (Test-Path $stopFile)) { Remove-Item $stopFile -Force }

# Preflight probes run BEFORE push guards are touched.
if (-not $DryRun) {
  if ($UpdateClaude) {
    Write-RunLog 'Updating Claude Code...'
    claude update 2>&1 | ForEach-Object { Write-RunLog "  $_" }
  }
  Write-RunLog "Codex CLI: $((codex --version) 2>&1) | Claude CLI: $((claude --version) 2>&1)"

  $solCheck = ('Reply with exactly: SOL-OK' | & codex exec -m $Model -c "model_reasoning_effort=low" -s read-only --skip-git-repo-check --ephemeral -C $repo - 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $solCheck -notmatch 'SOL-OK') {
    Write-RunLog "FATAL: Codex main coder ($Model) failed preflight. Output: $solCheck"
    exit 1
  }
  Write-RunLog "Preflight OK: $Model"

  $sonnetCheck = ('Reply with exactly: SONNET-OK' | & claude -p --model $QaModel --permission-mode plan --allowedTools 'Bash(git status:*)' 2>&1 | Out-String).Trim()
  $sonnetOk = ($LASTEXITCODE -eq 0 -and $sonnetCheck -match 'SONNET-OK')
  $script:qaStatus = if ($sonnetOk) {
    "Sonnet QA WORKS ($QaModel): call scripts\qa-diff.ps1 -Base <baseSha> -Label `"Sprint N`"."
  } else {
    "Sonnet QA FAILED preflight (log QA as pending if still unavailable). Output: $sonnetCheck"
  }
  [IO.File]::WriteAllText((Join-Path $logDir 'qa-status.txt'), $script:qaStatus, $utf8)

  $opusCheck = ('Reply with exactly: OPUS-OK' | & claude -p --model $OpusAdvisor --permission-mode plan --allowedTools 'Bash(git log:*)' 2>&1 | Out-String).Trim()
  $opusOk = ($LASTEXITCODE -eq 0 -and $opusCheck -match 'OPUS-OK')
  $script:opusStatus = if ($opusOk) { "Opus 5.5 WORKS ($OpusAdvisor)." } else { "Opus 5.5 UNAVAILABLE: $opusCheck" }
  [IO.File]::WriteAllText((Join-Path $logDir 'opus-status.txt'), $script:opusStatus, $utf8)

  $astraCheck = ('Reply with exactly: ASTRA-OK' | & codex exec -m $AstraAdvisor -c "model_reasoning_effort=low" -s read-only --skip-git-repo-check --ephemeral -C $repo - 2>&1 | Out-String).Trim()
  $astraOk = ($LASTEXITCODE -eq 0 -and $astraCheck -match 'ASTRA-OK')

  $script:advisorStatus = @(
    "Opus advisor ($OpusAdvisor): $(if ($opusOk) { 'WORKS' } else { 'UNAVAILABLE' })"
    "Astra advisor ($AstraAdvisor): $(if ($astraOk) { 'WORKS' } else { 'UNAVAILABLE' })"
    "Call scripts\ask-advisor.ps1 -Advisor auto -QuestionFile <path> ONLY for tough architectural/schema/security/interlock/recovery/budget decisions."
  ) -join "`n"
  [IO.File]::WriteAllText((Join-Path $logDir 'advisor-status.txt'), $script:advisorStatus, $utf8)
  Write-RunLog "Preflight — Sonnet QA: $(if ($sonnetOk) { 'OK' } else { 'FAIL' }) | Opus: $(if ($opusOk) { 'OK' } else { 'FAIL' }) | Astra: $(if ($astraOk) { 'OK' } else { 'FAIL' })"
}

Add-Type -Namespace StageForgeRunner -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
$previousPushUrl = git config --local --get remote.origin.pushurl
$hookInstalled = $false

try {
  if (-not $DryRun) {
    [void][StageForgeRunner.Power]::SetThreadExecutionState([uint32]'0x80000001')
    if ((Test-Path $hookFile) -and -not ((Get-Content $hookFile -Raw) -match $hookMarker)) {
      Write-RunLog "A different pre-push hook already exists at $hookFile; aborting."
      exit 1
    }
    [IO.File]::WriteAllText($hookFile, "#!/bin/sh`n# $hookMarker`necho 'pre-push: pushing is blocked during the overnight run. Do not bypass; the user pushes after review.' >&2`nexit 1`n", $utf8)
    $hookInstalled = $true
    git config --local remote.origin.pushurl 'DISABLED-during-overnight-run'
    Write-RunLog 'Push guards on: pre-push hook + disabled pushurl.'
  }

  $rounds = @($Sprints | ForEach-Object { [pscustomobject]@{ kind = 'sprint'; n = $_ } })
  $k = 0
  $index = 0
  $failStreak = 0

  while ($true) {
    if (-not $DryRun -and (Test-Path $stopFile)) { Write-RunLog 'STOP file found; ending.'; break }
    if ((Get-Date) -ge $deadline) { Write-RunLog 'Deadline reached; ending.'; break }
    if ($index -lt $rounds.Count) {
      $round = $rounds[$index]
      $index++
    } elseif ($AllowSelfDirected) {
      $k++
      $round = [pscustomobject]@{ kind = 'self'; n = $k }
    } else {
      Write-RunLog 'All requested sprints finished; ending.'
      break
    }

    $roundBase = (git rev-parse --short HEAD).Trim()
    $effort = if ($round.kind -eq 'sprint') { Resolve-SprintEffort $round.n } else { 'medium' }
    $label = if ($round.kind -eq 'sprint') { "Sprint $($round.n)" } else { "Self-directed round $($round.n)" }
    $logFile = Join-Path $logDir ("{0}-{1}.jsonl" -f $round.kind, $round.n)
    $lastMsgFile = Join-Path $logDir ("{0}-{1}-last.txt" -f $round.kind, $round.n)
    $briefPath = Join-Path $logDir ("{0}-{1}-brief.md" -f $round.kind, $round.n)

    $gateTier = 'fast'
    if ($round.kind -eq 'sprint') {
      $gateTier = Write-SprintBrief $round.n $roundBase $briefPath
    }

    Write-RunLog "Starting $label (model=$Model, effort=$effort, gate=$gateTier, base=$roundBase)"
    $common = @"
You are GPT-6.2 Sol (Codex), the main coding agent on StageForge (``main``, base ``$roundBase``).

TOKEN & SPEED RULES (MANDATORY):
- Read ``AGENTS.md`` and the pre-sliced sprint brief at ``$briefPath`` first.
- NEVER read ``HANDOFF.md``, ``src/App.tsx``, ``src/engine/StageEngine.ts``, or any file >30 KB (e.g. ``offlineExport.ts``, ``StageDesigner.tsx``, ``docs/implementation-plan.md``, ``show-v24.schema.json``, ``XrShowApp.tsx``) whole. Use ``rg -n`` and targeted line slices only.
- Use ``scripts\check-sprint.ps1 -Gate $gateTier`` instead of running raw verbose ``npm run gate:*`` — it runs the gate + ``/stageforge/`` bundle check and prints a compact summary while saving full logs to ``%TEMP%``.
- Check ``$logDir\qa-status.txt`` and ``$logDir\advisor-status.txt``.

WORKFLOW:
1. TOUGH-DECISION ADVISOR (OPTIONAL, READ-ONLY):
   - Only if facing a hard architectural, schema, Electron IPC/CSP, safety-interlock, recovery-race, or XR/bundle-budget decision, write a focused question to ``$qaDir\sprint-$($round.n)-design.md`` and run:
       powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ask-advisor.ps1 -Advisor auto -QuestionFile "$qaDir\sprint-$($round.n)-design.md"
   - Skip for straightforward implementation. Verify any advice against code and log model + verdict.

2. IMPLEMENT & TEST:
   - Read the active test policy in HANDOFF.md. Include focused browser and Desktop checks outside the fast gate.
   - Implement the full sprint scope cleanly with unit + E2E/desktop regression tests as required.
   - Run targeted tests while iterating, then run ``powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check-sprint.ps1 -Gate $gateTier``.

3. MANDATORY SONNET 5.5 DIFF QA (EVERY CODE SPRINT, READ-ONLY):
   - Commit or stage your sprint candidate, then run:
       powershell -NoProfile -ExecutionPolicy Bypass -File scripts\qa-diff.ps1 -Base $roundBase -Label "$label"
   - Read the generated QA file, verify every finding against source, fix every confirmed Critical/High (and cheap Medium) with a regression test, and run at most one ``-Recheck`` pass if Critical/High findings were fixed. Log any declined findings with a 1-line code-verified reason.

4. FINALIZE & COMMIT LOCALLY:
   - Only if fixes invalidate checks, re-run ``scripts\check-sprint.ps1`` (with ``-From <step>`` if only a tail step was invalidated) on the final code and commit cleanly on local ``main``.
   - Append a concise Overnight log entry (10–15 lines max: scope/SHAs, advisor if any, Sonnet QA verdict, gate + bundle delta, pending witnesses) to ``HANDOFF.md``. Keep at most 5 Overnight log entries in ``HANDOFF.md`` — move any older entry to ``docs/archive/handoff-history.md`` in the same log commit so ``HANDOFF.md`` never bloats again.
   - Push main after the round passes QA (standing owner approval); NEVER bypass/remove push guards, NEVER use ``--no-verify``, NEVER rewrite history.
   - Reply with a single final line: ``DONE`` (plus short SHA), or ``BLOCKED: <reason>``.
"@

    $prompt = if ($round.kind -eq 'sprint') {
      "$common`n`nExecute $label in full from ``$briefPath``."
    } else {
      "$common`n`nWrite a brief consult to ``$qaDir\round-$($round.n)-design.md``, call ``scripts\ask-advisor.ps1 -Advisor auto``, pick the top high-value improvement, implement it end-to-end with Sonnet QA and gates, and commit locally."
    }

    if ($DryRun) {
      $promptPath = Join-Path $logDir "sprint-$($round.n)-prompt.md"
      [IO.File]::WriteAllText($promptPath, $prompt, $utf8)
      Write-RunLog "  [DryRun] prompt: $promptPath"
      Write-RunLog "  [DryRun] brief: $briefPath"
      Write-RunLog "  [DryRun] cmd:   codex exec -m $Model -c model_reasoning_effort=$effort --dangerously-bypass-approvals-and-sandbox --json -C $repo -o $lastMsgFile -"
      if ($index -ge $rounds.Count) { break }
      continue
    }

    $started = Get-Date
    $result = Invoke-Codex $prompt $null $effort $logFile $lastMsgFile
    Write-RunLog "$label turn 1: $($result.status), $([math]::Round([double]$result.duration_seconds / 60, 1)) min, thread $($result.thread_id)"

    if ($result.status -ne 'SUCCESS' -and [double]$result.duration_seconds -lt 60) {
      $failStreak++
      if ($failStreak -ge 3) {
        Write-RunLog "Codex failed immediately $failStreak times in a row ($($result.status)); stopping."
        break
      }
      Write-RunLog "Codex failed fast ($($result.status)); retrying $label in 20 s (attempt $($failStreak + 1) of 3)."
      Start-Sleep -Seconds 20
      if ($round.kind -eq 'sprint') { $index-- } else { $k-- }
      continue
    }
    $failStreak = 0

    # Safety net: if Sol committed code changes on Turn 1 without creating a Sonnet QA file, run qa-diff.ps1 now.
    $headNow = (git rev-parse --short HEAD).Trim()
    $qaSlug = ($label -replace '[^a-zA-Z0-9_-]', '-').ToLowerInvariant()
    $hasReceipt = $false
    foreach ($file in (Get-ChildItem $qaDir -Filter "$qaSlug-*.md" -File)) {
      if ($file.LastWriteTime -lt $started -or $file.Name -notmatch "^$qaSlug-(qa|recheck)-([0-9a-f]+)\.md$") { continue }
      $reviewed = $Matches[2]
      if (-not (Select-String -LiteralPath $file.FullName -Pattern '^VERDICT: (CLEAN|FINDINGS)' -Quiet)) { continue }
      git merge-base --is-ancestor $reviewed HEAD
      if ($LASTEXITCODE -ne 0) { continue }
      git diff --quiet $reviewed HEAD -- . ':(exclude)HANDOFF.md' ':(exclude)docs/**'
      if ($LASTEXITCODE -eq 0) { $hasReceipt = $true; break }
    }
    $autoQaNote = ''
    if ($headNow -ne $roundBase -and -not $hasReceipt) {
      Write-RunLog "$label produced commits ($roundBase..$headNow) with no Sonnet QA receipt; running scripts\qa-diff.ps1 automatically..."
      $qaOut = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'qa-diff.ps1') -Base $roundBase -Label $label -Model $QaModel 2>&1 | Out-String).Trim()
      Write-RunLog "Auto Sonnet QA: $($qaOut -replace "`r?`n", ' | ')"
      if ($qaOut -notmatch 'VERDICT:\s*CLEAN') {
        $autoQaNote = " Automatic Sonnet 5.5 QA just ran and reported findings (``$qaOut``). Read that QA report, verify each finding against code, fix confirmed Critical/High issues with regression tests, re-verify with ``scripts\check-sprint.ps1``, and commit."
      }
    }

    for ($f = 1; $f -le $FollowUps -and $result.thread_id; $f++) {
      $initialReply = ("$($result.response)").Trim()
      if ($f -eq 1 -and -not $autoQaNote -and $initialReply -match '^\W*DONE\b' -and -not (git status --porcelain)) {
        Write-RunLog "$label clean tree + QA present + DONE on turn 1; skipping follow-up."
        break
      }
      $follow = "Follow-up check.$autoQaNote Run ``git status --short`` and ``git log --oneline -5``. Confirm: (1) Sonnet 5.5 read-only QA ran on the full diff from ``$roundBase`` and verified Critical/High findings are fixed with tests, (2) ``scripts\check-sprint.ps1`` passed on the final code including ``/stageforge/`` bundle headroom, (3) all work and the ``HANDOFF.md`` Overnight log entry are cleanly committed on local ``main``. Fix anything missing now, or report a blocker. Reply with one line: ``DONE`` or ``BLOCKED: <reason>``."
      $autoQaNote = ''
      $result = Invoke-Codex $follow $result.thread_id $effort $logFile $lastMsgFile
      $reply = ("$($result.response)").Trim()
      $preview = $reply.Substring(0, [Math]::Min(160, $reply.Length)) -replace "`r?`n", ' '
      Write-RunLog "$label follow-up $f : $($result.status) : $preview"
      if ($reply -match '^\W*DONE\b' -and -not (git status --porcelain)) { break }
    }

    Stop-RepoProcesses

    if ($result.status -ne 'SUCCESS' -or ("$($result.response)").Trim() -notmatch '^\W*DONE\b' -or $autoQaNote) {
      Write-RunLog "$label did not finish successfully; stopping the queue."
      exit 1
    }
    if (git status --porcelain) {
      Write-RunLog "$label left uncommitted work; stopping."
      exit 1
    }
    if ((git branch --show-current) -ne 'main') {
      Write-RunLog "Session moved to '$(git branch --show-current)'; switching back to main."
      git switch main
    }
    $now = (git ls-remote origin main 2>$null) -split "\s+" | Select-Object -First 1
    if ($now -and $baseline -and $now -ne $baseline) {
      Write-RunLog "WARNING: origin/main changed ($now) during the run."
    }
    Write-RunLog "$label finished. Local main: $(git log --oneline -1)"
  }
} finally {
  if (-not $DryRun) {
    if ($hookInstalled -and (Test-Path $hookFile) -and ((Get-Content $hookFile -Raw) -match $hookMarker)) {
      Remove-Item $hookFile -Force
    }
    if ($previousPushUrl) { git config --local remote.origin.pushurl $previousPushUrl }
    else { git config --local --unset remote.origin.pushurl }
    [void][StageForgeRunner.Power]::SetThreadExecutionState([uint32]'0x80000000')
  }
  Write-RunLog "Overnight run ended; push guards removed. Commits are local only. Logs: $logDir"
}
