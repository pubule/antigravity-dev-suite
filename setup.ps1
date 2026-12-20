# PowerShell Setup Script for /dev SDLC Pipeline Suite
# Usage: powershell -ExecutionPolicy Bypass -File .\setup.ps1

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$claudeHome = Join-Path $env:USERPROFILE ".claude"

Write-Host "=== Setup /dev SDLC Pipeline Suite (Windows) ===" -ForegroundColor Cyan
Write-Host ""

# 1. Check prerequisites
Write-Host "[1/4] Checking prerequisites..." -ForegroundColor Yellow

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Error "ERROR: 'git' is not installed or not in PATH."
    exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "ERROR: 'node' is not installed or not in PATH. Required for hooks and Claude Code."
    exit 1
}

if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
    Write-Error "ERROR: 'claude' CLI is not installed or not in PATH. Install with: npm install -g @anthropic-ai/claude-code"
    exit 1
}

Write-Host "  ✓ git detected" -ForegroundColor Green
Write-Host "  ✓ node detected" -ForegroundColor Green
Write-Host "  ✓ claude CLI detected" -ForegroundColor Green
Write-Host ""

# 2. Install superpowers plugin
Write-Host "[2/4] Installing dependency: superpowers plugin..." -ForegroundColor Yellow
$installedSp = $false
try {
    & claude plugin install superpowers@claude-plugins-official --scope user
    if ($LASTEXITCODE -eq 0) {
        $installedSp = $true
        Write-Host "  ✓ superpowers plugin installed" -ForegroundColor Green
    }
} catch {}

if (-not $installedSp) {
    $localSp = Join-Path $scriptDir "proxy-llm-setup\plugins\superpowers"
    if (Test-Path $localSp) {
        & claude plugin install $localSp --scope user
        Write-Host "  ✓ superpowers plugin installed from local bundle" -ForegroundColor Green
    }
}
Write-Host ""

# 3. Install maestro plugin
Write-Host "[3/4] Installing dependency: maestro plugin..." -ForegroundColor Yellow
$installedMaestro = $false
try {
    & claude plugin marketplace add https://github.com/josstei/maestro-orchestrate.git 2>$null
    & claude plugin install maestro@maestro-orchestrator --scope user
    if ($LASTEXITCODE -eq 0) {
        $installedMaestro = $true
        Write-Host "  ✓ maestro plugin installed" -ForegroundColor Green
    }
} catch {}

if (-not $installedMaestro) {
    $localMaestro = Join-Path $scriptDir "proxy-llm-setup\plugins\maestro"
    if (Test-Path $localMaestro) {
        & claude plugin install $localMaestro --scope user
        Write-Host "  ✓ maestro plugin installed from local bundle" -ForegroundColor Green
    }
}
Write-Host ""

# 4. Install dev plugin and security-audit skill
Write-Host "[4/4] Installing dev plugin..." -ForegroundColor Yellow
$skillsDir = Join-Path $claudeHome "skills"
$secAuditTarget = Join-Path $skillsDir "security-audit"
$localSecAudit = Join-Path $scriptDir "proxy-llm-setup\skills\security-audit"
if (Test-Path $localSecAudit) {
    if (-not (Test-Path $secAuditTarget)) { New-Item -ItemType Directory -Path $secAuditTarget -Force | Out-Null }
    Copy-Item -Path "$localSecAudit\*" -Destination $secAuditTarget -Recurse -Force
    Write-Host "  ✓ security-audit skill installed" -ForegroundColor Green
}
$installSuccess = $false
try {
    & claude plugin marketplace add $scriptDir 2>$null
    & claude plugin install dev@dev-pipeline --scope user
    if ($LASTEXITCODE -eq 0) {
        $installSuccess = $true
        Write-Host "  ✓ dev plugin installed from $scriptDir" -ForegroundColor Green
    }
} catch {
    Write-Host "  ! Plugin install failed, falling back to direct copy..." -ForegroundColor Yellow
}

