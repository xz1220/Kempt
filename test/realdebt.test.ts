// Tests for the "real debt" detection pass: category-based residue (archived
// sessions, orphan projects, media, db bloat), precise dead-reference linking,
// and skill bloat — written against the failure modes found on a real machine
// (3.4GB of agent homes scanning as "0 B reclaimable" + dead-link false positives).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Engine } from "../src/core/engine.js";
import { scan, resolveEncodedCwd, extractReferences } from "../src/core/scanner.js";
import { buildFixture, type Fixture } from "./fixtures.js";

let fx: Fixture;
beforeEach(() => {
  fx = buildFixture();
});
afterEach(() => fx.cleanup());

describe("resolveEncodedCwd (lossy '-' encoding disambiguation)", () => {
  it("resolves a hyphenated directory name instead of calling it gone", () => {
    // a real dir whose name contains '-': naive '-'→'/' decode would miss it
    const hyphenated = path.join(fx.base, "open-dynamic-workflows");
    fs.mkdirSync(hyphenated, { recursive: true });
    const encoded = hyphenated.replace(/\//g, "-");
    const r = resolveEncodedCwd(encoded);
    expect(r.resolved).toBe(hyphenated);
    expect(r.confidentlyMissing).toBe(false);
  });

  it("resolves dot-encoded segments (e.g. .claude worktrees encode '/.': '--')", () => {
    const dotted = path.join(fx.base, "repo", ".claude", "worktrees", "fix-drag");
    fs.mkdirSync(dotted, { recursive: true });
    const encoded = dotted.replace(/[/.]/g, "-");
    expect(resolveEncodedCwd(encoded).resolved).toBe(dotted);
  });

  it("is confident a truly deleted cwd is missing", () => {
    const gone = path.join(fx.base, "definitely", "gone", "project");
    const encoded = gone.replace(/\//g, "-");
    const r = resolveEncodedCwd(encoded);
    expect(r.resolved).toBeNull();
    expect(r.confidentlyMissing).toBe(true);
  });
});

describe("extractReferences (explicit links only — prose mentions are not links)", () => {
  it("keeps wiki-links and markdown targets, drops bare filename mentions", () => {
    const refs = extractReferences(
      "Update package.json and style.css soon. See [doc](docs/a.md) and [[note-b]].\nVisit https://x.io/file.md too.",
    );
    expect(refs).toContain("docs/a.md");
    expect(refs).toContain("note-b");
    expect(refs).not.toContain("package.json");
    expect(refs).not.toContain("style.css");
    expect(refs.some((r) => r.includes("x.io"))).toBe(false);
  });

  it("strips anchors and rejects traversal/absolute targets", () => {
    const refs = extractReferences("[a](guide.md#install) [b](../../etc/passwd) [c](/abs/path.md) [d](~/x.md)");
    expect(refs).toEqual(["guide.md"]);
  });
});

describe("dead references on the fixture (zero false positives)", () => {
  it("flags only the genuinely missing targets", () => {
    const raw = scan(fx.env);
    const a = raw.memories.find((m) => m.name === "a.md")!;
    expect(a.deadReferences).toEqual(["missing.md"]);
    // dangling [[wiki-links]] are "write me later" markers by convention — never dead
    expect(a.deadReferences).not.toContain("gone-note");
    // present.md resolves via project root, neighbor-note via the memory dir itself
    expect(a.references).toContain("present.md");
    expect(a.references).toContain("neighbor-note");
  });
});

describe("residue categories surface the real bytes", () => {
  it("reports archived sessions, orphan projects, media and db bloat", () => {
    const { report } = new Engine(fx.env).scanSync();
    const ids = report.findings.map((f) => f.id);
    expect(ids).toContain("reclaim-archived");
    expect(ids).toContain("reclaim-orphans");
    expect(ids).toContain("reclaim-media");
    expect(ids).toContain("reclaim-db");

    // the dimension metric counts total residue debt, not 0 B
    const dim = report.dimensions.find((d) => d.dimension === "reclaimable")!;
    expect(dim.severity).toBe("warn");
    expect(report.summary.reclaimableBytes).toBeGreaterThan(0);
  });

  it("db bloat is report-only: do_not_touch and NEVER in the clean plan", () => {
    const engine = new Engine(fx.env);
    const { report, plan } = engine.scanSync();
    const db = report.findings.find((f) => f.id === "reclaim-db")!;
    expect(db.recommendation).toBe("do_not_touch");
    expect(db.sizeBytes!).toBeGreaterThan(256 * 1024 * 1024);
    // no plan item may reference the db finding or move sqlite files
    expect(plan.items.some((i) => i.findingIds.includes("reclaim-db"))).toBe(false);
  });

  it("cleaning the safe group actually removes the orphan project and archived session", () => {
    const engine = new Engine(fx.env);
    const { plan } = engine.scanSync();
    const safeIds = plan.items.filter((i) => i.group === "safe").map((i) => i.id);
    expect(safeIds).toEqual(expect.arrayContaining(["ci-archived", "ci-orphans", "ci-media"]));

    const orphanDir = fs
      .readdirSync(path.join(fx.env.claudeHome, "projects"))
      .find((d) => d.includes("goneproj"))!;
    expect(orphanDir).toBeTruthy();

    const report = engine.getLatestReport()!;
    const result = engine.applyClean(report.id, safeIds);
    expect(result.itemsCleaned).toBeGreaterThan(0);
    // orphan project dir is gone from projects/, archived session moved out
    expect(fs.readdirSync(path.join(fx.env.claudeHome, "projects")).find((d) => d.includes("goneproj"))).toBeUndefined();
    expect(fs.existsSync(path.join(fx.env.codexHome, "archived_sessions", "rollout-old.jsonl"))).toBe(false);
    // sqlite untouched
    expect(fs.existsSync(path.join(fx.env.codexHome, "logs_2.sqlite"))).toBe(true);
    // reclaimed bytes reflect true recursive sizes, not dirent sizes
    expect(result.reclaimedBytes).toBeGreaterThan(4096);
  });

  it("restore --last brings the orphan project back (full reversibility)", () => {
    const engine = new Engine(fx.env);
    const { plan } = engine.scanSync();
    const report = engine.getLatestReport()!;
    engine.applyClean(report.id, plan.items.filter((i) => i.group === "safe").map((i) => i.id));
    for (const e of engine.store.listRecycle()) engine.restore(e.id);
    expect(
      fs.readdirSync(path.join(fx.env.claudeHome, "projects")).find((d) => d.includes("goneproj")),
    ).toBeTruthy();
    expect(fs.existsSync(path.join(fx.env.codexHome, "archived_sessions", "rollout-old.jsonl"))).toBe(true);
  });
});

describe("skill bloat (node_modules inside a skill)", () => {
  it("reports the junk with true sizes and offers a manual, reversible plan item", () => {
    const { report, plan } = new Engine(fx.env).scanSync();
    const bloat = report.findings.find((f) => f.category === "bloated-skill");
    expect(bloat).toBeTruthy();
    expect(bloat!.title).toContain("fat-skill");
    expect(bloat!.sizeBytes!).toBeGreaterThanOrEqual(64 * 1024);
    expect(bloat!.recommendation).toBe("manual_review");

    const junkItem = plan.items.find((i) => i.id === "ci-skill-junk")!;
    expect(junkItem.group).toBe("manual");
    expect(junkItem.defaultSelected).toBe(false);
    expect(junkItem.reversible).toBe(true);
  });

  it("cleaning skill junk keeps the skill itself intact", () => {
    const engine = new Engine(fx.env);
    engine.scanSync();
    const report = engine.getLatestReport()!;
    engine.applyClean(report.id, ["ci-skill-junk"]);
    const skillDir = path.join(fx.env.claudeHome, "skills", "fat-skill");
    expect(fs.existsSync(path.join(skillDir, "SKILL.md"))).toBe(true);
    expect(fs.existsSync(path.join(skillDir, "node_modules"))).toBe(false);
  });
});

describe("Improve projection (the one-click promise)", () => {
  it("projects health ≥ current, with real bytes and token savings", () => {
    const { report } = new Engine(fx.env).scanSync();
    const p = report.summary.projected!;
    expect(p).toBeTruthy();
    expect(p.healthAfter).toBeGreaterThanOrEqual(report.healthScore);
    expect(p.bytesSaved).toBe(report.summary.reclaimableBytes);
    expect(p.contextTokensSaved).toBeGreaterThan(0); // unused skills + stale memory exist in fixture
    expect(p.findingsResolved).toBeGreaterThan(0);
  });

  it("keeps the promise: actually cleaning the safe group reaches the projected health", () => {
    const engine = new Engine(fx.env);
    const { report, plan } = engine.scanSync();
    const promised = report.summary.projected!.healthAfter;
    engine.applyClean(report.id, plan.items.filter((i) => i.group === "safe").map((i) => i.id));
    const after = engine.scanSync().report;
    // the re-scan must deliver at least the promised health (manual debt may still
    // hold it back from 100, but the promise itself must never overstate)
    expect(after.healthScore).toBeGreaterThanOrEqual(promised);
  });

  it("a clean machine projects no change", () => {
    // empty homes → nothing cleanable → projection equals current health
    const tmp = fx.base + "/empty";
    const envEmpty = { ...fx.env, claudeHome: tmp + "/claude", codexHome: tmp + "/codex", dataDir: tmp + "/kempt" };
    const { report } = new Engine(envEmpty).scanSync();
    const p = report.summary.projected!;
    expect(p.healthAfter).toBe(report.healthScore);
    expect(p.bytesSaved).toBe(0);
    expect(p.contextTokensSaved).toBe(0);
  });
});
