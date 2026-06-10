//! Serde types mirroring the shared TS contract in ../src/core/types.ts.
//! JSON shape is camelCase for structs; enums serialize to the exact string values
//! the React frontend expects (e.g. "safe_to_clean", "claude-code", "crit").
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Agent {
    ClaudeCode,
    Codex,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Recommendation {
    SafeToClean,
    ArchiveRecommended,
    ManualReview,
    DoNotTouch,
    Unknown,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Confidence {
    High,
    Medium,
    Low,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Risk {
    Low,
    Medium,
    High,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum DebtDimension {
    Memory,
    Tools,
    Conflict,
    Runtime,
    Reclaimable,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Crit,
    Warn,
    Good,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum SkillKind {
    Skill,
    Mcp,
    Command,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub agent: Agent,
    pub label: String,
    pub detected: bool,
    pub home: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub counts: HashMap<String, i64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SkillMetric {
    pub last_used: String,
    pub last_used_warn: bool,
    pub token_cost: String,
    pub retention_rate: f64,
    pub kind: SkillKind,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConflictRule {
    pub source: String,
    pub scope: String,
    pub rule: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConflictInfo {
    pub title: String,
    pub left: ConflictRule,
    pub right: ConflictRule,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub id: String,
    pub agent: Agent,
    pub dimension: DebtDimension,
    pub category: String,
    pub title: String,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_at: Option<String>,
    pub recommendation: Recommendation,
    pub confidence: Confidence,
    pub risk: Risk,
    pub reason: String,
    pub recovery: String,
    pub evidence: Vec<String>,
    pub source_kind: String,
    pub active_process_refs: u32,
    pub redaction_level: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggestion: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metric: Option<SkillMetric>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict: Option<ConflictInfo>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DimensionResult {
    pub dimension: DebtDimension,
    pub name: String,
    pub severity: Severity,
    pub metric_value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metric_unit: Option<String>,
    pub summary: String,
    pub finding_count: usize,
    pub finding_ids: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReportSummary {
    pub reclaimable_bytes: u64,
    pub safe_count: usize,
    pub manual_count: usize,
    pub do_not_touch_count: usize,
    pub total_findings: usize,
    /// Projected effect of applying the safe group — the "Improve" promise on the report.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub projected: Option<Projected>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Projected {
    /// Health score after the one-click clean (always >= current health).
    pub health_after: i64,
    /// Context tokens no longer injected per session (skill frontmatter + memory index lines).
    pub context_tokens_saved: usize,
    /// Bytes moved to the recycle bin by the safe group.
    pub bytes_saved: u64,
    /// Findings fully resolved by the safe group.
    pub findings_resolved: usize,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub id: String,
    pub started_at: String,
    pub finished_at: String,
    pub host: String,
    pub platform: String,
    pub app_version: String,
    pub health_score: i32,
    pub verdict: String,
    pub worst_dimension: Option<DebtDimension>,
    pub runtimes: Vec<RuntimeInfo>,
    pub dimensions: Vec<DimensionResult>,
    pub findings: Vec<Finding>,
    pub summary: ReportSummary,
    pub errors: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanStep {
    pub key: String,
    pub label: String,
    pub status: String, // "done" | "active" | "todo"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scan_id: String,
    pub done: bool,
    pub percent: i32,
    pub current_label: String,
    pub steps: Vec<ScanStep>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<ScanReport>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanPreview {
    pub keep_file: String,
    pub keep_text: String,
    pub remove_file: String,
    pub remove_text: String,
    pub result_text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanItem {
    pub id: String,
    pub group: String, // "safe" | "manual"
    pub what: String,
    pub detail: String,
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    pub recommendation: Recommendation,
    pub confidence: Confidence,
    pub reversible: bool,
    pub default_selected: bool,
    pub finding_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<CleanPreview>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanPlan {
    pub report_id: String,
    pub items: Vec<CleanItem>,
    pub total_reclaimable_bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RecycleEntry {
    pub id: String,
    pub name: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    pub deleted_at: String,
    pub expires_at: String,
    pub restorable: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanResult {
    pub reclaimed_bytes: u64,
    pub items_cleaned: usize,
    pub skills_downshelved: usize,
    pub memories_fixed: usize,
    pub health_before: i32,
    pub health_after: i32,
    pub recycle_entry_ids: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSetting {
    pub agent: Agent,
    pub enabled: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub schedule: String, // manual | daily | weekly
    pub scope: String,    // all | selected
    pub recycle_retention_days: u32,
    pub read_only_default: bool,
    pub local_only: bool,
    pub telemetry_enabled: bool,
    pub runtimes: Vec<RuntimeSetting>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            schedule: "manual".to_string(),
            scope: "all".to_string(),
            recycle_retention_days: 30,
            read_only_default: true,
            local_only: true,
            telemetry_enabled: false,
            runtimes: vec![
                RuntimeSetting { agent: Agent::ClaudeCode, enabled: true },
                RuntimeSetting { agent: Agent::Codex, enabled: true },
            ],
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SkillGraphRow {
    pub skill: String,
    pub hashed: bool,
    pub kept_count: i64,
    pub cleaned_count: i64,
    pub invocation_count: i64,
    pub devices: usize,
    pub retention_rate: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub app_version: String,
    pub runtimes: Vec<RuntimeInfo>,
    pub project_count: i64,
    pub settings: Settings,
    pub latest_report: Option<ScanReport>,
    pub recycle_count: usize,
}
