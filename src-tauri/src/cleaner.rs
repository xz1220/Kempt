//! Apply selected clean items — reversible move into the recycle bin (port of cleaner.ts).
use crate::analyzer::CleanAction;
use crate::env::KemptEnv;
use crate::store::Store;
use crate::util::{short_hash, stat_safe};
use std::cmp::Ordering;
use std::path::PathBuf;

pub struct ApplyOutcome {
    pub recycle_entry_ids: Vec<String>,
    pub reclaimed_bytes: u64,
    pub items_cleaned: usize,
    pub skills_downshelved: usize,
    pub memories_fixed: usize,
}

pub fn apply_plan(store: &Store, env: &KemptEnv, actions: &[CleanAction], selected: &[String]) -> ApplyOutcome {
    let allowed = vec![env.claude_home.clone(), env.codex_home.clone()];
    let mut entry_ids: Vec<String> = Vec::new();
    let mut bytes: u64 = 0;
    let mut items = 0usize;
    let mut skills = 0usize;
    let mut mems = 0usize;

    for id in selected {
        let action = match actions.iter().find(|a| &a.item_id == id) {
            Some(a) => a,
            None => continue,
        };
        if action.kind == "noop" {
            items += 1;
            continue;
        }
        let mut paths: Vec<PathBuf> = action.paths.iter().map(PathBuf::from).collect();
        if action.kind == "recycle-move-oldest" {
            let mut with: Vec<(PathBuf, f64)> = paths
                .iter()
                .filter_map(|p| stat_safe(p).map(|s| (p.clone(), s.mtime_ms)))
                .collect();
            with.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(Ordering::Equal));
            paths = with.into_iter().take(1).map(|x| x.0).collect();
        }
        if paths.is_empty() {
            continue;
        }
        let entry_id = format!(
            "rb-{}-{}",
            short_hash(&format!("{id}:{}", action.paths.join("|")), 10),
            entry_ids.len()
        );
        let name = format!("{} ×{}", action.label, paths.len());
        // Directory moves: lstat(dir).size is just the dirent, so pass the true
        // recursive size computed at scan time for an honest reclaimed-bytes count.
        match store.move_to_recycle(&entry_id, &name, &action.source, &paths, &allowed, action.size_bytes) {
            Ok(entry) => {
                bytes += entry.size_bytes.unwrap_or(0);
                entry_ids.push(entry.id);
                items += 1;
                if id == "ci-skills" {
                    skills += paths.len();
                }
                if id == "ci-stale-memory" || id == "ci-merge" {
                    mems += paths.len();
                }
            }
            Err(_) => {} // nothing eligible — skip safely
        }
    }

    ApplyOutcome {
        recycle_entry_ids: entry_ids,
        reclaimed_bytes: bytes,
        items_cleaned: items,
        skills_downshelved: skills,
        memories_fixed: mems,
    }
}
