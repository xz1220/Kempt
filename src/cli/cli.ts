// Kempt CLI — the same engine as the desktop app, callable from a terminal,
// scripts, CI, and AI agents (via --json). No new dependencies: arg parsing,
// colors and tables are hand-rolled to keep the install surface tiny.
import { Engine } from "../core/engine.js";
import type { EnvOverrides } from "../core/env.js";
import type {
  CleanItem,
  CleanPlan,
  DebtDimension,
  RecycleEntry,
  ScanReport,
  Settings,
  Severity,
} from "../core/types.js";

export interface CliIO {
  out: (line: string) => void;
  err: (line: string) => void;
}

type Lang = "zh" | "en";

interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

const COMMANDS = [
  "scan",
  "report",
  "plan",
  "clean",
  "history",
  "restore",
  "empty-recycle",
  "settings",
  "help",
] as const;

const DIM_EN: Record<DebtDimension, string> = {
  memory: "Memory pollution",
  tools: "Tool overlap",
  conflict: "Instruction conflict",
  runtime: "Runtime residue",
  reclaimable: "Reclaimable junk",
};

const SEV_LABEL: Record<Severity, { zh: string; en: string }> = {
  crit: { zh: "严重", en: "CRIT" },
  warn: { zh: "注意", en: "WARN" },
  good: { zh: "良好", en: "OK" },
};

const T = {
  zh: {
    healthScore: "健康度",
    noReport: "还没有报告 —— 先跑一次 kempt scan。",
    noPlan: "找不到清理计划 —— 先跑一次 kempt scan。",
    planHeader: "清理计划(全部可逆,先进回收站)",
    safeGroup: "可安全清理",
    manualGroup: "需确认",
    dryRun: "试运行(没有改动任何文件)。确认无误后加 --yes 执行。",
    nothingSelected: "没有可清理的项。",
    cleaned: "清理完成",
    reclaimed: "已回收",
    healthChange: "健康度",
    undoHint: "撤回:kempt restore --last",
    historyEmpty: "回收站是空的 —— 还没有清理历史。",
    historyHeader: "清理历史(最近一批可整体撤回)",
    undoable: "可撤回",
    viewOnly: "仅记录",
    restored: "已还原",
    restoreFailed: "还原失败(条目不存在或备份缺失)",
    emptied: "回收站已清空(永久删除)",
    needYes: "这是不可逆操作,确认请加 --yes。",
    expires: "过期",
    scanning: "扫描中(只读)…",
    findings: "项发现",
    reclaimable: "可回收",
    topFindings: "重点发现",
    improve: (b: number, a: number, mb: string, tok: number) =>
      `一键优化后预计:健康度 ${b} → ${a} · 释放 ${mb} · 每会话省 ~${tok} tokens`,
    nextHint: "下一步:kempt plan 查看清理计划,kempt clean --yes 一键清理。",
    settingsHeader: "设置",
    unknownCommand: (c: string) => `未知命令:${c}(kempt help 查看用法)`,
    failUnder: (s: number, t: number) => `健康度 ${s} 低于阈值 ${t}。`,
  },
  en: {
    healthScore: "Health",
    noReport: "No report yet — run `kempt scan` first.",
    noPlan: "No clean plan found — run `kempt scan` first.",
    planHeader: "Clean plan (all reversible; items go to the recycle bin)",
    safeGroup: "Safe to clean",
    manualGroup: "Needs confirmation",
    dryRun: "Dry run (nothing touched). Add --yes to apply.",
    nothingSelected: "Nothing selected to clean.",
    cleaned: "Cleaned",
    reclaimed: "Reclaimed",
    healthChange: "Health",
    undoHint: "Undo: kempt restore --last",
    historyEmpty: "Recycle bin is empty — no clean history yet.",
    historyHeader: "Clean history (most recent batch is undoable)",
    undoable: "undoable",
    viewOnly: "record only",
    restored: "Restored",
    restoreFailed: "Restore failed (entry missing or backup gone)",
    emptied: "Recycle bin emptied (permanently deleted)",
    needYes: "This is irreversible. Add --yes to confirm.",
    expires: "expires",
    scanning: "Scanning (read-only)…",
    findings: "findings",
    reclaimable: "reclaimable",
    topFindings: "Top findings",
    improve: (b: number, a: number, mb: string, tok: number) =>
      `One-click optimize: health ${b} → ${a} · frees ${mb} · saves ~${tok} tokens/session`,
    nextHint: "Next: `kempt plan` to inspect, `kempt clean --yes` to clean.",
    settingsHeader: "Settings",
    unknownCommand: (c: string) => `Unknown command: ${c} (see \`kempt help\`)`,
    failUnder: (s: number, t: number) => `Health score ${s} is below threshold ${t}.`,
  },
};

