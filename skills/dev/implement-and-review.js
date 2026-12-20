export const meta = {
  name: 'dev-implement-review',
  description: 'Anthropic Evaluator-Optimizer Engine: deterministic test oracle, error compaction, checkpoint rollbacks, atomic remediation, and adversarial task critic',
  phases: [
    { title: 'Implement', detail: 'TDD implementation with progressive task execution' },
    { title: 'Verify', detail: 'Evaluator-Optimizer test loop (max 3 cycles) with checkpoint rollback' },
    { title: 'Review', detail: 'Batched adversarial review + single atomic fixer' },
    { title: 'Audit', detail: 'Conditional audits + atomic remediation' },
    { title: 'Critic', detail: 'Adversarial Task Completion Critic against user specification' },
  ],
}

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
          file: { type: 'string' },
          description: { type: 'string' }
        },
        required: ['severity', 'description']
      }
    }
  },
  required: ['findings']
}

const PASS_FAIL_SCHEMA = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    totalTests: { type: 'number' },
    failureCount: { type: 'number' },
    failures: { type: 'array', items: { type: 'string' } }
  },
  required: ['passed']
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    refuted: { type: 'boolean' },
    reasoning: { type: 'string' }
  },
  required: ['refuted']
}

const CRITIC_SCHEMA = {
  type: 'object',
  properties: {
    isTaskFullySatisfied: { type: 'boolean' },
    blockingGaps: { type: 'array', items: { type: 'string' } },
    criteria: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          requirement: { type: 'string' },
          met: { type: 'boolean' },
          evidence: { type: 'string' },
          defect: { type: 'string' }
        },
        required: ['requirement', 'met', 'evidence']
      }
    }
  },
  required: ['isTaskFullySatisfied', 'blockingGaps']
}

// ─── Tracing ─────────────────────────────────────────────────────────
const devTrace = { version: 2, spans: [], rollbacks: 0, checkpoints: 0 }
let currentPhase = null
const now = () => Date.now()

function enterPhase(name) {
  currentPhase = name
  phase(name)
}

async function tracedAgent(prompt, opts = {}) {
  const span = { label: opts.label || 'agent', phase: opts.phase || currentPhase, start: now() }
  devTrace.spans.push(span)
  try {
    const result = await agent(prompt, opts)
    span.end = now()
    span.ok = result !== null && result !== undefined
    if (!span.ok) span.error = 'agent returned no result'
    else if (result && result.passed === false) span.error = `reported failure: ${(result.failures || []).slice(0, 5).join(' | ')}`.slice(0, 500)
    return result
  } catch (e) {
    span.end = now()
    span.ok = false
    span.error = String((e && e.message) || e).slice(0, 500)
    throw e
  }
}

// ─── Context Hygiene: Error Compaction ───────────────────────────────
function compactFailures(failures = []) {
  if (!failures || failures.length === 0) return 'Unknown failure (check test runner output)'
  return failures
    .map(f => {
      if (typeof f !== 'string') f = JSON.stringify(f)
      return f
        .split('\n')
        .filter(line => {
          const l = line.trim()
          if (!l) return false
          if (l.includes('node_modules/') || l.includes('internal/modules/')) return false
          return true
        })
        .slice(0, 15)
        .join('\n')
    })
    .slice(0, 5)
    .join('\n---\n')
}

// ─── Phase: IMPLEMENT (Progressive Single-Agent / Worktree Execution) ──
enterPhase('Implement')

const plan = await tracedAgent(
  `Read the implementation plan at ${args.planPath}. Extract all tasks as a JSON array. Each task needs an id, description, and list of files it will touch.`,
  {
    label: 'parse-plan',
    schema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              description: { type: 'string' },
              files: { type: 'array', items: { type: 'string' } },
              independent: { type: 'boolean' }
            },
            required: ['id', 'description']
          }
        }
      },
      required: ['tasks']
    }
  }
)

const tasks = plan.tasks || []
log(`Found ${tasks.length} tasks in plan`)

const tddInstruction = args.tddRequired
  ? 'Follow strict TDD: write a failing test first (RED), verify failure, then write minimal code to pass (GREEN).'
  : 'Implement the task cleanly with appropriate test coverage.'

