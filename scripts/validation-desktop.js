export const meta = {
  name: "kempt-desktop-validation",
  description: "CodeX strict review of the Electron desktop layer → Claude fixes interaction/security defects",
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
    desktopBuildPass: { type: "boolean" },
    notes: { type: "string" },
  },
  required: ["applied", "typecheckPass", "testsPass", "desktopBuildPass", "notes"],
};

const CHECK = {
  type: "object",
  additionalProperties: false,
  properties: {
    typecheckPass: { type: "boolean" },
    testsPass: { type: "boolean" },
    desktopBuildPass: { type: "boolean" },
    summary: { type: "string" },
  },
  required: ["typecheckPass", "testsPass", "desktopBuildPass", "summary"],
};

const CODEX_PROMPT = [
  "You are an EXTREMELY strict reviewer auditing the ELECTRON DESKTOP integration of 'Kempt'.",
  "Review electron/main.cjs, src/server/app.ts, and the React UI in src/web (App.tsx, app.css,",
  "design-system.css, components, screens). The app runs as a FRAMELESS macOS window:",
  "titleBarStyle 'hiddenInset', trafficLightPosition {x:18,y:18}; the existing web UI is loaded",
  "over http://127.0.0.1:<port> served in-process by the bundled Express engine.",
  "Find REAL desktop-app defects (security AND interaction):",
  "SECURITY/LIFECYCLE: contextIsolation/nodeIntegration/sandbox correctness; loadURL target & any",
  "XSS/RCE surface; window-open handling; server bound to 127.0.0.1 only; server/window startup,",
  "teardown, re-activate, port handling, and start-failure handling.",
  "DESKTOP INTERACTION: (a) the hidden-inset traffic lights at the top-left will OVERLAP the sidebar",
  "brand/nav unless the sidebar has a top inset; (b) a frameless window has NO draggable region, so",
  "the user cannot move the window — a top strip needs -webkit-app-region: drag with interactive",
  "controls marked no-drag; (c) UI chrome should not be text-selectable like a web page (user-select);",
  "(d) fixed heights / non-scrolling regions that break when the window is resized; (e) min window",
  "size vs layout; (f) the in-app '↗' external-link affordances and any dead controls.",
  "Report real defects only with file+line; no style nits. If correct, return empty findings.",
  "Output strictly as JSON matching the schema.",
].join(" ");

async function codexReview(round) {
  const out = `/tmp/kempt-dt-codex-r${round}.json`;
  const logf = `/tmp/kempt-dt-codex-r${round}.log`;
  const prompt =
    "Run EXACTLY this shell command from the repo root (real Codex CLI, may take 2–6 min — use a Bash timeout of 600000 ms):\n\n" +
    "```\n" +
    `timeout 560 codex exec -s read-only --output-schema /tmp/kempt-findings-schema.json -o ${out} ` +
    JSON.stringify(CODEX_PROMPT) +
    ` < /dev/null > ${logf} 2>&1\n` +
    "```\n\n" +
    `Then read ${out} and return its \`findings\` array verbatim as structured output, plus a one-line ` +
    `\`codexNote\` (exit status + tail of ${logf}). If ${out} is missing/unparseable, return findings: [] and explain.`;
  return agent(prompt, { label: `codex-review-r${round}`, phase: `CodeX 审查 R${round}`, schema: FINDINGS });
}

async function oppose(findings, round) {
  return parallel(
    findings.map((f, i) => () =>
      agent(
        "Skeptically and ADVERSARIALLY verify this CodeX desktop finding against the real code in this repo " +
          "(open the cited file). Decide if it is a genuine desktop defect worth fixing or a false positive / nitpick. " +
          "Finding:\n" +
          JSON.stringify(f, null, 2) +
          "\nReturn verdict (real=true only for genuine defects).",
        { label: `oppose-r${round}-${i}`, phase: `Claude 对抗 R${round}`, schema: VERDICT },
      ),
    ),
  );
}

async function fix(realFindings, round) {
  return agent(
    "Fix these CONFIRMED desktop defects in the Kempt repo. Edit the relevant files (electron/main.cjs, " +
      "src/server/app.ts, src/web/app.css, src/web/design-system.css, or components/screens). Make the desktop " +
      "window feel native: sidebar clears the traffic lights, a draggable top region exists (interactive controls " +
      "marked -webkit-app-region: no-drag), chrome is not text-selectable, layout survives resize. Do NOT weaken " +
      "Electron security (keep contextIsolation on, nodeIntegration off, sandbox on, localhost-only). After editing, " +
      "run `npx tsc --noEmit`, `npx vitest run`, and `npm run build:desktop` (Bash timeout 300000 ms); ALL must pass. " +
      "Confirmed defects:\n" +
      JSON.stringify(realFindings, null, 2) +
      "\nReturn the changes applied and the three pass booleans.",
    { label: `fix-r${round}`, phase: `Claude 修复 R${round}`, schema: FIXRES },
  );
}

let totalConfirmed = 0;
let fixedRounds = 0;
for (let round = 1; round <= 2; round++) {
  phase(`CodeX 审查 R${round}`);
  const review = await codexReview(round);
  const findings = (review && review.findings) || [];
  log(`R${round}: CodeX 提出 ${findings.length} 条 — ${review ? review.codexNote : "no review"}`);
  if (findings.length === 0) {
    log(`R${round}: CodeX 无发现,收敛`);
    break;
  }
  phase(`Claude 对抗 R${round}`);
  const verdicts = await oppose(findings, round);
  const real = findings.filter((_f, i) => verdicts[i] && verdicts[i].real);
  log(`R${round}: 确认真实 ${real.length}/${findings.length}`);
  totalConfirmed += real.length;
  if (real.length === 0) {
    log(`R${round}: 全为误报,收敛`);
    break;
  }
  phase(`Claude 修复 R${round}`);
  const fres = await fix(real, round);
  fixedRounds++;
  log(`R${round}: 修复 typecheck=${fres && fres.typecheckPass} tests=${fres && fres.testsPass} desktopBuild=${fres && fres.desktopBuildPass}`);
}

phase("终审");
const finalCheck = await agent(
  "Final gate from the repo root: run `npx tsc --noEmit`, `npx vitest run`, and `npm run build:desktop` " +
    "(Bash timeout 300000 ms). Report each pass boolean and a one-line summary with the vitest count.",
  { label: "final-verify", phase: "终审", schema: CHECK },
);

return {
  rounds: fixedRounds,
  confirmedDefectsFixed: totalConfirmed,
  finalTypecheckPass: finalCheck && finalCheck.typecheckPass,
  finalTestsPass: finalCheck && finalCheck.testsPass,
  finalDesktopBuildPass: finalCheck && finalCheck.desktopBuildPass,
  finalSummary: finalCheck && finalCheck.summary,
};
