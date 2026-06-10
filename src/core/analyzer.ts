import type { KemptEnv } from "./env.js";
import type {
  ScanReport,
  Finding,
  DimensionResult,
  DebtDimension,
  Severity,
  CleanItem,
  CleanPlan,
  Recommendation,
} from "./types.js";
import type { RawScan, RawSkill } from "./scanner.js";
import path from "node:path";
import { ageDays, shortHash, redactPath } from "./util.js";
import type { Telemetry } from "./telemetry.js";
import {
  heatScore,
  HEAT_IDLE_THRESHOLD,
  evidenceVerdict,
  MEMORY_RULES,
  saturating,
  healthScore,
  type FiredRule,
} from "./scoring.js";

/** Defense in depth: a reference shown as evidence must never carry an absolute path. */
function displaySafeRef(ref: string): string {
  if (path.isAbsolute(ref) || ref.startsWith("~")) return path.basename(ref);
  return ref;
}

const STALE_SESSION_DAYS = 30;
const STALE_CACHE_DAYS = 7;
const STALE_MEMORY_DAYS = 90;
// unused-skill detection now uses the heat score (scoring.ts) instead of a flat age gate

/** A concrete reversible action, kept server-side only (carries real paths). */
export interface CleanAction {
  itemId: string;
  kind: "recycle-move" | "recycle-move-oldest" | "noop";
  /** Real absolute paths (never sent to the client). */
  paths: string[];
  label: string;
  source: string;
  /**
   * True recursive byte count for directory moves. lstat(dir).size is just the
   * dirent size, so without this the reclaimed-bytes report would lie.
   */
  sizeBytes?: number;
}

export interface AnalyzeResult {
  report: ScanReport;
  plan: CleanPlan;
  actions: CleanAction[];
}

function humanBytes(n: number): string {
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

function lastUsedLabel(mtimeMs: number, now: number): { label: string; warn: boolean } {
  const a = ageDays(mtimeMs, now);
  if (a < 1) return { label: "今天", warn: false };
  if (a < 2) return { label: "昨天", warn: false };
  if (a > 300) return { label: "从未", warn: true };
  return { label: `${Math.round(a)} 天前`, warn: a > 30 };
}

function homesFor(env: KemptEnv) {
  return [
    { label: "claude", dir: env.claudeHome },
    { label: "codex", dir: env.codexHome },
  ];
}

// ---------- detectors ----------

function detectMemory(raw: RawScan, env: KemptEnv, now: number) {
  const findings: Finding[] = [];
  const homes = homesFor(env);
  const byTitle = new Map<string, typeof raw.memories>();
  for (const m of raw.memories) {
    const key = `${m.projectRoot}::${m.title.toLowerCase()}`;
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key)!.push(m);
  }

  const deadRefMemories: string[] = [];
  const staleMemories: string[] = [];

  // duplicate-group membership feeds the per-entry evidence score below
  const dupGroups: string[][] = [];
  const dupPaths = new Set<string>();
  for (const [, group] of byTitle) {
    if (group.length > 1) {
      dupGroups.push(group.map((g) => g.path));
      group.forEach((g) => dupPaths.add(g.path));
    }
  }

  for (const m of raw.memories) {
    // SpamAssassin-style additive evidence per entry: every verdict carries its
    // fired-rule trail (see docs/research.md §2.1) so the user sees WHY.
    const age = ageDays(m.mtimeMs, now);
    const fired: FiredRule[] = [];
    if (m.deadReferences.length > 0) fired.push({ rule: "DEAD_REF", weight: MEMORY_RULES.DEAD_REF });
    if (dupPaths.has(m.path)) fired.push({ rule: "DUPLICATE", weight: MEMORY_RULES.DUPLICATE });
    if (age > STALE_MEMORY_DAYS) fired.push({ rule: "STALE_90D", weight: MEMORY_RULES.STALE_90D });
    if (age < 14) fired.push({ rule: "RECENT_TOUCH", weight: MEMORY_RULES.RECENT_TOUCH });
    const ev = evidenceVerdict(fired);

    if (m.deadReferences.length > 0) {
      deadRefMemories.push(m.path);
      findings.push({
        id: "mem-deadref-" + shortHash(m.path),
        agent: m.agent,
        dimension: "memory",
        category: "dead-reference",
        title: "记忆指向已删除的文件",
        detail: `这条记忆引用了已不存在的文件,等于给 Agent 一个死链接。`,
        path: redactPath(m.path, homes),
        modifiedAt: new Date(m.mtimeMs).toISOString(),
        recommendation: "manual_review",
        confidence: "high",
        risk: "high",
        reason: `引用的目标文件不存在 · ${ev.trail}`,
        recovery: "可还原(原文件进回收站)",
        evidence: m.deadReferences.slice(0, 3).map(displaySafeRef),
        sourceKind: "auto-memory",
        activeProcessRefs: 0,
        redactionLevel: "partial",
        suggestion: "删除失效引用",
      });
    } else if (age > STALE_MEMORY_DAYS) {
      staleMemories.push(m.path);
      findings.push({
        id: "mem-stale-" + shortHash(m.path),
        agent: m.agent,
        dimension: "memory",
        category: "stale",
        title: "陈旧记忆:90 天未更新",
        detail: "这是旧便利贴,描述的内容可能早已改变,留着只会误导。",
        path: redactPath(m.path, homes),
        modifiedAt: new Date(m.mtimeMs).toISOString(),
        recommendation: "archive_recommended",
        confidence: ev.score >= 4 ? "high" : "medium",
        risk: "low",
        reason: `已 ${Math.round(age)} 天未更新 · ${ev.trail}`,
        recovery: "可还原(归档进回收站)",
        evidence: [redactPath(m.path, homes)],
        sourceKind: "auto-memory",
        activeProcessRefs: 0,
        redactionLevel: "partial",
        suggestion: "归档(可还原)",
      });
    }
  }

  // near-duplicate / potential conflict: same title in same project
  for (const [, group] of byTitle) {
    if (group.length > 1) {
      findings.push({
        id: "mem-dup-" + shortHash(group.map((g) => g.path).join("|")),
        agent: group[0].agent,
        dimension: "memory",
        category: "duplicate",
        title: "可能重复或冲突的记忆",
        detail: "多条记忆标题相同,可能内容重复甚至互相矛盾,让 Agent 行为飘忽。近重复是幻觉的主要诱因(Context Rot)。",
        recommendation: "manual_review",
        confidence: "medium",
        risk: "medium",
        reason: `同一标题出现 ${group.length} 次 · DUPLICATE +${MEMORY_RULES.DUPLICATE.toFixed(1)}`,
        recovery: "合并(较旧的进回收站,可还原)",
        evidence: group.map((g) => redactPath(g.path, homes)),
        sourceKind: "auto-memory",
        activeProcessRefs: 0,
        redactionLevel: "partial",
        suggestion: "保留较新的一条",
      });
    }
  }

  const hasDead = deadRefMemories.length > 0;
  const severity: Severity = hasDead ? "crit" : findings.length > 0 ? "warn" : "good";
  const summary =
    findings.length === 0
      ? "记忆干净,没有失效或矛盾。"
      : `${findings.length} 条记忆${hasDead ? "失效或自相矛盾" : "已陈旧"},每次会话都被读到、悄悄带偏。`;
  const dim: DimensionResult = {
    dimension: "memory",
    name: "记忆污染",
    severity,
    metricValue: String(findings.length),
    summary,
    findingCount: findings.length,
    findingIds: findings.map((f) => f.id),
  };
  return { dim, findings, deadRefMemories, staleMemories, dupGroups };
}