// Anthropic Loop Pattern: execute sequentially in working tree to ensure progressive context consolidation
const implementedResults = []
for (let i = 0; i < tasks.length; i++) {
  const task = tasks[i]
  log(`Implementing task ${i + 1}/${tasks.length}: ${task.id}`)
  try {
    const res = await tracedAgent(
      `Implement this plan task progressively in the current working tree:\n\nTask: ${task.description}\nTarget files: ${(task.files || []).join(', ') || 'determine from task'}\n\n${tddInstruction}\n\nRun relevant tests to confirm green before finishing.`,
      {
        label: `impl:${task.id}`,
        phase: 'Implement'
      }
    )
    implementedResults.push(res)
  } catch (err) {
    log(`Task ${task.id} failed: ${err.message}`)
  }
}

// ─── Phase: VERIFY (Evaluator-Optimizer Loop with Checkpoint & Rollback) ─
enterPhase('Verify')

// Capture git checkpoint
let checkpointSha = null
try {
  const cpRes = await tracedAgent(
    'Run `git rev-parse HEAD` and return commit SHA. If there are uncommitted changes, run `git stash create` and return SHA.',
    { label: 'checkpoint-capture' }
  )
  checkpointSha = (typeof cpRes === 'string' ? cpRes : '').trim() || null
  if (checkpointSha) {
    devTrace.checkpoints++
    log(`Git checkpoint established: ${checkpointSha.slice(0, 8)}`)
  }
} catch (e) {
  log('Checkpoint creation skipped (no git or empty tree)')
}

let verifyPassed = false
let lastFailures = []
let prevFailureCount = Infinity

for (let attempt = 0; attempt < 3; attempt++) {
  log(`Verify cycle ${attempt + 1}/3`)
  const result = await tracedAgent(
    'Run the project test suite (or build fallback if no test script). Report pass/fail. For each failure, quote verbatim failure reason, assert diff, and file:line.',
    { label: `verify-oracle-${attempt}`, schema: PASS_FAIL_SCHEMA }
  )

  if (result.passed) {
    verifyPassed = true
    log(`Verification passed on attempt ${attempt + 1}`)
    break
  }

  const currentFailureCount = result.failureCount || (result.failures || []).length || 1
  lastFailures = result.failures || []

  // Anthropic Loop Guardrail: Rollback if attempt worsened failure count
  if (attempt > 0 && currentFailureCount > prevFailureCount && checkpointSha) {
    log(`Regression detected (failures increased from ${prevFailureCount} to ${currentFailureCount}). Rolling back to checkpoint.`)
    await tracedAgent(`git reset --hard ${checkpointSha}`, { label: `rollback-attempt-${attempt}` })
    devTrace.rollbacks++
  }
  prevFailureCount = currentFailureCount

  const compacted = compactFailures(lastFailures)
  log(`Verification failed (attempt ${attempt + 1}): ${currentFailureCount} failures. Passing compacted error context to debugger.`)

  await tracedAgent(
    `Systematic Evaluator-Optimizer Debugger:
Fix the root cause of these exact failures without guesswork.
Re-run the failing test command, apply surgical minimal fix, and confirm green.

Compacted Error Signal:
${compacted}`,
    { label: `debug-fix-${attempt}` }
  )
}

if (!verifyPassed) {
  return { status: 'FAILED', phase: 'verify', details: 'Tests failing after 3 Evaluator-Optimizer cycles', lastFailures, devTrace }
}

// ─── Phase: REVIEW (Adversarial Verify + Single Atomic Remediation) ───
enterPhase('Review')

const maestroReview = await tracedAgent(
  'Run structured code review on all changed files (`git diff HEAD~1` or uncommitted diff). Identify real correctness, security, edge-case bugs, hardcoded configurable parameters, and un-isolated credentials (secrets/tokens/passwords that must reside in a dedicated gitignored credentials file). Classify severity: LOW, MEDIUM, HIGH, CRITICAL.',
  { label: 'code-review', phase: 'Review', schema: FINDINGS_SCHEMA }
)

let allFindings = maestroReview?.findings || []
const highFindings = allFindings.filter(f => ['HIGH', 'CRITICAL'].includes(f.severity))

