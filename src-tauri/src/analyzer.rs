//! Five debt detectors → report + health score + clean plan (Rust port of analyzer.ts).
//! Real paths stay in the server-side action map; the client only sees redacted display paths.
use crate::env::KemptEnv;
use crate::scanner::RawScan;
use crate::scoring::{
    evidence_trail, health_score, heat_score, saturating, DimensionLoads, FiredRule, HeatInput,
    HEAT_IDLE_THRESHOLD, MEMORY_DEAD_REF, MEMORY_DUPLICATE, MEMORY_RECENT_TOUCH, MEMORY_STALE_90D,
};
use crate::telemetry::Telemetry;
use crate::types::*;
use crate::util::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const STALE_SESSION_DAYS: f64 = 30.0;
const STALE_CACHE_DAYS: f64 = 7.0;
const STALE_MEMORY_DAYS: f64 = 90.0;
// unused-skill detection now uses the heat score (scoring.rs) instead of a flat age gate

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CleanAction {
    pub item_id: String,
    pub kind: String, // recycle-move | recycle-move-oldest | noop
    pub paths: Vec<String>,
    pub label: String,
    pub source: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredPlan {
    pub plan: CleanPlan,
    pub actions: Vec<CleanAction>,
}

pub struct AnalyzeResult {
    pub report: ScanReport,
    pub plan: CleanPlan,
    pub actions: Vec<CleanAction>,
}

fn human_bytes(n: u64) -> (String, String) {
    if n == 0 {
        return ("0".into(), "B".into());
    }
    let units = ["B", "KB", "MB", "GB", "TB"];
    let mut v = n as f64;
    let mut i = 0;
    while v >= 1024.0 && i < units.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    let num = if v >= 10.0 || i == 0 {
        format!("{}", v.round() as u64)
    } else {
        format!("{:.1}", v)
    };
    (num, units[i].to_string())
}

fn human_bytes_str(n: u64) -> String {
    let (a, b) = human_bytes(n);
    format!("{a} {b}")
}

fn last_used_label(mtime_ms: f64, now: f64) -> (String, bool) {
    let a = age_days(mtime_ms, now);
    if a < 1.0 {
        ("今天".into(), false)
    } else if a < 2.0 {
        ("昨天".into(), false)
    } else if a > 300.0 {
        ("从未".into(), true)
    } else {
        (format!("{} 天前", a.round() as i64), a > 30.0)
    }
}

fn display_safe_ref(r: &str) -> String {
    if Path::new(r).is_absolute() || r.starts_with('~') {
        Path::new(r).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| r.to_string())
    } else {
        r.to_string()
    }
}

struct MemOut {
    dim: DimensionResult,
    findings: Vec<Finding>,
    dead_ref_memories: Vec<PathBuf>,
    stale_memories: Vec<PathBuf>,
    dup_groups: Vec<Vec<PathBuf>>,
    stale_finding_ids: Vec<String>,
    dup_finding_ids: Vec<String>,
}

