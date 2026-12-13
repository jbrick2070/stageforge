<#
Read-only tough-decision advisor for StageForge (Claude Opus 5.5 and/or GPT-6.3 Astra).
Use ONLY for hard architectural, schema, Electron security/IPC, safety interlock, recovery-race,
XR/bundle-budget, or 4+ core-file decisions.

Examples:
  scripts\ask-advisor.ps1 -Advisor auto  -QuestionFile "$env:TEMP\stageforge-qa\sprint-67-design.md"
  scripts\ask-advisor.ps1 -Advisor opus  -QuestionFile "$env:TEMP\stageforge-qa\sprint-67-design.md"
  scripts\ask-advisor.ps1 -Advisor astra -QuestionFile "$env:TEMP\stageforge-qa\sprint-67-design.md"
  scripts\ask-advisor.ps1 -Advisor both  -QuestionFile "$env:TEMP\stageforge-qa\sprint-75-design.md"
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$QuestionFile,
  [ValidateSet('auto', 'opus', 'astra', 'both')]
  [string]$Advisor = 'auto',
  [ValidateSet('opus', 'astra')]
  [string]$Prefer = 'astra',
  [string]$OpusModel = 'claude-opus-5-5',
  [string]$AstraModel = 'gpt-6.3-astra',
  [ValidateSet('medium', 'high', 'xhigh', 'max')]
  [string]$AstraEffort = 'high'
)

$ErrorActionPreference = 'Continue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

if (-not (Test-Path $QuestionFile)) {
  Write-Error "QuestionFile not found: $QuestionFile"
  exit 1
}

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$dir = Split-Path -Parent $QuestionFile
$baseName = [IO.Path]::GetFileNameWithoutExtension($QuestionFile)
$questionText = Get-Content -Path $QuestionFile -Raw -Encoding utf8

$wrapper = @"
READ-ONLY DESIGN ADVISOR CONSULT (StageForge):
- Do NOT edit files, commit, push, or run test suites.
- Inspect only the specific files/line ranges mentioned below using read-only tools.
- Be concise and decisive: give your recommended option, key edge cases/failure modes, exact file/invariant constraints (bundle headroom, Quest XR gate, frozen schemas, Electron CSP/IPC, DMX interlocks), and a 1-line Verdict (``APPROVE``, ``APPROVE WITH CHANGES``, or ``RETHINK``).

---
$questionText
"@

function Invoke-OpusAdvisor([string]$outFile) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $out = ($wrapper | & claude -p --model $OpusModel --permission-mode plan --allowedTools 'Bash(git diff:*),Bash(git status:*),Bash(git log:*),Bash(git show:*),Read,Grep,Glob' 2>&1 | Out-String)
  $code = $LASTEXITCODE
  $sw.Stop()
  if ($code -eq 0 -and $out.Trim()) {
    [IO.File]::WriteAllText($outFile, $out, $utf8)
    Write-Host "ADVISOR_MODEL: $OpusModel"
    Write-Host "ADVISOR_DURATION: $([math]::Round($sw.Elapsed.TotalSeconds, 1))s"
    Write-Host "ADVISOR_FILE: $outFile"
    return $true
  }
  Write-Warning "Opus advisor ($OpusModel) failed (exit $code): $($out.Substring(0, [Math]::Min(240, $out.Length)))"
  return $false
}

function Invoke-AstraAdvisor([string]$outFile) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  if (Test-Path $outFile) { Remove-Item $outFile -Force -ErrorAction SilentlyContinue }
  $raw = ($wrapper | & codex exec -m $AstraModel -c "model_reasoning_effort=$AstraEffort" -s read-only --skip-git-repo-check --ephemeral -C $repo -o $outFile - 2>&1 | Out-String)
  $code = $LASTEXITCODE
  $sw.Stop()
  if ($code -eq 0 -and (Test-Path $outFile) -and (Get-Content $outFile -Raw -Encoding utf8).Trim()) {
    Write-Host "ADVISOR_MODEL: $AstraModel ($AstraEffort)"
    Write-Host "ADVISOR_DURATION: $([math]::Round($sw.Elapsed.TotalSeconds, 1))s"
    Write-Host "ADVISOR_FILE: $outFile"
    return $true
  }
  Write-Warning "Astra advisor ($AstraModel) failed (exit $code): $($raw.Substring(0, [Math]::Min(240, $raw.Length)))"
  return $false
}

$opusOut = Join-Path $dir "$baseName-opus-reply.md"
$astraOut = Join-Path $dir "$baseName-astra-reply.md"

switch ($Advisor) {
  'opus' {
    if (-not (Invoke-OpusAdvisor $opusOut)) { exit 1 }
  }
  'astra' {
    if (-not (Invoke-AstraAdvisor $astraOut)) { exit 1 }
  }
  'both' {
    $ok1 = Invoke-OpusAdvisor $opusOut
    $ok2 = Invoke-AstraAdvisor $astraOut
    if (-not ($ok1 -or $ok2)) { exit 1 }
  }
  'auto' {
    if ($Prefer -eq 'opus') {
      if (-not (Invoke-OpusAdvisor $opusOut)) {
        if (-not (Invoke-AstraAdvisor $astraOut)) { exit 1 }
      }
    } else {
      if (-not (Invoke-AstraAdvisor $astraOut)) {
        if (-not (Invoke-OpusAdvisor $opusOut)) { exit 1 }
      }
    }
  }
}