if (-not $installSuccess) {
    $devSkillTarget = Join-Path $skillsDir "dev"
    if (-not (Test-Path $devSkillTarget)) {
        New-Item -ItemType Directory -Path $devSkillTarget -Force | Out-Null
    }
    Copy-Item -Path (Join-Path $scriptDir "skills\dev\SKILL.md") -Destination $devSkillTarget -Force
    Copy-Item -Path (Join-Path $scriptDir "skills\dev\implement-and-review.js") -Destination $devSkillTarget -Force
    Copy-Item -Path (Join-Path $scriptDir "skills\dev\dev-trace.js") -Destination $devSkillTarget -Force
    Copy-Item -Path (Join-Path $scriptDir "skills\dev\README.html") -Destination $devSkillTarget -Force -ErrorAction SilentlyContinue
    Write-Warning "The bare-skill fallback has no hooks, so production tracing (dev-trace) will NOT record. /dev will flag this at gate GT."
    Write-Host "  ✓ Copied skill directly to $devSkillTarget" -ForegroundColor Green
}
Write-Host ""

# Ensure user-level hooks are installed
$hooksTarget = Join-Path $claudeHome "hooks"
if (-not (Test-Path $hooksTarget)) { New-Item -ItemType Directory -Path $hooksTarget -Force | Out-Null }
$localHooks = Join-Path $scriptDir "hooks"
if (Test-Path $localHooks) {
    Copy-Item -Path "$localHooks\*.js" -Destination $hooksTarget -Force
    Write-Host "  ✓ dev hooks installed to $hooksTarget" -ForegroundColor Green
}
Write-Host ""

# Default AI observability choice for tools that call an AI (asked/confirmed by /dev, gate GA)
$defaultsFile = Join-Path $HOME ".claude\dev-pipeline.json"
if (-not (Test-Path $defaultsFile)) {
    Set-Content -Path $defaultsFile -Value "{`n  `"agentObservabilityDefault`": `"A`"`n}" -Encoding UTF8
    Write-Host "  ✓ AI observability default set to A (full) in $defaultsFile" -ForegroundColor Green
}
Write-Host ""

# Configure automatic /dev enforcement in CLAUDE.md
$claudeMdFile = Join-Path $claudeHome "CLAUDE.md"
$marker = "## Mandatory /dev Pipeline for Development Tasks"

$claudeMdContent = @"

# Global Instructions

## Mandatory /dev Pipeline for Development Tasks

When the user asks to implement, fix, build, add, refactor, debug, test, script, or modify code or configuration (any task that creates or changes files or writes code), you MUST immediately invoke `Skill(dev, args: "<full user prompt>")` as your very first action. Do NOT implement or edit files directly before entering the `/dev` pipeline. Every development task is at minimum STANDARD (or COMPLEX).
For pure read-only questions, explanations, architectural questions, or factual lookups (e.g. "where is X defined", "explain Y", "how does Z work"), answer directly without invoking `/dev`.

## Git Authorship

Never include Claude or any AI as author or co-author in git commits, pull requests, or merge requests. No `Co-Authored-By` trailers, no AI attribution in commit messages or PR/MR descriptions. Authorship belongs to the human committer only.

## Handoff File (mandatory, every project)

Every project I work on keeps a `HANDOFF.md` in its project root (the git toplevel, or the nearest directory with a project marker — `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`, `.git`, `CLAUDE.md`). It is the human-readable context snapshot that survives `/clear`, compaction, and new sessions. This applies to all work, not only work driven by the `/dev` pipeline.
"@

if (Test-Path $claudeMdFile) {
    $existing = Get-Content -Raw -Path $claudeMdFile
    if ($existing -notmatch [regex]::Escape($marker)) {
        Add-Content -Path $claudeMdFile -Value $claudeMdContent -Encoding utf8
        Write-Host "  ✓ Added mandatory /dev rule to $claudeMdFile" -ForegroundColor Green
    } else {
        Write-Host "  ✓ Mandatory /dev rule already present in $claudeMdFile" -ForegroundColor Green
    }
} else {
    Set-Content -Path $claudeMdFile -Value $claudeMdContent -Encoding utf8
    Write-Host "  ✓ Created $claudeMdFile with mandatory /dev rule" -ForegroundColor Green
}
Write-Host ""

Write-Host "=== Installation complete ===" -ForegroundColor Cyan
Write-Host "You can now run /dev inside any Claude Code session." -ForegroundColor Green