const HELP = `kempt — keep your coding agents kempt · 给你的 Agent 做体检

USAGE
  kempt <command> [options]

COMMANDS
  scan            Read-only scan → agent-debt report  · 只读扫描出报告
  report          Show the latest saved report        · 查看最近一次报告
  plan            Show the clean plan                 · 查看清理计划
  clean           Apply the clean plan (reversible)   · 执行清理(可逆,进回收站)
  history         List recycle-bin batches            · 清理历史与回收站
  restore         restore --last | restore <id>       · 撤回最近一批 / 还原单项
  empty-recycle   Permanently empty the recycle bin   · 清空回收站(不可逆,需 --yes)
  settings        settings [set <key> <value>]        · 查看/修改设置
  help            Show this help

GLOBAL OPTIONS
  --json                 Machine-readable output (for scripts & AI agents)
  --lang zh|en           UI language (default: auto from $LANG)
  --no-color             Disable colors
  --claude-home <dir>    Override Claude Code home (default ~/.claude)
  --codex-home <dir>     Override Codex home (default ~/.codex)
  --data-dir <dir>       Override Kempt data dir (default ~/.kempt)
  -v, --version          Print version

SCAN
  --fail-under <score>   Exit 3 if health score < score (for CI / cron)

CLEAN
  --yes                  Actually apply (default is a dry run)
  --all                  Include manual-review items (memory merge…)
  --items <id,id>        Only these plan item ids

SETTINGS KEYS
  telemetry on|off       Anonymous opt-in telemetry (default off)
  retention 7|30|90      Recycle-bin retention days
  runtime.claude-code on|off / runtime.codex on|off

EXIT CODES
  0 ok · 1 error · 2 usage · 3 --fail-under threshold breached`;

function parse(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  const valueFlags = new Set([
    "lang",
    "items",
    "fail-under",
    "claude-home",
    "codex-home",
    "data-dir",
  ]);
  let command = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") flags.help = true;
    else if (a === "-v" || a === "--version") flags.version = true;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      if (valueFlags.has(key)) {
        flags[key] = argv[++i] ?? "";
      } else {
        flags[key] = true;
      }
    } else if (!command) command = a;
    else positional.push(a);
  }
  return { command, positional, flags };
}

function pickLang(flags: ParsedArgs["flags"]): Lang {
  const v = flags.lang;
  if (v === "zh" || v === "en") return v;
  const sys = process.env.KEMPT_LANG ?? process.env.LANG ?? "";
  return sys.toLowerCase().startsWith("zh") ? "zh" : "en";
}

/** Terminal display width (CJK chars occupy two columns). */
function dw(s: string): number {
  let w = 0;
  for (const ch of s)
    w += /[ᄀ-ᇿ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch)
      ? 2
      : 1;
  return w;
}

/** padEnd that aligns CJK text correctly in terminal columns. */
function padE(s: string, width: number): string {
  return s + " ".repeat(Math.max(0, width - dw(s)));
}

