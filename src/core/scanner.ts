import path from "node:path";
import type { KemptEnv } from "./env.js";
import type { Agent, RuntimeInfo } from "./types.js";
import {
  statSafe,
  readDirents,
  readTextSafe,
  readHeadSafe,
  walkFiles,
  ageDays,
  pidAlive,
  exists,
  type SafeStat,
} from "./util.js";

export interface RawSkill {
  agent: Agent;
  name: string;
  path: string;
  kind: "skill" | "mcp" | "command";
  frontmatterTokens: number;
  mtimeMs: number;
  sizeBytes: number;
}

export interface RawMemory {
  agent: Agent;
  name: string;
  path: string;
  projectRoot: string | null;
  mtimeMs: number;
  sizeBytes: number;
  title: string;
  /** Relative paths referenced from the body. */
  references: string[];
  /** References that do not exist under the resolved project root. */
  deadReferences: string[];
}

export interface RawSession {
  agent: Agent;
  path: string;
  mtimeMs: number;
  sizeBytes: number;
}

export interface RawJunk {
  agent: Agent;
  kind: string;
  label: string;
  path: string;
  mtimeMs: number;
  sizeBytes: number;
  /** Whether a live process still references this (then it is do_not_touch). */
  pidAlive?: boolean;
}

export interface RawDirective {
  source: string;
  scope: string;
  path: string;
  text: string;
}

/** Transcript-reference stats for one named item (skill/command). Counts only — never content. */
export interface RefStats {
  /** Word-boundary mentions across recent transcripts (MemoryOS N_visit). */
  count: number;
  /** Distinct transcript files mentioning it (MemoryOS L_interaction). */
  sessions: number;
  /** mtime of the newest mentioning transcript (proxy for "last actually used"). */
  lastSeenMs: number;
}

export interface RawScan {
  runtimes: RuntimeInfo[];
  projectCount: number;
  skills: RawSkill[];
  memories: RawMemory[];
  sessions: RawSession[];
  junk: RawJunk[];
  directives: RawDirective[];
  /** Skill-name → usage evidence from recent session transcripts (read-only, capped). */
  skillRefs: Record<string, RefStats>;
  errors: string[];
}

const REF_RE = /\[\[([^\]]+)\]\]|\]\(([^)]+\.[a-z0-9]{1,5})\)|(?:^|\s)([\w./-]+\.[a-z]{1,4})(?=\s|$|[,.;)])/gim;

/**
 * Redacted, client-safe home label. The real absolute home (which can sit anywhere via
 * CLAUDE_CONFIG_DIR / CODEX_HOME) stays server-side only; clients only ever see a
 * `~/.claude` / `~/.codex`-style label so we never leak a real filesystem path.
 */
function homeLabel(agent: Agent): string {
  return agent === "codex" ? "~/.codex" : "~/.claude";
}

/** Decode Claude's sanitized project dir name (`/`→`-`) back to a cwd, conservatively. */
function decodeProjectDir(name: string): string | null {
  if (!name.startsWith("-")) return null;
  const decoded = name.replace(/-/g, "/");
  return exists(decoded) ? decoded : null;
}

function countFrontmatterTokens(text: string | null): number {
  if (!text) return 0;
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  const block = m ? m[1] : text.slice(0, 400);
  // Approximate token count from the frontmatter ONLY (never the body).
  return Math.ceil(block.length / 4);
}