// Batched adversarial verification (Anthropic pattern: challenge findings to eliminate false positives)
if (highFindings.length > 0) {
  log(`Adversarial verification for ${highFindings.length} HIGH/CRITICAL findings in batch`)
  const adversaryVerdict = await tracedAgent(
    `Review these code review findings adversarially against the actual source code.
For each finding, determine if it is a genuine defect or a false positive. Default to refuted=true if questionable or cosmetic.

Findings to verify:
${JSON.stringify(highFindings, null, 2)}`,
    {
      label: 'adversarial-verifier',
      phase: 'Review',
      schema: {
        type: 'object',
        properties: {
          verdicts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                description: { type: 'string' },
                refuted: { type: 'boolean' },
                reasoning: { type: 'string' }
              },
              required: ['refuted']
            }
          }
        },
        required: ['verdicts']
      }
    }
  )

  const confirmedFindings = []
  const verdicts = adversaryVerdict?.verdicts || []
  for (let i = 0; i < highFindings.length; i++) {
    const v = verdicts[i]
    if (v && !v.refuted) {
      confirmedFindings.push(highFindings[i])
    }
  }

  log(`Adversarial result: ${confirmedFindings.length} confirmed, ${highFindings.length - confirmedFindings.length} refuted`)
  allFindings = [
    ...allFindings.filter(f => !['HIGH', 'CRITICAL'].includes(f.severity)),
    ...confirmedFindings
  ]
}

// Single Atomic Fixer Loop (max 2 cycles)
let remainingHigh = allFindings.filter(f => ['HIGH', 'CRITICAL'].includes(f.severity))
for (let cycle = 0; cycle < 2 && remainingHigh.length > 0; cycle++) {
  log(`Atomic remediation cycle ${cycle + 1}: fixing ${remainingHigh.length} confirmed defects`)
  await tracedAgent(
    `Apply a single atomic patch to resolve all confirmed defects ordered by priority (CRITICAL -> HIGH -> MEDIUM):
${JSON.stringify(allFindings, null, 2)}

Requirements:
1. Make surgical fixes preserving existing behavior.
2. Re-run tests to confirm no regressions.`,
    { label: `atomic-fixer-${cycle}` }
  )

  const recheck = await tracedAgent('Run test suite to verify atomic fix did not break existing behavior.', {
    label: `review-reverify-${cycle}`,
    schema: PASS_FAIL_SCHEMA
  })

  if (recheck.passed) {
    remainingHigh = []
    log('Atomic remediation successful, all tests green')
  } else {
    log('Remediation introduced test failure, fixing...')
    await tracedAgent(`Fix test regression caused by review patch: ${compactFailures(recheck.failures)}`, { label: `regression-fix-${cycle}` })
    const recheck2 = await tracedAgent('Re-run test suite.', { label: `regression-reverify-${cycle}`, schema: PASS_FAIL_SCHEMA })
    if (recheck2.passed) remainingHigh = []
  }
}

// ─── Phase: AUDIT (Parallel Conditional + Single Remediation) ────────
enterPhase('Audit')

const auditThunks = []
if (args.auditTriggers?.security) {
  auditThunks.push(() => tracedAgent(
    `Cloudflare SAST Security Audit: audit all changed files against Cloudflare security standards:
1. Hardcoded Secrets & Credentials (API keys, private tokens, passwords, env leaks).
2. Injections (SQLi, OS Command Injection via exec/spawn, Path Traversal, prototype pollution).
3. SSRF & External I/O (unvalidated URL fetching, missing timeout/AbortSignal on external requests).
4. Broken Auth & Access Control (IDOR, missing session/JWT guards at entrypoint, role bypass).
5. Data Leaks & Error Sanitization (PII, tokens or stack traces exposed to user responses or logs).
Classify strictly by severity: LOW, MEDIUM, HIGH, CRITICAL.`,
    { label: 'cloudflare-security-audit', phase: 'Audit', schema: FINDINGS_SCHEMA }
  ))
}
if (args.auditTriggers?.a11y) {
  auditThunks.push(() => tracedAgent(
    'Accessibility audit: check WCAG compliance, ARIA usage, keyboard navigation, contrast on changed frontend files.',
    { label: 'a11y-audit', phase: 'Audit', schema: FINDINGS_SCHEMA }
  ))
}
if (args.auditTriggers?.perf) {
  auditThunks.push(() => tracedAgent(
    'Performance check: identify N+1 queries, unbounded loops, missing pagination, unoptimized I/O on changed files.',
    { label: 'perf-audit', phase: 'Audit', schema: FINDINGS_SCHEMA }
  ))
}

let auditFindings = []
if (auditThunks.length > 0) {
  const auditResults = (await parallel(auditThunks)).filter(Boolean)
  auditFindings = auditResults.flatMap(r => r?.findings || [])
  const auditHigh = auditFindings.filter(f => ['HIGH', 'CRITICAL'].includes(f?.severity))

  if (auditHigh.length > 0) {
    log(`Fixing ${auditHigh.length} HIGH/CRITICAL audit findings via single atomic patch`)
    await tracedAgent(
      `Fix these critical audit findings atomically:\n${JSON.stringify(auditHigh, null, 2)}\nVerify tests stay green.`,
      { label: 'audit-atomic-fix' }
    )
  }
}

