import { describe, it, expect } from "vitest";
import {
  recencyScore,
  heatScore,
  HEAT_IDLE_THRESHOLD,
  evidenceVerdict,
  MEMORY_RULES,
  saturating,
  healthScore,
  DIMENSION_WEIGHTS,
} from "../src/core/scoring.js";

describe("recencyScore (Generative Agents / MemoryBank exponential decay)", () => {
  it("is 1 now and decays monotonically", () => {
    expect(recencyScore(0)).toBe(1);
    expect(recencyScore(30)).toBeCloseTo(Math.exp(-1), 5);
    expect(recencyScore(90)).toBeLessThan(recencyScore(30));
    expect(recencyScore(365)).toBeGreaterThan(0);
  });
});

describe("heatScore (MemoryOS Heat = N_visit + L_interaction + R_recency)", () => {
  it("scores a skill used today well above the idle threshold", () => {
    const hot = heatScore({ refs: 5, engagedSources: 2, ageDays: 1 });
    expect(hot).toBeGreaterThan(1);
  });
  it("scores an untouched 90-day-old skill as idle", () => {
    const cold = heatScore({ refs: 0, engagedSources: 0, ageDays: 90 });
    expect(cold).toBeLessThan(HEAT_IDLE_THRESHOLD);
  });
  it("a single transcript mention rescues a skill from idle (recall reinforces)", () => {
    const rescued = heatScore({ refs: 1, engagedSources: 1, ageDays: 3 });
    expect(rescued).toBeGreaterThan(HEAT_IDLE_THRESHOLD);
  });
  it("freshly installed skill (mtime today, zero refs) is NOT idle — grace period", () => {
    expect(heatScore({ refs: 0, engagedSources: 0, ageDays: 0 })).toBeGreaterThan(HEAT_IDLE_THRESHOLD);
  });
});

describe("evidenceVerdict (SpamAssassin additive weights + fired-rule trail)", () => {
  it("dead ref + stale crosses the clean threshold and shows the trail", () => {
    const r = evidenceVerdict([
      { rule: "DEAD_REF", weight: MEMORY_RULES.DEAD_REF },
      { rule: "STALE_90D", weight: MEMORY_RULES.STALE_90D },
    ]);
    expect(r.score).toBeCloseTo(4.0);
    expect(r.verdict).toBe("clean");
    expect(r.trail).toContain("DEAD_REF +2.5");
    expect(r.trail).toContain("→ 4.0");
  });
  it("recent touch counter-evidence pulls a duplicate back to keep", () => {
    const r = evidenceVerdict([
      { rule: "DUPLICATE", weight: MEMORY_RULES.DUPLICATE },
      { rule: "RECENT_TOUCH", weight: MEMORY_RULES.RECENT_TOUCH },
    ]);
    expect(r.verdict).toBe("keep");
  });
  it("a single weak signal is only a review, never an automatic clean", () => {
    expect(evidenceVerdict([{ rule: "DUPLICATE", weight: MEMORY_RULES.DUPLICATE }]).verdict).toBe("review");
  });
});

describe("saturating + healthScore (CVSS/CodeScene-style aggregation)", () => {
  it("saturating is bounded, monotone, cliff-free", () => {
    expect(saturating(0, 8)).toBe(0);
    expect(saturating(8, 8)).toBeCloseTo(0.5);
    expect(saturating(1000, 8)).toBeLessThan(1);
    expect(saturating(10, 8)).toBeGreaterThan(saturating(5, 8));
  });
  it("weights sum to 1", () => {
    const sum = Object.values(DIMENSION_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1);
  });
  it("clean machine scores 100, debt-free-ish stays calm, never collapses to ~0", () => {
    expect(healthScore({ memory: 0, tools: 0, conflict: 0, runtime: 0, reclaimable: 0 })).toBe(100);
    // the old formula's failure mode: a heavy real-world machine must NOT read as 1/100
    const heavy = healthScore({ memory: 0.75, tools: 0.7, conflict: 0, runtime: 0.5, reclaimable: 0.1 });
    expect(heavy).toBeGreaterThan(40);
    expect(heavy).toBeLessThan(80);
  });
  it("worst case is floored at 0 and everything-on-fire is below 20", () => {
    expect(healthScore({ memory: 1, tools: 1, conflict: 1, runtime: 1, reclaimable: 1 })).toBe(0);
    const fire = healthScore({ memory: 0.9, tools: 0.9, conflict: 0.9, runtime: 0.9, reclaimable: 0.9 });
    expect(fire).toBeLessThanOrEqual(20);
  });
});