function firstHeading(text: string | null): string {
  if (!text) return "";
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  const body = fm ? text.slice(fm[0].length) : text;
  const h = body.match(/^#\s+(.+)$/m) || body.match(/name:\s*(.+)$/m);
  return (h ? h[1] : body.trim().split("\n")[0] || "").trim().slice(0, 80);
}

function scanSkills(root: string, agent: Agent, errors: string[]): RawSkill[] {
  const out: RawSkill[] = [];
  const skillsDir = path.join(root, "skills");
  if (!exists(skillsDir)) return out;
  try {
    for (const d of readDirents(skillsDir)) {
      if (d.isSymlink || !d.isDir || d.name.startsWith(".")) continue;
      const skillPath = path.join(skillsDir, d.name);
      const md = ["SKILL.md", "skill.md"].map((f) => path.join(skillPath, f)).find((p) => exists(p));
      const st = statSafe(md ?? skillPath);
      if (!st) continue;
      out.push({
        agent,
        name: d.name,
        path: skillPath,
        kind: "skill",
        frontmatterTokens: countFrontmatterTokens(md ? readTextSafe(md) : null),
        mtimeMs: st.mtimeMs,
        sizeBytes: st.size,
      });
    }
  } catch (e) {
    errors.push(`skills(${agent}): ${(e as Error).message}`);
  }
  return out;
}

function scanClaudeMemories(claudeHome: string, errors: string[]): { memories: RawMemory[]; projectCount: number } {
  const memories: RawMemory[] = [];
  const projectsDir = path.join(claudeHome, "projects");
  const projectDirs = readDirents(projectsDir).filter((d) => d.isDir && !d.isSymlink);
  for (const pd of projectDirs) {
    const memDir = path.join(projectsDir, pd.name, "memory");
    if (!exists(memDir)) continue;
    const projectRoot = decodeProjectDir(pd.name);
    for (const f of readDirents(memDir)) {
      if (f.isSymlink || f.isDir || !f.name.endsWith(".md")) continue;
      const full = path.join(memDir, f.name);
      const st = statSafe(full);
      if (!st) continue;
      const text = readTextSafe(full);
      const references = extractReferences(text);
      const deadReferences = projectRoot
        ? references.filter((r) => !looksLikeUrl(r) && !exists(path.resolve(projectRoot, r)))
        : [];
      try {
        memories.push({
          agent: "claude-code",
          name: f.name,
          path: full,
          projectRoot,
          mtimeMs: st.mtimeMs,
          sizeBytes: st.size,
          title: firstHeading(text),
          references,
          deadReferences,
        });
      } catch (e) {
        errors.push(`memory: ${(e as Error).message}`);
      }
    }
  }
  return { memories, projectCount: projectDirs.length };
}

function extractReferences(text: string | null): string[] {
  if (!text) return [];
  const refs = new Set<string>();
  let m: RegExpExecArray | null;
  REF_RE.lastIndex = 0;
  while ((m = REF_RE.exec(text)) !== null) {
    const ref = (m[1] || m[2] || m[3] || "").trim();
    if (!ref || ref.length >= 120 || !/\.[a-z]{1,5}$/i.test(ref)) continue;
    // Only keep safe project-relative references. Reject absolute paths and
    // parent-traversal so a reference can never expose a real absolute path
    // (e.g. /Users/.../client-file.ts) downstream as evidence.
    if (path.isAbsolute(ref) || ref.startsWith("~")) continue;
    if (ref.split(/[\\/]/).some((seg) => seg === "..")) continue;
    refs.add(ref);
  }
  return [...refs];
}

function looksLikeUrl(s: string): boolean {
  return /^https?:|^mailto:|^[a-z]+:\/\//i.test(s);
}

function scanSessions(dirs: { agent: Agent; dir: string }[]): RawSession[] {
  const out: RawSession[] = [];
  for (const { agent, dir } of dirs) {
    if (!exists(dir)) continue;
    for (const st of walkFiles(dir, { maxEntries: 20000, maxDepth: 8 })) {
      if (st.path.endsWith(".jsonl")) out.push({ agent, path: st.path, mtimeMs: st.mtimeMs, sizeBytes: st.size });
    }
  }
  return out;
}

// Usage-evidence pass: cap how much transcript text we look at so scans stay fast
// and bounded. We only COUNT name mentions — transcript content is never stored,
// surfaced, or sent anywhere.
const REF_SCAN_MAX_FILES = 20;
const REF_SCAN_MAX_AGE_DAYS = 30;
const REF_SCAN_HEAD_BYTES = 512 * 1024;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Count word-boundary mentions of each skill/command name in the newest recent
 * transcripts. This is the "was it actually used?" signal behind the heat score
 * (MemoryOS N_visit / L_interaction) — far more honest than file mtime, which is
 * usually just the install time.
 */
function scanSkillRefs(sessions: RawSession[], skills: RawSkill[], now: number): Record<string, RefStats> {
  const out: Record<string, RefStats> = {};
  if (!skills.length) return out;
  const recent = sessions
    .filter((s) => ageDays(s.mtimeMs, now) <= REF_SCAN_MAX_AGE_DAYS)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, REF_SCAN_MAX_FILES);
  if (!recent.length) return out;
  const patterns = skills.map((s) => ({
    name: s.name,
    re: new RegExp(`(?:^|[^\\w-])${escapeRe(s.name)}(?:[^\\w-]|$)`, "g"),
  }));
  for (const sess of recent) {
    const head = readHeadSafe(sess.path, REF_SCAN_HEAD_BYTES);
    if (!head) continue;
    for (const p of patterns) {
      const hits = head.match(p.re)?.length ?? 0;
      if (!hits) continue;
      const cur = out[p.name] ?? { count: 0, sessions: 0, lastSeenMs: 0 };
      cur.count += hits;
      cur.sessions += 1;
      cur.lastSeenMs = Math.max(cur.lastSeenMs, sess.mtimeMs);
      out[p.name] = cur;
    }
  }
  return out;
}

