import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KemptEnv } from "../src/core/env.js";

export interface Fixture {
  env: KemptEnv;
  base: string;
  projRoot: string;
  /** Whether the encoded project dir round-trips (dead-ref detection is reliable). */
  decodes: boolean;
  cleanup: () => void;
}

const DAY = 86400000;

function w(p: string, content: string, ageDays = 0): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  if (ageDays > 0) {
    const t = new Date(Date.now() - ageDays * DAY);
    fs.utimesSync(p, t, t);
  }
}

const skillMd = (name: string) =>
  `---\nname: ${name}\ndescription: a ${name} skill used for testing the scanner frontmatter token counting\n---\n\n# ${name}\n\n${"body content that should NOT be counted as tokens. ".repeat(40)}`;

/** Build a hermetic fake home tree (claude + codex) with controllable mtimes. */
export function buildFixture(): Fixture {
  // dash-free base so Claude's project-dir decode (`-`→`/`) round-trips for dead-ref tests
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "kempttest"));
  const claudeHome = path.join(base, "claude");
  const codexHome = path.join(base, "codex");
  const dataDir = path.join(base, "kempt");
  const projRoot = path.join(base, "proj");

  // real project root with one present file (referenced by memory)
  w(path.join(projRoot, "present.md"), "# present");

  // encoded project dir name = absolute proj path with '/' -> '-'
  const encoded = projRoot.replace(/\//g, "-");
  const decoded = encoded.replace(/-/g, "/");
  const decodes = decoded === projRoot && fs.existsSync(decoded);

  const memDir = path.join(claudeHome, "projects", encoded, "memory");
  // memory A: references a present file + a MISSING file (dead reference), and is old
  w(path.join(memDir, "a.md"), "# Note A\n\nSee present.md and also missing.md for details.\n", 100);
  // duplicate-title pair (potential conflict)
  w(path.join(memDir, "dup1.md"), "# Commit policy\n\n改完代码后自动 commit。\n");
  w(path.join(memDir, "dup2.md"), "# Commit policy\n\n提交前必须等用户确认。\n");

  // skills: one stale, one fresh-but-low-retention (markdown-to-pdf), one
  // fresh-high-retention (office-hours), and one old-but-recently-referenced
  // (revived-thing — rescued by the transcript mention below)
  w(path.join(claudeHome, "skills", "legacy-thing", "SKILL.md"), skillMd("legacy-thing"), 200);
  w(path.join(claudeHome, "skills", "markdown-to-pdf", "SKILL.md"), skillMd("markdown-to-pdf"), 1);
  w(path.join(claudeHome, "skills", "office-hours", "SKILL.md"), skillMd("office-hours"), 1);
  w(path.join(claudeHome, "skills", "revived-thing", "SKILL.md"), skillMd("revived-thing"), 120);
  // recent transcript referencing revived-thing → heat rescue (MemoryOS N_visit)
  w(
    path.join(claudeHome, "projects", encoded, "sess-recent.jsonl"),
    '{"type":"user","text":"run revived-thing on the report"}\n{"type":"assistant","text":"using revived-thing now"}\n',
    3,
  );
  // a symlinked skill must be ignored (no double counting / no traversal)
  try {
    fs.symlinkSync(path.join(claudeHome, "skills", "office-hours"), path.join(claudeHome, "skills", "linked"));
  } catch {
    /* symlink may not be permitted; fine */
  }

  // old sessions (reclaimable)
  for (let i = 0; i < 5; i++) {
    w(path.join(claudeHome, "projects", encoded, `sess-${i}.jsonl`), "{}\n".repeat(50), 45);
  }
  w(path.join(codexHome, "sessions", "2026", "01", "01", "rollout-x.jsonl"), "{}\n".repeat(100), 60);

  // caches + logs (reclaimable)
  w(path.join(codexHome, "cache", "codex_app_directory", "abc.json"), "x".repeat(2048), 20);
  w(path.join(codexHome, "log", "codex-tui.log"), "log".repeat(500), 20);

  // dead PID daemon file
  w(path.join(codexHome, "app-server-daemon", "app-server.pid"), "987654\n");

  // SECRETS — must never be read by the scanner
  w(path.join(codexHome, "auth.json"), '{"api_key":"sk-TOPSECRET-DO-NOT-READ"}');
  w(path.join(codexHome, "secrets", "vault.bin"), "ENCRYPTED-SECRET-CONTENT");

  // directive conflict: settings.json (a-side) vs config.toml (b-side)
  w(path.join(claudeHome, "settings.json"), '{ "note": "改完直接 commit 并推送" , "cleanupPeriodDays": 30 }');
  w(path.join(codexHome, "config.toml"), 'rule = "commit 前必须等用户确认,严禁自动提交"\n');

  const env: KemptEnv = { claudeHome, codexHome, dataDir, appVersion: "0.1.0", scanStepDelayMs: 0 };
  return {
    env,
    base,
    projRoot,
    decodes,
    cleanup: () => {
      try {
        fs.rmSync(base, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    },
  };
}
