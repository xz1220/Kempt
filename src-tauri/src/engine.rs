//! High-level orchestrator (Rust port of engine.ts). Shareable across axum handlers.
use crate::analyzer::{self, StoredPlan};
use crate::cleaner;
use crate::env::KemptEnv;
use crate::scanner::{self, RawScan};
use crate::store::Store;
use crate::telemetry::{InEvent, Telemetry};
use crate::types::*;
use crate::util::{now_ms, short_hash};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Drop everything belonging to a disabled runtime so the Settings runtime toggles
/// actually change scan/clean behavior. Directives have no agent tag, so they're kept
/// (conflict detection spans both agents' shared config); everything else is per-agent.
fn filter_scan_by_runtime(mut raw: RawScan, enabled: &HashSet<Agent>) -> RawScan {
    raw.skills.retain(|i| enabled.contains(&i.agent));
    raw.memories.retain(|i| enabled.contains(&i.agent));
    raw.sessions.retain(|i| enabled.contains(&i.agent));
    raw.junk.retain(|i| enabled.contains(&i.agent));
    raw.runtimes.retain(|r| enabled.contains(&r.agent));
    raw
}

/// The set of agents the user has left enabled in Settings.
fn enabled_agents(settings: &Settings) -> HashSet<Agent> {
    settings.runtimes.iter().filter(|r| r.enabled).map(|r| r.agent).collect()
}

const STEP_DEFS: &[(&str, &str)] = &[
    ("memory", "记忆"),
    ("tools", "技能与 MCP"),
    ("conflict", "指令冲突"),
    ("runtime", "常驻进程"),
    ("reclaimable", "可回收残留"),
];

#[derive(Clone)]
pub struct Engine {
    pub env: KemptEnv,
    store: Arc<Store>,
    telemetry: Arc<Telemetry>,
    progress: Arc<Mutex<HashMap<String, ScanProgress>>>,
}

