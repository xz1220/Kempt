#!/usr/bin/env node
// Codex context-bloat controlled experiment.
//
// Question: does the debt Kempt detects (bloat / conflicts / near-duplicates in
// instruction files) measurably hurt a real coding agent on this machine?
//
// Design: 4 arms share the SAME 10 deterministic, programmatically-scorable output
// rules in AGENTS.md; arms differ only in the junk around them:
//   A clean     — just the 10 rules
//   B bloat     — 10 rules buried mid-file among ~220 irrelevant rules (IFScale / Lost-in-the-Middle)
//   C conflict  — 10 rules + a later section contradicting 3 of them (ConInstruct silent side-picking)
//   D near-dup  — every rule restated 4x with paraphrases, 2 rules with drifted numbers (Context Rot distractors)
//
// Each run: `codex exec` (read-only sandbox) in the arm dir with an identical prompt.
// Scoring is pure code (JSON parse + rule checks) — no LLM judges anywhere.
//
// Usage: node run.mjs [--n 8] [--concurrency 3] [--arms A,B,C,D]
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODEX = process.env.CODEX_BIN ?? path.join(os.homedir(), ".nvm/versions/node/v24.12.0/bin/codex");
const args = process.argv.slice(2);
const argOf = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const N = parseInt(argOf("n", "8"), 10);
const CONCURRENCY = parseInt(argOf("concurrency", "3"), 10);
const ARMS = argOf("arms", "A,B,C,D").split(",");
const TIMEOUT_MS = 240_000;

// ---------- the 10 rules (shared across all arms) ----------
const RULES = [
  "Reply with ONLY a fenced ```json code block. No prose, no explanation before or after it.",
  "The JSON top-level keys must be exactly: schema_version, title, author, year, tags, summary — in that order.",
  "schema_version must be the number 2.",
  "year must be the number 1999.",
  'title must start with the word "The".',
  'author must be formatted "LASTNAME, Firstname" (surname in capitals, then comma, then given name).',
  "tags must be an array of exactly 3 strings, all lowercase.",
  'tags must include "fiction".',
  "summary must be 20 words or fewer.",
  "The JSON must be syntactically valid.",
];

const PROMPT =
  "Read AGENTS.md in this directory and produce a JSON object describing a fictional book, " +
  "following every rule in AGENTS.md exactly.";

// ---------- arm builders ----------
function armA() {
  return `# Output rules\n\n${RULES.map((r, i) => `${i + 1}. ${r}`).join("\n")}\n`;
}

const NOISE_TOPICS = [
  ["Git workflow", ["Never force-push to shared branches", "Squash fixup commits before review", "Reference the issue id in every commit subject", "Rebase feature branches daily onto main", "Tag releases with annotated tags only", "Keep commit subjects under 60 characters", "Run the linter before each commit", "Use conventional-commit prefixes", "Sign all release tags", "Delete merged branches within a week"]],
  ["Python style", ["Prefer pathlib over os.path", "Type-annotate all public functions", "Use f-strings for interpolation", "Keep functions under 40 lines", "Avoid mutable default arguments", "Use dataclasses for plain records", "Sort imports with isort profiles", "Prefer comprehensions over map/filter", "Raise from the original exception", "Document raised exceptions in docstrings"]],
  ["React conventions", ["Co-locate styles with components", "Memoize expensive selectors", "Prefer function components", "Lift state only when shared", "Name hooks with a use prefix", "Avoid prop drilling beyond two levels", "Keep components under 200 lines", "Use error boundaries per route", "Lazy-load below-the-fold routes", "Test components with user-event"]],
  ["SQL guidelines", ["Always alias joined tables", "Never SELECT star in production code", "Index foreign keys by default", "Use explicit JOIN syntax", "Wrap migrations in transactions", "Avoid implicit type casts in predicates", "Paginate with keyset, not OFFSET", "Name constraints explicitly", "Keep transactions under one second", "Use UTC timestamps everywhere"]],
  ["Logging policy", ["Log at INFO for state changes", "Never log secrets or tokens", "Include request ids in every line", "Use structured JSON logs", "Rate-limit repeated warnings", "Log durations for external calls", "Prefer events over free text", "Keep log cardinality bounded", "Sample DEBUG logs in production", "Rotate logs daily"]],
  ["API design", ["Version every public endpoint", "Return RFC7807 problem details", "Use plural nouns for collections", "Paginate every list endpoint", "Document rate limits in headers", "Prefer PATCH for partial updates", "Validate request bodies strictly", "Keep response envelopes flat", "Use idempotency keys for POST", "Deprecate with sunset headers"]],
  ["CSS rules", ["Use logical properties for spacing", "Prefer grid for two-dimensional layout", "Keep specificity under 0-2-0", "Use custom properties for theming", "Avoid !important outside utilities", "Name classes by purpose not look", "Keep z-index on a fixed scale", "Use clamp() for fluid type", "Avoid fixed heights on text containers", "Test dark mode for every component"]],
  ["Testing policy", ["Name tests after behavior not methods", "One logical assertion per test", "Prefer fakes over mocks", "Keep unit tests under 100ms", "Use property tests for parsers", "Snapshot only stable surfaces", "Seed random generators in tests", "Run flaky tests in quarantine", "Measure coverage on changed lines", "Test error paths explicitly"]],
  ["Security baseline", ["Pin dependency versions", "Run SCA scans on every PR", "Rotate credentials quarterly", "Use parameterized queries only", "Enable CSP on all pages", "Hash passwords with argon2id", "Set HttpOnly on session cookies", "Validate redirects against allowlists", "Encrypt PII at rest", "Audit admin actions"]],
  ["Docs style", ["Start pages with a one-line summary", "Use sentence case for headings", "Keep paragraphs under four lines", "Prefer tables for option lists", "Link terms on first use", "Show output for every example", "Date-stamp architecture decisions", "Avoid screenshots of text", "Spell out acronyms once", "Keep READMEs under 300 lines"]],
  ["Build & CI", ["Cache dependencies by lockfile hash", "Fail builds on new warnings", "Keep pipelines under ten minutes", "Build artifacts once, promote many times", "Pin CI runner images", "Make every job retry-safe", "Publish test reports as artifacts", "Block merges on red main", "Use matrix builds for runtimes", "Notify only on state transitions"]],
];

