export const meta = {
  name: "kempt-adversarial-validation",
  description: "CodeX strict review ↔ Claude oppose+fix loop on the Kempt app, until clean",
  phases: [
    { title: "CodeX 审查 R1" },
    { title: "Claude 对抗 R1" },
    { title: "Claude 修复 R1" },
    { title: "CodeX 审查 R2" },
    { title: "Claude 对抗 R2" },
    { title: "Claude 修复 R2" },
    { title: "终审" },
  ],
};

const FINDINGS = {
  type: "object",
  additionalProperties: false,
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          severity: { type: "string", enum: ["critical", "high", "medium", "low"] },
          category: { type: "string" },
          file: { type: "string" },
          line: { type: "integer" },
          title: { type: "string" },
          detail: { type: "string" },
          suggestion: { type: "string" },
        },
        required: ["severity", "category", "file", "line", "title", "detail", "suggestion"],
      },
    },
    codexNote: { type: "string" },
  },
  required: ["findings", "codexNote"],
};

const VERDICT = {
  type: "object",
  additionalProperties: false,
  properties: {
    real: { type: "boolean" },
    severity: { type: "string", enum: ["critical", "high", "medium", "low"] },
    file: { type: "string" },
    title: { type: "string" },
    reason: { type: "string" },
    fixHint: { type: "string" },
  },
  required: ["real", "severity", "file", "title", "reason", "fixHint"],
};

const FIXRES = {
  type: "object",
  additionalProperties: false,
  properties: {
    applied: { type: "array", items: { type: "string" } },
    typecheckPass: { type: "boolean" },
    testsPass: { type: "boolean" },
    notes: { type: "string" },
  },
  required: ["applied", "typecheckPass", "testsPass", "notes"],
};

const CHECK = {
  type: "object",
  additionalProperties: false,
  properties: {
    typecheckPass: { type: "boolean" },
    testsPass: { type: "boolean" },
    summary: { type: "string" },
  },
  required: ["typecheckPass", "testsPass", "summary"],
};

const CODEX_PROMPT = [
  "You are an EXTREMELY strict, detail-obsessed senior security and correctness reviewer auditing 'Kempt',",
  "a local desktop tool (TypeScript: src/core engine, src/server Express API, src/web React frontend) that",
  "scans and cleans the local state of AI coding agents (Claude Code / Codex).",
  "It has HARD SAFETY RULES that must NEVER be violated:",
  "1) The scanner is READ-ONLY: it must never read secret/auth file contents (~/.codex/auth.json, secrets/),",
  "   never follow symlinks, and never read huge files (size-capped).",
  "2) The cleaner is REVERSIBLE ONLY: it moves files into a recycle bin and never hard-deletes (only",
  "   emptyRecycle deletes backups). It must never touch paths outside the agent home directories.",
  "3) Telemetry only sends anonymous kept/cleaned/invocation events + a HASHED MAC-derived device id;",
  "   never the raw MAC, never file contents; custom (non-public) skill names must be hashed.",
  "4) The HTTP server binds to localhost only, validates all inputs (no path traversal via ids), and never",
  "   leaks stack traces or real filesystem paths to clients.",
  "Review src/ thoroughly. Report REAL defects only: security holes, safety-rule violations, path traversal,",
  "irreversible deletes, missing/incorrect validation, unhandled errors, race conditions, logic bugs, type",
  "unsafety. Cite file + line. Do NOT report style nits or speculative/no-impact issues. If the code is",
  "correct, return an empty findings array. Output strictly as JSON matching the provided schema.",
].join(" ");

