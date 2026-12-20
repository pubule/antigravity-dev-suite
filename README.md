# /dev — Magnitude-Aware SDLC Pipeline Suite

Deterministic, magnitude-aware SDLC pipeline for **Claude Code**.
Automates software engineering from idea to release-ready code by scaling ceremony (triage, brainstorming, design councils, structured planning, isolated TDD worktrees, adversarial code reviews, and quality gates) based on task magnitude.

Includes interactive visual documentation: see [`README.html`](./README.html).

---

## ⚡ Key Capabilities

- **Deterministic Routing Table (Zero-Bypass Policy):**
  - **STANDARD (Default Baseline):** Applied to all feature, bug, logic, script, refactor, and documentation changes. Runs Brainstorming, structured planning with user-confirmed Acceptance Criteria, isolated git worktrees, Evaluator-Optimizer TDD loops, and Gate 8.5.
  - **COMPLEX:** Architectural changes, new modules, security-sensitive work (Challenger Design Review, rigorous planning, dual adversarial reviews, Knowledge Quiz).
  - **TRIVIAL Permanently Abolished:** To prevent model drift, hallucinated shortcuts, and confirmation bias (especially on fast/flash models), TRIVIAL magnitude has been completely eliminated from the pipeline. Autonomous selection or attempt to write TRIVIAL is blocked by `trivialGuard` in the PreToolUse and Stop hooks.
- **Enforced Quality Gates:**
  - **Gate G1:** Design Review GO mandatory for COMPLEX tasks.
  - **Gate G2:** Implementation plan saved to disk with confirmed Acceptance Criteria for STANDARD+.
  - **Gate G8.5:** Deterministic Oracle Gate (test suite exit 0 + compiler/linter exit 0).
  - **Gate G8.5b:** Resilience & Observability Strategy verification for greenfield code.
  - **Gate G8.5c:** Agent Tracing checklist for code that calls an LLM or runs a tool-calling loop (IS_AGENTIC).
  - **Gate G8.5d:** Profile-Oriented Configuration checklist for configurable apps/tools (HAS_CONFIG).
  - **Gate G8.5e:** Credential Isolation checklist for sensitive tokens, passwords, and secrets (HAS_CREDENTIALS).
  - **Gate G8.6:** UI Quality Gate for frontend code (detect CLI scan).
  - **Gate GT:** Production tracing must be recording before Phase 1 (only the user can waive it).
