//! On-disk persistence + reversible recycle bin (Rust port of store.ts).
use crate::env::KemptEnv;
use crate::types::*;
use crate::util::*;
use chrono::DateTime;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[derive(Serialize, Deserialize, Clone)]
struct RecycledFile {
    backup_path: String,
    original_path: String,
    is_dir: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RecycleRecord {
    id: String,
    name: String,
    source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    size_bytes: Option<u64>,
    deleted_at: String,
    expires_at: String,
    restorable: bool,
    items: Vec<RecycledFile>,
}

fn to_entry(r: &RecycleRecord) -> RecycleEntry {
    RecycleEntry {
        id: r.id.clone(),
        name: r.name.clone(),
        source: r.source.clone(),
        size_bytes: r.size_bytes,
        deleted_at: r.deleted_at.clone(),
        expires_at: r.expires_at.clone(),
        restorable: r.restorable,
    }
}

pub struct Store {
    pub env: KemptEnv,
    reports_dir: PathBuf,
    recycle_dir: PathBuf,
    recycle_index: PathBuf,
    settings_path: PathBuf,
}

impl Store {
    pub fn new(env: KemptEnv) -> Self {
        let reports_dir = env.data_dir.join("reports");
        let recycle_dir = env.data_dir.join("recycle");
        ensure_dir(&env.data_dir);
        ensure_dir(&reports_dir);
        ensure_dir(&recycle_dir);
        let recycle_index = recycle_dir.join("index.json");
        let settings_path = env.data_dir.join("settings.json");
        Store { env, reports_dir, recycle_dir, recycle_index, settings_path }
    }

    fn read_json<T: for<'de> Deserialize<'de>>(&self, p: &Path) -> Option<T> {
        let s = fs::read_to_string(p).ok()?;
        serde_json::from_str(&s).ok()
    }