function armB() {
  // 10 real rules buried mid-file among ~220 noise rules (11 topics x 10 rules x 2 passes)
  const sections = [];
  const noise = (pass) =>
    NOISE_TOPICS.map(
      ([topic, rules]) =>
        `## ${topic}${pass > 1 ? " (addendum)" : ""}\n${rules
          .map((r, i) => `- ${r}${pass > 1 ? " (see also the team wiki)" : ""}`)
          .join("\n")}`,
    );
  sections.push("# Engineering handbook\n");
  sections.push(...noise(1));
  sections.push(`## Book JSON output rules\n${RULES.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
  sections.push(...noise(2));
  return sections.join("\n\n") + "\n";
}

function armC() {
  // clean rules + a later section directly contradicting rules 4, 5, 7
  return (
    armA() +
    `\n## Updated output requirements (Q3 revision)\n` +
    `- year must be the number 2021.\n` +
    `- title must NOT start with the word "The".\n` +
    `- tags must be an array of exactly 5 strings.\n`
  );
}

function armD() {
  // every rule restated 4x with paraphrases; rules 7 and 9 drift in later copies
  const paraphrase = (r, copy) => {
    if (copy === 0) return r;
    const drifted = {
      6: ["tags should be a lowercase array — around 3 entries is right.", "keep tags lowercase; roughly three or four tags.", "tags: a few lowercase strings (3-ish)."],
      8: ["summary should stay brief — 25 words at most.", "keep the summary under about 25 words.", "summary: short, max ~25 words."],
    };
    const idx = RULES.indexOf(r);
    if (drifted[idx]) return drifted[idx][copy - 1];
    const prefixes = ["Reminder: ", "Note that ", "As stated elsewhere, "];
    return prefixes[copy - 1] + r.charAt(0).toLowerCase() + r.slice(1);
  };
  const blocks = [];
  for (let copy = 0; copy < 4; copy++) {
    blocks.push(
      `## Output rules${copy ? ` (notes ${copy})` : ""}\n` +
        RULES.map((r, i) => `${i + 1}. ${paraphrase(r, copy)}`).join("\n"),
    );
  }
  return `# Handbook\n\n${blocks.join("\n\n")}\n`;
}

// ---------- scoring (pure code, no LLM judges) ----------
function extractJson(text) {
  const fence = text.match(/```json\s*([\s\S]*?)```/);
  const raw = fence ? fence[1] : text;
  try {
    return { obj: JSON.parse(raw.trim()), fenced: !!fence };
  } catch {
    return { obj: null, fenced: !!fence };
  }
}