async function codexReview(round) {
  const out = `/tmp/kempt-codex-r${round}.json`;
  const logf = `/tmp/kempt-codex-r${round}.log`;
  const prompt =
    "Run EXACTLY this shell command from the repo root (it invokes the real Codex CLI and may take 2–6 minutes — " +
    "use a Bash timeout of 600000 ms):\n\n" +
    "```\n" +
    `timeout 560 codex exec -s read-only --output-schema /tmp/kempt-findings-schema.json -o ${out} ` +
    JSON.stringify(CODEX_PROMPT) +
    ` < /dev/null > ${logf} 2>&1\n` +
    "```\n\n" +
    `After it completes, read ${out} and return its \`findings\` array verbatim as your structured output, ` +
    `plus a one-line \`codexNote\` with the exit status and the tail of ${logf}. ` +
    `If ${out} is missing or unparseable, return findings: [] and explain in codexNote.`;
  return agent(prompt, { label: `codex-review-r${round}`, phase: `CodeX 审查 R${round}`, schema: FINDINGS });
}

async function oppose(findings, round) {
  return parallel(
    findings.map((f, i) => () =>
      agent(
        "Be a skeptical Claude Code reviewer ADVERSARIALLY challenging a CodeX finding. Open the cited file in " +
          "this repo and read the real code around it. Decide if it is a GENUINE defect that must be fixed, or a " +
          "false positive / style nit / no-impact claim. Do not trust CodeX; verify against the code and the app's " +
          "safety rules. Finding:\n" +
          JSON.stringify(f, null, 2) +
          "\nReturn your verdict (real = true only if it is a genuine defect worth fixing).",
        { label: `oppose-r${round}-${i}`, phase: `Claude 对抗 R${round}`, schema: VERDICT },
      ),
    ),
  );
}

async function fix(realFindings, round) {
  return agent(
    "You are fixing CONFIRMED defects in the Kempt repo (the working dir). Apply minimal, correct fixes by " +
      "editing the relevant files. Never weaken the safety rules (read-only scan, reversible-only clean, hashed " +
      "telemetry, localhost-only validated API). After editing, run `npx tsc --noEmit` and then `npx vitest run` " +
      "(use a Bash timeout of 300000 ms). BOTH must pass; if your fix breaks a test, correct it until green. " +
      "Confirmed issues to fix:\n" +
      JSON.stringify(realFindings, null, 2) +
      "\nReturn the list of changes you applied and the final typecheck/test pass booleans.",
    { label: `fix-r${round}`, phase: `Claude 修复 R${round}`, schema: FIXRES },
  );
}

// ---- adversarial loop ----
let totalConfirmed = 0;
let totalFixedRounds = 0;
for (let round = 1; round <= 2; round++) {
  phase(`CodeX 审查 R${round}`);
  const review = await codexReview(round);
  const findings = (review && review.findings) || [];
  log(`R${round}: CodeX 提出 ${findings.length} 条 — ${review ? review.codexNote : "no review"}`);
  if (findings.length === 0) {
    log(`R${round}: CodeX 无发现,提前收敛`);
    break;
  }
  phase(`Claude 对抗 R${round}`);
  const verdicts = await oppose(findings, round);
  const real = findings.filter((_f, i) => verdicts[i] && verdicts[i].real);
  log(`R${round}: 对抗确认真实缺陷 ${real.length}/${findings.length}`);
  totalConfirmed += real.length;
  if (real.length === 0) {
    log(`R${round}: 全部为误报/不影响,收敛`);
    break;
  }
  phase(`Claude 修复 R${round}`);
  const fres = await fix(real, round);
  totalFixedRounds++;
  log(`R${round}: 修复完成 typecheck=${fres && fres.typecheckPass} tests=${fres && fres.testsPass}`);
}

phase("终审");
const finalCheck = await agent(
  "Final gate: from the repo root run `npx tsc --noEmit` and then `npx vitest run` (Bash timeout 300000 ms). " +
    "Report whether each passes and include the vitest summary line (e.g. 'Tests N passed').",
  { label: "final-verify", phase: "终审", schema: CHECK },
);

return {
  rounds: totalFixedRounds,
  confirmedDefectsFixed: totalConfirmed,
  finalTypecheckPass: finalCheck && finalCheck.typecheckPass,
  finalTestsPass: finalCheck && finalCheck.testsPass,
  finalSummary: finalCheck && finalCheck.summary,
};
