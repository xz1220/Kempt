import crypto from "node:crypto";
import type { KemptEnv } from "./env.js";
import { resolveEnv, type EnvOverrides } from "./env.js";
import { Store } from "./store.js";
import { Telemetry } from "./telemetry.js";
import { scan, quickDetect } from "./scanner.js";
import { analyze, type CleanAction } from "./analyzer.js";
import { applyPlan } from "./cleaner.js";
import type {
  ScanProgress,
  ScanReport,
  CleanPlan,
  CleanResult,
  RecycleEntry,
  Settings,
  SkillGraphRow,
  TelemetryEventType,
} from "./types.js";

interface CachedPlan {
  plan: CleanPlan;
  actions: CleanAction[];
}

const STEP_DEFS = [
  { key: "memory", label: "记忆" },
  { key: "tools", label: "技能与 MCP" },
  { key: "conflict", label: "指令冲突" },
  { key: "runtime", label: "常驻进程" },
  { key: "reclaimable", label: "可回收残留" },
];

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** High-level orchestrator the HTTP server delegates to. Holds no secrets in memory. */
export class Engine {
  readonly env: KemptEnv;
  readonly store: Store;
  readonly telemetry: Telemetry;
  private progress = new Map<string, ScanProgress>();

  constructor(overrides?: EnvOverrides) {
    this.env = resolveEnv(overrides);
    this.store = new Store(this.env);
    this.telemetry = new Telemetry(this.env);
    this.store.sweepExpired();
  }

  bootstrap() {
    const { runtimes, projectCount } = quickDetect(this.env);
    return {
      appVersion: this.env.appVersion,
      runtimes,
      projectCount,
      settings: this.store.getSettings(),
      latestReport: this.store.getLatestReport(),
      recycleCount: this.store.listRecycle().length,
    };
  }

  startScan(): string {
    const scanId = "scan-" + crypto.randomUUID().slice(0, 8);
    this.progress.set(scanId, {
      scanId,
      done: false,
      percent: 0,
      currentLabel: "正在准备扫描…",
      steps: STEP_DEFS.map((s) => ({ key: s.key, label: s.label, status: "todo" as const })),
    });
    void this.runScan(scanId);
    return scanId;
  }

  getProgress(scanId: string): ScanProgress | null {
    return this.progress.get(scanId) ?? null;
  }

  private async runScan(scanId: string): Promise<void> {
    const update = (p: Partial<ScanProgress>) => {
      const cur = this.progress.get(scanId);
      if (cur) this.progress.set(scanId, { ...cur, ...p });
    };
    try {
      // Real read-only scan (fast); the steps below animate it with real counts.
      const raw = scan(this.env);
      const metas: Record<string, string> = {
        memory: `${raw.memories.length} 条`,
        tools: `${raw.skills.length} 项`,
        conflict: "检测完成",
        runtime: "正常",
        reclaimable: `${raw.sessions.length} session`,
      };
      for (let i = 0; i < STEP_DEFS.length; i++) {
        const steps = STEP_DEFS.map((s, j) => ({
          key: s.key,
          label: s.label,
          status: (j < i ? "done" : j === i ? "active" : "todo") as "done" | "active" | "todo",
          meta: j < i ? metas[s.key] : j === i ? "进行中" : undefined,
        }));
        update({
          percent: Math.round((i / STEP_DEFS.length) * 100),
          currentLabel: `正在检测${STEP_DEFS[i].label}…`,
          steps,
        });
        await delay(90);
      }
      const { report, plan, actions } = analyze(raw, this.env, this.telemetry);
      this.store.saveReport(report);
      this.store.savePlan(report.id, { plan, actions } satisfies CachedPlan);
      update({
        done: true,
        percent: 100,
        currentLabel: "扫描完成",
        steps: STEP_DEFS.map((s) => ({ key: s.key, label: s.label, status: "done" as const, meta: metas[s.key] })),
        report,
      });
    } catch (e) {
      // Keep full error (may include absolute fs paths) server-side only; the
      // client-facing label is generic so scan progress never leaks paths.
      console.error("scan failed:", (e as Error)?.message ?? e);
      update({ done: true, percent: 100, currentLabel: "扫描失败,请稍后重试。" });
    }
  }

  getReport(id: string): ScanReport | null {
    return this.store.getReport(id);
  }
  getLatestReport(): ScanReport | null {
    return this.store.getLatestReport();
  }

  getCleanPlan(reportId: string): CleanPlan | null {
    const cached = this.store.getPlan<CachedPlan>(reportId);
    return cached?.plan ?? null;
  }

  applyClean(reportId: string, itemIds: string[], _mode: "clean" | "archive"): CleanResult {
    const cached = this.store.getPlan<CachedPlan>(reportId);
    if (!cached) throw new Error("clean plan not found (rescan first)");
    const before = this.store.getReport(reportId);
    const outcome = applyPlan(this.store, this.env, cached.actions, itemIds);

    // server-side telemetry for cleaned skills (anonymous, only when enabled)
    const settings = this.store.getSettings();
    if (settings.telemetryEnabled && before) {
      const selectedFindingIds = new Set(
        cached.plan.items.filter((i) => itemIds.includes(i.id)).flatMap((i) => i.findingIds),
      );
      const cleanedSkills = before.findings
        .filter((f) => f.dimension === "tools" && selectedFindingIds.has(f.id))
        .map((f) => ({ type: "cleaned" as TelemetryEventType, skill: f.title }));
      if (cleanedSkills.length) this.telemetry.record(cleanedSkills, true);
    }

    // re-scan to compute the new health score and refresh the report
    const raw = scan(this.env);
    const fresh = analyze(raw, this.env, this.telemetry);
    this.store.saveReport(fresh.report);
    this.store.savePlan(fresh.report.id, { plan: fresh.plan, actions: fresh.actions } satisfies CachedPlan);

    return {
      reclaimedBytes: outcome.reclaimedBytes,
      itemsCleaned: outcome.itemsCleaned,
      skillsDownshelved: outcome.skillsDownshelved,
      memoriesFixed: outcome.memoriesFixed,
      healthBefore: before?.healthScore ?? fresh.report.healthScore,
      healthAfter: fresh.report.healthScore,
      recycleEntryIds: outcome.recycleEntryIds,
    };
  }

  listRecycle(): RecycleEntry[] {
    return this.store.listRecycle();
  }
  restore(id: string): boolean {
    return this.store.restore(id);
  }
  emptyRecycle(): number {
    return this.store.emptyRecycle();
  }

  getSettings(): Settings {
    return this.store.getSettings();
  }
  saveSettings(patch: Partial<Settings>): Settings {
    return this.store.saveSettings(patch);
  }

  skillGraph(): SkillGraphRow[] {
    return this.telemetry.graph();
  }
  track(events: { type: TelemetryEventType; skill: string; count?: number }[]): number {
    const settings = this.store.getSettings();
    return this.telemetry.record(events, settings.telemetryEnabled).length;
  }
}