fn detect_memory(raw: &RawScan, env: &KemptEnv, now: f64) -> MemOut {
    let homes = env.homes();
    let mut findings = Vec::new();
    let mut dead_ref_memories = Vec::new();
    let mut stale_memories = Vec::new();
    let mut stale_finding_ids = Vec::new();

    // group by project_root + lowercase title
    let mut by_title: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, m) in raw.memories.iter().enumerate() {
        let key = format!("{:?}::{}", m.project_root, m.title.to_lowercase());
        by_title.entry(key).or_default().push(i);
    }
    // duplicate-group membership feeds the per-entry evidence score below
    let mut dup_paths: std::collections::HashSet<&PathBuf> = std::collections::HashSet::new();
    for idxs in by_title.values() {
        if idxs.len() > 1 {
            for &i in idxs {
                dup_paths.insert(&raw.memories[i].path);
            }
        }
    }

    for m in &raw.memories {
        // SpamAssassin-style additive evidence per entry, with the fired-rule trail
        // surfaced in `reason` (mirrors analyzer.ts; see docs/research.md §2.1).
        let age = age_days(m.mtime_ms, now);
        let mut fired: Vec<FiredRule> = Vec::new();
        if !m.dead_references.is_empty() {
            fired.push(FiredRule { rule: "DEAD_REF", weight: MEMORY_DEAD_REF });
        }
        if dup_paths.contains(&m.path) {
            fired.push(FiredRule { rule: "DUPLICATE", weight: MEMORY_DUPLICATE });
        }
        if age > STALE_MEMORY_DAYS {
            fired.push(FiredRule { rule: "STALE_90D", weight: MEMORY_STALE_90D });
        }
        if age < 14.0 {
            fired.push(FiredRule { rule: "RECENT_TOUCH", weight: MEMORY_RECENT_TOUCH });
        }
        let (ev_score, ev_trail) = evidence_trail(&fired);

        if !m.dead_references.is_empty() {
            dead_ref_memories.push(m.path.clone());
            findings.push(Finding {
                id: format!("mem-deadref-{}", short_hash(&m.path.to_string_lossy(), 10)),
                agent: m.agent,
                dimension: DebtDimension::Memory,
                category: "dead-reference".into(),
                title: "记忆指向已删除的文件".into(),
                detail: "这条记忆引用了已不存在的文件,等于给 Agent 一个死链接。".into(),
                path: Some(redact_path(&m.path, &homes)),
                size_bytes: None,
                modified_at: Some(iso_from_ms(m.mtime_ms)),
                recommendation: Recommendation::ManualReview,
                confidence: Confidence::High,
                risk: Risk::High,
                reason: format!("引用的目标文件不存在 · {ev_trail}"),
                recovery: "可还原(原文件进回收站)".into(),
                evidence: m.dead_references.iter().take(3).map(|r| display_safe_ref(r)).collect(),
                source_kind: "auto-memory".into(),
                active_process_refs: 0,
                redaction_level: "partial".into(),
                suggestion: Some("删除失效引用".into()),
                metric: None,
                conflict: None,
            });
        } else if age > STALE_MEMORY_DAYS {
            stale_memories.push(m.path.clone());
            let id = format!("mem-stale-{}", short_hash(&m.path.to_string_lossy(), 10));
            stale_finding_ids.push(id.clone());
            findings.push(Finding {
                id,
                agent: m.agent,
                dimension: DebtDimension::Memory,
                category: "stale".into(),
                title: "陈旧记忆:90 天未更新".into(),
                detail: "这是旧便利贴,描述的内容可能早已改变,留着只会误导。".into(),
                path: Some(redact_path(&m.path, &homes)),
                size_bytes: None,
                modified_at: Some(iso_from_ms(m.mtime_ms)),
                recommendation: Recommendation::ArchiveRecommended,
                confidence: if ev_score >= 4.0 { Confidence::High } else { Confidence::Medium },
                risk: Risk::Low,
                reason: format!("已 {} 天未更新 · {ev_trail}", age.round() as i64),
                recovery: "可还原(归档进回收站)".into(),
                evidence: vec![redact_path(&m.path, &homes)],
                source_kind: "auto-memory".into(),
                active_process_refs: 0,
                redaction_level: "partial".into(),
                suggestion: Some("归档(可还原)".into()),
                metric: None,
                conflict: None,
            });
        }
    }

    let mut dup_groups = Vec::new();
    let mut dup_finding_ids = Vec::new();
    for (_k, idxs) in &by_title {
        if idxs.len() > 1 {
            let paths: Vec<PathBuf> = idxs.iter().map(|&i| raw.memories[i].path.clone()).collect();
            dup_groups.push(paths.clone());
            let joined = paths.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>().join("|");
            let id = format!("mem-dup-{}", short_hash(&joined, 10));
            dup_finding_ids.push(id.clone());
            findings.push(Finding {
                id,
                agent: raw.memories[idxs[0]].agent,
                dimension: DebtDimension::Memory,
                category: "duplicate".into(),
                title: "可能重复或冲突的记忆".into(),
                detail: "多条记忆标题相同,可能内容重复甚至互相矛盾,让 Agent 行为飘忽。".into(),
                path: None,
                size_bytes: None,
                modified_at: None,
                recommendation: Recommendation::ManualReview,
                confidence: Confidence::Medium,
                risk: Risk::Medium,
                reason: "同一标题出现多次".into(),
                recovery: "合并(较旧的进回收站,可还原)".into(),
                evidence: paths.iter().map(|p| redact_path(p, &homes)).collect(),
                source_kind: "auto-memory".into(),
                active_process_refs: 0,
                redaction_level: "partial".into(),
                suggestion: Some("保留较新的一条".into()),
                metric: None,
                conflict: None,
            });
        }
    }

    let has_dead = !dead_ref_memories.is_empty();
    let severity = if has_dead {
        Severity::Crit
    } else if !findings.is_empty() {
        Severity::Warn
    } else {
        Severity::Good
    };
    let summary = if findings.is_empty() {
        "记忆干净,没有失效或矛盾。".to_string()
    } else {
        format!("{} 条记忆{},每次会话都被读到、悄悄带偏。", findings.len(), if has_dead { "失效或自相矛盾" } else { "已陈旧" })
    };
    let finding_ids: Vec<String> = findings.iter().map(|f| f.id.clone()).collect();
    let dim = DimensionResult {
        dimension: DebtDimension::Memory,
        name: "记忆污染".into(),
        severity,
        metric_value: findings.len().to_string(),
        metric_unit: None,
        summary,
        finding_count: findings.len(),
        finding_ids,
    };
    MemOut { dim, findings, dead_ref_memories, stale_memories, dup_groups, stale_finding_ids, dup_finding_ids }
}