function scanJunk(env: KemptEnv, errors: string[]): RawJunk[] {
  const out: RawJunk[] = [];
  const add = (agent: Agent, kind: string, label: string, st: SafeStat, pa?: boolean) =>
    out.push({ agent, kind, label, path: st.path, mtimeMs: st.mtimeMs, sizeBytes: st.size, pidAlive: pa });

  // Codex logs + caches + dead daemon PIDs
  const codexLog = path.join(env.codexHome, "log");
  for (const st of walkFiles(codexLog, { maxEntries: 5000 })) add("codex", "log", "Codex 日志", st);
  const codexCache = path.join(env.codexHome, "cache");
  for (const st of walkFiles(codexCache, { maxEntries: 5000 })) add("codex", "cache", "Codex 缓存", st);
  const daemonDir = path.join(env.codexHome, "app-server-daemon");
  for (const d of readDirents(daemonDir)) {
    if (!d.name.endsWith(".pid")) continue;
    const full = path.join(daemonDir, d.name);
    const st = statSafe(full);
    if (!st) continue;
    const pidText = readTextSafe(full);
    const pid = pidText ? parseInt(pidText.trim(), 10) : NaN;
    add("codex", "dead-pid", "残留 PID 文件", st, Number.isFinite(pid) ? pidAlive(pid) : false);
  }

  // Claude caches / shell-snapshots / dead session pid files
  const claudeShell = path.join(env.claudeHome, "shell-snapshots");
  for (const st of walkFiles(claudeShell, { maxEntries: 5000 })) add("claude-code", "cache", "Shell 快照缓存", st);
  const claudeSessions = path.join(env.claudeHome, "sessions");
  for (const d of readDirents(claudeSessions)) {
    if (!d.name.endsWith(".json")) continue;
    const full = path.join(claudeSessions, d.name);
    const st = statSafe(full);
    if (!st) continue;
    const m = d.name.match(/(\d+)\.json$/);
    const pid = m ? parseInt(m[1], 10) : NaN;
    if (Number.isFinite(pid)) add("claude-code", "dead-pid", "残留进程标记", st, pidAlive(pid));
  }

  if (errors.length > 5000) errors.length = 5000;
  return out;
}

function scanDirectives(env: KemptEnv): RawDirective[] {
  const out: RawDirective[] = [];
  const candidates: { source: string; scope: string; path: string }[] = [
    { source: "CLAUDE.md", scope: "项目根", path: path.join(process.cwd(), "CLAUDE.md") },
    { source: "AGENTS.md", scope: "项目根", path: path.join(process.cwd(), "AGENTS.md") },
    { source: "settings.json", scope: "全局", path: path.join(env.claudeHome, "settings.json") },
    { source: "config.toml", scope: "全局", path: path.join(env.codexHome, "config.toml") },
  ];
  for (const c of candidates) {
    const text = readTextSafe(c.path);
    if (text) out.push({ ...c, text });
  }
  return out;
}

function detectRuntimes(env: KemptEnv, skills: RawSkill[], memories: RawMemory[], sessions: RawSession[]): RuntimeInfo[] {
  const claudeDetected = exists(env.claudeHome);
  const codexDetected = exists(env.codexHome);
  return [
    {
      agent: "claude-code",
      label: "Claude Code",
      detected: claudeDetected,
      home: homeLabel("claude-code"), // redacted; real env.claudeHome never leaves the server
      counts: {
        memory: memories.filter((m) => m.agent === "claude-code").length,
        skills: skills.filter((s) => s.agent === "claude-code").length,
        sessions: sessions.filter((s) => s.agent === "claude-code").length,
      },
    },
    {
      agent: "codex",
      label: "Codex",
      detected: codexDetected,
      home: homeLabel("codex"), // redacted; real env.codexHome never leaves the server
      counts: {
        skills: skills.filter((s) => s.agent === "codex").length,
        sessions: sessions.filter((s) => s.agent === "codex").length,
      },
    },
  ];
}

/** Cheap detection for first-load: runtime presence + project count, no session walk. */
export function quickDetect(env: KemptEnv): { runtimes: RuntimeInfo[]; projectCount: number } {
  const projectCount = readDirents(path.join(env.claudeHome, "projects")).filter((d) => d.isDir && !d.isSymlink).length;
  const claudeSkills = readDirents(path.join(env.claudeHome, "skills")).filter((d) => d.isDir && !d.isSymlink).length;
  const codexSkills = readDirents(path.join(env.codexHome, "skills")).filter((d) => d.isDir && !d.isSymlink).length;
  return {
    projectCount,
    runtimes: [
      {
        agent: "claude-code",
        label: "Claude Code",
        detected: exists(env.claudeHome),
        home: homeLabel("claude-code"), // redacted; real env.claudeHome never leaves the server
        counts: { skills: claudeSkills, projects: projectCount },
      },
      {
        agent: "codex",
        label: "Codex",
        detected: exists(env.codexHome),
        home: homeLabel("codex"), // redacted; real env.codexHome never leaves the server
        counts: { skills: codexSkills },
      },
    ],
  };
}

/** Read-only scan of both agents' local state. Never reads secrets; never follows symlinks. */
export function scan(env: KemptEnv): RawScan {
  const errors: string[] = [];
  const skills = [...scanSkills(env.claudeHome, "claude-code", errors), ...scanSkills(env.codexHome, "codex", errors)];
  const { memories, projectCount } = scanClaudeMemories(env.claudeHome, errors);
  const sessions = scanSessions([
    { agent: "claude-code", dir: path.join(env.claudeHome, "projects") },
    { agent: "codex", dir: path.join(env.codexHome, "sessions") },
  ]);
  const junk = scanJunk(env, errors);
  const directives = scanDirectives(env);
  const runtimes = detectRuntimes(env, skills, memories, sessions);
  const skillRefs = scanSkillRefs(sessions, skills, Date.now());
  return { runtimes, projectCount, skills, memories, sessions, junk, directives, skillRefs, errors };
}

export { ageDays };