// ─── Phase: CRITIC (Anthropic Task Completion Critic) ────────────────
enterPhase('Critic')

log('Running Anthropic Adversarial Task Critic against user requirements')

let criticPassed = false
let lastCriticVerdict = null

for (let criticCycle = 0; criticCycle < 2 && !criticPassed; criticCycle++) {
  const criticPrompt = `You are the Adversarial Task Completion Critic.
Compare the actual \`git diff\` of changed files against:
1. The implementation plan/specification (${args.planPath || 'provided plan'})
${args.userPrompt ? `2. The original raw user request:
"""
${args.userPrompt}
"""` : ''}

Evaluate whether the implementation genuinely and completely solves the user request, or if it took shortcuts, mocked functionality, suffered plan drift, or missed edge cases.

Be rigorous and cynical:
1. Every acceptance requirement must have concrete evidence in the diff (cite file:line).
2. If any requirement from the plan or original user request is missing, incomplete, or mocked, set isTaskFullySatisfied = false and list the blocking gap.
3. Verify that requirements from the original user request are not omitted or distorted by plan drift.
4. If the tool or application has configurable elements (${args.hasConfig ? 'args.hasConfig is true' : 'prompts passed to models/CLIs, endpoints, ports, operational thresholds'}), verify they are exposed via a profile-oriented configuration file/section rather than hardcoded in source logic. Flag hardcoded prompts/endpoints as a blocking gap.
5. If the tool or application handles credentials (${args.hasCredentials ? 'args.hasCredentials is true' : 'API tokens, usernames, passwords, private keys, client secrets'}), verify they are strictly isolated in a dedicated credentials file, excluded from profile configs, covered by .gitignore, and supported by a dummy template (e.g. .env.example). Flag any hardcoded or non-isolated secrets as a blocking gap.
6. If the requirement involves deleting, deprecating, or renaming a pattern, term, or dependency, verify with concrete grep proof that zero dangling occurrences remain in documentation, scripts, configs, and codebase.
7. Only set isTaskFullySatisfied = true if you would confidently ship this to production without human intervention.`

  lastCriticVerdict = await tracedAgent(criticPrompt, {
    label: `task-critic-${criticCycle}`,
    phase: 'Critic',
    schema: CRITIC_SCHEMA
  })

  if (lastCriticVerdict?.isTaskFullySatisfied && (!lastCriticVerdict.blockingGaps || lastCriticVerdict.blockingGaps.length === 0)) {
    criticPassed = true
    break
  }

  const gaps = lastCriticVerdict?.blockingGaps || []
  log(`Task Critic cycle ${criticCycle + 1} identified ${gaps.length} unfulfilled requirements. Triggering targeted completion cycle.`)
  await tracedAgent(
    `The Adversarial Critic found that the task is NOT fully satisfied. Fix these exact blocking gaps:
${gaps.map(g => `- ${g}`).join('\n')}

Requirements:
- Implement the missing logic completely (no shortcuts).
- Add tests covering the gaps.
- Confirm all tests pass.`,
    { label: `critic-completion-fix-${criticCycle}` }
  )

  const oracleCheck = await tracedAgent('Run full test suite after completing critic gaps.', {
    label: `critic-oracle-check-${criticCycle}`,
    schema: PASS_FAIL_SCHEMA
  })

  if (!oracleCheck.passed) {
    return {
      status: 'FAILED',
      phase: 'critic',
      details: 'Tests failed after completing critic requirements',
      lastFailures: oracleCheck.failures,
      devTrace
    }
  }
}

if (!criticPassed) {
  return {
    status: 'FAILED',
    phase: 'critic',
    details: 'Adversarial Task Completion Critic: requirements remain unfulfilled after remediation',
    lastFailures: lastCriticVerdict?.blockingGaps || [],
    devTrace
  }
}

log('Adversarial Task Completion Critic passed: task genuinely satisfied')

// ─── Return results ──────────────────────────────────────────────────
return {
  status: 'SUCCESS',
  implemented: implementedResults.length,
  totalTasks: tasks.length,
  verified: verifyPassed,
  reviewFindings: allFindings,
  auditFindings,
  criticApproved: true,
  devTrace
}
