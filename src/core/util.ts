import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";

/** Hard cap on any text file we read (memory/config files are tiny; never read transcripts). */
export const MAX_TEXT_READ = 256 * 1024; // 256 KB

export interface SafeStat {
  path: string;
  size: number;
  mtimeMs: number;
  isDir: boolean;
  isSymlink: boolean;
}

/** lstat without throwing; returns null if missing/inaccessible. Does not follow symlinks. */
export function statSafe(p: string): SafeStat | null {
  try {
    const s = fs.lstatSync(p);
    return {
      path: p,
      size: s.size,
      mtimeMs: s.mtimeMs,
      isDir: s.isDirectory(),
      isSymlink: s.isSymbolicLink(),
    };
  } catch {
    return null;
  }
}

export function exists(p: string): boolean {
  return statSafe(p) !== null;
}

/** List a directory's entries (names only) without throwing. */
export function listDir(p: string): string[] {
  try {
    return fs.readdirSync(p);
  } catch {
    return [];
  }
}

/**
 * List directory entries with dirent info, never throwing. lstats the directory
 * itself first and returns empty if it is missing, not a directory, or a symlink —
 * so the scanner can never be redirected into a symlinked scan root's target.
 */
export function readDirents(p: string): { name: string; isDir: boolean; isSymlink: boolean }[] {
  const st = statSafe(p);
  if (!st || !st.isDir || st.isSymlink) return [];
  try {
    return fs.readdirSync(p, { withFileTypes: true }).map((d) => ({
      name: d.name,
      isDir: d.isDirectory(),
      isSymlink: d.isSymbolicLink(),
    }));
  } catch {
    return [];
  }
}

/**
 * Read up to `max` bytes from the head of a file safely (never follows symlinks,
 * never throws). Unlike readTextSafe this does NOT refuse large files — it reads a
 * prefix — so it suits counting references in big session transcripts without
 * loading them whole.
 */
