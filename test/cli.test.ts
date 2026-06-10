import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { runCli, groupBatches } from "../src/cli/cli.js";
import { buildFixture, type Fixture } from "./fixtures.js";
import type { ScanReport, CleanPlan, CleanResult, RecycleEntry } from "../src/core/types.js";

let fx: Fixture;
beforeEach(() => {
  fx = buildFixture();
});
afterEach(() => fx.cleanup());

/** Run the CLI against the fixture homes, capturing stdout/stderr lines. */
async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const outLines: string[] = [];
  const errLines: string[] = [];
  const code = await runCli(
    argv,
    { out: (l) => outLines.push(l), err: (l) => errLines.push(l) },
    fx.env,
  );
  return { code, out: outLines.join("\n"), err: errLines.join("\n") };
}

describe("kempt CLI", () => {
  it("prints bilingual help and exits 0", async () => {
    const r = await cli("help");
    expect(r.code).toBe(0);
    expect(r.out).toContain("USAGE");
    expect(r.out).toContain("scan");
    expect(r.out).toContain("体检");
  });

  it("exits 2 on unknown command, 0 on --version", async () => {
    expect((await cli("frobnicate")).code).toBe(2);
    const v = await cli("--version");
    expect(v.code).toBe(0);
    expect(v.out).toContain("kempt 0.1.0");
  });

  it("scan produces a 5-dimension report (human + json)", async () => {
    const human = await cli("scan", "--lang", "zh");
    expect(human.code).toBe(0);
    expect(human.out).toContain("健康度");

    const j = await cli("scan", "--json");
    const report = JSON.parse(j.out.replace(/^[^{]*/, "")) as ScanReport;
    expect(report.dimensions).toHaveLength(5);
    expect(report.healthScore).toBeGreaterThanOrEqual(0);
    expect(report.healthScore).toBeLessThanOrEqual(100);
  });

  it("scan --json never leaks secrets or real fixture paths", async () => {
    const j = await cli("scan", "--json");
    expect(j.out).not.toContain("TOPSECRET");
    expect(j.out).not.toContain(fx.env.codexHome + "/auth.json");
  });

  it("scan --fail-under exits 3 when below threshold", async () => {
    const r = await cli("scan", "--fail-under", "101");
    expect(r.code).toBe(3);
  });

  it("report requires a prior scan", async () => {
    const r = await cli("report");
    expect(r.code).toBe(1);
    const after = await (async () => {
      await cli("scan", "--json");
      return cli("report", "--lang", "en");
    })();
    expect(after.code).toBe(0);
    expect(after.out).toContain("Health");
  });

  it("plan lists grouped reversible items", async () => {
    await cli("scan", "--json");
    const r = await cli("plan", "--json");
    const plan = JSON.parse(r.out) as CleanPlan;
    expect(plan.items.length).toBeGreaterThan(0);
    expect(plan.items.every((i) => i.reversible)).toBe(true);
    // conflicts must NOT appear as pseudo clean items
    expect(plan.items.find((i) => i.id === "ci-conflict")).toBeUndefined();
  });

  it("clean defaults to a dry run (nothing lands in the recycle bin)", async () => {
    await cli("scan", "--json");
    const dry = await cli("clean", "--lang", "zh");
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("试运行");
    const hist = await cli("history", "--json");
    expect(JSON.parse(hist.out)).toHaveLength(0);
  });

  it("clean --yes applies, history shows an undoable batch, restore --last undoes it", async () => {
    await cli("scan", "--json");
    const r = await cli("clean", "--yes", "--json");
    expect(r.code).toBe(0);
    const result = JSON.parse(r.out) as CleanResult;
    expect(result.recycleEntryIds.length).toBeGreaterThan(0);
    expect(result.healthAfter).toBeGreaterThanOrEqual(result.healthBefore);

    const hist = await cli("history", "--json");
    const batches = JSON.parse(hist.out) as RecycleEntry[][];
    expect(batches).toHaveLength(1);
    expect(batches[0].length).toBe(result.recycleEntryIds.length);

    const undo = await cli("restore", "--last", "--json");
    expect(undo.code).toBe(0);
    expect(JSON.parse(undo.out).restored).toBe(result.recycleEntryIds.length);
    const after = await cli("history", "--json");
    expect(JSON.parse(after.out)).toHaveLength(0);
  });

  it("clean --items cherry-picks plan items", async () => {
    await cli("scan", "--json");
    const planRes = await cli("plan", "--json");
    const plan = JSON.parse(planRes.out) as CleanPlan;
    const first = plan.items.find((i) => i.group === "safe")!;
    const r = await cli("clean", "--items", first.id, "--yes", "--json");
    const result = JSON.parse(r.out) as CleanResult;
    expect(result.itemsCleaned).toBe(1);
  });

  it("empty-recycle demands --yes, then permanently clears", async () => {
    await cli("scan", "--json");
    await cli("clean", "--yes", "--json");
    expect((await cli("empty-recycle")).code).toBe(2);
    const r = await cli("empty-recycle", "--yes", "--json");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).deleted).toBeGreaterThan(0);
    const hist = await cli("history", "--json");
    expect(JSON.parse(hist.out)).toHaveLength(0);
  });

  it("settings get/set round-trips and rejects unknown keys", async () => {
    const set = await cli("settings", "set", "telemetry", "on", "--json");
    expect(JSON.parse(set.out).telemetryEnabled).toBe(true);
    const ret = await cli("settings", "set", "retention", "90", "--json");
    expect(JSON.parse(ret.out).recycleRetentionDays).toBe(90);
    const rt = await cli("settings", "set", "runtime.codex", "off", "--json");
    const s = JSON.parse(rt.out);
    expect(s.runtimes.find((r: { agent: string }) => r.agent === "codex").enabled).toBe(false);
    expect((await cli("settings", "set", "nope", "1")).code).toBe(2);
  });

  it("disabled runtime is excluded from the next scan", async () => {
    await cli("settings", "set", "runtime.codex", "off", "--json");
    const j = await cli("scan", "--json");
    const report = JSON.parse(j.out) as ScanReport;
    expect(report.findings.every((f) => f.agent !== "codex")).toBe(true);
  });
});

describe("groupBatches", () => {
  it("buckets entries cleaned in the same minute, newest first", () => {
    const e = (id: string, iso: string): RecycleEntry => ({
      id,
      name: id,
      source: "test",
      deletedAt: iso,
      expiresAt: "2099-01-01T00:00:00.000Z",
      restorable: true,
    });
    const batches = groupBatches([
      e("a", "2026-06-01T10:00:01.000Z"),
      e("b", "2026-06-01T10:00:40.000Z"),
      e("c", "2026-06-02T09:30:00.000Z"),
    ]);
    expect(batches).toHaveLength(2);
    expect(batches[0].map((x) => x.id)).toEqual(["c"]);
    expect(batches[1].map((x) => x.id).sort()).toEqual(["a", "b"]);
  });
});
