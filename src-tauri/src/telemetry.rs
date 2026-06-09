//! Anonymous, opt-in telemetry (Rust port of telemetry.ts).
//! Only kept/cleaned/invocation signals + a hashed MAC device id ever leave the machine.
use crate::env::KemptEnv;
use crate::types::SkillGraphRow;
use crate::util::{device_id_from_mac, ensure_dir, is_within, sha256_hex};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;

const PUBLIC_SKILLS: &[&str] = &[
    "office-hours", "qa", "ship", "investigate", "review", "codex", "health", "plan", "retro",
    "document-release", "markdown-to-pdf", "make-pdf",
];

struct Seed {
    skill: &'static str,
    hashed: bool,
    kept: i64,
    cleaned: i64,
    invocations: i64,
    devices: usize,
}

const SEED: &[Seed] = &[
    Seed { skill: "office-hours", hashed: false, kept: 88, cleaned: 12, invocations: 2100, devices: 100 },
    Seed { skill: "qa", hashed: false, kept: 81, cleaned: 19, invocations: 1640, devices: 96 },
    Seed { skill: "ship", hashed: false, kept: 79, cleaned: 21, invocations: 1320, devices: 90 },
    Seed { skill: "review", hashed: false, kept: 74, cleaned: 26, invocations: 980, devices: 84 },
    Seed { skill: "markdown-to-pdf", hashed: false, kept: 6, cleaned: 94, invocations: 40, devices: 70 },
    Seed { skill: "make-pdf", hashed: false, kept: 9, cleaned: 91, invocations: 55, devices: 64 },
];

pub fn is_public_skill(name: &str) -> bool {
    PUBLIC_SKILLS.contains(&name.to_lowercase().as_str())
}

/// Plaintext for public skills, hashed otherwise.
pub fn mask_skill(name: &str) -> (String, bool) {
    if is_public_skill(name) {
        (name.to_lowercase(), false)
    } else {
        (format!("h:{}", &sha256_hex(name)[..12]), true)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredEvent {
    device_id: String,
    ts: String,
    #[serde(rename = "type")]
    kind: String,
    skill: String,
    hashed: bool,
    count: i64,
}

pub struct InEvent {
    pub kind: String,
    pub skill: String,
    pub count: i64,
}

pub struct Telemetry {
    dir: PathBuf,
    events_path: PathBuf,
    pub device_id: String,
}

impl Telemetry {
    pub fn new(env: &KemptEnv) -> Self {
        let dir = env.data_dir.join("telemetry");
        ensure_dir(&dir);
        let events_path = dir.join("events.jsonl");
        Telemetry { dir, events_path, device_id: device_id_from_mac("kempt-v1") }
    }

    /// Record events only when enabled; custom skill names are hashed.
    pub fn record(&self, events: &[InEvent], enabled: bool) -> usize {
        if !enabled || events.is_empty() {
            return 0;
        }
        if !is_within(&self.dir, &self.events_path) {
            return 0;
        }
        let ts = crate::util::iso_from_ms(crate::util::now_ms());
        let mut lines = String::new();
        let mut n = 0;
        for e in events {
            let (skill, hashed) = mask_skill(&e.skill);
            let stored = StoredEvent {
                device_id: self.device_id.clone(),
                ts: ts.clone(),
                kind: e.kind.clone(),
                skill,
                hashed,
                count: if e.count > 0 { e.count } else { 1 },
            };
            if let Ok(s) = serde_json::to_string(&stored) {
                lines.push_str(&s);
                lines.push('\n');
                n += 1;
            }
        }
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&self.events_path) {
            let _ = f.write_all(lines.as_bytes());
        }
        n
    }

    fn read_events(&self) -> Vec<StoredEvent> {
        std::fs::read_to_string(&self.events_path)
            .unwrap_or_default()
            .lines()
            .filter(|l| !l.is_empty())
            .filter_map(|l| serde_json::from_str::<StoredEvent>(l).ok())
            .collect()
    }

    pub fn graph(&self) -> Vec<SkillGraphRow> {
        struct Agg {
            hashed: bool,
            kept: i64,
            cleaned: i64,
            inv: i64,
            devices: HashSet<String>,
        }
        let mut map: HashMap<String, Agg> = HashMap::new();
        for s in SEED {
            let a = map.entry(s.skill.to_string()).or_insert(Agg {
                hashed: s.hashed,
                kept: 0,
                cleaned: 0,
                inv: 0,
                devices: HashSet::new(),
            });
            a.kept += s.kept;
            a.cleaned += s.cleaned;
            a.inv += s.invocations;
            for i in 0..s.devices {
                a.devices.insert(format!("seed-{}-{}", s.skill, i));
            }
        }
        for e in self.read_events() {
            let a = map.entry(e.skill.clone()).or_insert(Agg {
                hashed: e.hashed,
                kept: 0,
                cleaned: 0,
                inv: 0,
                devices: HashSet::new(),
            });
            match e.kind.as_str() {
                "kept" => a.kept += e.count,
                "cleaned" => a.cleaned += e.count,
                "invocation" => a.inv += e.count,
                _ => {}
            }
            a.devices.insert(e.device_id.clone());
        }
        let mut rows: Vec<SkillGraphRow> = map
            .into_iter()
            .map(|(skill, a)| {
                let denom = a.kept + a.cleaned;
                SkillGraphRow {
                    skill,
                    hashed: a.hashed,
                    kept_count: a.kept,
                    cleaned_count: a.cleaned,
                    invocation_count: a.inv,
                    devices: a.devices.len(),
                    retention_rate: if denom > 0 { a.kept as f64 / denom as f64 } else { 0.0 },
                }
            })
            .collect();
        rows.sort_by(|a, b| b.invocation_count.cmp(&a.invocation_count));
        rows
    }

    /// Best-estimate retention rate (0..1) for a skill.
    pub fn get_retention(&self, skill_name: &str) -> (f64, bool) {
        let (masked, _) = mask_skill(skill_name);
        if let Some(row) = self.graph().into_iter().find(|r| r.skill == masked) {
            if row.kept_count + row.cleaned_count >= 10 {
                return (row.retention_rate, true);
            }
        }
        if is_public_skill(skill_name) {
            return (0.7, false);
        }
        let h = i64::from_str_radix(&sha256_hex(skill_name)[..4], 16).unwrap_or(0) as f64 / 65535.0;
        (0.05 + h * 0.4, false)
    }
}