struct ToolsOut {
    dim: DimensionResult,
    findings: Vec<Finding>,
    unused_skill_paths: Vec<PathBuf>,
    finding_ids: Vec<String>,
}

fn detect_tools(raw: &RawScan, env: &KemptEnv, tel: &Telemetry, now: f64) -> ToolsOut {
    let homes = env.homes();
    let mut unused_skill_paths = Vec::new();
    let all_tokens: usize = raw.skills.iter().map(|s| s.frontmatter_tokens).sum();
    let mut scored: Vec<(f64, Finding)> = Vec::new();
    for s in &raw.skills {
        let (rate, _) = tel.get_retention(&s.name);
        // MemoryOS heat (docs/research.md §2.1): transcript mentions × engagement
        // breadth × recency-of-last-ACTIVITY (mirrors analyzer.ts detectTools).
        let refs = raw.skill_refs.get(&s.name);
        let last_active_ms = refs.map(|r| r.last_seen_ms).unwrap_or(0.0).max(s.mtime_ms);
        let heat = heat_score(&HeatInput {
            refs: refs.map(|r| r.count).unwrap_or(0),
            engaged_sources: refs.map(|r| r.sessions).unwrap_or(0),
            age_days: age_days(last_active_ms, now),
        });
        let (lu, warn) = last_used_label(last_active_ms, now);
        let idle = heat < HEAT_IDLE_THRESHOLD;
        let low = rate < 0.3;
        if idle || (low && heat < 0.6) {
            unused_skill_paths.push(s.path.clone());
            scored.push((heat, Finding {
                id: format!("tool-{}", short_hash(&s.path.to_string_lossy(), 10)),
                agent: s.agent,
                dimension: DebtDimension::Tools,
                category: "unused-skill".into(),
                title: s.name.clone(),
                detail: format!("skill · 约 {} tokens 目录开销", s.frontmatter_tokens),
                path: Some(redact_path(&s.path, &homes)),
                size_bytes: Some(s.size_bytes),
                modified_at: Some(iso_from_ms(last_active_ms)),
                recommendation: Recommendation::ArchiveRecommended,
                confidence: if idle && low { Confidence::High } else { Confidence::Medium },
                risk: Risk::Low,
                reason: if idle {
                    format!(
                        "热度 {heat:.2}:近 30 天会话 0 引用、{} 天无活动{}",
                        age_days(last_active_ms, now).round() as i64,
                        if low { ",全网保留率也低" } else { "" }
                    )
                } else {
                    format!("全网保留率低且热度不足({heat:.2})")
                },
                recovery: "可还原(归档进回收站)".into(),
                evidence: vec![redact_path(&s.path, &homes)],
                source_kind: "skill".into(),
                active_process_refs: 0,
                redaction_level: "partial".into(),
                suggestion: None,
                metric: Some(SkillMetric {
                    last_used: lu,
                    last_used_warn: warn,
                    token_cost: format!("{}", s.frontmatter_tokens),
                    retention_rate: rate,
                    kind: s.kind,
                }),
                conflict: None,
            }));
        }
    }
    // coldest first — lowest-value items lead the clean list (GDSF)
    scored.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let findings: Vec<Finding> = scored.into_iter().map(|(_, f)| f).collect();
    let unused_tokens: usize = unused_skill_paths
        .iter()
        .filter_map(|p| raw.skills.iter().find(|s| &s.path == p))
        .map(|s| s.frontmatter_tokens)
        .sum();
    let pct = ((unused_tokens as f64 / all_tokens.max(1) as f64) * 100.0).round() as i64;
    let pct = pct.clamp(1, 60);
    let severity = if findings.is_empty() { Severity::Good } else { Severity::Warn };
    let summary = if findings.is_empty() {
        "技能精简,没有明显闲置。".to_string()
    } else {
        format!("个技能闲置,白占约 {pct}% 上下文预算。")
    };
    let finding_ids: Vec<String> = findings.iter().map(|f| f.id.clone()).collect();
    let dim = DimensionResult {
        dimension: DebtDimension::Tools,
        name: "工具重叠".into(),
        severity,
        metric_value: findings.len().to_string(),
        metric_unit: None,
        summary,
        finding_count: findings.len(),
        finding_ids,
    };
    ToolsOut { dim, findings, unused_skill_paths, finding_ids: Vec::new() } // finding_ids unused field placeholder
}

