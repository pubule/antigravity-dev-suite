#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=== Setup /dev SDLC Pipeline Suite ==="
echo ""

# 1. Check prerequisites
echo "[1/4] Checking prerequisites..."

if ! command -v git >/dev/null 2>&1; then
    echo "ERROR: 'git' is not installed or not in PATH." >&2
    exit 1
fi

if ! command -v node >/dev/null 2>&1; then
    echo "ERROR: 'node' is not installed or not in PATH. Required for hooks and Claude Code." >&2
    exit 1
fi

if ! command -v claude >/dev/null 2>&1; then
    echo "ERROR: 'claude' CLI is not installed or not in PATH." >&2
    echo "Install Claude Code first: npm install -g @anthropic-ai/claude-code" >&2
    exit 1
fi

echo "  ✓ git $(git --version | awk '{print $3}')"
echo "  ✓ node $(node --version)"
echo "  ✓ claude CLI detected"
echo ""

# 2. Install superpowers plugin
echo "[2/4] Installing dependency: superpowers plugin..."
if claude plugin install superpowers@claude-plugins-official --scope user; then
    echo "  ✓ superpowers plugin installed"
elif [ -d "${SCRIPT_DIR}/proxy-llm-setup/plugins/superpowers" ]; then
    claude plugin install "${SCRIPT_DIR}/proxy-llm-setup/plugins/superpowers" --scope user 2>/dev/null || true
    echo "  ✓ superpowers plugin installed from local bundle"
else
    echo "  ! Warning: could not install superpowers automatically. Verify marketplace access." >&2
fi
echo ""

# 3. Install maestro plugin
echo "[3/4] Installing dependency: maestro plugin..."
claude plugin marketplace add https://github.com/josstei/maestro-orchestrate.git 2>/dev/null || true
if claude plugin install maestro@maestro-orchestrator --scope user 2>/dev/null; then
    echo "  ✓ maestro plugin installed"
elif [ -d "${SCRIPT_DIR}/proxy-llm-setup/plugins/maestro" ]; then
    claude plugin install "${SCRIPT_DIR}/proxy-llm-setup/plugins/maestro" --scope user 2>/dev/null || true
    echo "  ✓ maestro plugin installed from local bundle"
else
    echo "  ! Warning: could not install maestro automatically. Verify marketplace access." >&2
fi
echo ""

# 4. Install dev plugin and security-audit skill
echo "[4/4] Installing dev plugin..."
mkdir -p "${HOME}/.claude/skills/security-audit"
if [ -d "${SCRIPT_DIR}/proxy-llm-setup/skills/security-audit" ]; then
    cp -r "${SCRIPT_DIR}/proxy-llm-setup/skills/security-audit/"* "${HOME}/.claude/skills/security-audit/"
    echo "  ✓ security-audit skill installed"
fi

claude plugin marketplace add "${SCRIPT_DIR}" 2>/dev/null || true
if claude plugin install dev@dev-pipeline --scope user; then
    echo "  ✓ dev plugin installed from ${SCRIPT_DIR}"
else
    echo "  ! Falling back to copying skill into ~/.claude/skills/dev..."
    mkdir -p "${HOME}/.claude/skills/dev"
    cp "${SCRIPT_DIR}/skills/dev/SKILL.md" "${HOME}/.claude/skills/dev/"
    cp "${SCRIPT_DIR}/skills/dev/implement-and-review.js" "${HOME}/.claude/skills/dev/"
    cp "${SCRIPT_DIR}/skills/dev/dev-trace.js" "${HOME}/.claude/skills/dev/"
    cp "${SCRIPT_DIR}/skills/dev/README.html" "${HOME}/.claude/skills/dev/" 2>/dev/null || true
    echo "  ! Note: the bare-skill fallback has no hooks, so production tracing (dev-trace) will NOT record. /dev will flag this at gate GT." >&2
    echo "  ✓ Copied skill directly to ~/.claude/skills/dev"
fi
echo ""

# Ensure user-level hooks are installed
mkdir -p "${HOME}/.claude/hooks"
if [ -d "${SCRIPT_DIR}/hooks" ]; then
    cp "${SCRIPT_DIR}/hooks/"*.js "${HOME}/.claude/hooks/" 2>/dev/null || true
    echo "  ✓ dev hooks installed to ~/.claude/hooks"
fi
echo ""

# Default AI observability choice for tools that call an AI (asked/confirmed by /dev, gate GA)
DEFAULTS="${HOME}/.claude/dev-pipeline.json"
if [ ! -f "${DEFAULTS}" ]; then
    printf '{\n  "agentObservabilityDefault": "A"\n}\n' > "${DEFAULTS}"
    echo "  ✓ AI observability default set to A (full) in ${DEFAULTS}"
fi
echo ""

# Configure automatic /dev enforcement in CLAUDE.md
CLAUDE_MD="${HOME}/.claude/CLAUDE.md"
mkdir -p "${HOME}/.claude"
RULE_MARKER="## Mandatory /dev Pipeline for Development Tasks"
if [ -f "$CLAUDE_MD" ] && grep -Fq "$RULE_MARKER" "$CLAUDE_MD"; then
    echo "  ✓ Mandatory /dev rule already present in $CLAUDE_MD"
else
    cat << 'EOF' >> "$CLAUDE_MD"

# Global Instructions

## Mandatory /dev Pipeline for Development Tasks

When the user asks to implement, fix, build, add, refactor, debug, test, script, or modify code or configuration (any task that creates or changes files or writes code), you MUST immediately invoke `Skill(dev, args: "<full user prompt>")` as your very first action. Do NOT implement or edit files directly before entering the `/dev` pipeline. Every development task is at minimum STANDARD (or COMPLEX).
For pure read-only questions, explanations, architectural questions, or factual lookups (e.g. "where is X defined", "explain Y", "how does Z work"), answer directly without invoking `/dev`.

## Git Authorship

Never include Claude or any AI as author or co-author in git commits, pull requests, or merge requests. No `Co-Authored-By` trailers, no AI attribution in commit messages or PR/MR descriptions. Authorship belongs to the human committer only.

## Handoff File (mandatory, every project)

Every project I work on keeps a `HANDOFF.md` in its project root (the git toplevel, or the nearest directory with a project marker — `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`, `.git`, `CLAUDE.md`). It is the human-readable context snapshot that survives `/clear`, compaction, and new sessions. This applies to all work, not only work driven by the `/dev` pipeline.
EOF
    echo "  ✓ Added mandatory /dev rules to $CLAUDE_MD"
fi
echo ""

echo "=== Installation complete ==="
echo "You can now run /dev inside any Claude Code session."
