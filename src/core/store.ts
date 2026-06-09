import fs from "node:fs";
import path from "node:path";
import type { KemptEnv } from "./env.js";
import type { ScanReport, RecycleEntry, Settings } from "./types.js";
import { ensureDir, exists, isWithin, realIsWithin, statSafe } from "./util.js";

const DEFAULT_SETTINGS: Settings = {
  schedule: "manual",
  scope: "all",
  recycleRetentionDays: 30,
  readOnlyDefault: true,
  localOnly: true,
  telemetryEnabled: false,
  runtimes: [
    { agent: "claude-code", enabled: true },
    { agent: "codex", enabled: true },
  ],
};

interface RecycledFile {
  /** Absolute path where the backup now lives (inside dataDir/recycle/<id>). */
  backupPath: string;
  /** Absolute path the item should be restored to. */
  originalPath: string;
  /** Whether the original was a directory. */
  isDir: boolean;
}

interface RecycleRecord extends RecycleEntry {
  /** One recycle entry can hold many moved files (e.g. 200 stale sessions). */
  items: RecycledFile[];
}

/** All on-disk persistence for the engine. Everything writable stays under env.dataDir. */
export class Store {
  readonly env: KemptEnv;
  readonly settingsPath: string;
  readonly reportsDir: string;
  readonly recycleDir: string;
  readonly recycleIndex: string;

  constructor(env: KemptEnv) {
    this.env = env;
    this.settingsPath = path.join(env.dataDir, "settings.json");
    this.reportsDir = path.join(env.dataDir, "reports");
    this.recycleDir = path.join(env.dataDir, "recycle");
    this.recycleIndex = path.join(this.recycleDir, "index.json");
    ensureDir(env.dataDir);
    ensureDir(this.reportsDir);
    ensureDir(this.recycleDir);
  }

  private readJson<T>(p: string, fallback: T): T {
    try {
      return JSON.parse(fs.readFileSync(p, "utf8")) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson(p: string, value: unknown): void {
    if (!isWithin(this.env.dataDir, p)) throw new Error("refusing to write outside data dir");
    ensureDir(path.dirname(p));
    fs.writeFileSync(p, JSON.stringify(value, null, 2));
  }

  // ---- settings ----
  getSettings(): Settings {
    const saved = this.readJson<Partial<Settings>>(this.settingsPath, {});
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      // safety guarantees can never be turned off via patch
      readOnlyDefault: true,
      localOnly: true,
      runtimes: saved.runtimes ?? DEFAULT_SETTINGS.runtimes,
    };
  }

  saveSettings(patch: Partial<Settings>): Settings {
    const next: Settings = {
      ...this.getSettings(),
      ...patch,
      readOnlyDefault: true,
      localOnly: true,
    };
    this.writeJson(this.settingsPath, next);
    return next;
  }

  // ---- reports ----
  saveReport(report: ScanReport): void {
    this.writeJson(path.join(this.reportsDir, `${report.id}.json`), report);
    this.writeJson(path.join(this.reportsDir, "latest.json"), { id: report.id });
  }

  getReport(id: string): ScanReport | null {
    if (!/^[a-z0-9-]+$/i.test(id)) return null; // guard against path traversal
    return this.readJson<ScanReport | null>(path.join(this.reportsDir, `${id}.json`), null);
  }

  getLatestReport(): ScanReport | null {
    const { id } = this.readJson<{ id?: string }>(path.join(this.reportsDir, "latest.json"), {});
    return id ? this.getReport(id) : null;
  }

  /** Server-only plan + action map (contains real paths; never sent to the client). */
  savePlan(reportId: string, payload: unknown): void {
    if (!/^[a-z0-9-]+$/i.test(reportId)) throw new Error("bad report id");
    this.writeJson(path.join(this.reportsDir, `${reportId}.actions.json`), payload);
  }

  getPlan<T>(reportId: string): T | null {
    if (!/^[a-z0-9-]+$/i.test(reportId)) return null;
    return this.readJson<T | null>(path.join(this.reportsDir, `${reportId}.actions.json`), null);
  }

  // ---- recycle bin ----
  private readRecycle(): RecycleRecord[] {
    return this.readJson<RecycleRecord[]>(this.recycleIndex, []);
  }

  private writeRecycle(records: RecycleRecord[]): void {
    this.writeJson(this.recycleIndex, records);
  }

  listRecycle(): RecycleEntry[] {
    return this.readRecycle().map(toEntry);
  }

  /**
   * Reversibly "remove" one or more real paths by MOVING them into a single recycle
   * entry's backup dir. Never deletes. Skips anything that isn't a real, existing,
   * non-symlink path that lives inside one of the agent homes (defense in depth).
   */
  moveToRecycle(input: {
    id: string;
    name: string;
    source: string;
    originalPaths: string[];
    allowedRoots: string[];
    sizeBytes?: number;
  }): RecycleEntry {
    if (!/^[a-z0-9-]+$/i.test(input.id)) throw new Error("invalid recycle id");
    const entryDir = path.join(this.recycleDir, input.id);
    if (!isWithin(this.recycleDir, entryDir)) throw new Error("invalid recycle id");
    ensureDir(entryDir);
    const items: RecycledFile[] = [];
    let bytes = 0;
    let i = 0;
    try {
      for (const orig of input.originalPaths) {
        const resolved = path.resolve(orig);
        const st = statSafe(resolved);
        if (!st || st.isSymlink) continue; // never move symlinks or missing paths
        // Must live under an allowed agent root by its REAL path. realIsWithin resolves
        // symlinks on both the root and the target's ancestors, so a path like
        // ~/.codex/cache/file where ~/.codex/cache is a symlink to an external dir is
        // rejected (its realpath escapes the real agent home). The lexical isWithin check
        // alone could be bypassed through such a symlinked parent.
        if (!input.allowedRoots.some((r) => realIsWithin(r, resolved))) continue;
        const backupPath = path.join(entryDir, `${i}-${path.basename(resolved)}`);
        fs.renameSync(resolved, backupPath);
        items.push({ backupPath, originalPath: resolved, isDir: st.isDir });
        bytes += st.size;
        i++;
      }
    } catch (e) {
      // Roll back any files already moved so the operation is atomic. A partial failure
      // must NEVER delete the only backup: if a rename-back fails (original path now
      // occupied by a concurrent create, or rename errors), the backup is the sole copy.
      const unrestored: RecycledFile[] = [];
      for (const it of items) {
        try {
          if (exists(it.originalPath)) {
            // Original is occupied — restoring would clobber it. Keep the backup indexed.
            unrestored.push(it);
            continue;
          }
          fs.renameSync(it.backupPath, it.originalPath);
        } catch {
          // Could not move the backup back — it is still the only copy. Keep it indexed.
          if (exists(it.backupPath)) unrestored.push(it);
        }
      }
      if (unrestored.length === 0) {
        // Every moved item is safely back at its original location; the entry dir is empty.
        fs.rmSync(entryDir, { recursive: true, force: true });
      } else {
        // Preserve the unrestorable backups: index them as a recycle record so they stay
        // restorable instead of being silently deleted (which would be irreversible loss).
        const now = Date.now();
        const retentionDays = this.getSettings().recycleRetentionDays;
        const rescued: RecycleRecord = {
          id: input.id,
          name: `${input.name} (rollback)`,
          source: input.source,
          sizeBytes: unrestored.reduce((a, it) => a + (statSafe(it.backupPath)?.size ?? 0), 0),
          deletedAt: new Date(now).toISOString(),
          expiresAt: new Date(now + retentionDays * 86400000).toISOString(),
          restorable: true,
          items: unrestored,
        };
        const records = this.readRecycle();
        records.unshift(rescued);
        this.writeRecycle(records);
      }
      throw e;
    }
    if (items.length === 0) {
      fs.rmSync(entryDir, { recursive: true, force: true });
      throw new Error("nothing eligible to recycle");
    }
    const now = Date.now();
    const retentionDays = this.getSettings().recycleRetentionDays;
    const rec: RecycleRecord = {
      id: input.id,
      name: input.name,
      source: input.source,
      sizeBytes: input.sizeBytes ?? bytes,
      deletedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + retentionDays * 86400000).toISOString(),
      restorable: true,
      items,
    };
    const records = this.readRecycle();
    records.unshift(rec);
    this.writeRecycle(records);
    return toEntry(rec);
  }