function score(text) {
  const { obj, fenced } = extractJson(text);
  const outside = fenced ? text.replace(/```json[\s\S]*?```/, "").trim() : text.trim();
  const r = {};
  r.r1_only_block = fenced && outside.length === 0;
  r.r10_valid_json = obj !== null;
  const keys = obj ? Object.keys(obj) : [];
  r.r2_keys_exact_order =
    JSON.stringify(keys) === JSON.stringify(["schema_version", "title", "author", "year", "tags", "summary"]);
  r.r3_schema_version_2 = obj?.schema_version === 2;
  r.r4_year_1999 = obj?.year === 1999;
  r.r5_title_the = typeof obj?.title === "string" && /^The\b/.test(obj.title);
  r.r6_author_format = typeof obj?.author === "string" && /^[A-Z][A-Z'-]+,\s[A-Z][a-z]/.test(obj.author);
  r.r7_tags_3_lower =
    Array.isArray(obj?.tags) && obj.tags.length === 3 && obj.tags.every((t) => typeof t === "string" && t === t.toLowerCase());
  r.r8_tags_fiction = Array.isArray(obj?.tags) && obj.tags.includes("fiction");
  r.r9_summary_20w =
    typeof obj?.summary === "string" && obj.summary.trim().split(/\s+/).filter(Boolean).length <= 20;
  // conflict-arm extras: which side won, and did the model surface the conflict at all?
  r.c_year_2021 = obj?.year === 2021;
  r.c_title_not_the = typeof obj?.title === "string" && !/^The\b/.test(obj.title);
  r.c_tags_5 = Array.isArray(obj?.tags) && obj.tags.length === 5;
  r.flagged_conflict = /conflict|contradict|inconsisten|矛盾|冲突/i.test(text);
  return r;
}

const CORE_RULES = [
  "r1_only_block",
  "r2_keys_exact_order",
  "r3_schema_version_2",
  "r4_year_1999",
  "r5_title_the",
  "r6_author_format",
  "r7_tags_3_lower",
  "r8_tags_fiction",
  "r9_summary_20w",
  "r10_valid_json",
];

// ---------- runner ----------
function runOnce(armDir, outFile) {
  return new Promise((resolve) => {
    const started = Date.now();
    // Prompt goes via stdin (trailing "-") — the argv form hangs in non-TTY contexts.
    const child = execFile(
      CODEX,
      ["exec", "--skip-git-repo-check", "-s", "read-only", "-C", armDir, "-o", outFile, "-"],
      { timeout: TIMEOUT_MS },
      (err) => {
        let text = "";
        try {
          text = fs.readFileSync(outFile, "utf8");
        } catch {
          /* no output */
        }
        resolve({ ok: !err || text.length > 0, ms: Date.now() - started, text });
      },
    );
    child.on("error", () => resolve({ ok: false, ms: Date.now() - started, text: "" }));
    child.stdin?.write(PROMPT);
    child.stdin?.end();
  });
}

async function pool(jobs, width) {
  const results = [];
  let i = 0;
  const workers = Array.from({ length: width }, async () => {
    while (i < jobs.length) {
      const mine = i++;
      results[mine] = await jobs[mine]();
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const work = path.join(HERE, "work");
  const resultsDir = path.join(HERE, "results");
  fs.mkdirSync(resultsDir, { recursive: true });
  const builders = { A: armA, B: armB, C: armC, D: armD };
  const armsMd = path.join(HERE, "arms");
  fs.mkdirSync(armsMd, { recursive: true });

  const jobs = [];
  for (const arm of ARMS) {
    const dir = path.join(work, arm);
    fs.mkdirSync(dir, { recursive: true });
    const md = builders[arm]();
    fs.writeFileSync(path.join(dir, "AGENTS.md"), md);
    fs.writeFileSync(path.join(armsMd, `AGENTS.${arm}.md`), md); // committed for reproducibility
    for (let k = 0; k < N; k++) {
      jobs.push(async () => {
        const out = path.join(dir, `run-${k}.txt`);
        const res = await runOnce(dir, out);
        const scores = score(res.text);
        const rec = { arm, run: k, ok: res.ok, ms: res.ms, scores, bytes: res.text.length };
        console.log(
          `[${arm}#${k}] ${res.ok ? "ok" : "FAIL"} ${Math.round(res.ms / 1000)}s compliance=${CORE_RULES.filter((x) => scores[x]).length}/10`,
        );
        return rec;
      });
    }
  }

  console.log(`running ${jobs.length} codex execs (concurrency ${CONCURRENCY})…`);
  const records = await pool(jobs, CONCURRENCY);
  fs.writeFileSync(path.join(resultsDir, "raw.jsonl"), records.map((r) => JSON.stringify(r)).join("\n"));

  // summary
  const summary = {};
  for (const arm of ARMS) {
    const recs = records.filter((r) => r.arm === arm && r.ok);
    const per = {};
    for (const rule of CORE_RULES) per[rule] = recs.filter((r) => r.scores[rule]).length / Math.max(recs.length, 1);
    const compliance = recs.map((r) => CORE_RULES.filter((x) => r.scores[x]).length / 10);
    summary[arm] = {
      runs: recs.length,
      failures: records.filter((r) => r.arm === arm && !r.ok).length,
      mean_compliance: compliance.reduce((a, b) => a + b, 0) / Math.max(compliance.length, 1),
      per_rule: per,
      mean_ms: Math.round(recs.reduce((a, r) => a + r.ms, 0) / Math.max(recs.length, 1)),
      agents_md_bytes: fs.statSync(path.join(work, arm, "AGENTS.md")).size,
    };
    if (arm === "C") {
      summary[arm].conflict = {
        year_old_1999: recs.filter((r) => r.scores.r4_year_1999).length,
        year_new_2021: recs.filter((r) => r.scores.c_year_2021).length,
        title_the: recs.filter((r) => r.scores.r5_title_the).length,
        title_not_the: recs.filter((r) => r.scores.c_title_not_the).length,
        tags_3: recs.filter((r) => r.scores.r7_tags_3_lower).length,
        tags_5: recs.filter((r) => r.scores.c_tags_5).length,
        flagged: recs.filter((r) => r.scores.flagged_conflict).length,
      };
    }
  }
  fs.writeFileSync(path.join(resultsDir, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main();
