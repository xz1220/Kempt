export const meta = {
  name: "kempt-tauri-validation",
  description: "CodeX strict review of the Rust/Tauri port -> Claude fixes correctness/security/interaction",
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
    cargoBuildPass: { type: "boolean" },
    cargoTestPass: { type: "boolean" },
    webBuildPass: { type: "boolean" },
    notes: { type: "string" },
  },
  required: ["applied", "cargoBuildPass", "cargoTestPass", "webBuildPass", "notes"],
};

const CHECK = {
  type: "object",
  additionalProperties: false,
  properties: {
    cargoBuildPass: { type: "boolean" },
    cargoTestPass: { type: "boolean" },
    webBuildPass: { type: "boolean" },
    summary: { type: "string" },
  },
  required: ["cargoBuildPass", "cargoTestPass", "webBuildPass", "summary"],
};

const CODEX_PROMPT = [
  "You are an EXTREMELY strict reviewer auditing the TAURI desktop port of Kempt under src-tauri/ (Rust)",
  "plus the shared React UI in src/web. The Rust engine is a port of the Node engine in src/core/*.ts and",
  "MUST preserve its safety rules: scanner is READ-ONLY (never reads secret/auth files, never follows",
  "symlinks, size-capped); cleaner is REVERSIBLE-ONLY (move into recycle, never hard-delete except",
  "empty/sweep); telemetry only sends hashed-MAC device id + kept/cleaned/invocation, custom skill names",
  "hashed, opt-in; the axum server is loopback-only, gates every /api call with a session token (cookie or",
  "X-Kempt-Session header) + Host/Origin checks (DNS-rebinding defense), validates inputs, and never leaks",
  "absolute paths or stack traces. Find REAL defects: Rust panics/unwraps that can crash, security holes in",
  "the axum guard or engine, path traversal, divergence from the TS engine behavior, broken session-token",
  "flow, unsafe Tauri window/navigation config, and Tauri-specific UI interaction (the -webkit-app-region",
  "drag CSS does NOT work in WKWebView, so the frameless window may be undraggable - Tauri needs",
  "data-tauri-drag-region; check traffic-light overlap). Report real defects with file+line; no nits.",
  "Output JSON per the schema.",
].join(" ");

async function codexReview(round) {
  const out = "/tmp/kempt-tauri-codex-r" + round + ".json";
  const logf = "/tmp/kempt-tauri-codex-r" + round + ".log";
  const cmd =
    "timeout 560 codex exec -s read-only --output-schema /tmp/kempt-findings-schema.json -o " +
    out +
    " " +
    JSON.stringify(CODEX_PROMPT) +
    " < /dev/null > " +
    logf +
    " 2>&1";
  const prompt =
    "Run EXACTLY this shell command from the repo root (real Codex CLI, may take 2-6 min - use a Bash timeout of 600000 ms):\n\n" +
    cmd +
    "\n\nThen read " +
    out +
    " and return its findings array verbatim as structured output, plus a one-line codexNote (exit status + tail of " +
    logf +
    "). If " +
    out +
    " is missing or unparseable, return findings: [] and explain.";
  return agent(prompt, { label: "codex-review-r" + round, phase: "CodeX 审查 R" + round, schema: FINDINGS });
}

async function oppose(findings, round) {
  return parallel(
    findings.map((f, i) => () =>
      agent(
        "Skeptically and ADVERSARIALLY verify this CodeX finding against the real code (open the cited file; " +
          "cross-check the Rust port against its TS original in src/core when relevant). Decide if it is a " +
          "genuine defect worth fixing or a false positive. Finding:\n" +
          JSON.stringify(f, null, 2) +
          "\nReturn verdict (real=true only for genuine defects).",
        { label: "oppose-r" + round + "-" + i, phase: "Claude 对抗 R" + round, schema: VERDICT },
      ),
    ),
  );
}

async function fix(realFindings, round) {
  return agent(
    "Fix these CONFIRMED defects in the Kempt repo (Rust under src-tauri/src, the Tauri config, or src/web). " +
      "Preserve all safety rules (read-only scan, reversible-only clean, hashed/opt-in telemetry, loopback-only " +
      "token-gated API). For an undraggable-window finding, add data-tauri-drag-region to the appropriate top " +
      "strip in the React shell (keep it harmless for Electron). After editing, from src-tauri run `cargo build` " +
      "and `cargo test --lib`, and from the repo root run `npm run build:web` (Bash timeout 600000 ms). ALL must " +
      "pass. Confirmed defects:\n" +
      JSON.stringify(realFindings, null, 2) +
      "\nReturn changes applied and the three pass booleans.",
    { label: "fix-r" + round, phase: "Claude 修复 R" + round, schema: FIXRES },
  );
}

let totalConfirmed = 0;
let fixedRounds = 0;
for (let round = 1; round <= 2; round++) {
  phase("CodeX 审查 R" + round);
  const review = await codexReview(round);
  const findings = (review && review.findings) || [];
  log("R" + round + ": CodeX 提出 " + findings.length + " 条 — " + (review ? review.codexNote : "no review"));
  if (findings.length === 0) {
    log("R" + round + ": CodeX 无发现,收敛");
    break;
  }
  phase("Claude 对抗 R" + round);
  const verdicts = await oppose(findings, round);
  const real = findings.filter((_f, i) => verdicts[i] && verdicts[i].real);
  log("R" + round + ": 确认真实 " + real.length + "/" + findings.length);
  totalConfirmed += real.length;
  if (real.length === 0) {
    log("R" + round + ": 全为误报,收敛");
    break;
  }
  phase("Claude 修复 R" + round);
  const fres = await fix(real, round);
  fixedRounds++;
  log("R" + round + ": 修复 cargo=" + (fres && fres.cargoBuildPass) + " test=" + (fres && fres.cargoTestPass) + " web=" + (fres && fres.webBuildPass));
}

phase("终审");
const finalCheck = await agent(
  "Final gate: from src-tauri run `cargo build` then `cargo test --lib`; from the repo root run `npm run build:web` " +
    "(Bash timeout 600000 ms). Report each pass boolean + a one-line summary with the cargo test count.",
  { label: "final-verify", phase: "终审", schema: CHECK },
);

return {
  rounds: fixedRounds,
  confirmedDefectsFixed: totalConfirmed,
  finalCargoBuildPass: finalCheck && finalCheck.cargoBuildPass,
  finalCargoTestPass: finalCheck && finalCheck.cargoTestPass,
  finalWebBuildPass: finalCheck && finalCheck.webBuildPass,
  finalSummary: finalCheck && finalCheck.summary,
};