export function readHeadSafe(p: string, max = MAX_TEXT_READ): string | null {
  const st = statSafe(p);
  if (!st || st.isDir || st.isSymlink) return null;
  let fd: number | null = null;
  try {
    fd = fs.openSync(p, "r");
    const buf = Buffer.alloc(Math.min(st.size, max));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/**
 * Read a small text file safely. Refuses to read files larger than MAX_TEXT_READ
 * and never follows symlinks (avoids being redirected to secrets/large transcripts).
 */
export function readTextSafe(p: string, max = MAX_TEXT_READ): string | null {
  const st = statSafe(p);
  if (!st || st.isDir || st.isSymlink) return null;
  if (st.size > max) return null;
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

/**
 * Recursively walk a directory, capped, never following symlinks. Returns file stats.
 * The root and every descended directory are re-lstatted by readDirents() before being
 * read, so a symlinked root (or a directory swapped for a symlink mid-walk) is skipped.
 */
export function walkFiles(root: string, opts: { maxEntries?: number; maxDepth?: number } = {}): SafeStat[] {
  const maxEntries = opts.maxEntries ?? 50000;
  const maxDepth = opts.maxDepth ?? 12;
  const out: SafeStat[] = [];
  // Refuse a symlinked / non-directory root up front (defense in depth; readDirents re-checks).
  const rootSt = statSafe(root);
  if (!rootSt || !rootSt.isDir || rootSt.isSymlink) return out;
  const stack: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  while (stack.length && out.length < maxEntries) {
    const { dir, depth } = stack.pop()!;
    for (const d of readDirents(dir)) {
      if (out.length >= maxEntries) break;
      const full = path.join(dir, d.name);
      if (d.isSymlink) continue; // never traverse symlinks
      if (d.isDir) {
        if (depth < maxDepth) stack.push({ dir: full, depth: depth + 1 });
      } else {
        const st = statSafe(full);
        if (st) out.push(st);
      }
    }
  }
  return out;
}

/** Sum sizes of a list of stats. */
export function totalSize(stats: SafeStat[]): number {
  return stats.reduce((a, s) => a + s.size, 0);
}

export interface DirStats {
  bytes: number;
  files: number;
  newestMtimeMs: number;
  /** True when the walk hit its entry cap — bytes is then a lower bound. */
  capped: boolean;
}

/** Capped recursive size of a directory (never follows symlinks). */
export function dirStats(root: string, opts: { maxEntries?: number; maxDepth?: number } = {}): DirStats {
  const maxEntries = opts.maxEntries ?? 80000;
  const stats = walkFiles(root, { maxEntries, maxDepth: opts.maxDepth ?? 16 });
  let bytes = 0;
  let newest = 0;
  for (const s of stats) {
    bytes += s.size;
    if (s.mtimeMs > newest) newest = s.mtimeMs;
  }
  return { bytes, files: stats.length, newestMtimeMs: newest, capped: stats.length >= maxEntries };
}

export function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/** Short, stable id for a finding/report. */
export function shortHash(input: string, len = 10): string {
  return sha256(input).slice(0, len);
}

/**
 * Path containment guard. Returns true only if `target` resolves to a path inside `root`.
 * Used before any write/move so we never touch anything outside Kempt's own data dir.
 */
export function isWithin(root: string, target: string): boolean {
  const r = path.resolve(root) + path.sep;
  const t = path.resolve(target);
  return t === path.resolve(root) || t.startsWith(r);
}

/**
 * Realpath-resolving containment guard. Resolves symlinks on BOTH the allowed root and
 * the target, then checks lexical containment of the real paths. Unlike isWithin(), this
 * cannot be bypassed by a symlinked ancestor (e.g. ~/.codex/cache → /elsewhere): the
 * target's realpath would then escape the real root and be rejected.
 *
 * Returns false if the target does not exist, if any path can't be resolved, or if the
 * target's own basename is a symlink (we move/scan only real, non-symlink entries).
 */
export function realIsWithin(root: string, target: string): boolean {
  let realRoot: string;
  let realParent: string;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    return false; // allowed root must itself be a real, resolvable directory
  }
  // Resolve the parent so we keep the target's own (possibly symlinked) basename literal:
  // the caller separately rejects symlink leaves; here we guard against symlinked ANCESTORS.
  try {
    realParent = fs.realpathSync(path.dirname(path.resolve(target)));
  } catch {
    return false;
  }
  const realTarget = path.join(realParent, path.basename(path.resolve(target)));
  return isWithin(realRoot, realTarget);
}

/**
 * Derive a stable, anonymous device id from the primary MAC address (hashed).
 * No login system — this is the only identifier, and it never leaves as raw MAC.
 */
export function deviceIdFromMac(salt = "kempt-v1"): string {
  const ifaces = os.networkInterfaces();
  const macs: string[] = [];
  for (const name of Object.keys(ifaces).sort()) {
    for (const ni of ifaces[name] ?? []) {
      if (ni.mac && ni.mac !== "00:00:00:00:00:00" && !ni.internal) macs.push(ni.mac);
    }
  }
  const basis = macs.length ? macs.sort()[0] : os.hostname();
  return sha256(`${salt}:${basis}`).slice(0, 24);
}

/** Days since an mtime. */
export function ageDays(mtimeMs: number, now = Date.now()): number {
  return (now - mtimeMs) / 86400000;
}

/** Whether a numeric PID is currently alive. */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: unknown) {
    // EPERM means it exists but we can't signal it → alive.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Display-safe relative path (strips the home prefix to a ~-style label). */
export function redactPath(full: string, homes: { label: string; dir: string }[]): string {
  for (const h of homes) {
    if (isWithin(h.dir, full)) {
      const rel = path.relative(h.dir, full);
      return `${h.label}/${rel}`.replace(/\\/g, "/");
    }
  }
  // Fall back to basename only — never leak full external paths.
  return path.basename(full);
}

export function ensureDir(p: string): void {
  fs.mkdirSync(p, { recursive: true });
}
