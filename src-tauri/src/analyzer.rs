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

// Per-category quiet periods before residue is offered for cleaning (mirror analyzer.ts).
const ARCHIVED_MIN_AGE_DAYS: f64 = 2.0; // explicitly archived = cold by definition; tiny guard
const MEDIA_MIN_AGE_DAYS: f64 = 7.0;
const HISTORY_MIN_AGE_DAYS: f64 = 30.0; // claude's file-edit history backs undo — keep a month
const DB_BLOAT_MIN_BYTES: u64 = 256 * 1024 * 1024;
// A skill carrying junk dirs or simply enormous is "bloated" — disk debt even when hot.
const BLOATED_SKILL_MIN_BYTES: u64 = 100 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CleanAction {
    pub item_id: String,
    pub kind: String, // recycle-move | recycle-move-oldest | noop
    pub paths: Vec<String>,
    pub label: String,
    pub source: String,
    /// True recursive byte count for directory moves. lstat(dir).size is just the
    /// dirent size, so without this the reclaimed-bytes report would lie.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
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
    unused_skill_bytes: u64,
    pct: i64,
    bloat_junk_paths: Vec<PathBuf>,
    skill_junk_bytes: u64,
    unused_finding_ids: Vec<String>,
    bloat_finding_ids: Vec<String>,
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
                size_bytes: Some(s.dir_size_bytes),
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
    let mut findings: Vec<Finding> = scored.into_iter().map(|(_, f)| f).collect();
    let unused_finding_ids: Vec<String> = findings.iter().map(|f| f.id.clone()).collect();
    let unused_skill_bytes: u64 = unused_skill_paths
        .iter()
        .filter_map(|p| raw.skills.iter().find(|s| &s.path == p))
        .map(|s| s.dir_size_bytes)
        .sum();

    // Bloated skills: junk dirs (node_modules/.git/...) or simply enormous. The agent's
    // context never reads these bytes, but the disk pays for them. Hot skills stay —
    // only their junk is offered (manual, reversible, reinstallable).
    let mut bloated: Vec<&crate::scanner::RawSkill> = raw
        .skills
        .iter()
        .filter(|s| !s.junk_dirs.is_empty() || s.dir_size_bytes > BLOATED_SKILL_MIN_BYTES)
        .collect();
    bloated.sort_by(|a, b| b.dir_size_bytes.cmp(&a.dir_size_bytes));
    let skill_junk_bytes: u64 = bloated
        .iter()
        .map(|s| s.junk_dirs.iter().map(|j| j.size_bytes).sum::<u64>())
        .sum();
    let mut bloat_junk_paths: Vec<PathBuf> = Vec::new();
    let mut bloat_finding_ids: Vec<String> = Vec::new();
    for s in &bloated {
        let mut junk_sorted = s.junk_dirs.clone();
        junk_sorted.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        let junk_bytes: u64 = junk_sorted.iter().map(|j| j.size_bytes).sum();
        let junk_list = junk_sorted
            .iter()
            .map(|j| format!("{} {}", j.name, human_bytes_str(j.size_bytes)))
            .collect::<Vec<_>>()
            .join(" + ");
        bloat_junk_paths.extend(junk_sorted.iter().map(|j| j.path.clone()));
        let id = format!("tool-bloat-{}", short_hash(&s.path.to_string_lossy(), 10));
        bloat_finding_ids.push(id.clone());
        findings.push(Finding {
            id,
            agent: s.agent,
            dimension: DebtDimension::Tools,
            category: "bloated-skill".into(),
            title: format!("巨型技能:{}", s.name),
            detail: format!(
                "技能目录共 {}{}。Agent 的上下文从不读这些字节,磁盘却一直养着。",
                human_bytes_str(s.dir_size_bytes),
                if junk_list.is_empty() { String::new() } else { format!(",其中 {junk_list}") }
            ),
            path: Some(redact_path(&s.path, &homes)),
            size_bytes: Some(if junk_bytes > 0 { junk_bytes } else { s.dir_size_bytes }),
            modified_at: Some(iso_from_ms(s.mtime_ms)),
            recommendation: Recommendation::ManualReview,
            confidence: Confidence::High,
            risk: Risk::Medium,
            reason: if junk_list.is_empty() {
                format!("目录体积超过 {}", human_bytes_str(BLOATED_SKILL_MIN_BYTES))
            } else {
                format!("依赖/缓存目录 {} 与技能逻辑无关;清掉后重装依赖即可恢复", human_bytes_str(junk_bytes))
            },
            recovery: "可还原(进回收站);依赖目录重装即可重建".into(),
            evidence: junk_sorted
                .iter()
                .take(3)
                .map(|j| format!("{} · {}", redact_path(&j.path, &homes), human_bytes_str(j.size_bytes)))
                .collect(),
            source_kind: "skill".into(),
            active_process_refs: 0,
            redaction_level: "partial".into(),
            suggestion: Some(if junk_list.is_empty() { "确认后整体归档".into() } else { "回收依赖/缓存目录(可还原)".into() }),
            metric: None,
            conflict: None,
        });
    }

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
    } else if !bloated.is_empty() && unused_skill_paths.is_empty() {
        format!(
            "{} 个技能体积异常,拖着 {} 包袱。",
            bloated.len(),
            human_bytes_str(if skill_junk_bytes > 0 { skill_junk_bytes } else { bloated[0].dir_size_bytes })
        )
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
    ToolsOut {
        dim,
        findings,
        unused_skill_paths,
        unused_skill_bytes,
        pct,
        bloat_junk_paths,
        skill_junk_bytes,
        unused_finding_ids,
        bloat_finding_ids,
    }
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

fn detect_runtime(raw: &RawScan, env: &KemptEnv) -> (DimensionResult, Vec<Finding>) {
    let homes = env.homes();
    let live: Vec<&crate::scanner::RawJunk> =
        raw.junk.iter().filter(|j| j.kind == "dead-pid" && j.pid_alive == Some(true)).collect();
    let live_daemons = live.len();
    let mut findings = Vec::new();
    if live_daemons > 0 {
        // Informational with verifiable evidence — the user can cross-check each PID
        // marker themselves. Kempt never touches a living process.
        let joined = live.iter().map(|j| j.path.to_string_lossy().to_string()).collect::<Vec<_>>().join("|");
        findings.push(Finding {
            id: format!("runtime-live-{}", short_hash(&joined, 10)),
            agent: live[0].agent,
            dimension: DebtDimension::Runtime,
            category: "live-daemons".into(),
            title: format!("{live_daemons} 个 Agent 后台进程在运行"),
            detail: "这些 PID 标记对应的进程仍然存活。多数是正常的 daemon/会话;数量异常偏高时,说明有忘记关的后台任务在吃内存。".into(),
            path: None,
            size_bytes: None,
            modified_at: None,
            recommendation: Recommendation::DoNotTouch,
            confidence: Confidence::High,
            risk: Risk::Low,
            reason: format!("{live_daemons} 个 PID 标记的进程经存活探测确认在跑"),
            recovery: "Kempt 不动正在运行的进程;请在对应工具里退出".into(),
            evidence: live.iter().take(5).map(|j| redact_path(&j.path, &homes)).collect(),
            source_kind: "runtime".into(),
            active_process_refs: live_daemons as u32,
            redaction_level: "partial".into(),
            suggestion: None,
            metric: None,
            conflict: None,
        });
    }
    let severity = if live_daemons > 4 { Severity::Warn } else { Severity::Good };
    let summary = if live_daemons == 0 { "无僵尸进程,daemon 与内存都正常。" } else { "个常驻进程在跑,注意后台占用。" };
    let finding_ids: Vec<String> = findings.iter().map(|f| f.id.clone()).collect();
    let dim = DimensionResult {
        dimension: DebtDimension::Runtime,
        name: "常驻运行态".into(),
        severity,
        metric_value: live_daemons.to_string(),
        metric_unit: None,
        summary: summary.into(),
        finding_count: findings.len(),
        finding_ids,
    };
    (dim, findings)
}

struct ReclaimOut {
    dim: DimensionResult,
    findings: Vec<Finding>,
    stale_sessions: Vec<PathBuf>,
    archived: Vec<PathBuf>,
    media: Vec<PathBuf>,
    orphan_projects: Vec<PathBuf>,
    cache_junk: Vec<PathBuf>,
    dead_pids: Vec<PathBuf>,
    reclaimable_bytes: u64,
    total_debt_bytes: u64,
    session_bytes: u64,
    archived_bytes: u64,
    media_bytes: u64,
    orphan_bytes: u64,
    cache_bytes: u64,
}

/// Aggregate findings span both agents; tag them by whichever agent contributes
/// most members so a disabled runtime never leaks into the report.
fn agent_of(agents: &[Agent], fallback: Agent) -> Agent {
    if agents.is_empty() {
        return fallback;
    }
    let codex = agents.iter().filter(|a| **a == Agent::Codex).count();
    if codex * 2 >= agents.len() {
        Agent::Codex
    } else {
        Agent::ClaudeCode
    }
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

fn detect_reclaimable(raw: &RawScan, env: &KemptEnv, now: f64, skill_junk_bytes: u64) -> ReclaimOut {
    let homes = env.homes();
    let by_kind = |kinds: &[&str], min_age_days: f64| -> Vec<&crate::scanner::RawJunk> {
        raw.junk
            .iter()
            .filter(|j| kinds.contains(&j.kind.as_str()) && age_days(j.mtime_ms, now) > min_age_days)
            .collect()
    };

    let stale_sessions: Vec<&crate::scanner::RawSession> =
        raw.sessions.iter().filter(|s| age_days(s.mtime_ms, now) > STALE_SESSION_DAYS).collect();
    let archived = by_kind(&["archived-session"], ARCHIVED_MIN_AGE_DAYS);
    let media = by_kind(&["media"], MEDIA_MIN_AGE_DAYS);
    let orphan_caches = by_kind(&["cache", "log"], STALE_CACHE_DAYS);
    let history = by_kind(&["history"], HISTORY_MIN_AGE_DAYS);
    let uninstalled = by_kind(&["uninstalled"], 0.0);
    let orphan_projects: Vec<&crate::scanner::RawJunk> =
        raw.junk.iter().filter(|j| j.kind == "orphan-project").collect(); // age-gated in scanner
    let dead_pids: Vec<&crate::scanner::RawJunk> =
        raw.junk.iter().filter(|j| j.kind == "dead-pid" && j.pid_alive == Some(false)).collect();
    let db_files: Vec<&crate::scanner::RawJunk> = raw.junk.iter().filter(|j| j.kind == "db").collect();

    let sum = |xs: &[&crate::scanner::RawJunk]| -> u64 { xs.iter().map(|j| j.size_bytes).sum() };
    let cache_junk_all: Vec<&crate::scanner::RawJunk> =
        orphan_caches.iter().chain(history.iter()).chain(uninstalled.iter()).copied().collect();

    let session_bytes: u64 = stale_sessions.iter().map(|s| s.size_bytes).sum();
    let archived_bytes = sum(&archived);
    let media_bytes = sum(&media);
    let cache_bytes = sum(&cache_junk_all);
    let orphan_bytes = sum(&orphan_projects);
    let db_bytes = sum(&db_files);

    // One-click-safe bytes: everything reversible the cleaner will actually move.
    let safe_bytes = session_bytes + archived_bytes + media_bytes + cache_bytes + orphan_bytes;
    // Total residue debt shown on the dimension (includes report-only DB bloat).
    let db_bloated = db_bytes > DB_BLOAT_MIN_BYTES;
    let total_debt = safe_bytes + if db_bloated { db_bytes } else { 0 };

    let mut findings = Vec::new();
    if !stale_sessions.is_empty() {
        let agents: Vec<Agent> = stale_sessions.iter().map(|s| s.agent).collect();
        findings.push(junk_finding(
            "reclaim-sessions",
            agent_of(&agents, Agent::ClaudeCode),
            "旧 session 可归档",
            &format!("{} 个 session 超过 {} 天未打开", stale_sessions.len(), STALE_SESSION_DAYS as i64),
            session_bytes,
            Recommendation::ArchiveRecommended,
            "可还原(归档进回收站)",
        ));
    }
    if !archived.is_empty() {
        findings.push(junk_finding(
            "reclaim-archived",
            Agent::Codex,
            "已归档会话还在占地",
            &format!("{} 个会话已被 Codex 归档却从未清走——归档即冷数据", archived.len()),
            archived_bytes,
            Recommendation::SafeToClean,
            "可还原(进回收站)",
        ));
    }
    if !orphan_projects.is_empty() {
        let mut f = junk_finding(
            "reclaim-orphans",
            Agent::ClaudeCode,
            "孤儿项目残留",
            &format!(
                "{} 个项目的原始目录已被删除(临时 worktree / 已删仓库),它们的转录与记忆再也无法被使用",
                orphan_projects.len()
            ),
            orphan_bytes,
            Recommendation::SafeToClean,
            "可还原(整目录进回收站)",
        );
        let mut sorted = orphan_projects.clone();
        sorted.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        f.evidence = sorted
            .iter()
            .take(3)
            .map(|j| format!("{} · {}", redact_path(&j.path, &homes), human_bytes_str(j.size_bytes)))
            .collect();
        findings.push(f);
    }
    if !media.is_empty() {
        findings.push(junk_finding(
            "reclaim-media",
            Agent::Codex,
            "生成图片与录屏",
            &format!("{} 个生成产物超过 {} 天没动过", media.len(), MEDIA_MIN_AGE_DAYS as i64),
            media_bytes,
            Recommendation::SafeToClean,
            "可还原(进回收站)",
        ));
    }
    if !cache_junk_all.is_empty() {
        let agents: Vec<Agent> = cache_junk_all.iter().map(|j| j.agent).collect();
        findings.push(junk_finding(
            "reclaim-cache",
            agent_of(&agents, Agent::Codex),
            "缓存、日志与卸载残留",
            &format!("{} 个缓存/日志/历史文件无活跃引用", cache_junk_all.len()),
            cache_bytes,
            Recommendation::SafeToClean,
            "可还原(进回收站)",
        ));
    }
    if !dead_pids.is_empty() {
        let agents: Vec<Agent> = dead_pids.iter().map(|j| j.agent).collect();
        findings.push(junk_finding(
            "reclaim-pid",
            agent_of(&agents, Agent::Codex),
            "残留 PID 文件",
            &format!("{} 个进程已死的标记文件", dead_pids.len()),
            0,
            Recommendation::SafeToClean,
            "可还原(进回收站)",
        ));
    }
    if db_bloated {
        let mut f = junk_finding(
            "reclaim-db",
            Agent::Codex,
            "Codex 数据库膨胀",
            &format!(
                "本地 sqlite(日志/状态)合计 {}。Kempt 绝不碰数据库——进程正持有它,移动会损坏。",
                human_bytes_str(db_bytes)
            ),
            db_bytes,
            Recommendation::DoNotTouch,
            "在 Codex 完全退出后,可自行用 sqlite3 执行 VACUUM / wal_checkpoint 收缩",
        );
        f.risk = Risk::High;
        let mut sorted = db_files.clone();
        sorted.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        f.evidence = sorted
            .iter()
            .take(3)
            .map(|j| format!("{} · {}", redact_path(&j.path, &homes), human_bytes_str(j.size_bytes)))
            .collect();
        findings.push(f);
    }

    let severity = if total_debt > 200 * 1024 * 1024 || findings.len() > 1 {
        Severity::Warn
    } else if !findings.is_empty() {
        Severity::Warn
    } else {
        Severity::Good
    };
    let (mv, mu) = if total_debt > 0 { human_bytes(total_debt) } else { ("0".into(), "B".into()) };
    let summary = if findings.is_empty() {
        "没有明显可回收的残留。".to_string()
    } else {
        format!("其中一键可安全回收 {},留着只占地方。", human_bytes_str(safe_bytes))
    };
    let finding_ids: Vec<String> = findings.iter().map(|f| f.id.clone()).collect();
    let dim = DimensionResult {
        dimension: DebtDimension::Reclaimable,
        name: "可回收残留".into(),
        severity,
        metric_value: mv,
        metric_unit: Some(mu),
        summary,
        finding_count: findings.len(),
        finding_ids,
    };
    ReclaimOut {
        dim,
        findings,
        stale_sessions: stale_sessions.iter().map(|s| s.path.clone()).collect(),
        archived: archived.iter().map(|j| j.path.clone()).collect(),
        media: media.iter().map(|j| j.path.clone()).collect(),
        orphan_projects: orphan_projects.iter().map(|j| j.path.clone()).collect(),
        cache_junk: cache_junk_all.iter().map(|j| j.path.clone()).collect(),
        dead_pids: dead_pids.iter().map(|j| j.path.clone()).collect(),
        reclaimable_bytes: safe_bytes,
        total_debt_bytes: total_debt + skill_junk_bytes,
        session_bytes,
        archived_bytes,
        media_bytes,
        orphan_bytes,
        cache_bytes,
    }
}

pub fn analyze(raw: &RawScan, env: &KemptEnv, tel: &Telemetry, now: f64) -> AnalyzeResult {
    let mem = detect_memory(raw, env, now);
    let tools = detect_tools(raw, env, tel, now);
    let conflict = detect_conflict(raw);
    let runtime = detect_runtime(raw, env);
    let reclaim = detect_reclaimable(raw, env, now, tools.skill_junk_bytes);

    let dimensions = vec![mem.dim.clone(), tools.dim.clone(), conflict.0.clone(), runtime.0.clone(), reclaim.dim.clone()];
    let mut findings = Vec::new();
    findings.extend(mem.findings.iter().cloned());
    findings.extend(tools.findings.iter().cloned());
    findings.extend(conflict.1.iter().cloned());
    findings.extend(runtime.1.iter().cloned());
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
        tools: saturating(tools.findings.len() as f64, 15.0)
            .max(tools_pct_load)
            .max(saturating(tools.skill_junk_bytes as f64 / (1024.0 * 1024.0), 2048.0)),
        conflict: saturating(2.0 * conflict.1.len() as f64, 4.0),
        runtime: saturating(live_daemons as f64, 12.0),
        reclaimable: saturating(reclaim.total_debt_bytes as f64 / (1024.0 * 1024.0), 1024.0),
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

    // The "Improve" promise: project the health score as if the safe group were applied
    // (mirrors analyzer.ts — stale memories cleaned, unused skills archived, safe residue
    // gone; manual debt, conflicts and live daemons untouched).
    let health_after = health_score(&DimensionLoads {
        memory: saturating(2.0 * mem.dead_ref_memories.len() as f64 + 1.5 * mem.dup_groups.len() as f64, 8.0),
        tools: saturating((tools.findings.len() - tools.unused_skill_paths.len()) as f64, 15.0)
            .max(saturating(tools.skill_junk_bytes as f64 / (1024.0 * 1024.0), 2048.0)),
        conflict: saturating(2.0 * conflict.1.len() as f64, 4.0),
        runtime: saturating(live_daemons as f64, 12.0),
        reclaimable: saturating(
            (reclaim.total_debt_bytes - reclaim.reclaimable_bytes) as f64 / (1024.0 * 1024.0),
            1024.0,
        ),
    });
    let unused_frontmatter_tokens: usize = tools
        .unused_skill_paths
        .iter()
        .filter_map(|p| raw.skills.iter().find(|s| &s.path == p))
        .map(|s| s.frontmatter_tokens)
        .sum();
    let projected = Projected {
        health_after: health_after.max(score) as i64,
        context_tokens_saved: unused_frontmatter_tokens + mem.stale_memories.len() * 15,
        bytes_saved: reclaim.reclaimable_bytes,
        findings_resolved: safe_count,
    };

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
            projected: Some(projected),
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
        actions.push(CleanAction { item_id: "ci-sessions".into(), kind: "recycle-move".into(), paths: paths_to_strings(&reclaim.stale_sessions), label: "旧 session".into(), source: "一键清理".into(), size_bytes: Some(reclaim.session_bytes) });
    }
    // SAFE: archived sessions (cold by definition)
    if !reclaim.archived.is_empty() {
        items.push(CleanItem {
            id: "ci-archived".into(),
            group: "safe".into(),
            what: format!("{} 个已归档会话", reclaim.archived.len()),
            detail: "Codex 已归档却从未清走 · 归档即冷数据".into(),
            action: "移到回收站".into(),
            size_bytes: Some(reclaim.archived_bytes),
            recommendation: Recommendation::SafeToClean,
            confidence: Confidence::High,
            reversible: true,
            default_selected: true,
            finding_ids: vec!["reclaim-archived".into()],
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-archived".into(), kind: "recycle-move".into(), paths: paths_to_strings(&reclaim.archived), label: "已归档会话".into(), source: "一键清理".into(), size_bytes: Some(reclaim.archived_bytes) });
    }
    // SAFE: orphan project residue (original cwd is gone)
    if !reclaim.orphan_projects.is_empty() {
        items.push(CleanItem {
            id: "ci-orphans".into(),
            group: "safe".into(),
            what: format!("{} 个孤儿项目残留", reclaim.orphan_projects.len()),
            detail: "原始目录已删除(临时 worktree / 已删仓库)· 转录无法再被使用".into(),
            action: "整目录移到回收站".into(),
            size_bytes: Some(reclaim.orphan_bytes),
            recommendation: Recommendation::SafeToClean,
            confidence: Confidence::High,
            reversible: true,
            default_selected: true,
            finding_ids: vec!["reclaim-orphans".into()],
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-orphans".into(), kind: "recycle-move".into(), paths: paths_to_strings(&reclaim.orphan_projects), label: "孤儿项目".into(), source: "一键清理".into(), size_bytes: Some(reclaim.orphan_bytes) });
    }
    // SAFE: old generated media
    if !reclaim.media.is_empty() {
        items.push(CleanItem {
            id: "ci-media".into(),
            group: "safe".into(),
            what: format!("{} 个生成图片/录屏", reclaim.media.len()),
            detail: "超 7 天未访问的生成产物".into(),
            action: "移到回收站".into(),
            size_bytes: Some(reclaim.media_bytes),
            recommendation: Recommendation::SafeToClean,
            confidence: Confidence::High,
            reversible: true,
            default_selected: true,
            finding_ids: vec!["reclaim-media".into()],
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-media".into(), kind: "recycle-move".into(), paths: paths_to_strings(&reclaim.media), label: "生成媒体".into(), source: "一键清理".into(), size_bytes: Some(reclaim.media_bytes) });
    }
    // SAFE: unused skills
    if !tools.unused_skill_paths.is_empty() {
        items.push(CleanItem {
            id: "ci-skills".into(),
            group: "safe".into(),
            what: format!("{} 个未使用技能", tools.unused_skill_paths.len()),
            detail: format!("长期未更新 / 全网保留率低 · 释放约 {}% 上下文预算", tools.pct),
            action: "归档目录项".into(),
            size_bytes: Some(tools.unused_skill_bytes),
            recommendation: Recommendation::ArchiveRecommended,
            confidence: Confidence::Medium,
            reversible: true,
            default_selected: true,
            finding_ids: tools.unused_finding_ids.clone(),
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-skills".into(), kind: "recycle-move".into(), paths: paths_to_strings(&tools.unused_skill_paths), label: "未使用技能".into(), source: "一键清理".into(), size_bytes: Some(tools.unused_skill_bytes) });
    }
    // MANUAL: skill junk dirs (deps/VCS caches inside hot skills — reinstallable)
    if tools.skill_junk_bytes > 0 {
        items.push(CleanItem {
            id: "ci-skill-junk".into(),
            group: "manual".into(),
            what: format!("技能内的依赖/缓存目录 ×{}", tools.bloat_junk_paths.len()),
            detail: format!(
                "node_modules / .git 等 · 共 {} · 技能本体保留,重装依赖即可恢复",
                human_bytes_str(tools.skill_junk_bytes)
            ),
            action: "移到回收站".into(),
            size_bytes: Some(tools.skill_junk_bytes),
            recommendation: Recommendation::ManualReview,
            confidence: Confidence::High,
            reversible: true,
            default_selected: false,
            finding_ids: tools.bloat_finding_ids.clone(),
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-skill-junk".into(), kind: "recycle-move".into(), paths: paths_to_strings(&tools.bloat_junk_paths), label: "技能依赖/缓存".into(), source: "清理技能包袱".into(), size_bytes: Some(tools.skill_junk_bytes) });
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
        actions.push(CleanAction { item_id: "ci-stale-memory".into(), kind: "recycle-move".into(), paths: paths_to_strings(&mem.stale_memories), label: "陈旧记忆".into(), source: "一键清理".into(), size_bytes: None });
    }
    // SAFE: orphan caches + edit history + uninstalled leftovers + dead pids
    let mut cache_paths = reclaim.cache_junk.clone();
    cache_paths.extend(reclaim.dead_pids.clone());
    if !cache_paths.is_empty() {
        items.push(CleanItem {
            id: "ci-cache".into(),
            group: "safe".into(),
            what: "缓存、日志与卸载残留".into(),
            detail: "无进程引用 · 缓存 / 调试日志 / 旧编辑历史 / 已卸载技能".into(),
            action: "删除(进回收站)".into(),
            size_bytes: Some(reclaim.cache_bytes),
            recommendation: Recommendation::SafeToClean,
            confidence: Confidence::High,
            reversible: true,
            default_selected: true,
            finding_ids: vec!["reclaim-cache".into(), "reclaim-pid".into()],
            preview: None,
        });
        actions.push(CleanAction { item_id: "ci-cache".into(), kind: "recycle-move".into(), paths: paths_to_strings(&cache_paths), label: "缓存与日志".into(), source: "一键清理".into(), size_bytes: Some(reclaim.cache_bytes) });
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
        actions.push(CleanAction { item_id: "ci-merge".into(), kind: "recycle-move-oldest".into(), paths: paths_to_strings(&mem.dup_groups[0]), label: "矛盾记忆(较旧)".into(), source: "合并记忆".into(), size_bytes: None });
    }
    // Instruction conflicts deliberately produce NO plan item: cleaning them is a
    // noop file-wise, so a pseudo-item would inflate the confirm dialog's count with
    // something the cleaner can't do. They are resolved manually from the detail view.
    let _ = &conflict_findings;

    let total: u64 = items.iter().map(|i| i.size_bytes.unwrap_or(0)).sum();
    let plan = CleanPlan { report_id: report.id.clone(), items, total_reclaimable_bytes: total };
    (plan, actions)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::{RawJunk, RawScan, RawSkill};

    fn day_ms(days_ago: f64) -> f64 {
        crate::util::now_ms() - days_ago * 86_400_000.0
    }

    fn test_env(base: &Path) -> KemptEnv {
        KemptEnv {
            claude_home: base.join("claude"),
            codex_home: base.join("codex"),
            data_dir: base.join("kempt"),
            app_version: "0.0.0-test".into(),
        }
    }

    fn junk(agent: Agent, kind: &str, label: &str, path: PathBuf, age_days: f64, size: u64, pid_alive: Option<bool>) -> RawJunk {
        RawJunk { agent, kind: kind.into(), label: label.into(), path, mtime_ms: day_ms(age_days), size_bytes: size, pid_alive }
    }

    fn synthetic_scan(env: &KemptEnv) -> RawScan {
        let fat_skill = RawSkill {
            agent: Agent::ClaudeCode,
            name: "fat-skill".into(),
            path: env.claude_home.join("skills/fat-skill"),
            kind: SkillKind::Skill,
            frontmatter_tokens: 40,
            mtime_ms: day_ms(1.0),
            size_bytes: 4096,
            dir_size_bytes: 200 * 1024 * 1024,
            junk_dirs: vec![crate::scanner::SkillJunkDir {
                name: "node_modules".into(),
                path: env.claude_home.join("skills/fat-skill/node_modules"),
                size_bytes: 180 * 1024 * 1024,
            }],
        };
        RawScan {
            runtimes: Vec::new(),
            project_count: 0,
            skills: vec![fat_skill],
            memories: Vec::new(),
            sessions: Vec::new(),
            junk: vec![
                junk(Agent::Codex, "archived-session", "已归档会话", env.codex_home.join("archived_sessions/r1.jsonl"), 10.0, 50_000, None),
                junk(Agent::Codex, "media", "生成的图片", env.codex_home.join("generated_images/a.png"), 20.0, 30_000, None),
                junk(Agent::ClaudeCode, "orphan-project", "孤儿项目残留", env.claude_home.join("projects/-gone-proj"), 10.0, 70_000, None),
                junk(Agent::Codex, "db", "Codex 数据库", env.codex_home.join("logs_2.sqlite"), 1.0, 300 * 1024 * 1024, Some(true)),
                junk(Agent::ClaudeCode, "cache", "粘贴缓存", env.claude_home.join("paste-cache/p1"), 20.0, 1_000, None),
            ],
            directives: Vec::new(),
            skill_refs: std::collections::HashMap::new(),
            errors: Vec::new(),
        }
    }

    #[test]
    fn residue_categories_surface_real_bytes_and_db_never_enters_the_plan() {
        let td = tempfile::tempdir().unwrap();
        let env = test_env(td.path());
        let tel = Telemetry::new(&env);
        let r = analyze(&synthetic_scan(&env), &env, &tel, crate::util::now_ms());

        let ids: Vec<&str> = r.report.findings.iter().map(|f| f.id.as_str()).collect();
        assert!(ids.contains(&"reclaim-archived"));
        assert!(ids.contains(&"reclaim-orphans"));
        assert!(ids.contains(&"reclaim-media"));
        assert!(ids.contains(&"reclaim-db"));

        // db bloat is report-only: do_not_touch, never referenced by any plan item,
        // and its paths never appear in any action
        let db = r.report.findings.iter().find(|f| f.id == "reclaim-db").unwrap();
        assert_eq!(db.recommendation, Recommendation::DoNotTouch);
        assert!(!r.plan.items.iter().any(|i| i.finding_ids.iter().any(|fid| fid == "reclaim-db")));
        assert!(!r.actions.iter().any(|a| a.paths.iter().any(|p| p.contains("logs_2.sqlite"))));

        // one-click-safe bytes exclude the db; the dimension total includes it
        assert_eq!(r.report.summary.reclaimable_bytes, 50_000 + 30_000 + 70_000 + 1_000);
        let dim = r.report.dimensions.iter().find(|d| d.dimension == DebtDimension::Reclaimable).unwrap();
        assert_eq!(dim.severity, Severity::Warn);
    }

    #[test]
    fn skill_junk_is_a_manual_unselected_reversible_item_with_true_sizes() {
        let td = tempfile::tempdir().unwrap();
        let env = test_env(td.path());
        let tel = Telemetry::new(&env);
        let r = analyze(&synthetic_scan(&env), &env, &tel, crate::util::now_ms());

        let bloat = r.report.findings.iter().find(|f| f.category == "bloated-skill").unwrap();
        assert!(bloat.title.contains("fat-skill"));
        assert_eq!(bloat.size_bytes, Some(180 * 1024 * 1024));
        assert_eq!(bloat.recommendation, Recommendation::ManualReview);

        let item = r.plan.items.iter().find(|i| i.id == "ci-skill-junk").unwrap();
        assert_eq!(item.group, "manual");
        assert!(!item.default_selected);
        assert!(item.reversible);
        let action = r.actions.iter().find(|a| a.item_id == "ci-skill-junk").unwrap();
        assert_eq!(action.size_bytes, Some(180 * 1024 * 1024));
        assert!(action.paths.iter().all(|p| p.contains("node_modules")));
    }

    #[test]
    fn improve_projection_promises_no_more_than_reachable() {
        let td = tempfile::tempdir().unwrap();
        let env = test_env(td.path());
        let tel = Telemetry::new(&env);
        let r = analyze(&synthetic_scan(&env), &env, &tel, crate::util::now_ms());
        let p = r.report.summary.projected.as_ref().unwrap();
        assert!(p.health_after >= r.report.health_score as i64);
        assert_eq!(p.bytes_saved, r.report.summary.reclaimable_bytes);
        assert_eq!(p.findings_resolved, r.report.summary.safe_count);
    }

    #[test]
    fn live_daemons_become_an_informational_do_not_touch_finding() {
        let td = tempfile::tempdir().unwrap();
        let env = test_env(td.path());
        let tel = Telemetry::new(&env);
        let mut raw = synthetic_scan(&env);
        for i in 0..5 {
            raw.junk.push(junk(
                Agent::ClaudeCode,
                "dead-pid",
                "残留进程标记",
                env.claude_home.join(format!("sessions/s{i}.json")),
                0.0,
                10,
                Some(true),
            ));
        }
        let r = analyze(&raw, &env, &tel, crate::util::now_ms());
        let f = r.report.findings.iter().find(|f| f.category == "live-daemons").unwrap();
        assert_eq!(f.recommendation, Recommendation::DoNotTouch);
        assert_eq!(f.active_process_refs, 5);
        assert!(!f.evidence.is_empty());
        let dim = r.report.dimensions.iter().find(|d| d.dimension == DebtDimension::Runtime).unwrap();
        assert_eq!(dim.severity, Severity::Warn);
        assert_eq!(dim.finding_count, 1);
    }
}