- **Production Tracing (`dev-trace`):** every session records tool calls, reasoning steps, latency and failures through hooks, so a bad run is diagnosed from evidence instead of guessed. See [Production Tracing](#-production-tracing).
- **Parallel Workflow Engine:** Runs TDD tasks across isolated git worktrees in parallel, merges changes deterministically, runs self-healing auto-debug loops, and executes adversarial review refutation.
- **Session Recovery & Handoff:** State persistence in `.dev-pipeline-state.json` paired with a human-readable `HANDOFF.md` to safely resume interrupted tasks across `/clear`, compaction, or terminal restarts.

---

## 📦 Prerequisites

1. **Git** (available in system `PATH`)
2. **Node.js** (v18+ recommended; already required by Claude Code)
3. **Claude Code CLI** (`npm install -g @anthropic-ai/claude-code`)

---

## 🚀 Quickstart Installation (Option 2)

Setup scripts verify prerequisites, install required dependencies (`superpowers` and `security-audit`), and register the `/dev` suite.

### macOS / Linux
```bash
git clone <REPO_URL>
cd dev-skill
chmod +x setup.sh
./setup.sh
```

### Windows (PowerShell)
```powershell
git clone <REPO_URL>
cd dev-skill
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

### Or via Claude Code Marketplace
```bash
/plugin marketplace add <owner>/<repo>
/plugin install dev --marketplace <owner>/<repo>
```

---

## 🧩 Dependencies Installed by Setup

The setup script automatically wires together:

| Dependency | Type | Role in Pipeline |
|---|---|---|
| `superpowers@claude-plugins-official` | Claude Code Plugin | Brainstorming, plan generation, git worktree management, branch finalization |
| `maestro@maestro-orchestrator` | Claude Code Plugin | Multi-agent specialized roles, structured review (`review-code`), a11y & perf audits |
| `security-audit` | Claude Code Skill | Cloudflare SAST security audit (Phase 8.5) |
| `dev` | Plugin / Skill | SDLC pipeline orchestrator, handoff detector hook, parallel workflow execution |

---

## 🛠️ Usage

Inside any Claude Code session in your project root:

```bash
# Interactive launch
/dev

# Or with task description
/dev implement retry with exponential backoff on HTTP client
```

### Resuming Interrupted Work

When a session is cleared or interrupted:
- The `SessionStart` hook detects any active `HANDOFF.md` in progress.
- Run `/dev`: the pipeline inspects state and prompts you to resume from the exact interrupted phase without repeating completed work.

---

## 🔭 Production Tracing

Stop guessing what the agent did. With the plugin installed, hooks record a trace of every Claude Code session, with no effort from the model:

| Recorded | How |
|---|---|
| Tool calls: name, redacted input summary, outcome, verbatim error | `PreToolUse` / `PostToolUse` / `PostToolUseFailure` hooks, cross-checked with the transcript |
| Latency of each tool call and each model call, token usage | hook and transcript timestamps |
| Reasoning step that led to each tool call | the visible thinking/text preceding the call in the transcript |
| `/dev` phases and gate verdicts | every write to `.dev-pipeline-state.json` |
| Subagents and Workflow agents (duration, outcome) | `SubagentStart/Stop` hooks, `devTrace` spans returned by `implement-and-review.js` |
| Nested AI calls from the shell (`claude -p`, `gemini -p`, `agy -p`, `codex exec`, ...): model, turns, tokens, cost, the nested agent's tool calls and errors, link to the child trace | Bash hooks + parsing of `--output-format json/stream-json` |

Traces live in `<git-common-dir>/dev-trace/<session>.jsonl`: one file per session, shared by all worktrees, never in the working tree. Secrets are redacted, file contents are never stored, and files older than 14 days are pruned.

```bash
D=~/.claude/plugins/.../skills/dev    # or wherever the dev skill is installed
node $D/dev-trace.js doctor             # is this session being traced?
node $D/dev-trace.js summary            # phases, per-tool avg/p95/max latency, failures + "why", slowest calls
node $D/dev-trace.js failures           # each failed call with its input, reasoning and verbatim error
node $D/dev-trace.js show --slow 10     # the 10 slowest calls on the timeline
node $D/dev-trace.js export > trace.json   # OTLP/JSON for Jaeger, Phoenix, Langfuse, Tempo
```

**How it is enforced in `/dev`:**
- **Gate GT:** Phase 0 runs `doctor`. An untraced run needs the user's explicit waiver.
- **Diagnose from the trace:** every debug, remediation, NO-GO and resume step starts from `dev-trace.js failures` and cites the verbatim error.
- **Stop check (Gate G8.5 enforcement):** while a pipeline is active, the Stop hook blocks if: (1) a test, build, lint or type-check command failed in the turn and was never re-run green; (2) code files were modified (`Edit`/`Write`) in Phase 5+ without any subsequent verification/test command executed. The agent cannot self-certify completion verbally without programmatic exit code 0.
- **Ship Council** receives the trace summary. **Phase 11** reports `N tool calls, F failures (U unresolved)`.
- **Nested AI calls:** while a pipeline is active, a headless `agy`/`claude`/`gemini`/`codex`/`cursor-agent` call without structured output is denied, because its internals would be invisible (e.g. `agy -p "…" --output-format stream-json --print-timeout 15m`). The trace flags `agy` runs with no timeout, since its default is unlimited. CLIs without a JSON mode are still traced for latency and outcome, and flagged as "internals not traced".
- **You choose what to see (gate GA):** when the tool you are building calls an AI (SDK or `claude -p` / `gemini -p` / `agy -p` / `codex exec`), `/dev` must ask you how much you want to inspect: **A** full (reasoning per step, metrics, traces, failures, report + OTLP), **B** pick items, **C** minimal, **D** none. The Stop hook scans the diff for SDK imports and headless AI CLI calls and blocks until your answer is recorded. Your choice becomes requirements in the design, the plan and gate G8.5c. To make A your standing default (still confirmed with one line each time), put `{"agentObservabilityDefault": "A"}` in `~/.claude/dev-pipeline.json`.
- **Code you build (IS_AGENTIC):** if the change calls an LLM through an SDK or spawns a headless AI CLI (`claude -p`, `gemini -p`, `agy -p`, ...), or runs an agent loop, the design must include an Agent Tracing section (run id, LLM, tool and decision-step spans, error spans, redaction). Gate G8.5c verifies it with a real run.

| Variable | Effect |
|---|---|
| `DEV_TRACE=0` | disable recording |
| `DEV_TRACE_GATE=0` | disable the Stop check |
| `DEV_TRACE_CONTENT=summary\|full\|minimal` | how much input/reasoning text is kept (default `summary`) |
| `DEV_TRACE_DIR` | storage directory override |
| `DEV_TRACE_RETENTION_DAYS` | retention (default 14) |

> Tracing needs the hooks, so install the suite as a plugin. The bare-skill fallback copy does not trace, and `/dev` flags that at gate GT.

Tests: `node --test tests/*.test.js` (Node 18+, no dependencies).

---

## 🗑️ Uninstallation

- **macOS / Linux:** `./uninstall.sh`
- **Windows:** `powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`

---

## 📄 License

MIT License. See [LICENSE](./LICENSE).