fn conflict_patterns() -> &'static Vec<(&'static str, Regex, Regex)> {
    static P: OnceLock<Vec<(&'static str, Regex, Regex)>> = OnceLock::new();
    P.get_or_init(|| {
        vec![
            (
                "提交规范:是否自动 commit",
                Regex::new(r"(?i)(自动|auto).{0,12}commit|改完.{0,6}(提交|commit)").unwrap(),
                Regex::new(r"(?i)(必须|等|确认|不要|严禁|don'?t).{0,12}commit|commit.{0,12}(确认|approval)").unwrap(),
            ),
            (
                "缩进风格:Tab vs 空格",
                Regex::new(r"(?i)\btabs?\b|制表符").unwrap(),
                Regex::new(r"(?i)\bspaces?\b|空格缩进").unwrap(),
            ),
        ]
    })
}

fn first_sentence(text: &str, re: &Regex) -> String {
    text.lines()
        .find(|l| re.is_match(l))
        .unwrap_or_else(|| text.lines().next().unwrap_or(""))
        .trim()
        .chars()
        .take(120)
        .collect()
}

fn detect_conflict(raw: &RawScan) -> (DimensionResult, Vec<Finding>) {
    let mut findings = Vec::new();
    for (topic, a, b) in conflict_patterns() {
        let left = raw.directives.iter().find(|d| a.is_match(&d.text) && !b.is_match(&d.text));
        let right = raw.directives.iter().find(|d| {
            b.is_match(&d.text) && !a.is_match(&d.text) && Some(&d.path) != left.map(|l| &l.path)
        });
        if let (Some(left), Some(right)) = (left, right) {
            findings.push(Finding {
                id: format!("conflict-{}", short_hash(&format!("{topic}{}{}", left.path.display(), right.path.display()), 10)),
                agent: Agent::ClaudeCode,
                dimension: DebtDimension::Conflict,
                category: "directive-conflict".into(),
                title: topic.to_string(),
                detail: "两套规则在打架,Agent 听谁全看运气。".into(),
                path: None,
                size_bytes: None,
                modified_at: None,
                recommendation: Recommendation::ManualReview,
                confidence: Confidence::Medium,
                risk: Risk::Medium,
                reason: "检测到互斥指令".into(),
                recovery: "由你裁决,不改动文件".into(),
                evidence: vec![left.source.clone(), right.source.clone()],
                source_kind: "directive".into(),
                active_process_refs: 0,
                redaction_level: "none".into(),
                suggestion: None,
                metric: None,
                conflict: Some(ConflictInfo {
                    title: topic.to_string(),
                    left: ConflictRule { source: left.source.clone(), scope: left.scope.clone(), rule: first_sentence(&left.text, a) },
                    right: ConflictRule { source: right.source.clone(), scope: right.scope.clone(), rule: first_sentence(&right.text, b) },
                }),
            });
        }
    }
    let severity = if findings.is_empty() { Severity::Good } else { Severity::Warn };
    let summary = if findings.is_empty() { "没有发现互斥指令。" } else { "处规则打架,Agent 听谁全看运气。" };
    let finding_ids: Vec<String> = findings.iter().map(|f| f.id.clone()).collect();
    let dim = DimensionResult {
        dimension: DebtDimension::Conflict,
        name: "指令冲突".into(),
        severity,
        metric_value: findings.len().to_string(),
        metric_unit: None,
        summary: summary.into(),
        finding_count: findings.len(),
        finding_ids,
    };
    (dim, findings)
}

fn detect_runtime(raw: &RawScan) -> DimensionResult {
    let live = raw.junk.iter().filter(|j| j.kind == "dead-pid" && j.pid_alive == Some(true)).count();
    let severity = if live > 4 { Severity::Warn } else { Severity::Good };
    let summary = if live == 0 { "无僵尸进程,daemon 与内存都正常。" } else { "个常驻进程在跑,注意后台占用。" };
    DimensionResult {
        dimension: DebtDimension::Runtime,
        name: "常驻运行态".into(),
        severity,
        metric_value: live.to_string(),
        metric_unit: None,
        summary: summary.into(),
        finding_count: 0,
        finding_ids: Vec::new(),
    }
}

struct ReclaimOut {
    dim: DimensionResult,
    findings: Vec<Finding>,
    stale_sessions: Vec<PathBuf>,
    orphan_caches: Vec<PathBuf>,
    dead_pids: Vec<PathBuf>,
    reclaimable_bytes: u64,
    session_bytes: u64,
    cache_bytes: u64,
}

fn junk_finding(id: &str, agent: Agent, title: &str, detail: &str, size: u64, rec: Recommendation, recovery: &str) -> Finding {
    Finding {
        id: id.into(),
        agent,
        dimension: DebtDimension::Reclaimable,
        category: "reclaimable".into(),
        title: title.into(),
        detail: detail.into(),
        path: None,
        size_bytes: Some(size),
        modified_at: None,
        recommendation: rec,
        confidence: Confidence::High,
        risk: Risk::Low,
        reason: detail.into(),
        recovery: recovery.into(),
        evidence: Vec::new(),
        source_kind: "junk".into(),
        active_process_refs: 0,
        redaction_level: "full".into(),
        suggestion: None,
        metric: None,
        conflict: None,
    }
}

fn detect_reclaimable(raw: &RawScan, now: f64) -> ReclaimOut {
    let stale_sessions: Vec<&crate::scanner::RawSession> =
        raw.sessions.iter().filter(|s| age_days(s.mtime_ms, now) > STALE_SESSION_DAYS).collect();
    let orphan_caches: Vec<&crate::scanner::RawJunk> = raw
        .junk
        .iter()
        .filter(|j| (j.kind == "cache" || j.kind == "log") && age_days(j.mtime_ms, now) > STALE_CACHE_DAYS)
        .collect();
    let dead_pids: Vec<&crate::scanner::RawJunk> =
        raw.junk.iter().filter(|j| j.kind == "dead-pid" && j.pid_alive == Some(false)).collect();

    let session_bytes: u64 = stale_sessions.iter().map(|s| s.size_bytes).sum();
    let cache_bytes: u64 = orphan_caches.iter().map(|j| j.size_bytes).sum();
    let total = session_bytes + cache_bytes;

    let mut findings = Vec::new();
    if !stale_sessions.is_empty() {
        findings.push(junk_finding(
            "reclaim-sessions",
            Agent::ClaudeCode,
            "旧 session 可归档",
            &format!("{} 个 session 超过 {} 天未打开", stale_sessions.len(), STALE_SESSION_DAYS as i64),
            session_bytes,
            Recommendation::ArchiveRecommended,
            "可还原(归档进回收站)",
        ));
    }
    if !orphan_caches.is_empty() {
        findings.push(junk_finding(
            "reclaim-cache",
            Agent::Codex,
            "孤儿缓存与日志",
            &format!("{} 个缓存/日志文件无活跃引用", orphan_caches.len()),
            cache_bytes,
            Recommendation::SafeToClean,
            "可还原(进回收站)",
        ));
    }
    if !dead_pids.is_empty() {
        findings.push(junk_finding(
            "reclaim-pid",
            Agent::Codex,
            "残留 PID 文件",
            &format!("{} 个进程已死的标记文件", dead_pids.len()),
            0,
            Recommendation::SafeToClean,
            "可还原(进回收站)",
        ));
    }

    let severity = if findings.is_empty() { Severity::Good } else { Severity::Warn };
    let (mv, mu) = if total > 0 { human_bytes(total) } else { ("0".into(), "B".into()) };
    let summary = if findings.is_empty() { "没有明显可回收的残留。" } else { "旧 session 与缓存可回收,留着只占地方。" };
    let finding_ids: Vec<String> = findings.iter().map(|f| f.id.clone()).collect();
    let dim = DimensionResult {
        dimension: DebtDimension::Reclaimable,
        name: "可回收残留".into(),
        severity,
        metric_value: mv,
        metric_unit: Some(mu),
        summary: summary.into(),
        finding_count: findings.len(),
        finding_ids,
    };
    ReclaimOut {
        dim,
        findings,
        stale_sessions: stale_sessions.iter().map(|s| s.path.clone()).collect(),
        orphan_caches: orphan_caches.iter().map(|j| j.path.clone()).collect(),
        dead_pids: dead_pids.iter().map(|j| j.path.clone()).collect(),
        reclaimable_bytes: total,
        session_bytes,
        cache_bytes,
    }
}

pub fn analyze(raw: &RawScan, env: &KemptEnv, tel: &Telemetry, now: f64) -> AnalyzeResult {
    let mem = detect_memory(raw, env, now);
    let tools = detect_tools(raw, env, tel, now);
    let conflict = detect_conflict(raw);
    let runtime = detect_runtime(raw);
    let reclaim = detect_reclaimable(raw, now);

    let dimensions = vec![mem.dim.clone(), tools.dim.clone(), conflict.0.clone(), runtime.clone(), reclaim.dim.clone()];
    let mut findings = Vec::new();
    findings.extend(mem.findings.iter().cloned());
    findings.extend(tools.findings.iter().cloned());
    findings.extend(conflict.1.iter().cloned());
    findings.extend(reclaim.findings.iter().cloned());

    // Health: weighted saturating aggregation (CVSS/CodeScene-style; mirrors
    // analyzer.ts — see docs/research.md §2.2). No cliffs, no 1/100 collapse.
    let live_daemons = raw.junk.iter().filter(|j| j.kind == "dead-pid" && j.pid_alive == Some(true)).count();
    let tools_pct_load = {
        // same wasted-context share the tools summary reports, as a [0,1] load
        let unused_tokens: usize = tools
            .unused_skill_paths
            .iter()
            .filter_map(|p| raw.skills.iter().find(|s| &s.path == p))
            .map(|s| s.frontmatter_tokens)
            .sum();
        let all_tokens: usize = raw.skills.iter().map(|s| s.frontmatter_tokens).sum();
        ((unused_tokens as f64 / all_tokens.max(1) as f64) * 100.0).round().clamp(1.0, 60.0) / 100.0
    };
    let score = health_score(&DimensionLoads {
        memory: saturating(
            2.0 * mem.dead_ref_memories.len() as f64
                + 1.5 * mem.dup_groups.len() as f64
                + mem.stale_memories.len() as f64,
            8.0,
        ),
        tools: saturating(tools.findings.len() as f64, 15.0).max(tools_pct_load),
        conflict: saturating(2.0 * conflict.1.len() as f64, 4.0),
        runtime: saturating(live_daemons as f64, 12.0),
        reclaimable: saturating(reclaim.reclaimable_bytes as f64 / (1024.0 * 1024.0), 1024.0),
    });

    let sev_weight = |s: Severity| match s {
        Severity::Crit => 3,
        Severity::Warn => 2,
        Severity::Good => 0,
    };
    let worst = dimensions.iter().max_by_key(|d| sev_weight(d.severity)).cloned();
    let worst_dimension = worst.as_ref().filter(|d| d.severity != Severity::Good).map(|d| d.dimension);
    let issue_count = dimensions.iter().filter(|d| d.severity != Severity::Good).count();
    let verdict = if issue_count == 0 {
        "你的 Agent 很干净,暂时无需收拾。".to_string()
    } else {
        format!("你的 Agent 有 {issue_count} 处明显的债,正在变笨。")
    };

    let safe_count = findings
        .iter()
        .filter(|f| matches!(f.recommendation, Recommendation::SafeToClean | Recommendation::ArchiveRecommended))
        .count();
    let manual_count = findings.iter().filter(|f| f.recommendation == Recommendation::ManualReview).count();
    let do_not_touch_count = findings.iter().filter(|f| f.recommendation == Recommendation::DoNotTouch).count();

    let fid_join: String = findings.iter().map(|f| f.id.clone()).collect::<Vec<_>>().join(",");
    let id = format!("rpt-{}", short_hash(&format!("{now}:{fid_join}"), 10));

    let report = ScanReport {
        id: id.clone(),
        started_at: iso_from_ms(now),
        finished_at: iso_from_ms(now),
        host: short_hash(&env.claude_home.to_string_lossy(), 6),
        platform: std::env::consts::OS.to_string(),
        app_version: env.app_version.clone(),
        health_score: score,
        verdict,
        worst_dimension,
        runtimes: raw.runtimes.clone(),
        dimensions,
        findings,
        summary: ReportSummary {
            reclaimable_bytes: reclaim.reclaimable_bytes,
            safe_count,
            manual_count,
            do_not_touch_count,
            total_findings: 0,
        },
        errors: raw.errors.clone(),
    };
    let mut report = report;
    report.summary.total_findings = report.findings.len();

    let (plan, actions) = build_plan(&report, &mem, &tools, &conflict.1, &reclaim);
    AnalyzeResult { report, plan, actions }
}

fn paths_to_strings(v: &[PathBuf]) -> Vec<String> {
    v.iter().map(|p| p.to_string_lossy().to_string()).collect()
}

fn build_plan(
    report: &ScanReport,
    mem: &MemOut,
    tools: &ToolsOut,
    conflict_findings: &[Finding],
    reclaim: &ReclaimOut,
) -> (CleanPlan, Vec<CleanAction>) {
    let mut items: Vec<CleanItem> = Vec::new();
    let mut actions: Vec<CleanAction> = Vec::new();

    // SAFE: stale sessions
    if !reclaim.stale_sessions.is_empty() {
        items.push(CleanItem {
            id: "ci-sessions".into(),
            group: "safe".into(),
            what: format!("{} 个旧 session", reclaim.stale_sessions.len()),
            detail: format!("超 {} 天未打开 · Claude Code + Codex", STALE_SESSION_DAYS as i64),
            action: "移到回收站".into(),
            size_bytes: Some(reclaim.session_bytes),
            recommendation: Recommendation::ArchiveRecommended,
            confidence: Confidence::High,
            reversible: true,
            default_selected: true,
            finding_ids: vec!["reclaim-sessions".into()],
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-sessions".into(), kind: "recycle-move".into(), paths: paths_to_strings(&reclaim.stale_sessions), label: "旧 session".into(), source: "一键清理".into() });
    }
    // SAFE: unused skills
    if !tools.unused_skill_paths.is_empty() {
        let pct = report
            .dimensions
            .iter()
            .find(|d| d.dimension == DebtDimension::Tools)
            .map(|d| d.summary.clone())
            .unwrap_or_default();
        let _ = pct;
        items.push(CleanItem {
            id: "ci-skills".into(),
            group: "safe".into(),
            what: format!("{} 个未使用技能", tools.unused_skill_paths.len()),
            detail: "长期未更新 / 全网保留率低 · 释放上下文预算".into(),
            action: "归档目录项".into(),
            size_bytes: None,
            recommendation: Recommendation::ArchiveRecommended,
            confidence: Confidence::Medium,
            reversible: true,
            default_selected: true,
            finding_ids: tools.findings.iter().map(|f| f.id.clone()).collect(),
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-skills".into(), kind: "recycle-move".into(), paths: paths_to_strings(&tools.unused_skill_paths), label: "未使用技能".into(), source: "一键清理".into() });
    }
    // SAFE: stale memory
    if !mem.stale_memories.is_empty() {
        items.push(CleanItem {
            id: "ci-stale-memory".into(),
            group: "safe".into(),
            what: format!("陈旧记忆 ×{}", mem.stale_memories.len()),
            detail: "90 天未更新 · 归档可还原".into(),
            action: "归档".into(),
            size_bytes: None,
            recommendation: Recommendation::ArchiveRecommended,
            confidence: Confidence::High,
            reversible: true,
            default_selected: true,
            finding_ids: mem.stale_finding_ids.clone(),
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-stale-memory".into(), kind: "recycle-move".into(), paths: paths_to_strings(&mem.stale_memories), label: "陈旧记忆".into(), source: "一键清理".into() });
    }
    // SAFE: caches + dead pids
    let mut cache_paths = reclaim.orphan_caches.clone();
    cache_paths.extend(reclaim.dead_pids.clone());
    if !cache_paths.is_empty() {
        items.push(CleanItem {
            id: "ci-cache".into(),
            group: "safe".into(),
            what: "孤儿缓存与日志".into(),
            detail: "无进程引用 · app-server / 缓存残留".into(),
            action: "删除(进回收站)".into(),
            size_bytes: Some(reclaim.cache_bytes),
            recommendation: Recommendation::SafeToClean,
            confidence: Confidence::High,
            reversible: true,
            default_selected: true,
            finding_ids: vec!["reclaim-cache".into(), "reclaim-pid".into()],
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-cache".into(), kind: "recycle-move".into(), paths: paths_to_strings(&cache_paths), label: "缓存与日志".into(), source: "一键清理".into() });
    }
    // MANUAL: memory merge
    if !mem.dup_groups.is_empty() {
        items.push(CleanItem {
            id: "ci-merge".into(),
            group: "manual".into(),
            what: format!("合并 {} 组矛盾记忆", mem.dup_groups.len()),
            detail: "需要你决定保留哪条".into(),
            action: "合并(较旧的进回收站)".into(),
            size_bytes: None,
            recommendation: Recommendation::ManualReview,
            confidence: Confidence::Medium,
            reversible: true,
            default_selected: false,
            finding_ids: mem.dup_finding_ids.clone(),
            preview: Some(CleanPreview {
                keep_file: "较新的一条".into(),
                keep_text: "保留较新的记忆内容。".into(),
                remove_file: "较旧的一条".into(),
                remove_text: "移除较旧、可能矛盾的记忆。".into(),
                result_text: "合并后只保留较新的一条生效。".into(),
            }),
        });
        actions.push(CleanAction { item_id: "ci-merge".into(), kind: "recycle-move-oldest".into(), paths: paths_to_strings(&mem.dup_groups[0]), label: "矛盾记忆(较旧)".into(), source: "合并记忆".into() });
    }
    // Instruction conflicts deliberately produce NO plan item: cleaning them is a
    // noop file-wise, so a pseudo-item would inflate the confirm dialog's count with
    // something the cleaner can't do. They are resolved manually from the detail view.
    let _ = &conflict_findings;

    let total: u64 = items.iter().map(|i| i.size_bytes.unwrap_or(0)).sum();
    let plan = CleanPlan { report_id: report.id.clone(), items, total_reclaimable_bytes: total };
    (plan, actions)
}