// A skill carrying junk dirs or simply enormous is "bloated" — disk debt even when hot.
const BLOATED_SKILL_MIN_BYTES = 100 * 1024 * 1024;

function detectTools(raw: RawScan, env: KemptEnv, tel: Telemetry, now: number) {
  const scored: { heat: number; f: Finding }[] = [];
  const homes = homesFor(env);
  const unusedSkills: RawSkill[] = [];
  const allTokens = totalSkillTokens(raw.skills);
  for (const s of raw.skills) {
    const { rate } = tel.getRetention(s.name);
    // MemoryOS heat (docs/research.md §2.1): transcript mentions × engagement
    // breadth × recency-of-last-ACTIVITY. "Last used" is the newest transcript
    // mention when we have one — file mtime alone is usually just install time.
    const refs = raw.skillRefs?.[s.name];
    const lastActiveMs = Math.max(s.mtimeMs, refs?.lastSeenMs ?? 0);
    const heat = heatScore({
      refs: refs?.count ?? 0,
      engagedSources: refs?.sessions ?? 0,
      ageDays: ageDays(lastActiveMs, now),
    });
    const lu = lastUsedLabel(lastActiveMs, now);
    const idle = heat < HEAT_IDLE_THRESHOLD;
    const lowRetention = rate < 0.3;
    if (idle || (lowRetention && heat < 0.6)) {
      unusedSkills.push(s);
      scored.push({
        heat,
        f: {
          id: "tool-" + shortHash(s.path),
          agent: s.agent,
          dimension: "tools",
          category: "unused-skill",
          title: s.name,
          detail: `${s.kind} · 约 ${s.frontmatterTokens} tokens 目录开销`,
          path: redactPath(s.path, homes),
          sizeBytes: s.dirSizeBytes,
          modifiedAt: new Date(lastActiveMs).toISOString(),
          recommendation: "archive_recommended",
          confidence: idle && lowRetention ? "high" : "medium",
          risk: "low",
          reason: idle
            ? `热度 ${heat.toFixed(2)}:近 30 天会话 0 引用、${Math.round(ageDays(lastActiveMs, now))} 天无活动${lowRetention ? ",全网保留率也低" : ""}`
            : `全网保留率低且热度不足(${heat.toFixed(2)})`,
          recovery: "可还原(归档进回收站)",
          evidence: [redactPath(s.path, homes)],
          sourceKind: "skill",
          activeProcessRefs: 0,
          redactionLevel: "partial",
          metric: {
            lastUsed: lu.label,
            lastUsedWarn: lu.warn,
            tokenCost: `${s.frontmatterTokens}`,
            retentionRate: rate,
            kind: s.kind,
          },
        },
      });
    }
  }
  // coldest first — the GDSF idea: lowest-value items lead the clean list
  scored.sort((a, b) => a.heat - b.heat);
  const findings = scored.map((x) => x.f);

  // Bloated skills: junk dirs (node_modules/.git/...) or simply enormous. The agent's
  // context never reads these bytes, but the disk pays for them. Hot skills stay —
  // only their junk is offered (manual, reversible, reinstallable).
  const bloated = raw.skills
    .filter((s) => s.junkDirs.length > 0 || s.dirSizeBytes > BLOATED_SKILL_MIN_BYTES)
    .sort((a, b) => b.dirSizeBytes - a.dirSizeBytes);
  const skillJunkBytes = bloated.reduce((a, s) => a + s.junkDirs.reduce((x, j) => x + j.sizeBytes, 0), 0);
  for (const s of bloated) {
    const junkSorted = [...s.junkDirs].sort((a, b) => b.sizeBytes - a.sizeBytes);
    const junkBytes = junkSorted.reduce((a, j) => a + j.sizeBytes, 0);
    const junkList = junkSorted.map((j) => `${j.name} ${humanBytes(j.sizeBytes)}`).join(" + ");
    findings.push({
      id: "tool-bloat-" + shortHash(s.path),
      agent: s.agent,
      dimension: "tools",
      category: "bloated-skill",
      title: `巨型技能:${s.name}`,
      detail: `技能目录共 ${humanBytes(s.dirSizeBytes)}${junkList ? `,其中 ${junkList}` : ""}。Agent 的上下文从不读这些字节,磁盘却一直养着。`,
      path: redactPath(s.path, homes),
      sizeBytes: junkBytes || s.dirSizeBytes,
      modifiedAt: new Date(s.mtimeMs).toISOString(),
      recommendation: "manual_review",
      confidence: "high",
      risk: "medium",
      reason: junkList
        ? `依赖/缓存目录 ${humanBytes(junkBytes)} 与技能逻辑无关;清掉后重装依赖即可恢复`
        : `目录体积超过 ${humanBytes(BLOATED_SKILL_MIN_BYTES)}`,
      recovery: "可还原(进回收站);依赖目录重装即可重建",
      evidence: junkSorted.slice(0, 3).map((j) => `${redactPath(j.path, homes)} · ${humanBytes(j.sizeBytes)}`),
      sourceKind: "skill",
      activeProcessRefs: 0,
      redactionLevel: "partial",
      suggestion: junkList ? "回收依赖/缓存目录(可还原)" : "确认后整体归档",
    });
  }

  const unusedTokens = unusedSkills.reduce((a, s) => a + s.frontmatterTokens, 0);
  const pct = Math.min(60, Math.max(1, Math.round((unusedTokens / Math.max(allTokens, 1)) * 100)));
  const severity: Severity = findings.length === 0 ? "good" : "warn";
  const dim: DimensionResult = {
    dimension: "tools",
    name: "工具重叠",
    severity,
    metricValue: String(findings.length),
    summary:
      findings.length === 0
        ? "技能精简,没有明显闲置。"
        : bloated.length && !unusedSkills.length
          ? `${bloated.length} 个技能体积异常,拖着 ${humanBytes(skillJunkBytes || bloated[0].dirSizeBytes)} 包袱。`
          : `个技能闲置,白占约 ${pct}% 上下文预算。`,
    findingCount: findings.length,
    findingIds: findings.map((f) => f.id),
  };
  return { dim, findings, unusedSkills, pct, bloated, skillJunkBytes };
}