    fn write_json<T: Serialize>(&self, p: &Path, v: &T) -> std::io::Result<()> {
        if !is_within(&self.env.data_dir, p) {
            return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "outside data dir"));
        }
        if let Some(parent) = p.parent() {
            ensure_dir(parent);
        }
        fs::write(p, serde_json::to_string_pretty(v).unwrap_or_else(|_| "null".into()))
    }

    // ---- settings ----
    pub fn get_settings(&self) -> Settings {
        let mut s: Settings = self.read_json(&self.settings_path).unwrap_or_default();
        s.read_only_default = true;
        s.local_only = true;
        if s.runtimes.is_empty() {
            s.runtimes = Settings::default().runtimes;
        }
        s
    }

    pub fn save_settings(&self, patch: serde_json::Value) -> Settings {
        let cur = self.get_settings();
        let mut cur_v = serde_json::to_value(&cur).unwrap_or_default();
        if let (Some(obj), Some(pobj)) = (cur_v.as_object_mut(), patch.as_object()) {
            for (k, v) in pobj {
                obj.insert(k.clone(), v.clone());
            }
        }
        let mut next: Settings = serde_json::from_value(cur_v).unwrap_or(cur);
        next.read_only_default = true;
        next.local_only = true;
        let _ = self.write_json(&self.settings_path, &next);
        next
    }

    // ---- reports ----
    pub fn save_report(&self, r: &ScanReport) {
        let _ = self.write_json(&self.reports_dir.join(format!("{}.json", r.id)), r);
        let _ = self.write_json(&self.reports_dir.join("latest.json"), &serde_json::json!({ "id": r.id }));
    }
    pub fn get_report(&self, id: &str) -> Option<ScanReport> {
        if !valid_id(id) {
            return None;
        }
        self.read_json(&self.reports_dir.join(format!("{}.json", id)))
    }
    pub fn get_latest_report(&self) -> Option<ScanReport> {
        let v: serde_json::Value = self.read_json(&self.reports_dir.join("latest.json"))?;
        let id = v.get("id")?.as_str()?;
        self.get_report(id)
    }
    pub fn save_plan(&self, report_id: &str, payload: &serde_json::Value) {
        if !valid_id(report_id) {
            return;
        }
        let _ = self.write_json(&self.reports_dir.join(format!("{}.actions.json", report_id)), payload);
    }
    pub fn get_plan(&self, report_id: &str) -> Option<serde_json::Value> {
        if !valid_id(report_id) {
            return None;
        }
        self.read_json(&self.reports_dir.join(format!("{}.actions.json", report_id)))
    }

    // ---- recycle bin ----
    fn read_recycle(&self) -> Vec<RecycleRecord> {
        self.read_json(&self.recycle_index).unwrap_or_default()
    }
    fn write_recycle(&self, recs: &Vec<RecycleRecord>) {
        let _ = self.write_json(&self.recycle_index, recs);
    }
    pub fn list_recycle(&self) -> Vec<RecycleEntry> {
        self.read_recycle().iter().map(to_entry).collect()
    }

    pub fn move_to_recycle(
        &self,
        id: &str,
        name: &str,
        source: &str,
        original_paths: &[PathBuf],
        allowed_roots: &[PathBuf],
        size_bytes: Option<u64>,
    ) -> Result<RecycleEntry, String> {
        if !valid_id(id) {
            return Err("invalid recycle id".into());
        }
        let entry_dir = self.recycle_dir.join(id);
        if !is_within(&self.recycle_dir, &entry_dir) {
            return Err("invalid recycle id".into());
        }
        ensure_dir(&entry_dir);
        let mut items: Vec<RecycledFile> = Vec::new();
        let mut bytes: u64 = 0;
        for (i, orig) in original_paths.iter().enumerate() {
            let resolved = normalize(orig);
            let st = match stat_safe(&resolved) {
                Some(s) => s,
                None => continue,
            };
            if st.is_symlink {
                continue;
            }
            if !allowed_roots.iter().any(|r| is_within(r, &resolved)) {
                continue;
            }
            let base = resolved
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "item".into());
            let backup = entry_dir.join(format!("{}-{}", i, base));
            if let Err(e) = fs::rename(&resolved, &backup) {
                for it in &items {
                    let _ = fs::rename(&it.backup_path, &it.original_path);
                }
                let _ = fs::remove_dir_all(&entry_dir);
                return Err(format!("rename failed: {e}"));
            }
            bytes += st.size;
            items.push(RecycledFile {
                backup_path: backup.to_string_lossy().to_string(),
                original_path: resolved.to_string_lossy().to_string(),
                is_dir: st.is_dir,
            });
        }
        if items.is_empty() {
            let _ = fs::remove_dir_all(&entry_dir);
            return Err("nothing eligible to recycle".into());
        }
        let now = now_ms();
        let retention = self.get_settings().recycle_retention_days as f64;
        let rec = RecycleRecord {
            id: id.into(),
            name: name.into(),
            source: source.into(),
            size_bytes: Some(size_bytes.unwrap_or(bytes)),
            deleted_at: iso_from_ms(now),
            expires_at: iso_from_ms(now + retention * 86_400_000.0),
            restorable: true,
            items,
        };
        let entry = to_entry(&rec);
        let mut recs = self.read_recycle();
        recs.insert(0, rec);
        self.write_recycle(&recs);
        Ok(entry)
    }

    pub fn restore(&self, id: &str) -> bool {
        let mut recs = self.read_recycle();
        let idx = match recs.iter().position(|r| r.id == id) {
            Some(i) => i,
            None => return false,
        };
        let rec = recs[idx].clone();
        let mut restored = 0;
        for it in &rec.items {
            let orig = PathBuf::from(&it.original_path);
            let backup = PathBuf::from(&it.backup_path);
            if exists(&orig) || !exists(&backup) {
                continue;
            }
            if let Some(p) = orig.parent() {
                ensure_dir(p);
            }
            if fs::rename(&backup, &orig).is_ok() {
                restored += 1;
            }
        }
        let dir = self.recycle_dir.join(&rec.id);
        if is_within(&self.recycle_dir, &dir) && exists(&dir) {
            if let Ok(rd) = fs::read_dir(&dir) {
                if rd.count() == 0 {
                    let _ = fs::remove_dir_all(&dir);
                }
            }
        }
        recs.remove(idx);
        self.write_recycle(&recs);
        restored > 0
    }

    pub fn empty_recycle(&self) -> usize {
        let recs = self.read_recycle();
        let mut removed = 0;
        for rec in &recs {
            let dir = self.recycle_dir.join(&rec.id);
            if is_within(&self.recycle_dir, &dir) && exists(&dir) {
                let _ = fs::remove_dir_all(&dir);
                removed += 1;
            }
        }
        self.write_recycle(&Vec::new());
        removed
    }

    pub fn sweep_expired(&self, now: f64) -> usize {
        let recs = self.read_recycle();
        let mut keep: Vec<RecycleRecord> = Vec::new();
        let mut removed = 0;
        for rec in recs {
            let exp = DateTime::parse_from_rfc3339(&rec.expires_at)
                .map(|d| d.timestamp_millis() as f64)
                .unwrap_or(f64::MAX);
            if exp <= now {
                let dir = self.recycle_dir.join(&rec.id);
                if is_within(&self.recycle_dir, &dir) && exists(&dir) {
                    let _ = fs::remove_dir_all(&dir);
                }
                removed += 1;
            } else {
                keep.push(rec);
            }
        }
        if removed > 0 {
            self.write_recycle(&keep);
        }
        removed
    }
}
