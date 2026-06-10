import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildFixture, type Fixture } from "./fixtures.js";
import { scan } from "../src/core/scanner.js";
import { analyze } from "../src/core/analyzer.js";
import { Engine } from "../src/core/engine.js";
import { Telemetry, maskSkill, isPublicSkill } from "../src/core/telemetry.js";
import { Store } from "../src/core/store.js";
import { deviceIdFromMac, isWithin } from "../src/core/util.js";

let fx: Fixture;
beforeEach(() => {
  fx = buildFixture();
});
afterEach(() => fx.cleanup());

async function waitFor(fn: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("scanner", () => {
  it("reads skills/memories/sessions and ignores symlinks", () => {
    const raw = scan(fx.env);
    const skillNames = raw.skills.map((s) => s.name);
    expect(skillNames).toContain("legacy-thing");
    expect(skillNames).toContain("office-hours");
    expect(skillNames).not.toContain("linked"); // symlinked skill ignored
    expect(raw.memories.length).toBeGreaterThanOrEqual(3);
    expect(raw.sessions.length).toBeGreaterThanOrEqual(6);
    // frontmatter-only token counting: small (not the long body)
    const ot = raw.skills.find((s) => s.name === "office-hours")!;
    expect(ot.frontmatterTokens).toBeLessThan(60);
  });

  it("NEVER reads secret file contents", () => {
    const raw = scan(fx.env);
    const blob = JSON.stringify(raw);
    expect(blob).not.toContain("TOPSECRET");
    expect(blob).not.toContain("ENCRYPTED-SECRET-CONTENT");
  });
});

describe("analyzer", () => {
  it("produces five dimensions, findings and a health score", () => {
    const raw = scan(fx.env);
    const { report } = analyze(raw, fx.env, new Telemetry(fx.env));
    expect(report.dimensions.map((d) => d.dimension)).toEqual([
      "memory",
      "tools",
      "conflict",
      "runtime",
      "reclaimable",
    ]);
    expect(report.healthScore).toBeGreaterThanOrEqual(0);
    expect(report.healthScore).toBeLessThanOrEqual(100);
    expect(report.healthScore).toBeLessThan(100); // fixture has real debt
    expect(JSON.stringify(report)).not.toContain("TOPSECRET");
  });

  it("heat scoring: flags cold skills, gives fresh installs grace, lets references revive", () => {
    const raw = scan(fx.env);
    const { report } = analyze(raw, fx.env, new Telemetry(fx.env));
    const tools = report.findings.filter((f) => f.dimension === "tools").map((f) => f.title);
    expect(tools).toContain("legacy-thing"); // 200d cold, zero refs → idle
    // 1d old: grace period — crowd signal alone must not flag a fresh install
    expect(tools).not.toContain("markdown-to-pdf");
    expect(tools).not.toContain("office-hours"); // fresh + high retention
    // 120d old BUT mentioned in a 3-day-old transcript → heat rescue (MemoryOS)
    expect(tools).not.toContain("revived-thing");
    // the cold finding explains itself with the heat trail
    const legacy = report.findings.find((f) => f.title === "legacy-thing")!;
    expect(legacy.reason).toMatch(/热度/);
  });

  it("transcript reference counting feeds skillRefs (counts only, never content)", () => {
    const raw = scan(fx.env);
    expect(raw.skillRefs["revived-thing"]?.count).toBeGreaterThanOrEqual(2);
    expect(raw.skillRefs["revived-thing"]?.sessions).toBe(1);
    expect(raw.skillRefs["legacy-thing"]).toBeUndefined();
  });

  it("detects directive conflicts and memory debt", () => {
    const raw = scan(fx.env);
    const { report } = analyze(raw, fx.env, new Telemetry(fx.env));
    expect(report.findings.some((f) => f.dimension === "conflict")).toBe(true);
    const mem = report.dimensions.find((d) => d.dimension === "memory")!;
    expect(mem.findingCount).toBeGreaterThan(0);
    if (fx.decodes) {
      expect(report.findings.some((f) => f.category === "dead-reference")).toBe(true);
      expect(mem.severity).toBe("crit");
    }
  });

  it("reports reclaimable sessions + caches with real byte totals", () => {
    const raw = scan(fx.env);
    const { report } = analyze(raw, fx.env, new Telemetry(fx.env));
    const rec = report.dimensions.find((d) => d.dimension === "reclaimable")!;
    expect(rec.findingCount).toBeGreaterThanOrEqual(2);
    expect(report.summary.reclaimableBytes).toBeGreaterThan(0);
  });
});

describe("clean → recycle → restore (reversible)", () => {
  it("moves selected items to recycle and restores them", async () => {
    const engine = new Engine(fx.env);
    const scanId = engine.startScan();
    await waitFor(() => !!engine.getProgress(scanId)?.done);
    const report = engine.getProgress(scanId)!.report!;
    const plan = engine.getCleanPlan(report.id)!;
    expect(plan.items.length).toBeGreaterThan(0);

    const safeIds = plan.items.filter((i) => i.group === "safe").map((i) => i.id);
    // sessions exist before
    const oneSession = scan(fx.env).sessions[0]?.path;
    expect(oneSession && fs.existsSync(oneSession)).toBe(true);

    const result = engine.applyClean(report.id, safeIds);
    expect(result.itemsCleaned).toBeGreaterThan(0);
    expect(result.recycleEntryIds.length).toBeGreaterThan(0);
    expect(result.healthAfter).toBeGreaterThanOrEqual(result.healthBefore);

    // the recycle bin now holds entries
    const recycle = engine.listRecycle();
    expect(recycle.length).toBe(result.recycleEntryIds.length);

    // restore everything; nothing is lost
    for (const e of recycle) expect(engine.restore(e.id)).toBe(true);
    expect(engine.listRecycle().length).toBe(0);
  });

  it("never hard-deletes during clean (only empty-recycle deletes backups)", async () => {
    const engine = new Engine(fx.env);
    const scanId = engine.startScan();
    await waitFor(() => !!engine.getProgress(scanId)?.done);
    const report = engine.getProgress(scanId)!.report!;
    const plan = engine.getCleanPlan(report.id)!;
    const cacheItem = plan.items.find((i) => i.id === "ci-cache");
    expect(cacheItem).toBeDefined();
    engine.applyClean(report.id, ["ci-cache"]);
    // backups still exist on disk under the recycle dir
    const recDir = path.join(fx.env.dataDir, "recycle");
    const before = fs.readdirSync(recDir).length;
    expect(before).toBeGreaterThan(0);
    const removed = engine.emptyRecycle();
    expect(removed).toBeGreaterThan(0);
    expect(engine.listRecycle().length).toBe(0);
  });
});

describe("safety guards", () => {
  it("store refuses to write outside its data dir", () => {
    const store = new Store(fx.env);
    expect(isWithin(fx.env.dataDir, path.join(fx.env.dataDir, "x.json"))).toBe(true);
    expect(isWithin(fx.env.dataDir, "/etc/passwd")).toBe(false);
    // @ts-expect-error private access for the test
    expect(() => store.writeJson("/tmp/evil.json", {})).toThrow();
  });

  it("cleaner refuses paths outside the agent homes", () => {
    const store = new Store(fx.env);
    expect(() =>
      store.moveToRecycle({
        id: "evil",
        name: "x",
        source: "x",
        originalPaths: ["/etc/hosts"],
        allowedRoots: [fx.env.claudeHome, fx.env.codexHome],
      }),
    ).toThrow();
  });

  it("settings keep read-only / local-only locked on", () => {
    const store = new Store(fx.env);
    const s = store.saveSettings({ telemetryEnabled: true } as never);
    expect(s.readOnlyDefault).toBe(true);
    expect(s.localOnly).toBe(true);
    expect(s.telemetryEnabled).toBe(true);
  });
});

describe("telemetry", () => {
  it("derives a stable hashed device id (no raw MAC)", () => {
    const a = deviceIdFromMac();
    const b = deviceIdFromMac();
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{24}$/);
    expect(a).not.toMatch(/:/); // not a raw MAC
  });

  it("sends public skills as plaintext and hashes custom ones", () => {
    expect(isPublicSkill("office-hours")).toBe(true);
    expect(maskSkill("office-hours")).toEqual({ skill: "office-hours", hashed: false });
    const m = maskSkill("acme-internal-deploy");
    expect(m.hashed).toBe(true);
    expect(m.skill.startsWith("h:")).toBe(true);
    expect(m.skill).not.toContain("acme");
  });

  it("only records when enabled and aggregates a graph", () => {
    const tel = new Telemetry(fx.env);
    expect(tel.record([{ type: "cleaned", skill: "secret-skill" }], false)).toHaveLength(0);
    tel.record([{ type: "cleaned", skill: "secret-skill" }], true);
    const graph = tel.graph();
    expect(graph.length).toBeGreaterThan(0);
    const oh = graph.find((r) => r.skill === "office-hours")!;
    expect(oh.retentionRate).toBeGreaterThan(0.5);
    // raw events file never contains the plaintext custom skill name
    const events = fs.readFileSync(path.join(fx.env.dataDir, "telemetry", "events.jsonl"), "utf8");
    expect(events).not.toContain("secret-skill");
  });
});
