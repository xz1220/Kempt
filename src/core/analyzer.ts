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
          sizeBytes: s.sizeBytes,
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
        : `个技能闲置,白占约 ${pct}% 上下文预算。`,
    findingCount: findings.length,
    findingIds: findings.map((f) => f.id),
  };
  return { dim, findings, unusedSkills, pct };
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

function detectRuntime(raw: RawScan) {
  const liveDaemons = raw.junk.filter((j) => j.kind === "dead-pid" && j.pidAlive === true).length;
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
    findingCount: 0,
    findingIds: [],
  };
  return { dim, findings: [] as Finding[], liveDaemons };
}

function detectReclaimable(raw: RawScan, env: KemptEnv, now: number) {
  const homes = homesFor(env);
  const findings: Finding[] = [];
  const staleSessions = raw.sessions.filter((s) => ageDays(s.mtimeMs, now) > STALE_SESSION_DAYS);
  const orphanCaches = raw.junk.filter(
    (j) => (j.kind === "cache" || j.kind === "log") && ageDays(j.mtimeMs, now) > STALE_CACHE_DAYS,
  );
  const deadPids = raw.junk.filter((j) => j.kind === "dead-pid" && j.pidAlive === false);

  const sessionBytes = staleSessions.reduce((a, s) => a + s.sizeBytes, 0);
  const cacheBytes = orphanCaches.reduce((a, s) => a + s.sizeBytes, 0);
  const total = sessionBytes + cacheBytes;

  if (staleSessions.length) {
    findings.push(
      junkFinding("reclaim-sessions", "claude-code", "reclaimable", "旧 session 可归档", `${staleSessions.length} 个 session 超过 ${STALE_SESSION_DAYS} 天未打开`, sessionBytes, "archive_recommended", "可还原(归档进回收站)"),
    );
  }
  if (orphanCaches.length) {
    findings.push(
      junkFinding("reclaim-cache", "codex", "reclaimable", "孤儿缓存与日志", `${orphanCaches.length} 个缓存/日志文件无活跃引用`, cacheBytes, "safe_to_clean", "可还原(进回收站)"),
    );
  }
  if (deadPids.length) {
    findings.push(
      junkFinding("reclaim-pid", "codex", "reclaimable", "残留 PID 文件", `${deadPids.length} 个进程已死的标记文件`, 0, "safe_to_clean", "可还原(进回收站)"),
    );
  }

  const severity: Severity = total > 200 * 1024 * 1024 || findings.length > 1 ? "warn" : findings.length ? "warn" : "good";
  const dim: DimensionResult = {
    dimension: "reclaimable",
    name: "可回收残留",
    severity: findings.length ? severity : "good",
    metricValue: total > 0 ? humanBytes(total).split(" ")[0] : "0",
    metricUnit: total > 0 ? humanBytes(total).split(" ")[1] : "B",
    summary:
      findings.length === 0
        ? "没有明显可回收的残留。"
        : `旧 session 与缓存可回收,留着只占地方。`,
    findingCount: findings.length,
    findingIds: findings.map((f) => f.id),
  };
  return { dim, findings, staleSessions, orphanCaches, deadPids, reclaimableBytes: total };

  function junkFinding(
    id: string,
    agent: "claude-code" | "codex",
    dimension: DebtDimension,
    title: string,
    detail: string,
    sizeBytes: number,
    recommendation: Recommendation,
    recovery: string,
  ): Finding {
    return {
      id,
      agent,
      dimension,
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
  void homes;
}

// ---------- main ----------

export function analyze(raw: RawScan, env: KemptEnv, tel: Telemetry, now = Date.now()): AnalyzeResult {
  const mem = detectMemory(raw, env, now);
  const tools = detectTools(raw, env, tel, now);
  const conflict = detectConflict(raw);
  const runtime = detectRuntime(raw);
  const reclaim = detectReclaimable(raw, env, now);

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
    tools: Math.max(saturating(tools.findings.length, 15), tools.pct / 100),
    conflict: saturating(2 * conflict.findings.length, 4),
    runtime: saturating(runtime.liveDaemons, 12),
    reclaimable: saturating(reclaim.reclaimableBytes / (1024 * 1024), 1024),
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
      { itemId: "ci-sessions", kind: "recycle-move", paths: d.reclaim.staleSessions.map((s) => s.path), label: "旧 session", source: "一键清理" },
    );
  }
  // SAFE: unused skills
  if (d.tools.unusedSkills.length) {
    push(
      {
        id: "ci-skills",
        group: "safe",
        what: `${d.tools.unusedSkills.length} 个未使用技能`,
        detail: `长期未更新 / 全网保留率低 · 释放约 ${d.tools.pct}% 上下文预算`,
        action: "归档目录项",
        recommendation: "archive_recommended",
        confidence: "medium",
        reversible: true,
        defaultSelected: true,
        findingIds: d.tools.findings.map((f) => f.id),
      },
      { itemId: "ci-skills", kind: "recycle-move", paths: d.tools.unusedSkills.map((s) => s.path), label: "未使用技能", source: "一键清理" },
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
  // SAFE: orphan caches + dead pids
  const cachePaths = [...d.reclaim.orphanCaches.map((j) => j.path), ...d.reclaim.deadPids.map((j) => j.path)];
  if (cachePaths.length) {
    const bytes = d.reclaim.orphanCaches.reduce((a, j) => a + j.sizeBytes, 0);
    push(
      {
        id: "ci-cache",
        group: "safe",
        what: "孤儿缓存与日志",
        detail: "无进程引用 · app-server / 缓存残留",
        action: "删除(进回收站)",
        sizeBytes: bytes,
        recommendation: "safe_to_clean",
        confidence: "high",
        reversible: true,
        defaultSelected: true,
        findingIds: ["reclaim-cache", "reclaim-pid"],
      },
      { itemId: "ci-cache", kind: "recycle-move", paths: cachePaths, label: "缓存与日志", source: "一键清理" },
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
