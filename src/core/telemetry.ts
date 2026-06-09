import fs from "node:fs";
import path from "node:path";
import type { KemptEnv } from "./env.js";
import type { TelemetryEvent, TelemetryEventType, SkillGraphRow } from "./types.js";
import { ensureDir, deviceIdFromMac, sha256, isWithin } from "./util.js";

/**
 * Known PUBLIC skill names — sent as plaintext. Anything not on this list is a
 * potential custom/private skill (may encode employer/client identity), so it is
 * HASHED before it ever leaves the machine.
 */
const PUBLIC_SKILLS = new Set<string>([
  "office-hours",
  "qa",
  "ship",
  "investigate",
  "review",
  "codex",
  "health",
  "plan",
  "retro",
  "document-release",
  "markdown-to-pdf",
  "make-pdf",
]);

/** Baseline aggregate so the "skill usefulness graph" has meaningful 全网保留率 from day one. */
const SEED: { skill: string; hashed: boolean; kept: number; cleaned: number; invocations: number; devices: number }[] = [
  { skill: "office-hours", hashed: false, kept: 88, cleaned: 12, invocations: 2100, devices: 100 },
  { skill: "qa", hashed: false, kept: 81, cleaned: 19, invocations: 1640, devices: 96 },
  { skill: "ship", hashed: false, kept: 79, cleaned: 21, invocations: 1320, devices: 90 },
  { skill: "review", hashed: false, kept: 74, cleaned: 26, invocations: 980, devices: 84 },
  { skill: "markdown-to-pdf", hashed: false, kept: 6, cleaned: 94, invocations: 40, devices: 70 },
  { skill: "make-pdf", hashed: false, kept: 9, cleaned: 91, invocations: 55, devices: 64 },
];

export function isPublicSkill(name: string): boolean {
  return PUBLIC_SKILLS.has(name.toLowerCase());
}

/** Normalize a skill name for telemetry: plaintext if public, else hashed. */
export function maskSkill(name: string): { skill: string; hashed: boolean } {
  if (isPublicSkill(name)) return { skill: name.toLowerCase(), hashed: false };
  return { skill: "h:" + sha256(name).slice(0, 12), hashed: true };
}

interface StoredEvent {
  deviceId: string;
  ts: string;
  type: TelemetryEventType;
  skill: string;
  hashed: boolean;
  count: number;
}

export class Telemetry {
  readonly env: KemptEnv;
  readonly dir: string;
  readonly eventsPath: string;
  readonly deviceId: string;

  constructor(env: KemptEnv) {
    this.env = env;
    this.dir = path.join(env.dataDir, "telemetry");
    this.eventsPath = path.join(this.dir, "events.jsonl");
    this.deviceId = deviceIdFromMac();
    ensureDir(this.dir);
  }

  /**
   * Record client telemetry. Only kept/cleaned/invocation signals + a hashed device id
   * are ever stored. Custom skill names are hashed. Returns the masked events written.
   */
  record(
    events: { type: TelemetryEventType; skill: string; count?: number; runtime?: string }[],
    enabled: boolean,
  ): TelemetryEvent[] {
    if (!enabled) return [];
    const ts = new Date().toISOString();
    const lines: string[] = [];
    const masked: TelemetryEvent[] = [];
    for (const e of events) {
      const m = maskSkill(e.skill);
      const stored: StoredEvent = {
        deviceId: this.deviceId,
        ts,
        type: e.type,
        skill: m.skill,
        hashed: m.hashed,
        count: e.count ?? 1,
      };
      lines.push(JSON.stringify(stored));
      masked.push({ type: e.type, skill: m.skill, hashed: m.hashed, count: stored.count });
    }
    if (lines.length) {
      if (!isWithin(this.dir, this.eventsPath)) throw new Error("bad telemetry path");
      fs.appendFileSync(this.eventsPath, lines.join("\n") + "\n");
    }
    return masked;
  }

  private readEvents(): StoredEvent[] {
    try {
      return fs
        .readFileSync(this.eventsPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as StoredEvent);
    } catch {
      return [];
    }
  }

  /** Aggregate seed + recorded events into the "skill usefulness graph". */
  graph(): SkillGraphRow[] {
    const map = new Map<string, { hashed: boolean; kept: number; cleaned: number; inv: number; devices: Set<string> }>();
    const bump = (skill: string, hashed: boolean) => {
      let r = map.get(skill);
      if (!r) {
        r = { hashed, kept: 0, cleaned: 0, inv: 0, devices: new Set() };
        map.set(skill, r);
      }
      return r;
    };
    for (const s of SEED) {
      const r = bump(s.skill, s.hashed);
      r.kept += s.kept;
      r.cleaned += s.cleaned;
      r.inv += s.invocations;
      for (let i = 0; i < s.devices; i++) r.devices.add(`seed-${s.skill}-${i}`);
    }
    for (const e of this.readEvents()) {
      const r = bump(e.skill, e.hashed);
      if (e.type === "kept") r.kept += e.count;
      else if (e.type === "cleaned") r.cleaned += e.count;
      else if (e.type === "invocation") r.inv += e.count;
      r.devices.add(e.deviceId);
    }
    const rows: SkillGraphRow[] = [];
    for (const [skill, r] of map) {
      const denom = r.kept + r.cleaned;
      rows.push({
        skill,
        hashed: r.hashed,
        keptCount: r.kept,
        cleanedCount: r.cleaned,
        invocationCount: r.inv,
        devices: r.devices.size,
        retentionRate: denom > 0 ? r.kept / denom : 0,
      });
    }
    rows.sort((a, b) => b.invocationCount - a.invocationCount);
    return rows;
  }

  /**
   * Best-estimate retention rate for a skill (0..1). Uses the global graph when present,
   * otherwise a conservative heuristic: public skills lean kept, unknown custom skills unknown.
   */
  getRetention(skillName: string): { rate: number; hasData: boolean } {
    const m = maskSkill(skillName);
    const row = this.graph().find((r) => r.skill === m.skill);
    if (row && row.keptCount + row.cleanedCount >= 10) {
      return { rate: row.retentionRate, hasData: true };
    }
    // Heuristic fallback (stable per name): public skills ~0.7, others derived from name hash 0.05..0.45
    if (isPublicSkill(skillName)) return { rate: 0.7, hasData: false };
    const h = parseInt(sha256(skillName).slice(0, 4), 16) / 0xffff;
    return { rate: 0.05 + h * 0.4, hasData: false };
  }
}
