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
  // memory A: explicitly LINKS a present file + a MISSING file (dead reference), and is
  // old. Bare prose mentions ("update package.json") must NOT count as references.
  w(
    path.join(memDir, "a.md"),
    "# Note A\n\nSee [present](present.md) and [missing](missing.md). Also update package.json someday.\nRelated: [[neighbor-note]] and [[gone-note]].\n",
    100,
  );
  // neighbor-note exists next to the memory file → [[neighbor-note]] is alive
  w(path.join(memDir, "neighbor-note.md"), "# Neighbor\n", 100);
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

  // archived sessions: cold by definition (codex moved them aside already)
  w(path.join(codexHome, "archived_sessions", "rollout-old.jsonl"), "{}\n".repeat(200), 10);
  // generated media older than the 7-day gate
  w(path.join(codexHome, "generated_images", "img-1.png"), "P".repeat(4096), 20);
  w(path.join(codexHome, "computer-use", "rec-1.webm"), "R".repeat(4096), 20);
  // root sqlite family — REPORT-ONLY db bloat, must never enter the clean plan.
  // Sparse-truncated to 300MB so the bloat threshold fires without writing 300MB.
  w(path.join(codexHome, "logs_2.sqlite"), "S".repeat(8192), 1);
  fs.truncateSync(path.join(codexHome, "logs_2.sqlite"), 300 * 1024 * 1024);
  w(path.join(codexHome, "logs_2.sqlite-wal"), "W".repeat(4096), 1);

  // claude-side residue: file-history (old), paste-cache, uninstalled leftovers
  w(path.join(claudeHome, "file-history", "abc", "v1.txt"), "h".repeat(1024), 45);
  w(path.join(claudeHome, "paste-cache", "paste-1.txt"), "p".repeat(512), 20);
  w(path.join(claudeHome, "skills-uninstalled", "old-skill", "SKILL.md"), skillMd("old-skill"), 50);

  // orphan project: encoded cwd that no longer exists, quiet for 10 days
  const goneProj = path.join(base, "goneproj");
  const goneEncoded = goneProj.replace(/\//g, "-");
  w(path.join(claudeHome, "projects", goneEncoded, "dead-sess.jsonl"), "{}\n".repeat(100), 10);

  // bloated skill: junk node_modules inside a skill dir (manual review, reinstallable)
  w(path.join(claudeHome, "skills", "fat-skill", "SKILL.md"), skillMd("fat-skill"), 1);
  w(path.join(claudeHome, "skills", "fat-skill", "node_modules", "dep", "index.js"), "j".repeat(64 * 1024), 1);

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