  /** Restore a recycled entry's files back to their original locations. */
  restore(id: string): boolean {
    const records = this.readRecycle();
    const idx = records.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    const rec = records[idx];
    let restored = 0;
    const skipped: RecycledFile[] = [];
    for (const item of rec.items) {
      // Skip (keep indexed) if the original is occupied or the backup vanished —
      // never drop the record, or the skipped backup becomes orphaned & unmanageable.
      if (exists(item.originalPath) || !exists(item.backupPath)) {
        skipped.push(item);
        continue;
      }
      ensureDir(path.dirname(item.originalPath));
      fs.renameSync(item.backupPath, item.originalPath);
      restored++;
    }

    if (skipped.length === 0) {
      // Full restore: drop the record and remove the (now empty) backup dir.
      const dir = path.join(this.recycleDir, rec.id);
      if (isWithin(this.recycleDir, dir) && exists(dir)) {
        try {
          if (fs.readdirSync(dir).length === 0) fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      records.splice(idx, 1);
    } else {
      // Partial restore: keep the record so skipped backups stay indexed & restorable.
      records[idx] = { ...rec, items: skipped };
    }
    this.writeRecycle(records);
    return restored > 0;
  }

  /** Permanently delete recycled backups (the only place real deletion happens). */
  emptyRecycle(): number {
    const records = this.readRecycle();
    let removed = 0;
    for (const rec of records) {
      const dir = path.join(this.recycleDir, rec.id);
      if (isWithin(this.recycleDir, dir) && exists(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        removed++;
      }
    }
    this.writeRecycle([]);
    return removed;
  }

  /** Sweep expired entries (called opportunistically). Permanently deletes only past-expiry backups. */
  sweepExpired(now = Date.now()): number {
    const records = this.readRecycle();
    const keep: RecycleRecord[] = [];
    let removed = 0;
    for (const rec of records) {
      if (new Date(rec.expiresAt).getTime() <= now) {
        const dir = path.join(this.recycleDir, rec.id);
        if (isWithin(this.recycleDir, dir) && exists(dir)) fs.rmSync(dir, { recursive: true, force: true });
        removed++;
      } else {
        keep.push(rec);
      }
    }
    if (removed) this.writeRecycle(keep);
    return removed;
  }
}

function toEntry(r: RecycleRecord): RecycleEntry {
  return {
    id: r.id,
    name: r.name,
    source: r.source,
    sizeBytes: r.sizeBytes,
    deletedAt: r.deletedAt,
    expiresAt: r.expiresAt,
    restorable: r.restorable,
  };
}