impl Engine {
    pub fn new() -> Self {
        let env = KemptEnv::resolve();
        let store = Arc::new(Store::new(env.clone()));
        let telemetry = Arc::new(Telemetry::new(&env));
        store.sweep_expired(now_ms());
        Engine {
            env,
            store,
            telemetry,
            progress: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn bootstrap(&self) -> Bootstrap {
        let (runtimes, project_count) = scanner::quick_detect(&self.env);
        Bootstrap {
            app_version: self.env.app_version.clone(),
            runtimes,
            project_count,
            settings: self.store.get_settings(),
            latest_report: self.store.get_latest_report(),
            recycle_count: self.store.list_recycle().len(),
        }
    }

    pub fn start_scan(&self) -> String {
        let scan_id = format!("scan-{:08x}", rand::random::<u32>());
        let steps: Vec<ScanStep> = STEP_DEFS
            .iter()
            .map(|(k, l)| ScanStep { key: k.to_string(), label: l.to_string(), status: "todo".into(), meta: None })
            .collect();
        let initial = ScanProgress {
            scan_id: scan_id.clone(),
            done: false,
            percent: 0,
            current_label: "正在准备扫描…".into(),
            steps,
            report: None,
        };
        self.progress.lock().unwrap().insert(scan_id.clone(), initial);
        let me = self.clone();
        let sid = scan_id.clone();
        tokio::spawn(async move { me.run_scan(sid).await });
        scan_id
    }

    pub fn get_progress(&self, scan_id: &str) -> Option<ScanProgress> {
        self.progress.lock().unwrap().get(scan_id).cloned()
    }

    fn set_progress<F: FnOnce(&mut ScanProgress)>(&self, scan_id: &str, f: F) {
        if let Some(p) = self.progress.lock().unwrap().get_mut(scan_id) {
            f(p);
        }
    }

    async fn run_scan(&self, scan_id: String) {
        let env = self.env.clone();
        // Honor the user's enabled-runtime setting so a disabled agent (e.g. Codex toggled
        // off in Settings) is genuinely excluded from findings & cleanup, instead of the
        // toggle being cosmetic.
        let enabled = enabled_agents(&self.store.get_settings());
        let raw = match tokio::task::spawn_blocking(move || filter_scan_by_runtime(scanner::scan(&env), &enabled)).await {
            Ok(r) => r,
            Err(_) => {
                self.set_progress(&scan_id, |p| {
                    p.done = true;
                    p.percent = 100;
                    p.current_label = "扫描失败,请稍后重试。".into();
                });
                return;
            }
        };
        let metas: HashMap<&str, String> = HashMap::from([
            ("memory", format!("{} 条", raw.memories.len())),
            ("tools", format!("{} 项", raw.skills.len())),
            ("conflict", "检测完成".to_string()),
            ("runtime", "正常".to_string()),
            ("reclaimable", format!("{} session", raw.sessions.len())),
        ]);
        for i in 0..STEP_DEFS.len() {
            let steps: Vec<ScanStep> = STEP_DEFS
                .iter()
                .enumerate()
                .map(|(j, (k, l))| ScanStep {
                    key: k.to_string(),
                    label: l.to_string(),
                    status: if j < i { "done" } else if j == i { "active" } else { "todo" }.into(),
                    meta: if j < i { metas.get(*k).cloned() } else if j == i { Some("进行中".into()) } else { None },
                })
                .collect();
            let label = format!("正在检测{}…", STEP_DEFS[i].1);
            self.set_progress(&scan_id, |p| {
                p.percent = ((i as f64 / STEP_DEFS.len() as f64) * 100.0).round() as i32;
                p.current_label = label.clone();
                p.steps = steps;
            });
            tokio::time::sleep(Duration::from_millis(90)).await;
        }

        let env = self.env.clone();
        let tel = self.telemetry.clone();
        let res = tokio::task::spawn_blocking(move || analyzer::analyze(&raw, &env, &tel, now_ms()))
            .await
            .ok();
        match res {
            Some(res) => {
                self.store.save_report(&res.report);
                let sp = StoredPlan { plan: res.plan, actions: res.actions };
                if let Ok(v) = serde_json::to_value(&sp) {
                    self.store.save_plan(&res.report.id, &v);
                }
                let final_steps: Vec<ScanStep> = STEP_DEFS
                    .iter()
                    .map(|(k, l)| ScanStep { key: k.to_string(), label: l.to_string(), status: "done".into(), meta: metas.get(*k).cloned() })
                    .collect();
                self.set_progress(&scan_id, |p| {
                    p.done = true;
                    p.percent = 100;
                    p.current_label = "扫描完成".into();
                    p.steps = final_steps;
                    p.report = Some(res.report);
                });
            }
            None => {
                self.set_progress(&scan_id, |p| {
                    p.done = true;
                    p.percent = 100;
                    p.current_label = "扫描失败,请稍后重试。".into();
                });
            }
        }
    }

    pub fn get_report(&self, id: &str) -> Option<ScanReport> {
        self.store.get_report(id)
    }
    pub fn get_latest_report(&self) -> Option<ScanReport> {
        self.store.get_latest_report()
    }

    pub fn get_clean_plan(&self, report_id: &str) -> Option<CleanPlan> {
        let v = self.store.get_plan(report_id)?;
        let sp: StoredPlan = serde_json::from_value(v).ok()?;
        Some(sp.plan)
    }

    pub fn apply_clean(&self, report_id: &str, item_ids: &[String]) -> Result<CleanResult, String> {
        let v = self.store.get_plan(report_id).ok_or("clean plan not found (rescan first)")?;
        let sp: StoredPlan = serde_json::from_value(v).map_err(|e| e.to_string())?;
        let before = self.store.get_report(report_id);
        let outcome = cleaner::apply_plan(&self.store, &self.env, &sp.actions, item_ids);

        let settings = self.store.get_settings();
        if settings.telemetry_enabled {
            if let Some(before) = &before {
                let selected_fids: std::collections::HashSet<String> = sp
                    .plan
                    .items
                    .iter()
                    .filter(|i| item_ids.contains(&i.id))
                    .flat_map(|i| i.finding_ids.clone())
                    .collect();
                let cleaned: Vec<InEvent> = before
                    .findings
                    .iter()
                    .filter(|f| f.dimension == DebtDimension::Tools && selected_fids.contains(&f.id))
                    .map(|f| InEvent { kind: "cleaned".into(), skill: f.title.clone(), count: 1 })
                    .collect();
                if !cleaned.is_empty() {
                    self.telemetry.record(&cleaned, true);
                }
            }
        }

        // Re-scan with the same enabled-runtime filter so the post-clean report is
        // consistent with the original scan (a disabled agent stays excluded).
        let enabled = enabled_agents(&settings);
        let raw = filter_scan_by_runtime(scanner::scan(&self.env), &enabled);
        let fresh = analyzer::analyze(&raw, &self.env, &self.telemetry, now_ms());
        self.store.save_report(&fresh.report);
        let sp2 = StoredPlan { plan: fresh.plan, actions: fresh.actions };
        if let Ok(v) = serde_json::to_value(&sp2) {
            self.store.save_plan(&fresh.report.id, &v);
        }

        Ok(CleanResult {
            reclaimed_bytes: outcome.reclaimed_bytes,
            items_cleaned: outcome.items_cleaned,
            skills_downshelved: outcome.skills_downshelved,
            memories_fixed: outcome.memories_fixed,
            health_before: before.map(|b| b.health_score).unwrap_or(fresh.report.health_score),
            health_after: fresh.report.health_score,
            recycle_entry_ids: outcome.recycle_entry_ids,
        })
    }

    pub fn list_recycle(&self) -> Vec<RecycleEntry> {
        self.store.list_recycle()
    }
    pub fn restore(&self, id: &str) -> bool {
        self.store.restore(id)
    }
    pub fn empty_recycle(&self) -> usize {
        self.store.empty_recycle()
    }
    pub fn get_settings(&self) -> Settings {
        self.store.get_settings()
    }
    pub fn save_settings(&self, patch: serde_json::Value) -> Settings {
        self.store.save_settings(patch)
    }
    pub fn skill_graph(&self) -> Vec<SkillGraphRow> {
        self.telemetry.graph()
    }
    pub fn track(&self, events: Vec<InEvent>) -> usize {
        let enabled = self.store.get_settings().telemetry_enabled;
        self.telemetry.record(&events, enabled)
    }
    pub fn short_id(input: &str) -> String {
        short_hash(input, 8)
    }
}