function fmtBytes(n: number | undefined): string {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

/** Minute-bucketed clean batches, newest first (same grouping as the GUI history). */
export function groupBatches(entries: RecycleEntry[]): RecycleEntry[][] {
  const sorted = [...entries].sort(
    (a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime(),
  );
  const key = (e: RecycleEntry) => new Date(e.deletedAt).toISOString().slice(0, 16);
  const groups: RecycleEntry[][] = [];
  for (const e of sorted) {
    const last = groups[groups.length - 1];
    if (last && key(last[0]) === key(e)) last.push(e);
    else groups.push([e]);
  }
  return groups;
}

export async function runCli(
  argv: string[],
  io?: Partial<CliIO>,
  envOverrides?: EnvOverrides,
): Promise<number> {
  const out = io?.out ?? ((l: string) => process.stdout.write(l + "\n"));
  const err = io?.err ?? ((l: string) => process.stderr.write(l + "\n"));
  const args = parse(argv);
  const lang = pickLang(args.flags);
  const t = T[lang];
  const json = args.flags.json === true;
  const useColor =
    !args.flags["no-color"] && !process.env.NO_COLOR && !io && process.stdout.isTTY === true;
  const c = (code: string, s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
  const bold = (s: string) => c("1", s);
  const dim = (s: string) => c("2", s);
  const sevColor = (sev: Severity, s: string) =>
    sev === "crit" ? c("31", s) : sev === "warn" ? c("33", s) : c("32", s);

  if (args.flags.version) {
    out("kempt 0.1.0");
    return 0;
  }
  if (args.flags.help || args.command === "help" || !args.command) {
    out(HELP);
    return args.command || args.flags.help ? 0 : 2;
  }
  if (!(COMMANDS as readonly string[]).includes(args.command)) {
    err(t.unknownCommand(args.command));
    return 2;
  }

  const overrides: EnvOverrides = {
    ...envOverrides,
    ...(typeof args.flags["claude-home"] === "string" && { claudeHome: args.flags["claude-home"] as string }),
    ...(typeof args.flags["codex-home"] === "string" && { codexHome: args.flags["codex-home"] as string }),
    ...(typeof args.flags["data-dir"] === "string" && { dataDir: args.flags["data-dir"] as string }),
    scanStepDelayMs: 0,
  };

  let engine: Engine;
  try {
    engine = new Engine(overrides);
  } catch (e) {
    err("init failed: " + (e as Error).message);
    return 1;
  }

  const dimName = (d: { dimension: DebtDimension; name: string }) =>
    lang === "zh" ? d.name : DIM_EN[d.dimension];

  const renderReport = (report: ScanReport) => {
    if (json) {
      out(JSON.stringify(report, null, 2));
      return;
    }
    const score = report.healthScore;
    const scoreCol = score >= 80 ? "32" : score >= 60 ? "33" : "31";
    out("");
    out(`  ${bold("Kempt")} · agent debt report ${dim(report.finishedAt)}`);
    out(`  ${t.healthScore} ${c(scoreCol, bold(String(score)))}${dim("/100")}  ${report.verdict}`);
    out("");
    const wName = Math.max(...report.dimensions.map((d) => dw(dimName(d))));
    for (const d of report.dimensions) {
      const sev = SEV_LABEL[d.severity][lang];
      const metric = `${d.metricValue}${d.metricUnit ?? ""}`;
      const line = `  ${sevColor(d.severity, "●")} ${padE(dimName(d), wName + 2)} ${sevColor(d.severity, padE(sev, 4))} ${metric.padStart(6)}  ${dim(lang === "zh" ? d.summary : `${d.findingCount} ${t.findings}`)}`;
      out(line);
    }
    // The Improve promise: what the one-click clean is expected to deliver.
    const proj = report.summary.projected;
    if (proj && (proj.healthAfter > report.healthScore || proj.bytesSaved > 0 || proj.contextTokensSaved > 0)) {
      out("");
      out(`  ${c("32", t.improve(report.healthScore, proj.healthAfter, fmtBytes(proj.bytesSaved), proj.contextTokensSaved))}`);
    }
    // Top findings — the receipts. Sorted by size then severity so the user sees
    // exactly WHAT the debt is and WHERE, not just five rollup numbers.
    const top = [...report.findings]
      .sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))
      .slice(0, 6);
    if (top.length) {
      out("");
      out(`  ${bold(t.topFindings)}`);
      for (const f of top) {
        const size = f.sizeBytes ? c("36", fmtBytes(f.sizeBytes).padStart(8)) : "".padStart(8);
        out(`  ${size}  ${f.title}${f.path ? dim("  " + f.path) : ""}`);
        const why = f.evidence.length ? f.evidence[0] : f.reason;
        if (why) out(`            ${dim(why.slice(0, 96))}`);
      }
    }
    out("");
    out(
      `  ${dim(`${report.summary.totalFindings} ${t.findings} · ${t.reclaimable} ${fmtBytes(report.summary.reclaimableBytes)}`)}`,
    );
    out(`  ${dim(t.nextHint)}`);
    out("");
  };

  const renderPlan = (plan: CleanPlan) => {
    if (json) {
      out(JSON.stringify(plan, null, 2));
      return;
    }
    out("");
    out(`  ${bold(t.planHeader)}`);
    const groups: ["safe", "manual"] = ["safe", "manual"];
    for (const g of groups) {
      const items = plan.items.filter((i) => i.group === g);
      if (!items.length) continue;
      out(`  ${dim(`[${g === "safe" ? t.safeGroup : t.manualGroup}]`)}`);
      for (const i of items) {
        const size = i.sizeBytes ? ` · ${fmtBytes(i.sizeBytes)}` : "";
        out(`    ${c("36", i.id.padEnd(16))} ${i.what}${size}  ${dim(i.detail)}`);
      }
    }
    out("");
    out(`  ${dim(`total ${t.reclaimable}: ${fmtBytes(plan.totalReclaimableBytes)}`)}`);
    out("");
  };

  try {
    switch (args.command) {
      case "scan": {
        if (!json) out(dim(t.scanning));
        const { report } = engine.scanSync();
        renderReport(report);
        const threshold = Number(args.flags["fail-under"] ?? NaN);
        if (!Number.isNaN(threshold) && report.healthScore < threshold) {
          err(t.failUnder(report.healthScore, threshold));
          return 3;
        }
        return 0;
      }
      case "report": {
        const report = engine.getLatestReport();
        if (!report) {
          err(t.noReport);
          return 1;
        }
        renderReport(report);
        return 0;
      }
      case "plan": {
        const report = engine.getLatestReport();
        if (!report) {
          err(t.noReport);
          return 1;
        }
        const plan = engine.getCleanPlan(report.id);
        if (!plan) {
          err(t.noPlan);
          return 1;
        }
        renderPlan(plan);
        return 0;
      }
      case "clean": {
        const report = engine.getLatestReport();
        if (!report) {
          err(t.noReport);
          return 1;
        }
        const plan = engine.getCleanPlan(report.id);
        if (!plan) {
          err(t.noPlan);
          return 1;
        }
        let items: CleanItem[];
        if (typeof args.flags.items === "string" && args.flags.items) {
          const want = new Set((args.flags.items as string).split(",").map((s) => s.trim()));
          items = plan.items.filter((i) => want.has(i.id));
        } else if (args.flags.all) {
          items = plan.items;
        } else {
          items = plan.items.filter((i) => i.group === "safe");
        }
        if (!items.length) {
          err(t.nothingSelected);
          return 1;
        }
        if (!args.flags.yes) {
          renderPlan({ ...plan, items, totalReclaimableBytes: items.reduce((a, i) => a + (i.sizeBytes ?? 0), 0) });
          out(`  ${c("33", t.dryRun)}`);
          out("");
          return 0;
        }
        const result = engine.applyClean(report.id, items.map((i) => i.id));
        if (json) {
          out(JSON.stringify(result, null, 2));
          return 0;
        }
        out("");
        out(`  ${c("32", bold("✓"))} ${bold(t.cleaned)} ${result.itemsCleaned} items · ${t.reclaimed} ${fmtBytes(result.reclaimedBytes)}`);
        out(`  ${t.healthChange} ${result.healthBefore} → ${bold(String(result.healthAfter))}`);
        out(`  ${dim(t.undoHint)}`);
        out("");
        return 0;
      }
      case "history": {
        const entries = engine.listRecycle();
        if (json) {
          out(JSON.stringify(groupBatches(entries), null, 2));
          return 0;
        }
        if (!entries.length) {
          out(t.historyEmpty);
          return 0;
        }
        out("");
        out(`  ${bold(t.historyHeader)}`);
        const batches = groupBatches(entries);
        batches.forEach((batch, idx) => {
          const bytes = batch.reduce((a, e) => a + (e.sizeBytes ?? 0), 0);
          const when = new Date(batch[0].deletedAt).toISOString().replace("T", " ").slice(0, 16);
          const tag = idx === 0 ? c("32", `[${t.undoable}]`) : dim(`[${t.viewOnly}]`);
          out(`  ${when} ${tag} ${batch.length} items · ${fmtBytes(bytes)} ${dim(`(${t.expires} ${batch[0].expiresAt.slice(0, 10)})`)}`);
          for (const e of batch) out(`    ${dim(e.id)} ${e.name} ${dim(`· ${e.source}`)}`);
        });
        out("");
        return 0;
      }
      case "restore": {
        let ids: string[] = [];
        if (args.flags.last) {
          const batches = groupBatches(engine.listRecycle());
          ids = batches.length ? batches[0].map((e) => e.id) : [];
        } else {
          ids = args.positional;
        }
        if (!ids.length) {
          err(lang === "zh" ? "用法:kempt restore --last 或 kempt restore <id>" : "Usage: kempt restore --last | kempt restore <id>");
          return 2;
        }
        let ok = 0;
        for (const id of ids) if (engine.restore(id)) ok++;
        if (json) {
          out(JSON.stringify({ restored: ok, requested: ids.length }));
          return ok > 0 ? 0 : 1;
        }
        if (ok === 0) {
          err(t.restoreFailed);
          return 1;
        }
        out(`${c("32", "✓")} ${t.restored} ${ok}/${ids.length}`);
        return 0;
      }
      case "empty-recycle": {
        if (!args.flags.yes) {
          err(t.needYes);
          return 2;
        }
        const n = engine.emptyRecycle();
        if (json) out(JSON.stringify({ deleted: n }));
        else out(`${t.emptied} · ${n}`);
        return 0;
      }
      case "settings": {
        const [verb, key, value] = args.positional;
        if (verb === "set") {
          const patch = settingsPatch(engine.getSettings(), key, value);
          if (!patch) {
            err(lang === "zh" ? `不认识的设置:${key} ${value ?? ""}(kempt help 查看可用键)` : `Unknown setting: ${key} ${value ?? ""} (see \`kempt help\`)`);
            return 2;
          }
          engine.saveSettings(patch);
        }
        const s = engine.getSettings();
        if (json) {
          out(JSON.stringify(s, null, 2));
          return 0;
        }
        out("");
        out(`  ${bold(t.settingsHeader)}`);
        out(`    telemetry          ${s.telemetryEnabled ? "on" : "off"}`);
        out(`    retention          ${s.recycleRetentionDays}d`);
        for (const r of s.runtimes) out(`    runtime.${r.agent.padEnd(11)} ${r.enabled ? "on" : "off"}`);
        out(`    ${dim("read-only default & local-only: locked on")}`);
        out("");
        return 0;
      }
    }
    return 0;
  } catch (e) {
    err("error: " + (e as Error).message);
    return 1;
  }
}

function settingsPatch(current: Settings, key?: string, value?: string): Partial<Settings> | null {
  const on = value === "on" || value === "true";
  const off = value === "off" || value === "false";
  if (key === "telemetry" && (on || off)) return { telemetryEnabled: on };
  if (key === "retention" && (value === "7" || value === "30" || value === "90"))
    return { recycleRetentionDays: Number(value) as Settings["recycleRetentionDays"] };
  if (key?.startsWith("runtime.") && (on || off)) {
    const agent = key.slice("runtime.".length);
    if (!current.runtimes.some((r) => r.agent === agent)) return null;
    return {
      runtimes: current.runtimes.map((r) => (r.agent === agent ? { ...r, enabled: on } : r)),
    };
  }
  return null;
}