function totalSkillTokens(skills: RawSkill[]): number {
  return skills.reduce((a, s) => a + s.frontmatterTokens, 0);
}

const OPPOSE = [
  { topic: "提交规范:是否自动 commit", a: /(自动|auto).{0,12}commit|改完.{0,6}(提交|commit)/i, b: /(必须|等|确认|不要|严禁|don'?t).{0,12}commit|commit.{0,12}(确认|approval)/i },
  { topic: "缩进风格:Tab vs 空格", a: /\btabs?\b|制表符/i, b: /\bspaces?\b|空格缩进/i },
];

function detectConflict(raw: RawScan) {
  const findings: Finding[] = [];
  for (const rule of OPPOSE) {
    const left = raw.directives.find((d) => rule.a.test(d.text) && !rule.b.test(d.text));
    const right = raw.directives.find((d) => rule.b.test(d.text) && !rule.a.test(d.text) && d.path !== left?.path);
    if (left && right) {
      findings.push({
        id: "conflict-" + shortHash(rule.topic + left.path + right.path),
        agent: "claude-code",
        dimension: "conflict",
        category: "directive-conflict",
        title: rule.topic,
        detail: "两套规则在打架,Agent 听谁全看运气。",
        recommendation: "manual_review",
        confidence: "medium",
        risk: "medium",
        reason: "检测到互斥指令",
        recovery: "由你裁决,不改动文件",
        evidence: [left.source, right.source],
        sourceKind: "directive",
        activeProcessRefs: 0,
        redactionLevel: "none",
        conflict: {
          title: rule.topic,
          left: { source: left.source, scope: left.scope, rule: firstSentence(left.text, rule.a) },
          right: { source: right.source, scope: right.scope, rule: firstSentence(right.text, rule.b) },
        },
      });
    }
  }
  const severity: Severity = findings.length === 0 ? "good" : "warn";
  const dim: DimensionResult = {
    dimension: "conflict",
    name: "指令冲突",
    severity,
    metricValue: String(findings.length),
    summary: findings.length === 0 ? "没有发现互斥指令。" : "处规则打架,Agent 听谁全看运气。",
    findingCount: findings.length,
    findingIds: findings.map((f) => f.id),
  };
  return { dim, findings };
}

function firstSentence(text: string, re: RegExp): string {
  const lines = text.split("\n");
  const hit = lines.find((l) => re.test(l));
  return (hit || lines[0] || "").trim().slice(0, 120);
}

function detectRuntime(raw: RawScan, env: KemptEnv) {
  const homes = homesFor(env);
  const live = raw.junk.filter((j) => j.kind === "dead-pid" && j.pidAlive === true);
  const liveDaemons = live.length;
  const findings: Finding[] = [];
  if (liveDaemons > 0) {
    // Informational with verifiable evidence — the user can cross-check each PID
    // marker themselves. Kempt never touches a living process.
    findings.push({
      id: "runtime-live-" + shortHash(live.map((j) => j.path).join("|")),
      agent: live[0].agent,
      dimension: "runtime",
      category: "live-daemons",
      title: `${liveDaemons} 个 Agent 后台进程在运行`,
      detail: "这些 PID 标记对应的进程仍然存活。多数是正常的 daemon/会话;数量异常偏高时,说明有忘记关的后台任务在吃内存。",
      recommendation: "do_not_touch",
      confidence: "high",
      risk: "low",
      reason: `${liveDaemons} 个 PID 标记的进程经存活探测确认在跑`,
      recovery: "Kempt 不动正在运行的进程;请在对应工具里退出",
      evidence: live.slice(0, 5).map((j) => redactPath(j.path, homes)),
      sourceKind: "runtime",
      activeProcessRefs: liveDaemons,
      redactionLevel: "partial",
    });
  }
  const severity: Severity = liveDaemons > 4 ? "warn" : "good";
  const dim: DimensionResult = {
    dimension: "runtime",
    name: "常驻运行态",
    severity,
    metricValue: String(liveDaemons),
    summary:
      liveDaemons === 0
        ? "无僵尸进程,daemon 与内存都正常。"
        : `个常驻进程在跑,注意后台占用。`,
    findingCount: findings.length,
    findingIds: findings.map((f) => f.id),
  };
  return { dim, findings, liveDaemons };
}

// Per-category quiet periods before residue is offered for cleaning.
const ARCHIVED_MIN_AGE_DAYS = 2; // explicitly archived = cold by definition; tiny guard
const MEDIA_MIN_AGE_DAYS = 7;
const HISTORY_MIN_AGE_DAYS = 30; // claude's file-edit history backs undo — keep a month
const DB_BLOAT_MIN_BYTES = 256 * 1024 * 1024;

function detectReclaimable(raw: RawScan, env: KemptEnv, now: number, skillJunkBytes: number) {
  const homes = homesFor(env);
  const findings: Finding[] = [];
  const byKind = (kinds: string[], minAgeDays: number) =>
    raw.junk.filter((j) => kinds.includes(j.kind) && ageDays(j.mtimeMs, now) > minAgeDays);

  const staleSessions = raw.sessions.filter((s) => ageDays(s.mtimeMs, now) > STALE_SESSION_DAYS);
  const archived = byKind(["archived-session"], ARCHIVED_MIN_AGE_DAYS);
  const media = byKind(["media"], MEDIA_MIN_AGE_DAYS);
  const orphanCaches = byKind(["cache", "log"], STALE_CACHE_DAYS);
  const history = byKind(["history"], HISTORY_MIN_AGE_DAYS);
  const uninstalled = byKind(["uninstalled"], 0);
  const orphanProjects = raw.junk.filter((j) => j.kind === "orphan-project"); // age-gated in scanner
  const deadPids = raw.junk.filter((j) => j.kind === "dead-pid" && j.pidAlive === false);
  const dbFiles = raw.junk.filter((j) => j.kind === "db");

  const sum = (xs: { sizeBytes: number }[]) => xs.reduce((a, s) => a + s.sizeBytes, 0);
  // Aggregate findings span both agents; tag them by whichever agent contributes
  // most members so a disabled runtime never leaks into the report.
  const agentOf = (xs: { agent: "claude-code" | "codex" }[], fallback: "claude-code" | "codex") => {
    if (!xs.length) return fallback;
    const codex = xs.filter((x) => x.agent === "codex").length;
    return codex * 2 >= xs.length ? "codex" : "claude-code";
  };
  const cacheJunkAll = [...orphanCaches, ...history, ...uninstalled];
  const sessionBytes = sum(staleSessions);
  const archivedBytes = sum(archived);
  const mediaBytes = sum(media);
  const cacheBytes = sum(orphanCaches) + sum(history) + sum(uninstalled);
  const orphanBytes = sum(orphanProjects);
  const dbBytes = sum(dbFiles);

  // One-click-safe bytes: everything reversible the cleaner will actually move.
  const safeBytes = sessionBytes + archivedBytes + mediaBytes + cacheBytes + orphanBytes;
  // Total residue debt shown on the dimension (includes report-only DB bloat).
  const dbBloated = dbBytes > DB_BLOAT_MIN_BYTES;
  const totalDebt = safeBytes + (dbBloated ? dbBytes : 0);

  if (staleSessions.length) {
    findings.push(
      junkFinding("reclaim-sessions", agentOf(staleSessions, "claude-code"), "旧 session 可归档", `${staleSessions.length} 个 session 超过 ${STALE_SESSION_DAYS} 天未打开`, sessionBytes, "archive_recommended", "可还原(归档进回收站)"),
    );
  }
  if (archived.length) {
    findings.push(
      junkFinding("reclaim-archived", "codex", "已归档会话还在占地", `${archived.length} 个会话已被 Codex 归档却从未清走——归档即冷数据`, archivedBytes, "safe_to_clean", "可还原(进回收站)"),
    );
  }
  if (orphanProjects.length) {
    const f = junkFinding(
      "reclaim-orphans",
      "claude-code",
      "孤儿项目残留",
      `${orphanProjects.length} 个项目的原始目录已被删除(临时 worktree / 已删仓库),它们的转录与记忆再也无法被使用`,
      orphanBytes,
      "safe_to_clean",
      "可还原(整目录进回收站)",
    );
    f.evidence = [...orphanProjects]
      .sort((a, b) => b.sizeBytes - a.sizeBytes)
      .slice(0, 3)
      .map((j) => `${redactPath(j.path, homes)} · ${humanBytes(j.sizeBytes)}`);
    findings.push(f);
  }
  if (media.length) {
    findings.push(
      junkFinding("reclaim-media", "codex", "生成图片与录屏", `${media.length} 个生成产物超过 ${MEDIA_MIN_AGE_DAYS} 天没动过`, mediaBytes, "safe_to_clean", "可还原(进回收站)"),
    );
  }
  if (orphanCaches.length + history.length + uninstalled.length > 0) {
    findings.push(
      junkFinding("reclaim-cache", agentOf(cacheJunkAll, "codex"), "缓存、日志与卸载残留", `${orphanCaches.length + history.length + uninstalled.length} 个缓存/日志/历史文件无活跃引用`, cacheBytes, "safe_to_clean", "可还原(进回收站)"),
    );
  }
  if (deadPids.length) {
    findings.push(
      junkFinding("reclaim-pid", agentOf(deadPids, "codex"), "残留 PID 文件", `${deadPids.length} 个进程已死的标记文件`, 0, "safe_to_clean", "可还原(进回收站)"),
    );
  }
  if (dbBloated) {
    const f = junkFinding(
      "reclaim-db",
      "codex",
      "Codex 数据库膨胀",
      `本地 sqlite(日志/状态)合计 ${humanBytes(dbBytes)}。Kempt 绝不碰数据库——进程正持有它,移动会损坏。`,
      dbBytes,
      "do_not_touch",
      "在 Codex 完全退出后,可自行用 sqlite3 执行 VACUUM / wal_checkpoint 收缩",
    );
    f.risk = "high";
    f.evidence = dbFiles
      .sort((a, b) => b.sizeBytes - a.sizeBytes)
      .slice(0, 3)
      .map((j) => `${redactPath(j.path, homes)} · ${humanBytes(j.sizeBytes)}`);
    findings.push(f);
  }

  const severity: Severity = totalDebt > 200 * 1024 * 1024 || findings.length > 1 ? "warn" : findings.length ? "warn" : "good";
  const dim: DimensionResult = {
    dimension: "reclaimable",
    name: "可回收残留",
    severity: findings.length ? severity : "good",
    metricValue: totalDebt > 0 ? humanBytes(totalDebt).split(" ")[0] : "0",
    metricUnit: totalDebt > 0 ? humanBytes(totalDebt).split(" ")[1] : "B",
    summary:
      findings.length === 0
        ? "没有明显可回收的残留。"
        : `其中一键可安全回收 ${humanBytes(safeBytes)},留着只占地方。`,
    findingCount: findings.length,
    findingIds: findings.map((f) => f.id),
  };
  return {
    dim,
    findings,
    staleSessions,
    archived,
    media,
    orphanCaches,
    history,
    uninstalled,
    orphanProjects,
    deadPids,
    reclaimableBytes: safeBytes,
    totalDebtBytes: totalDebt + skillJunkBytes,
  };

  function junkFinding(
    id: string,
    agent: "claude-code" | "codex",
    title: string,
    detail: string,
    sizeBytes: number,
    recommendation: Recommendation,
    recovery: string,
  ): Finding {
    return {
      id,
      agent,
      dimension: "reclaimable" as DebtDimension,
      category: "reclaimable",
      title,
      detail,
      sizeBytes,
      recommendation,
      confidence: "high",
      risk: "low",
      reason: detail,
      recovery,
      evidence: [],
      sourceKind: "junk",
      activeProcessRefs: 0,
      redactionLevel: "full",
    };
  }
}

// ---------- main ----------

export function analyze(raw: RawScan, env: KemptEnv, tel: Telemetry, now = Date.now()): AnalyzeResult {
  const mem = detectMemory(raw, env, now);
  const tools = detectTools(raw, env, tel, now);
  const conflict = detectConflict(raw);
  const runtime = detectRuntime(raw, env);
  const reclaim = detectReclaimable(raw, env, now, tools.skillJunkBytes);

  const dimensions = [mem.dim, tools.dim, conflict.dim, runtime.dim, reclaim.dim];
  const findings = [...mem.findings, ...tools.findings, ...conflict.findings, ...runtime.findings, ...reclaim.findings];

  // Health: weighted saturating aggregation (CVSS/CodeScene-style). Smooth
  // saturation means many findings read as "heavy debt", never a 1/100 collapse —
  // degradation is monotone and cliff-free (Context Rot). See docs/research.md §2.2.
  const score = healthScore({
    memory: saturating(
      2 * mem.deadRefMemories.length + 1.5 * mem.dupGroups.length + mem.staleMemories.length,
      8,
    ),
    tools: Math.max(
      saturating(tools.findings.length, 15),
      tools.pct / 100,
      saturating(tools.skillJunkBytes / (1024 * 1024), 2048),
    ),
    conflict: saturating(2 * conflict.findings.length, 4),
    runtime: saturating(runtime.liveDaemons, 12),
    reclaimable: saturating(reclaim.totalDebtBytes / (1024 * 1024), 1024),
  });

  const sevWeight: Record<Severity, number> = { crit: 3, warn: 2, good: 0 };
  const worst = [...dimensions].sort((a, b) => sevWeight[b.severity] - sevWeight[a.severity])[0];
  const worstDimension = worst.severity === "good" ? null : worst.dimension;
  const issueCount = dimensions.filter((d) => d.severity !== "good").length;
  const verdict =
    issueCount === 0
      ? "你的 Agent 很干净,暂时无需收拾。"
      : `你的 Agent 有 ${issueCount} 处明显的债,正在变笨。`;

  const safeCount = findings.filter((f) => f.recommendation === "safe_to_clean" || f.recommendation === "archive_recommended").length;
  const manualCount = findings.filter((f) => f.recommendation === "manual_review").length;
  const doNotTouchCount = findings.filter((f) => f.recommendation === "do_not_touch").length;

  // The "Improve" promise: project the health score as if the safe group were applied.
  // Same formula, with the loads the one-click clean actually removes zeroed out:
  // stale memories cleaned (dead-refs/dups stay manual), unused skills archived
  // (bloated-skill junk stays manual), safe residue bytes gone (db bloat + skill
  // junk debt remain). Conflicts and live daemons are untouched by design.
  const healthAfter = healthScore({
    memory: saturating(2 * mem.deadRefMemories.length + 1.5 * mem.dupGroups.length, 8),
    tools: Math.max(
      saturating(tools.findings.length - tools.unusedSkills.length, 15),
      saturating(tools.skillJunkBytes / (1024 * 1024), 2048),
    ),
    conflict: saturating(2 * conflict.findings.length, 4),
    runtime: saturating(runtime.liveDaemons, 12),
    reclaimable: saturating((reclaim.totalDebtBytes - reclaim.reclaimableBytes) / (1024 * 1024), 1024),
  });
  // Deterministically-injected context the safe group stops paying for: every skill's
  // frontmatter is read each session; each memory contributes an index line (~15 tokens).
  const contextTokensSaved =
    tools.unusedSkills.reduce((a, s) => a + s.frontmatterTokens, 0) + mem.staleMemories.length * 15;
  const safeFindingIds = new Set(
    findings
      .filter((f) => f.recommendation === "safe_to_clean" || f.recommendation === "archive_recommended")
      .map((f) => f.id),
  );
  const projected = {
    healthAfter: Math.max(healthAfter, score),
    contextTokensSaved,
    bytesSaved: reclaim.reclaimableBytes,
    findingsResolved: safeFindingIds.size,
  };

  const id = `rpt-${shortHash(now + ":" + findings.map((f) => f.id).join(","))}`;
  const report: ScanReport = {
    id,
    startedAt: new Date(now).toISOString(),
    finishedAt: new Date(now).toISOString(),
    host: shortHash(env.claudeHome).slice(0, 6),
    platform: process.platform,
    appVersion: env.appVersion,
    healthScore: score,
    verdict,
    worstDimension,
    runtimes: raw.runtimes,
    dimensions,
    findings,
    summary: {
      reclaimableBytes: reclaim.reclaimableBytes,
      safeCount,
      manualCount,
      doNotTouchCount,
      totalFindings: findings.length,
      projected,
    },
    errors: raw.errors,
  };

  const { plan, actions } = buildPlan(report, { mem, tools, conflict, reclaim });
  return { report, plan, actions };
}

function buildPlan(
  report: ScanReport,
  d: {
    mem: ReturnType<typeof detectMemory>;
    tools: ReturnType<typeof detectTools>;
    conflict: ReturnType<typeof detectConflict>;
    reclaim: ReturnType<typeof detectReclaimable>;
  },
): { plan: CleanPlan; actions: CleanAction[] } {
  const items: CleanItem[] = [];
  const actions: CleanAction[] = [];

  const push = (item: CleanItem, action: CleanAction) => {
    items.push(item);
    actions.push(action);
  };

  // SAFE: stale sessions
  if (d.reclaim.staleSessions.length) {
    const bytes = d.reclaim.staleSessions.reduce((a, s) => a + s.sizeBytes, 0);
    push(
      {
        id: "ci-sessions",
        group: "safe",
        what: `${d.reclaim.staleSessions.length} 个旧 session`,
        detail: `超 ${STALE_SESSION_DAYS} 天未打开 · Claude Code + Codex`,
        action: "移到回收站",
        sizeBytes: bytes,
        recommendation: "archive_recommended",
        confidence: "high",
        reversible: true,
        defaultSelected: true,
        findingIds: ["reclaim-sessions"],
      },
      { itemId: "ci-sessions", kind: "recycle-move", paths: d.reclaim.staleSessions.map((s) => s.path), label: "旧 session", source: "一键清理", sizeBytes: bytes },
    );
  }
  // SAFE: archived sessions (cold by definition)
  if (d.reclaim.archived.length) {
    const bytes = d.reclaim.archived.reduce((a, j) => a + j.sizeBytes, 0);
    push(
      {
        id: "ci-archived",
        group: "safe",
        what: `${d.reclaim.archived.length} 个已归档会话`,
        detail: "Codex 已归档却从未清走 · 归档即冷数据",
        action: "移到回收站",
        sizeBytes: bytes,
        recommendation: "safe_to_clean",
        confidence: "high",
        reversible: true,
        defaultSelected: true,
        findingIds: ["reclaim-archived"],
      },
      { itemId: "ci-archived", kind: "recycle-move", paths: d.reclaim.archived.map((j) => j.path), label: "已归档会话", source: "一键清理", sizeBytes: bytes },
    );
  }
  // SAFE: orphan project residue (original cwd is gone)
  if (d.reclaim.orphanProjects.length) {
    const bytes = d.reclaim.orphanProjects.reduce((a, j) => a + j.sizeBytes, 0);
    push(
      {
        id: "ci-orphans",
        group: "safe",
        what: `${d.reclaim.orphanProjects.length} 个孤儿项目残留`,
        detail: "原始目录已删除(临时 worktree / 已删仓库)· 转录无法再被使用",
        action: "整目录移到回收站",
        sizeBytes: bytes,
        recommendation: "safe_to_clean",
        confidence: "high",
        reversible: true,
        defaultSelected: true,
        findingIds: ["reclaim-orphans"],
      },
      { itemId: "ci-orphans", kind: "recycle-move", paths: d.reclaim.orphanProjects.map((j) => j.path), label: "孤儿项目", source: "一键清理", sizeBytes: bytes },
    );
  }
  // SAFE: old generated media
  if (d.reclaim.media.length) {
    const bytes = d.reclaim.media.reduce((a, j) => a + j.sizeBytes, 0);
    push(
      {
        id: "ci-media",
        group: "safe",
        what: `${d.reclaim.media.length} 个生成图片/录屏`,
        detail: `超 ${7} 天未访问的生成产物`,
        action: "移到回收站",
        sizeBytes: bytes,
        recommendation: "safe_to_clean",
        confidence: "high",
        reversible: true,
        defaultSelected: true,
        findingIds: ["reclaim-media"],
      },
      { itemId: "ci-media", kind: "recycle-move", paths: d.reclaim.media.map((j) => j.path), label: "生成媒体", source: "一键清理", sizeBytes: bytes },
    );
  }
  // SAFE: unused skills
  if (d.tools.unusedSkills.length) {
    const bytes = d.tools.unusedSkills.reduce((a, s) => a + s.dirSizeBytes, 0);
    push(
      {
        id: "ci-skills",
        group: "safe",
        what: `${d.tools.unusedSkills.length} 个未使用技能`,
        detail: `长期未更新 / 全网保留率低 · 释放约 ${d.tools.pct}% 上下文预算`,
        action: "归档目录项",
        sizeBytes: bytes,
        recommendation: "archive_recommended",
        confidence: "medium",
        reversible: true,
        defaultSelected: true,
        findingIds: d.tools.findings.filter((f) => f.category === "unused-skill").map((f) => f.id),
      },
      { itemId: "ci-skills", kind: "recycle-move", paths: d.tools.unusedSkills.map((s) => s.path), label: "未使用技能", source: "一键清理", sizeBytes: bytes },
    );
  }
  // MANUAL: skill junk dirs (deps/VCS caches inside hot skills — reinstallable)
  if (d.tools.skillJunkBytes > 0) {
    const junkPaths = d.tools.bloated.flatMap((s) => s.junkDirs.map((j) => j.path));
    push(
      {
        id: "ci-skill-junk",
        group: "manual",
        what: `技能内的依赖/缓存目录 ×${junkPaths.length}`,
        detail: `node_modules / .git 等 · 共 ${humanBytes(d.tools.skillJunkBytes)} · 技能本体保留,重装依赖即可恢复`,
        action: "移到回收站",
        sizeBytes: d.tools.skillJunkBytes,
        recommendation: "manual_review",
        confidence: "high",
        reversible: true,
        defaultSelected: false,
        findingIds: d.tools.findings.filter((f) => f.category === "bloated-skill").map((f) => f.id),
      },
      { itemId: "ci-skill-junk", kind: "recycle-move", paths: junkPaths, label: "技能依赖/缓存", source: "清理技能包袱", sizeBytes: d.tools.skillJunkBytes },
    );
  }
  // SAFE: stale memory files (refs all gone / 90d)
  if (d.mem.staleMemories.length) {
    push(
      {
        id: "ci-stale-memory",
        group: "safe",
        what: `陈旧记忆 ×${d.mem.staleMemories.length}`,
        detail: "90 天未更新 · 归档可还原",
        action: "归档",
        recommendation: "archive_recommended",
        confidence: "high",
        reversible: true,
        defaultSelected: true,
        findingIds: d.mem.findings.filter((f) => f.category === "stale").map((f) => f.id),
      },
      { itemId: "ci-stale-memory", kind: "recycle-move", paths: d.mem.staleMemories, label: "陈旧记忆", source: "一键清理" },
    );
  }
  // SAFE: orphan caches + edit history + uninstalled leftovers + dead pids
  const cacheJunk = [...d.reclaim.orphanCaches, ...d.reclaim.history, ...d.reclaim.uninstalled];
  const cachePaths = [...cacheJunk.map((j) => j.path), ...d.reclaim.deadPids.map((j) => j.path)];
  if (cachePaths.length) {
    const bytes = cacheJunk.reduce((a, j) => a + j.sizeBytes, 0);
    push(
      {
        id: "ci-cache",
        group: "safe",
        what: "缓存、日志与卸载残留",
        detail: "无进程引用 · 缓存 / 调试日志 / 旧编辑历史 / 已卸载技能",
        action: "删除(进回收站)",
        sizeBytes: bytes,
        recommendation: "safe_to_clean",
        confidence: "high",
        reversible: true,
        defaultSelected: true,
        findingIds: ["reclaim-cache", "reclaim-pid"],
      },
      { itemId: "ci-cache", kind: "recycle-move", paths: cachePaths, label: "缓存与日志", source: "一键清理", sizeBytes: bytes },
    );
  }
  // MANUAL: memory merge (duplicates)
  if (d.mem.dupGroups.length) {
    const group = d.mem.dupGroups[0];
    const oldest = group; // cleaner moves the oldest of each group
    push(
      {
        id: "ci-merge",
        group: "manual",
        what: `合并 ${d.mem.dupGroups.length} 组矛盾记忆`,
        detail: "需要你决定保留哪条",
        action: "合并(较旧的进回收站)",
        recommendation: "manual_review",
        confidence: "medium",
        reversible: true,
        defaultSelected: false,
        findingIds: d.mem.findings.filter((f) => f.category === "duplicate").map((f) => f.id),
        preview: {
          keepFile: "较新的一条",
          keepText: "保留较新的记忆内容。",
          removeFile: "较旧的一条",
          removeText: "移除较旧、可能矛盾的记忆。",
          resultText: "合并后只保留较新的一条生效。",
        },
      },
      { itemId: "ci-merge", kind: "recycle-move-oldest", paths: oldest, label: "矛盾记忆(较旧)", source: "合并记忆" },
    );
  }
  // Instruction conflicts deliberately produce NO plan item: cleaning them is a
  // noop file-wise, so including a pseudo-item would inflate the confirm dialog's
  // count with something the cleaner can't actually do. They are resolved manually
  // from the conflict detail screen instead.

  const plan: CleanPlan = {
    reportId: report.id,
    items,
    totalReclaimableBytes: items.reduce((a, i) => a + (i.sizeBytes ?? 0), 0),
  };
  return { plan, actions };
}

export { humanBytes };
