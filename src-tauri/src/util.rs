//! Safe filesystem + hashing helpers (Rust port of ../src/core/util.ts).
//! Never follows symlinks, caps text reads, guards path containment.
use chrono::{SecondsFormat, TimeZone, Utc};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const MAX_TEXT_READ: u64 = 256 * 1024;

#[derive(Clone, Debug)]
pub struct SafeStat {
    pub path: PathBuf,
    pub size: u64,
    pub mtime_ms: f64,
    pub is_dir: bool,
    pub is_symlink: bool,
}

fn mtime_ms(meta: &fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// lstat without throwing; never follows symlinks.
pub fn stat_safe(p: &Path) -> Option<SafeStat> {
    let meta = fs::symlink_metadata(p).ok()?;
    Some(SafeStat {
        path: p.to_path_buf(),
        size: meta.len(),
        mtime_ms: mtime_ms(&meta),
        is_dir: meta.is_dir(),
        is_symlink: meta.file_type().is_symlink(),
    })
}

pub fn exists(p: &Path) -> bool {
    fs::symlink_metadata(p).is_ok()
}

pub struct Dirent {
    pub name: String,
    pub is_dir: bool,
    pub is_symlink: bool,
}

/// List directory entries; returns empty if the dir is missing, not a dir, or a symlink.
pub fn read_dirents(p: &Path) -> Vec<Dirent> {
    match stat_safe(p) {
        Some(s) if s.is_dir && !s.is_symlink => {}
        _ => return Vec::new(),
    }
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(p) {
        for entry in rd.flatten() {
            let ft = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            out.push(Dirent {
                name: entry.file_name().to_string_lossy().to_string(),
                is_dir: ft.is_dir(),
                is_symlink: ft.is_symlink(),
            });
        }
    }
    out
}

/// Read up to `max` bytes from the head of a file safely (never a symlink/dir,
/// never errors out). Unlike read_text_safe this reads a PREFIX of large files,
/// suiting reference counting in big session transcripts.
pub fn read_head_safe(p: &Path, max: u64) -> Option<String> {
    use std::io::Read;
    let st = stat_safe(p)?;
    if st.is_dir || st.is_symlink {
        return None;
    }
    let f = fs::File::open(p).ok()?;
    let mut buf = Vec::with_capacity(st.size.min(max) as usize);
    f.take(max).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

/// Read a small text file safely (size-capped, never a symlink/dir).
pub fn read_text_safe(p: &Path) -> Option<String> {
    let st = stat_safe(p)?;
    if st.is_dir || st.is_symlink || st.size > MAX_TEXT_READ {
        return None;
    }
    fs::read_to_string(p).ok()
}

/// Recursively walk a directory, capped, never following symlinks.
pub fn walk_files(root: &Path, max_entries: usize, max_depth: usize) -> Vec<SafeStat> {
    let mut out = Vec::new();
    match stat_safe(root) {
        Some(s) if s.is_dir && !s.is_symlink => {}
        _ => return out,
    }
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if out.len() >= max_entries {
            break;
        }
        for d in read_dirents(&dir) {
            if out.len() >= max_entries {
                break;
            }
            if d.is_symlink {
                continue;
            }
            let full = dir.join(&d.name);
            if d.is_dir {
                if depth < max_depth {
                    stack.push((full, depth + 1));
                }
            } else if let Some(st) = stat_safe(&full) {
                out.push(st);
            }
        }
    }
    out
}

#[derive(Clone, Debug)]
pub struct DirStats {
    pub bytes: u64,
    pub files: usize,
    pub newest_mtime_ms: f64,
    /// True when the walk hit its entry cap — bytes is then a lower bound.
    pub capped: bool,
}

/// Capped recursive size of a directory (never follows symlinks).
/// Mirrors TS `dirStats` (maxDepth 16; callers pass maxEntries, TS default 80000).
pub fn dir_stats(root: &Path, max_entries: usize) -> DirStats {
    let stats = walk_files(root, max_entries, 16);
    let mut bytes: u64 = 0;
    let mut newest: f64 = 0.0;
    for s in &stats {
        bytes += s.size;
        if s.mtime_ms > newest {
            newest = s.mtime_ms;
        }
    }
    DirStats { bytes, files: stats.len(), newest_mtime_ms: newest, capped: stats.len() >= max_entries }
}

pub fn sha256_hex(input: &str) -> String {
    let mut h = Sha256::new();
    h.update(input.as_bytes());
    hex::encode(h.finalize())
}

pub fn short_hash(input: &str, len: usize) -> String {
    let s = sha256_hex(input);
    s[..len.min(s.len())].to_string()
}

/// Path containment guard (lexical). True only if target resolves inside root.
pub fn is_within(root: &Path, target: &Path) -> bool {
    let r = normalize(root);
    let t = normalize(target);
    t == r || t.starts_with(&r)
}

/// Realpath-resolving containment guard (cannot be bypassed by a symlinked ancestor).
pub fn real_is_within(root: &Path, target: &Path) -> bool {
    let real_root = match fs::canonicalize(root) {
        Ok(p) => p,
        Err(_) => return false,
    };
    let parent = match target.parent() {
        Some(p) => p,
        None => return false,
    };
    let real_parent = match fs::canonicalize(parent) {
        Ok(p) => p,
        Err(_) => return false,
    };
    let base = target.file_name().map(|n| real_parent.join(n)).unwrap_or(real_parent);
    is_within(&real_root, &base)
}

/// Lexically normalize a path (resolve . and .. without touching the filesystem).
pub fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Stable anonymous device id from the primary MAC address (hashed). Never the raw MAC.
pub fn device_id_from_mac(salt: &str) -> String {
    let basis = mac_address::get_mac_address()
        .ok()
        .flatten()
        .map(|m| m.to_string())
        .filter(|s| s != "00:00:00:00:00:00")
        .unwrap_or_else(|| {
            std::env::var("HOSTNAME").unwrap_or_else(|_| "kempt-host".to_string())
        });
    let s = sha256_hex(&format!("{salt}:{basis}"));
    s[..24].to_string()
}

pub fn now_ms() -> f64 {
    Utc::now().timestamp_millis() as f64
}

pub fn iso_from_ms(ms: f64) -> String {
    let secs = (ms / 1000.0).floor() as i64;
    let nanos = ((ms - (secs as f64 * 1000.0)) * 1_000_000.0) as u32;
    Utc.timestamp_opt(secs, nanos)
        .single()
        .unwrap_or_else(Utc::now)
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn age_days(mtime_ms: f64, now: f64) -> f64 {
    (now - mtime_ms) / 86_400_000.0
}

/// Whether a numeric PID is alive (kill(pid, 0)).
pub fn pid_alive(pid: i32) -> bool {
    if pid <= 0 {
        return false;
    }
    let r = unsafe { libc::kill(pid, 0) };
    if r == 0 {
        return true;
    }
    // EPERM = exists but not signalable → alive
    std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

/// Display-safe relative path (strips a known home prefix to a "~label" form).
pub fn redact_path(full: &Path, homes: &[(String, PathBuf)]) -> String {
    for (label, dir) in homes {
        if is_within(dir, full) {
            if let Ok(rel) = full.strip_prefix(dir) {
                return format!("{}/{}", label, rel.to_string_lossy()).replace('\\', "/");
            }
        }
    }
    full.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default()
}

pub fn ensure_dir(p: &Path) {
    let _ = fs::create_dir_all(p);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dir_stats_sums_recursive_bytes_and_caps() {
        let td = tempfile::tempdir().unwrap();
        let root = td.path();
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::write(root.join("a/x.txt"), vec![0u8; 1000]).unwrap();
        fs::write(root.join("a/b/y.txt"), vec![0u8; 2048]).unwrap();
        let ds = dir_stats(root, 80000);
        assert_eq!(ds.bytes, 3048);
        assert_eq!(ds.files, 2);
        assert!(!ds.capped);
        assert!(ds.newest_mtime_ms > 0.0);
        // cap to 1 entry → lower-bound bytes, capped flag set
        let capped = dir_stats(root, 1);
        assert!(capped.capped);
        assert_eq!(capped.files, 1);
    }

    #[test]
    fn dir_stats_missing_dir_is_empty() {
        let ds = dir_stats(Path::new("/definitely/not/here-kempt-test"), 100);
        assert_eq!(ds.bytes, 0);
        assert_eq!(ds.files, 0);
        assert!(!ds.capped);
    }
}
