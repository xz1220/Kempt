import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli/cli.js";
import { buildFixture, type Fixture } from "./fixtures.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS_DIR = path.join(ROOT, "skills");
const skillDirs = fs.readdirSync(SKILLS_DIR).filter((d) => !d.startsWith("."));

function readSkill(dir: string) {
  const md = fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
  const front: Record<string, string> = {};
  if (fm) {
    // minimal YAML: "key: value" lines only (what the skill format uses)
    for (const line of fm[1].split("\n")) {
      const m = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
      if (m) front[m[1]] = m[2];
    }
  }
  return { md, body: md.slice(fm?.[0].length ?? 0), front };
}

// The CLI surface the skills are allowed to reference — kept in sync with src/cli/cli.ts.
const CLI_COMMANDS = new Set([
  "scan",
  "report",
  "plan",
  "clean",
  "history",
  "restore",
  "empty-recycle",
  "settings",
  "help",
]);
const CLI_FLAGS = new Set([
  "--json",
  "--lang",
  "--no-color",
  "--yes",
  "--all",
  "--items",
  "--last",
  "--fail-under",
  "--claude-home",
  "--codex-home",
  "--data-dir",
  "--dry-run",
]);

describe("agent skills", () => {
  it("ships the two skills", () => {
    expect(skillDirs.sort()).toEqual(["kempt-checkup", "kempt-clean"]);
  });

  for (const dir of skillDirs) {
    describe(dir, () => {
      const { body, front } = readSkill(dir);

      it("has valid frontmatter (name matches dir, description is rich)", () => {
        expect(front.name).toBe(dir);
        expect(front.description.length).toBeGreaterThan(80);
        expect(front.description.length).toBeLessThanOrEqual(1024);
        // description should say when to use it, not just what it is
        expect(front.description).toMatch(/Use when/);
      });

      it("only references kempt commands and flags that actually exist", () => {
        for (const m of body.matchAll(/kempt ([a-z-]+)((?: --?[a-z-]+)*)/g)) {
          expect(CLI_COMMANDS.has(m[1]), `unknown command in ${dir}: kempt ${m[1]}`).toBe(true);
          for (const f of m[2].trim().split(/\s+/).filter(Boolean)) {
            expect(CLI_FLAGS.has(f), `unknown flag in ${dir}: ${f}`).toBe(true);
          }
        }
      });

    });
  }

  it("kempt-clean encodes the safety contract and ends with the undo path", () => {
    const { body } = readSkill("kempt-clean");
    expect(body).toMatch(/Never run `kempt clean --yes` without the user's explicit confirmation/);
    expect(body).toMatch(/Never run `kempt empty-recycle`/);
    expect(body).toMatch(/dry run/i);
    expect(body).toMatch(/restore --last/);
  });

  it("kempt-checkup is strictly read-only", () => {
    const { body } = readSkill("kempt-checkup");
    expect(body).toMatch(/read-only/i);
    // it must not instruct an actual clean
    expect(body).not.toMatch(/```[^`]*clean --yes/);
  });
});

describe("skill command sequences actually run (fixture dry-run)", () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = buildFixture();
  });
  afterEach(() => fx.cleanup());

  async function run(...argv: string[]) {
    const out: string[] = [];
    const code = await runCli(argv, { out: (l) => out.push(l), err: (l) => out.push(l) }, fx.env);
    return { code, out: out.join("\n") };
  }

  it("kempt-checkup sequence: scan --json → readable report fields", async () => {
    const r = await run("scan", "--json");
    expect(r.code).toBe(0);
    const report = JSON.parse(r.out);
    // exactly the fields the skill tells the agent to read
    for (const k of ["healthScore", "verdict", "dimensions", "summary", "worstDimension", "findings"]) {
      expect(report).toHaveProperty(k);
    }
  });

  it("kempt-clean sequence: scan → dry-run → confirm(yes) → undo", async () => {
    await run("scan", "--json");
    const dry = await run("clean");
    expect(dry.code).toBe(0);
    const apply = await run("clean", "--yes", "--json");
    expect(apply.code).toBe(0);
    const undo = await run("restore", "--last", "--json");
    expect(undo.code).toBe(0);
    expect(JSON.parse(undo.out).restored).toBeGreaterThan(0);
  });
});
