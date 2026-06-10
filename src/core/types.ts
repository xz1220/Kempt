// Shared types — the contract between frontend (src/web) and backend (src/server).
// The engine (scanner / analyzer / cleaner / telemetry) produces these shapes.

export type Agent = "claude-code" | "codex";

/** Recommendation tiers from the PRD safety model. */
export type Recommendation =
  | "safe_to_clean"
  | "archive_recommended"
  | "manual_review"
  | "do_not_touch"
  | "unknown";

export type Confidence = "high" | "medium" | "low";
export type Risk = "low" | "medium" | "high";

/** The five debt dimensions surfaced on the report. */
export type DebtDimension =
  | "memory" // 记忆污染
  | "tools" // 工具重叠
  | "conflict" // 指令冲突
  | "runtime" // 常驻运行态
  | "reclaimable"; // 可回收残留

export type Severity = "crit" | "warn" | "good";

export interface RuntimeInfo {
  agent: Agent;
  label: string; // "Claude Code" / "Codex"
  detected: boolean;
  home: string; // redacted home label (e.g. "~/.claude") — never the real absolute path
  version?: string;
  /** Cheap counts gathered during scan (memory entries, skills, sessions...). */
  counts: Record<string, number>;
}

/** A single scan finding. Mirrors the PRD ScanFinding plus UI-facing fields. */
export interface Finding {
  id: string;
  agent: Agent;
  dimension: DebtDimension;
  category: string;
  title: string;
  detail: string;
  /** Path is redacted to a repo-relative / home-relative display form. */
  path?: string;
  sizeBytes?: number;
  modifiedAt?: string; // ISO
  recommendation: Recommendation;
  confidence: Confidence;
  risk: Risk;
  reason: string;
  recovery: string;
  evidence: string[];
  sourceKind: string;
  activeProcessRefs: number;
  redactionLevel: "none" | "partial" | "full";
  /** Suggested fix shown in detail views (e.g. "保留较新的一条"). */
  suggestion?: string;
  /** Tools dimension: per-skill metrics rendered in the skill table (B4b). */
  metric?: {
    lastUsed: string;
    lastUsedWarn: boolean;
    tokenCost: string;
    /** 0..1 — the 全网保留率 from the telemetry graph (falls back to local heuristic). */
    retentionRate: number;
    kind: "skill" | "mcp" | "command";
  };
  /** Conflict dimension: the two opposing rules (B4c). */
  conflict?: {
    title: string;
    left: { source: string; scope: string; rule: string };
    right: { source: string; scope: string; rule: string };
  };
}

/** Per-dimension rollup shown as a bento card on the report. */
export interface DimensionResult {
  dimension: DebtDimension;
  name: string; // 记忆污染 ...
  severity: Severity;
  /** Headline metric for the card, e.g. "3" / "31" / "1.4 GB" / "0". */
  metricValue: string;
  metricUnit?: string;
  summary: string;
  findingCount: number;
  /** Findings belonging to this dimension (subset of report.findings). */
  findingIds: string[];
}

export interface ReportSummary {
  reclaimableBytes: number;
  safeCount: number;
  manualCount: number;
  doNotTouchCount: number;
  totalFindings: number;
  /** Projected effect of applying the safe group — the "Improve" promise on the report. */
  projected?: {
    /** Health score after the one-click clean (always ≥ current health). */
    healthAfter: number;
    /** Context tokens no longer injected per session (skill frontmatter + memory index lines). */
    contextTokensSaved: number;
    /** Bytes moved to the recycle bin by the safe group. */
    bytesSaved: number;
    /** Findings fully resolved by the safe group. */
    findingsResolved: number;
  };
}

export interface ScanReport {
  id: string;
  startedAt: string;
  finishedAt: string;
  host: string; // hashed/short host label
  platform: string;
  appVersion: string;
  /** 0–100 health score. */
  healthScore: number;
  /** One opinionated present-tense sentence. */
  verdict: string;
  /** The most severe dimension to act on first. */
  worstDimension: DebtDimension | null;
  runtimes: RuntimeInfo[];
  dimensions: DimensionResult[];
  findings: Finding[];
  summary: ReportSummary;
  errors: string[];
}

/** Live scan progress phase. */
export interface ScanProgress {
  scanId: string;
  done: boolean;
  percent: number;
  currentLabel: string;
  steps: { key: string; label: string; status: "done" | "active" | "todo"; meta?: string }[];
  report?: ScanReport;
}

/** A proposed clean action, confidence-tiered, reversible. */
export interface CleanItem {
  id: string;
  group: "safe" | "manual";
  what: string;
  detail: string;
  action: string; // "移到回收站" / "归档" / "删除" / "重写预览"
  sizeBytes?: number;
  recommendation: Recommendation;
  confidence: Confidence;
  reversible: boolean;
  /** Default-checked for safe items; default-unchecked for manual. */
  defaultSelected: boolean;
  findingIds: string[];
  /** Manual items (e.g. memory merge) carry a before/after preview for the diff modal. */
  preview?: {
    keepFile: string;
    keepText: string;
    removeFile: string;
    removeText: string;
    resultText: string;
  };
}

export interface CleanPlan {
  reportId: string;
  items: CleanItem[];
  totalReclaimableBytes: number;
}

export interface RecycleEntry {
  id: string;
  name: string;
  source: string;
  sizeBytes?: number;
  deletedAt: string;
  expiresAt: string;
  /** Absolute backup location on disk; restore moves it back. */
  restorable: boolean;
}

export interface CleanResult {
  reclaimedBytes: number;
  itemsCleaned: number;
  skillsDownshelved: number;
  memoriesFixed: number;
  healthBefore: number;
  healthAfter: number;
  recycleEntryIds: string[];
}

export interface Settings {
  schedule: "manual" | "daily" | "weekly";
  scope: "all" | "selected";
  recycleRetentionDays: 7 | 30 | 90;
  /** Locked-on safety guarantees (cannot be disabled). */
  readOnlyDefault: true;
  localOnly: true;
  /** Opt-in, default false. */
  telemetryEnabled: boolean;
  runtimes: { agent: Agent; enabled: boolean }[];
}

/** Telemetry: only anonymous kept/cleaned + invocation signals leave the machine. */
export type TelemetryEventType = "kept" | "cleaned" | "invocation";
export interface TelemetryEvent {
  type: TelemetryEventType;
  /** Public skills sent as plaintext name; custom skills sent hashed. */
  skill: string;
  hashed: boolean;
  count?: number;
  runtime?: Agent;
}
export interface TelemetryPayload {
  /** Stable anonymous device id derived from MAC address (hashed). */
  deviceId: string;
  ts: string;
  appVersion: string;
  events: TelemetryEvent[];
}

/** Aggregate "skill usefulness graph" row returned by the telemetry backend. */
export interface SkillGraphRow {
  skill: string;
  hashed: boolean;
  keptCount: number;
  cleanedCount: number;
  invocationCount: number;
  devices: number;
  /** keptCount / (keptCount + cleanedCount) — the "全网保留率". */
  retentionRate: number;
}

export interface ApiError {
  error: string;
  detail?: string;
}
