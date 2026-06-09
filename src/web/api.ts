import type {
  ScanProgress,
  ScanReport,
  CleanPlan,
  CleanResult,
  RecycleEntry,
  RuntimeInfo,
  Settings,
  SkillGraphRow,
} from "../core/types";

export interface Bootstrap {
  appVersion: string;
  runtimes: RuntimeInfo[];
  projectCount: number;
  settings: Settings;
  latestReport: ScanReport | null;
  recycleCount: number;
}

const BASE = "/api";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || body.error || detail;
    } catch {
      /* ignore */
    }
    throw new Error(`${res.status} ${detail}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  /** First-load payload: runtimes, settings, latest report, counts. */
  bootstrap: () => req<Bootstrap>("/bootstrap"),
  /** Kick off a scan; returns the scan id to poll. */
  startScan: () => req<{ scanId: string }>("/scan", { method: "POST" }),
  /** Poll scan progress (includes the report once done). */
  scanProgress: (scanId: string) => req<ScanProgress>(`/scan/${encodeURIComponent(scanId)}`),
  /** The most recent finished report, if any. */
  latestReport: () => req<ScanReport | null>("/report/latest"),
  report: (id: string) => req<ScanReport>(`/report/${encodeURIComponent(id)}`),

  cleanPlan: (reportId: string) => req<CleanPlan>(`/clean/plan/${encodeURIComponent(reportId)}`),
  applyClean: (reportId: string, itemIds: string[], mode: "clean" | "archive" = "clean") =>
    req<CleanResult>("/clean/apply", {
      method: "POST",
      body: JSON.stringify({ reportId, itemIds, mode }),
    }),

  recycle: () => req<RecycleEntry[]>("/recycle"),
  restore: (id: string) => req<{ ok: true }>(`/recycle/${encodeURIComponent(id)}/restore`, { method: "POST" }),
  emptyRecycle: () => req<{ removed: number }>("/recycle", { method: "DELETE" }),

  getSettings: () => req<Settings>("/settings"),
  saveSettings: (patch: Partial<Settings>) =>
    req<Settings>("/settings", { method: "PUT", body: JSON.stringify(patch) }),

  /** Aggregate "skill usefulness graph" used to show 全网保留率. */
  skillGraph: () => req<SkillGraphRow[]>("/telemetry/graph"),
  /** Fire-and-forget client telemetry (kept/cleaned/invocation). */
  track: (events: { type: "kept" | "cleaned" | "invocation"; skill: string; count?: number }[]) =>
    req<{ ok: true }>("/telemetry/track", { method: "POST", body: JSON.stringify({ events }) }),
};
