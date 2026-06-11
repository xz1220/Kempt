//! Read-only scan of both agents' local state (Rust port of scanner.ts).
//! Never reads secret files; never follows symlinks; caps text reads.
use crate::env::KemptEnv;
use crate::types::{Agent, RuntimeInfo, SkillKind};
use crate::util::*;
use regex::Regex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// A junk directory found inside a skill (deps/VCS caches the agent never reads).
#[derive(Clone)]
pub struct SkillJunkDir {
    pub name: String,
    pub path: PathBuf,
    pub size_bytes: u64,
}

pub struct RawSkill {
    pub agent: Agent,
    pub name: String,
    pub path: PathBuf,
    pub kind: SkillKind,
    pub frontmatter_tokens: usize,
    pub mtime_ms: f64,
    pub size_bytes: u64,
    /// True recursive size of the skill directory (capped walk).
    pub dir_size_bytes: u64,
    pub junk_dirs: Vec<SkillJunkDir>,
}

pub struct RawMemory {
    pub agent: Agent,
    pub name: String,
    pub path: PathBuf,
    pub project_root: Option<PathBuf>,
    pub mtime_ms: f64,
    pub size_bytes: u64,
    pub title: String,
    /// Relative paths referenced from the body.
    pub references: Vec<String>,
    pub dead_references: Vec<String>,
}

pub struct RawSession {
    pub agent: Agent,
    pub path: PathBuf,
    pub mtime_ms: f64,
    pub size_bytes: u64,
}

pub struct RawJunk {
    pub agent: Agent,
    pub kind: String,
    pub label: String,
    pub path: PathBuf,
    pub mtime_ms: f64,
    pub size_bytes: u64,
    pub pid_alive: Option<bool>,
}

pub struct RawDirective {
    pub source: String,
    pub scope: String,
    pub path: PathBuf,
    pub text: String,
}

/// Transcript-reference stats for one named item. Counts only — never content.
pub struct RefStats {
    /// Word-boundary mentions across recent transcripts (MemoryOS N_visit).
    pub count: u64,
    /// Distinct transcript files mentioning it (MemoryOS L_interaction).
    pub sessions: u64,
    /// mtime of the newest mentioning transcript (proxy for "last actually used").
    pub last_seen_ms: f64,
}

pub struct RawScan {
    pub runtimes: Vec<RuntimeInfo>,
    pub project_count: i64,
    pub skills: Vec<RawSkill>,
    pub memories: Vec<RawMemory>,
    pub sessions: Vec<RawSession>,
    pub junk: Vec<RawJunk>,
    pub directives: Vec<RawDirective>,
    /// Skill-name → usage evidence from recent session transcripts (read-only, capped).
    pub skill_refs: HashMap<String, RefStats>,
    pub errors: Vec<String>,
}

// Usage-evidence pass caps: bounded work, and transcript content is never stored.
const REF_SCAN_MAX_FILES: usize = 20;
const REF_SCAN_MAX_AGE_DAYS: f64 = 30.0;
const REF_SCAN_HEAD_BYTES: u64 = 512 * 1024;

/// Count word-boundary mentions of each skill name in the newest recent transcripts —
/// the "was it actually used?" signal behind the heat score (mirrors scanner.ts).
fn scan_skill_refs(sessions: &[RawSession], skills: &[RawSkill], now: f64) -> HashMap<String, RefStats> {
    let mut out: HashMap<String, RefStats> = HashMap::new();
    if skills.is_empty() {
        return out;
    }
    let mut recent: Vec<&RawSession> = sessions
        .iter()
        .filter(|s| age_days(s.mtime_ms, now) <= REF_SCAN_MAX_AGE_DAYS)
        .collect();
    recent.sort_by(|a, b| b.mtime_ms.partial_cmp(&a.mtime_ms).unwrap_or(std::cmp::Ordering::Equal));
    recent.truncate(REF_SCAN_MAX_FILES);
    if recent.is_empty() {
        return out;
    }
    let patterns: Vec<(String, Regex)> = skills
        .iter()
        .filter_map(|s| {
            Regex::new(&format!(r"(?:^|[^\w-]){}(?:[^\w-]|$)", regex::escape(&s.name)))
                .ok()
                .map(|re| (s.name.clone(), re))
        })
        .collect();
    for sess in recent {
        let Some(head) = read_head_safe(&sess.path, REF_SCAN_HEAD_BYTES) else { continue };
        for (name, re) in &patterns {
            let hits = re.find_iter(&head).count() as u64;
            if hits == 0 {
                continue;
            }
            let e = out.entry(name.clone()).or_insert(RefStats { count: 0, sessions: 0, last_seen_ms: 0.0 });
            e.count += hits;
            e.sessions += 1;
            if sess.mtime_ms > e.last_seen_ms {
                e.last_seen_ms = sess.mtime_ms;
            }
        }
    }
    out
}

// Only EXPLICIT links count as references: [[wiki-links]] and markdown link targets.
// Bare filename-looking tokens in prose ("update package.json") are mentions, not
// links — treating them as references produced a wall of false dead-link findings.
fn link_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[\[([^\]\n]+)\]\]|\]\(([^)\s]+)\)").unwrap())
}
fn fm_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)^---\n(.*?)\n---").unwrap())
}

/// Resolve Claude's encoded project dir name back to a real cwd. The encoding is lossy:
/// every `/`, `-` and `.` in the original path becomes `-`, so `repos/open-dynamic-workflows`
/// and `repos/open/dynamic/workflows` encode identically. We DFS over the separator choices,
/// pruning on directory existence, and only call a project "gone" when the whole (bounded)
/// search space is exhausted — budget overrun returns "unknown", never "gone".
/// Returns (resolved, confidently_missing). Mirrors TS `resolveEncodedCwd`.
pub fn resolve_encoded_cwd(name: &str, budget_steps: usize) -> (Option<PathBuf>, bool) {
    if !name.starts_with('-') {
        return (None, false);
    }
    let segs: Vec<&str> = name.split('-').skip(1).collect(); // leading '-' is the root '/'
    if segs.is_empty() {
        return (None, false);
    }
    struct Dfs<'a> {
        segs: &'a [&'a str],
        steps: usize,
        budget: usize,
        exhausted: bool,
        seen: std::collections::HashSet<String>,
    }
    impl Dfs<'_> {
        fn run(&mut self, prefix: &str, pending: &str, i: usize) -> Option<String> {
            let prev = self.steps;
            self.steps += 1;
            if prev > self.budget {
                self.exhausted = true;
                return None;
            }
            let key = format!("{prefix} {pending} {i}");
            if !self.seen.insert(key) {
                return None;
            }
            if i == self.segs.len() {
                let full = format!("{prefix}/{pending}");
                return if !pending.is_empty() && exists(Path::new(&full)) { Some(full) } else { None };
            }
            let s = self.segs[i];
            // 1) commit pending as a directory segment ('/' separator) — prune on existence
            if !pending.is_empty() {
                let dir = format!("{prefix}/{pending}");
                if exists(Path::new(&dir)) {
                    if let Some(r) = self.run(&dir, s, i + 1) {
                        return Some(r);
                    }
                }
            }
            // 2) the '-' was a literal hyphen in the name
            if let Some(r) = self.run(prefix, &format!("{pending}-{s}"), i + 1) {
                return Some(r);
            }
            // 3) the '-' was a '.' in the name (e.g. `.claude` → `--claude`)
            self.run(prefix, &format!("{pending}.{s}"), i + 1)
        }
    }
    let mut d = Dfs { segs: &segs, steps: 0, budget: budget_steps, exhausted: false, seen: Default::default() };
    let resolved = d.run("", segs[0], 1);
    let confidently_missing = resolved.is_none() && !d.exhausted;
    (resolved.map(PathBuf::from), confidently_missing)
}

pub const RESOLVE_BUDGET_STEPS: usize = 20000;

fn count_frontmatter_tokens(text: Option<&str>) -> usize {
    let text = match text {
        Some(t) => t,
        None => return 0,
    };
    let block: String = match fm_regex().captures(text) {
        Some(c) => c.get(1).map(|m| m.as_str().to_string()).unwrap_or_default(),
        None => text.chars().take(400).collect(),
    };
    (block.len() + 3) / 4
}

fn first_heading(text: Option<&str>) -> String {
    let text = match text {
        Some(t) => t,
        None => return String::new(),
    };
    let body = match fm_regex().find(text) {
        Some(m) => &text[m.end()..],
        None => text,
    };
    for line in body.lines() {
        let l = line.trim();
        if let Some(rest) = l.strip_prefix("# ") {
            return rest.trim().chars().take(80).collect();
        }
        if let Some(rest) = l.strip_prefix("name:") {
            return rest.trim().chars().take(80).collect();
        }
    }
    body.trim().lines().next().unwrap_or("").trim().chars().take(80).collect()
}

// Mirrors TS looksLikeUrl: /^https?:|^mailto:|^[a-z]+:\/\//i
fn looks_like_url(s: &str) -> bool {
    let l = s.to_ascii_lowercase();
    if l.starts_with("http:") || l.starts_with("https:") || l.starts_with("mailto:") {
        return true;
    }
    match l.find("://") {
        Some(pos) => pos > 0 && l[..pos].chars().all(|c| c.is_ascii_alphabetic()),
        None => false,
    }
}

// Mirrors TS /\.[a-z0-9]{1,5}$/i — ends with a dot + 1-5 alphanumeric chars.
fn has_short_ext(s: &str) -> bool {
    match s.rsplit_once('.') {
        Some((_, ext)) => {
            !ext.is_empty() && ext.len() <= 5 && ext.chars().all(|c| c.is_ascii_alphanumeric())
        }
        None => false,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum LinkKind {
    /// [[name]] (slug-style, dangling allowed by convention)
    Wiki,
    /// [text](target)
    Path,
}

#[derive(Clone, Debug)]
pub struct ExtractedLink {
    pub target: String,
    pub kind: LinkKind,
}

/// Mirrors TS `extractLinks`: explicit wiki + markdown link targets only,
/// anchors and stray brackets trimmed; urls/absolute/~/.. rejected.
pub fn extract_links(text: &str) -> Vec<ExtractedLink> {
    let mut seen: std::collections::HashSet<String> = Default::default();
    let mut out: Vec<ExtractedLink> = Vec::new();
    for cap in link_regex().captures_iter(text) {
        let kind = if cap.get(1).is_some() { LinkKind::Wiki } else { LinkKind::Path };
        let raw = cap.get(1).or_else(|| cap.get(2)).map(|m| m.as_str()).unwrap_or("");
        // Trim anchors and stray brackets (e.g. the [[[name]]] typo nests one level).
        let r = raw
            .split('#')
            .next()
            .unwrap_or("")
            .trim_matches(|c| c == '[' || c == ']')
            .trim()
            .to_string();
        if r.is_empty() || r.len() >= 120 || looks_like_url(&r) || seen.contains(&r) {
            continue;
        }
        // Only keep safe relative references. Reject absolute paths and parent
        // traversal so a reference can never expose a real absolute path downstream.
        if Path::new(&r).is_absolute() || r.starts_with('~') {
            continue;
        }
        if r.split(['/', '\\']).any(|seg| seg == "..") {
            continue;
        }
        seen.insert(r.clone());
        out.push(ExtractedLink { target: r, kind });
    }
    out
}

/// Back-compat helper: all linked refs (wiki + path) as plain strings.
pub fn extract_references(text: &str) -> Vec<String> {
    extract_links(text).into_iter().map(|l| l.target).collect()
}

// Directories inside a skill the agent never reads but the disk pays for.
const SKILL_JUNK_DIR_NAMES: [&str; 5] = ["node_modules", ".git", ".venv", "__pycache__", ".cache"];

/// Find junk dirs (deps/VCS/caches) up to 3 levels deep inside a skill directory.
fn find_skill_junk_dirs(skill_path: &Path) -> Vec<SkillJunkDir> {
    fn walk(dir: &Path, depth: usize, out: &mut Vec<SkillJunkDir>) {
        if depth > 3 {
            return;
        }
        for d in read_dirents(dir) {
            if !d.is_dir || d.is_symlink {
                continue;
            }
            let full = dir.join(&d.name);
            if SKILL_JUNK_DIR_NAMES.contains(&d.name.as_str()) {
                out.push(SkillJunkDir { name: d.name.clone(), path: full.clone(), size_bytes: dir_stats(&full, 80000).bytes });
            } else if !d.name.starts_with('.') {
                walk(&full, depth + 1, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(skill_path, 1, &mut out);
    out
}

fn scan_skills(root: &Path, agent: Agent) -> Vec<RawSkill> {
    let mut out = Vec::new();
    let skills_dir = root.join("skills");
    if !exists(&skills_dir) {
        return out;
    }
    for d in read_dirents(&skills_dir) {
        if d.is_symlink || !d.is_dir || d.name.starts_with('.') {
            continue;
        }
        let skill_path = skills_dir.join(&d.name);
        let md = ["SKILL.md", "skill.md"]
            .iter()
            .map(|f| skill_path.join(f))
            .find(|p| exists(p));
        let st = stat_safe(md.as_deref().unwrap_or(&skill_path));
        let st = match st {
            Some(s) => s,
            None => continue,
        };
        let text = md.as_deref().and_then(read_text_safe);
        out.push(RawSkill {
            agent,
            name: d.name.clone(),
            kind: SkillKind::Skill,
            frontmatter_tokens: count_frontmatter_tokens(text.as_deref()),
            mtime_ms: st.mtime_ms,
            size_bytes: st.size,
            dir_size_bytes: dir_stats(&skill_path, 80000).bytes,
            junk_dirs: find_skill_junk_dirs(&skill_path),
            path: skill_path,
        });
    }
    out
}

fn scan_claude_memories(claude_home: &Path) -> (Vec<RawMemory>, i64) {
    let mut memories = Vec::new();
    let projects_dir = claude_home.join("projects");
    let project_dirs: Vec<_> = read_dirents(&projects_dir)
        .into_iter()
        .filter(|d| d.is_dir && !d.is_symlink)
        .collect();
    let project_count = project_dirs.len() as i64;
    for pd in &project_dirs {
        let mem_dir = projects_dir.join(&pd.name).join("memory");
        if !exists(&mem_dir) {
            continue;
        }
        let project_root = resolve_encoded_cwd(&pd.name, RESOLVE_BUDGET_STEPS).0;
        for f in read_dirents(&mem_dir) {
            if f.is_symlink || f.is_dir || !f.name.ends_with(".md") {
                continue;
            }
            let full = mem_dir.join(&f.name);
            let st = match stat_safe(&full) {
                Some(s) => s,
                None => continue,
            };
            let text = read_text_safe(&full);
            let links = text.as_deref().map(extract_links).unwrap_or_default();
            let references: Vec<String> = links.iter().map(|l| l.target.clone()).collect();
            // Only explicit markdown PATH links can be dead: they point at concrete files.
            // Dangling [[wiki-links]] are excluded by convention — memory systems use them
            // as "note to write later" markers, so flagging them is pure noise.
            // A path link is dead only if it resolves NOWHERE: not next to the memory
            // file, not under the project root (extensionless targets also try `.md`).
            let mut bases: Vec<PathBuf> = vec![mem_dir.clone()];
            if let Some(root) = &project_root {
                bases.push(root.clone());
            }
            let dead_references: Vec<String> = links
                .iter()
                .filter(|l| l.kind == LinkKind::Path)
                .map(|l| l.target.clone())
                .filter(|r| {
                    let mut candidates: Vec<PathBuf> = bases.iter().map(|b| normalize(&b.join(r))).collect();
                    if !has_short_ext(r) {
                        candidates.extend(bases.iter().map(|b| normalize(&b.join(format!("{r}.md")))));
                    }
                    !candidates.iter().any(|c| exists(c))
                })
                .collect();
            memories.push(RawMemory {
                agent: Agent::ClaudeCode,
                name: f.name.clone(),
                path: full,
                project_root: project_root.clone(),
                mtime_ms: st.mtime_ms,
                size_bytes: st.size,
                title: first_heading(text.as_deref()),
                references,
                dead_references,
            });
        }
    }
    (memories, project_count)
}

fn scan_sessions(dirs: &[(Agent, PathBuf)]) -> Vec<RawSession> {
    let mut out = Vec::new();
    for (agent, dir) in dirs {
        if !exists(dir) {
            continue;
        }
        for st in walk_files(dir, 20000, 8) {
            if st.path.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                out.push(RawSession {
                    agent: *agent,
                    path: st.path.clone(),
                    mtime_ms: st.mtime_ms,
                    size_bytes: st.size,
                });
            }
        }
    }
    out
}

// An orphan project dir must have been quiet this long before we call it residue —
// a worktree deleted minutes ago may still have a live session writing into it.
pub const ORPHAN_MIN_AGE_DAYS: f64 = 3.0;

/// Project dirs in ~/.claude/projects whose original cwd no longer exists (deleted
/// repos, temp worktrees, agent-fanout workspaces). Their transcripts and memory can
/// never be resumed against the missing path — pure residue. Only flagged when the
/// encoded-name resolution is CONFIDENT the path is gone (see resolve_encoded_cwd).
fn scan_orphan_projects(claude_home: &Path) -> Vec<RawJunk> {
    let mut out = Vec::new();
    let projects_dir = claude_home.join("projects");
    let now = crate::util::now_ms();
    for pd in read_dirents(&projects_dir) {
        if !pd.is_dir || pd.is_symlink {
            continue;
        }
        let (resolved, confidently_missing) = resolve_encoded_cwd(&pd.name, RESOLVE_BUDGET_STEPS);
        if resolved.is_some() || !confidently_missing {
            continue;
        }
        let full = projects_dir.join(&pd.name);
        let ds = dir_stats(&full, 20000);
        if ds.files == 0 || age_days(ds.newest_mtime_ms, now) <= ORPHAN_MIN_AGE_DAYS {
            continue;
        }
        out.push(RawJunk {
            agent: Agent::ClaudeCode,
            kind: "orphan-project".into(),
            label: "孤儿项目残留".into(),
            path: full,
            mtime_ms: ds.newest_mtime_ms,
            size_bytes: ds.bytes,
            pid_alive: None,
        });
    }
    out
}

// Mirrors TS parseInt on a trimmed string: optional sign + leading digits.
fn parse_int_prefix(s: &str) -> Option<i32> {
    let t = s.trim();
    let (neg, rest) = match t.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, t.strip_prefix('+').unwrap_or(t)),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    digits.parse::<i32>().ok().map(|v| if neg { -v } else { v })
}

fn scan_junk(env: &KemptEnv) -> Vec<RawJunk> {
    let mut out = Vec::new();
    fn add(out: &mut Vec<RawJunk>, agent: Agent, kind: &str, label: &str, st: &SafeStat, pa: Option<bool>) {
        out.push(RawJunk {
            agent,
            kind: kind.to_string(),
            label: label.to_string(),
            path: st.path.clone(),
            mtime_ms: st.mtime_ms,
            size_bytes: st.size,
            pid_alive: pa,
        });
    }
    fn add_tree(out: &mut Vec<RawJunk>, agent: Agent, kind: &str, label: &str, dir: &Path, max_entries: usize) {
        for st in walk_files(dir, max_entries, 12) {
            add(out, agent, kind, label, &st, None);
        }
    }

    // Codex logs + caches + dead daemon PIDs
    add_tree(&mut out, Agent::Codex, "log", "Codex 日志", &env.codex_home.join("log"), 5000);
    add_tree(&mut out, Agent::Codex, "cache", "Codex 缓存", &env.codex_home.join("cache"), 5000);
    let daemon = env.codex_home.join("app-server-daemon");
    for d in read_dirents(&daemon) {
        if !d.name.ends_with(".pid") {
            continue;
        }
        let full = daemon.join(&d.name);
        if let Some(st) = stat_safe(&full) {
            let pid = read_text_safe(&full).as_deref().and_then(parse_int_prefix);
            add(&mut out, Agent::Codex, "dead-pid", "残留 PID 文件", &st, Some(pid.map(pid_alive).unwrap_or(false)));
        }
    }

    // Codex cold data: explicitly archived sessions, generated media, recordings
    add_tree(&mut out, Agent::Codex, "archived-session", "已归档会话", &env.codex_home.join("archived_sessions"), 20000);
    add_tree(&mut out, Agent::Codex, "media", "生成的图片", &env.codex_home.join("generated_images"), 20000);
    add_tree(&mut out, Agent::Codex, "media", "Computer-Use 录屏", &env.codex_home.join("computer-use"), 20000);

    // Codex root-level sqlite families (logs/state/...). REPORT-ONLY: a live codex
    // process usually holds these open; moving a hot sqlite (or its -wal) corrupts it.
    for d in read_dirents(&env.codex_home) {
        if d.is_dir || d.is_symlink || !is_sqlite_family(&d.name) {
            continue;
        }
        if let Some(st) = stat_safe(&env.codex_home.join(&d.name)) {
            add(&mut out, Agent::Codex, "db", "Codex 数据库", &st, Some(true));
        }
    }

    // Claude caches / shell-snapshots / dead session pid files
    add_tree(&mut out, Agent::ClaudeCode, "cache", "Shell 快照缓存", &env.claude_home.join("shell-snapshots"), 5000);
    add_tree(&mut out, Agent::ClaudeCode, "cache", "粘贴缓存", &env.claude_home.join("paste-cache"), 5000);
    add_tree(&mut out, Agent::ClaudeCode, "log", "调试日志", &env.claude_home.join("debug"), 5000);
    add_tree(&mut out, Agent::ClaudeCode, "history", "文件编辑历史", &env.claude_home.join("file-history"), 20000);
    add_tree(&mut out, Agent::ClaudeCode, "uninstalled", "已卸载技能残留", &env.claude_home.join("skills-uninstalled"), 20000);
    let csess = env.claude_home.join("sessions");
    for d in read_dirents(&csess) {
        if !d.name.ends_with(".json") {
            continue;
        }
        let full = csess.join(&d.name);
        if let Some(st) = stat_safe(&full) {
            // Mirrors TS /(\d+)\.json$/ — trailing digits right before the extension.
            let stem = d.name.trim_end_matches(".json");
            let digits: String = stem.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
            if !digits.is_empty() {
                let alive = digits.parse::<i32>().map(pid_alive).unwrap_or(false);
                add(&mut out, Agent::ClaudeCode, "dead-pid", "残留进程标记", &st, Some(alive));
            }
        }
    }

    out.extend(scan_orphan_projects(&env.claude_home));

    out
}

// Mirrors TS /\.sqlite(-wal|-shm)?$/
fn is_sqlite_family(name: &str) -> bool {
    name.ends_with(".sqlite") || name.ends_with(".sqlite-wal") || name.ends_with(".sqlite-shm")
}

fn scan_directives(env: &KemptEnv) -> Vec<RawDirective> {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let cands: [(&str, &str, PathBuf); 4] = [
        ("CLAUDE.md", "项目根", cwd.join("CLAUDE.md")),
        ("AGENTS.md", "项目根", cwd.join("AGENTS.md")),
        ("settings.json", "全局", env.claude_home.join("settings.json")),
        ("config.toml", "全局", env.codex_home.join("config.toml")),
    ];
    let mut out = Vec::new();
    for (source, scope, path) in cands {
        if let Some(text) = read_text_safe(&path) {
            out.push(RawDirective {
                source: source.to_string(),
                scope: scope.to_string(),
                path,
                text,
            });
        }
    }
    out
}

fn detect_runtimes(
    env: &KemptEnv,
    skills: &[RawSkill],
    memories: &[RawMemory],
    sessions: &[RawSession],
) -> Vec<RuntimeInfo> {
    let mut cc = HashMap::new();
    cc.insert("memory".to_string(), memories.iter().filter(|m| m.agent == Agent::ClaudeCode).count() as i64);
    cc.insert("skills".to_string(), skills.iter().filter(|s| s.agent == Agent::ClaudeCode).count() as i64);
    cc.insert("sessions".to_string(), sessions.iter().filter(|s| s.agent == Agent::ClaudeCode).count() as i64);
    let mut cx = HashMap::new();
    cx.insert("skills".to_string(), skills.iter().filter(|s| s.agent == Agent::Codex).count() as i64);
    cx.insert("sessions".to_string(), sessions.iter().filter(|s| s.agent == Agent::Codex).count() as i64);
    vec![
        RuntimeInfo {
            agent: Agent::ClaudeCode,
            label: "Claude Code".into(),
            detected: exists(&env.claude_home),
            home: "~/.claude".into(),
            version: None,
            counts: cc,
        },
        RuntimeInfo {
            agent: Agent::Codex,
            label: "Codex".into(),
            detected: exists(&env.codex_home),
            home: "~/.codex".into(),
            version: None,
            counts: cx,
        },
    ]
}

pub fn quick_detect(env: &KemptEnv) -> (Vec<RuntimeInfo>, i64) {
    let project_count = read_dirents(&env.claude_home.join("projects"))
        .iter()
        .filter(|d| d.is_dir && !d.is_symlink)
        .count() as i64;
    let cc_skills = read_dirents(&env.claude_home.join("skills")).iter().filter(|d| d.is_dir && !d.is_symlink).count() as i64;
    let cx_skills = read_dirents(&env.codex_home.join("skills")).iter().filter(|d| d.is_dir && !d.is_symlink).count() as i64;
    let mut cc = HashMap::new();
    cc.insert("skills".to_string(), cc_skills);
    cc.insert("projects".to_string(), project_count);
    let mut cx = HashMap::new();
    cx.insert("skills".to_string(), cx_skills);
    (
        vec![
            RuntimeInfo { agent: Agent::ClaudeCode, label: "Claude Code".into(), detected: exists(&env.claude_home), home: "~/.claude".into(), version: None, counts: cc },
            RuntimeInfo { agent: Agent::Codex, label: "Codex".into(), detected: exists(&env.codex_home), home: "~/.codex".into(), version: None, counts: cx },
        ],
        project_count,
    )
}

pub fn scan(env: &KemptEnv) -> RawScan {
    let mut skills = scan_skills(&env.claude_home, Agent::ClaudeCode);
    skills.extend(scan_skills(&env.codex_home, Agent::Codex));
    let (memories, project_count) = scan_claude_memories(&env.claude_home);
    let sessions = scan_sessions(&[
        (Agent::ClaudeCode, env.claude_home.join("projects")),
        (Agent::Codex, env.codex_home.join("sessions")),
    ]);
    let junk = scan_junk(env);
    let directives = scan_directives(env);
    let runtimes = detect_runtimes(env, &skills, &memories, &sessions);
    let skill_refs = scan_skill_refs(&sessions, &skills, crate::util::now_ms());
    RawScan { runtimes, project_count, skills, memories, sessions, junk, directives, skill_refs, errors: Vec::new() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn encode(path: &Path) -> String {
        path.to_string_lossy().replace(['/', '.'], "-")
    }

    #[test]
    fn resolve_encoded_cwd_resolves_hyphenated_dir() {
        // a real dir whose name contains '-': naive '-'→'/' decode would miss it
        let td = tempfile::tempdir().unwrap();
        let hyphenated = td.path().join("open-dynamic-workflows");
        fs::create_dir_all(&hyphenated).unwrap();
        let encoded = encode(&hyphenated);
        let (resolved, confidently_missing) = resolve_encoded_cwd(&encoded, RESOLVE_BUDGET_STEPS);
        assert_eq!(resolved.as_deref(), Some(hyphenated.as_path()));
        assert!(!confidently_missing);
    }

    #[test]
    fn resolve_encoded_cwd_resolves_dot_encoded_segment() {
        // .claude worktrees encode '/.' as '--'
        let td = tempfile::tempdir().unwrap();
        let dotted = td.path().join("repo/.claude/worktrees/fix-drag");
        fs::create_dir_all(&dotted).unwrap();
        let encoded = encode(&dotted);
        let (resolved, _) = resolve_encoded_cwd(&encoded, RESOLVE_BUDGET_STEPS);
        assert_eq!(resolved.as_deref(), Some(dotted.as_path()));
    }

    #[test]
    fn resolve_encoded_cwd_is_confident_for_gone_path() {
        let td = tempfile::tempdir().unwrap();
        let gone = td.path().join("definitely/gone/project");
        let encoded = encode(&gone);
        let (resolved, confidently_missing) = resolve_encoded_cwd(&encoded, RESOLVE_BUDGET_STEPS);
        assert!(resolved.is_none());
        assert!(confidently_missing);
    }

    #[test]
    fn resolve_encoded_cwd_rejects_non_encoded_names() {
        let (resolved, confidently_missing) = resolve_encoded_cwd("not-encoded", RESOLVE_BUDGET_STEPS);
        assert!(resolved.is_none());
        assert!(!confidently_missing);
    }

    #[test]
    fn extract_links_keeps_explicit_links_drops_bare_tokens_and_urls() {
        let refs = extract_references(
            "Update package.json and style.css soon. See [doc](docs/a.md) and [[note-b]].\nVisit https://x.io/file.md too.",
        );
        assert!(refs.contains(&"docs/a.md".to_string()));
        assert!(refs.contains(&"note-b".to_string()));
        assert!(!refs.contains(&"package.json".to_string()));
        assert!(!refs.contains(&"style.css".to_string()));
        assert!(!refs.iter().any(|r| r.contains("x.io")));
    }

    #[test]
    fn extract_links_strips_anchors_and_rejects_traversal_absolute_home() {
        let refs = extract_references("[a](guide.md#install) [b](../../etc/passwd) [c](/abs/path.md) [d](~/x.md)");
        assert_eq!(refs, vec!["guide.md".to_string()]);
    }

    #[test]
    fn extract_links_tags_wiki_vs_path_and_dedupes() {
        let links = extract_links("[[wiki-note]] and [x](dir/file.md) and [[wiki-note]]");
        assert_eq!(links.len(), 2);
        assert_eq!(links[0].kind, LinkKind::Wiki);
        assert_eq!(links[0].target, "wiki-note");
        assert_eq!(links[1].kind, LinkKind::Path);
        assert_eq!(links[1].target, "dir/file.md");
    }

    #[test]
    fn find_skill_junk_dirs_finds_named_dirs_and_skips_other_dot_dirs() {
        let td = tempfile::tempdir().unwrap();
        let skill = td.path().join("fat-skill");
        fs::create_dir_all(skill.join("node_modules/dep")).unwrap();
        fs::write(skill.join("node_modules/dep/big.bin"), vec![0u8; 4096]).unwrap();
        fs::create_dir_all(skill.join("src/.venv")).unwrap();
        fs::write(skill.join("src/.venv/lib.py"), b"x").unwrap();
        // junk inside an unrelated dot-dir must NOT be descended into
        fs::create_dir_all(skill.join(".hidden/node_modules")).unwrap();
        fs::write(skill.join(".hidden/node_modules/z.bin"), vec![0u8; 999]).unwrap();
        let mut junk = find_skill_junk_dirs(&skill);
        junk.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(junk.len(), 2);
        assert_eq!(junk[0].name, ".venv");
        assert_eq!(junk[1].name, "node_modules");
        assert_eq!(junk[1].size_bytes, 4096);
    }

    #[test]
    fn dead_refs_resolve_against_mem_dir_and_project_root_with_md_fallback() {
        let td = tempfile::tempdir().unwrap();
        let claude_home = td.path().join("claude");
        // a project root that exists, with a file in it
        let project_root = td.path().join("proj");
        fs::create_dir_all(&project_root).unwrap();
        fs::write(project_root.join("present.md"), b"ok").unwrap();
        let enc = project_root.to_string_lossy().replace(['/', '.'], "-");
        let mem_dir = claude_home.join("projects").join(&enc).join("memory");
        fs::create_dir_all(&mem_dir).unwrap();
        fs::write(mem_dir.join("neighbor-note.md"), b"neighbor").unwrap();
        fs::write(
            mem_dir.join("a.md"),
            "# A\nSee [p](present.md) and [n](neighbor-note) and [m](missing.md) and [[gone-note]].\n",
        )
        .unwrap();
        let (memories, _) = scan_claude_memories(&claude_home);
        let a = memories.iter().find(|m| m.name == "a.md").unwrap();
        // only the genuinely missing path link is dead
        assert_eq!(a.dead_references, vec!["missing.md".to_string()]);
        // dangling [[wiki-links]] are "write me later" markers by convention — never dead
        assert!(!a.dead_references.contains(&"gone-note".to_string()));
        assert!(a.references.contains(&"present.md".to_string()));
        assert!(a.references.contains(&"neighbor-note".to_string()));
    }

    #[test]
    fn scan_orphan_projects_age_gates_and_requires_confident_missing() {
        let td = tempfile::tempdir().unwrap();
        let claude_home = td.path().join("claude");
        let projects = claude_home.join("projects");
        // orphan: encoded cwd is gone, content is old
        let gone = td.path().join("goneproj");
        let enc_gone = gone.to_string_lossy().replace(['/', '.'], "-");
        let orphan_dir = projects.join(&enc_gone);
        fs::create_dir_all(&orphan_dir).unwrap();
        fs::write(orphan_dir.join("t.jsonl"), vec![0u8; 2048]).unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(10 * 86400);
        let f = fs::File::options().write(true).open(orphan_dir.join("t.jsonl")).unwrap();
        f.set_modified(old).unwrap();
        // NOT orphan: cwd still exists
        let live = td.path().join("liveproj");
        fs::create_dir_all(&live).unwrap();
        let enc_live = live.to_string_lossy().replace(['/', '.'], "-");
        let live_dir = projects.join(&enc_live);
        fs::create_dir_all(&live_dir).unwrap();
        fs::write(live_dir.join("t.jsonl"), b"x").unwrap();
        // NOT orphan: gone but too fresh (quiet period not met)
        let fresh_gone = td.path().join("freshgone");
        let enc_fresh = fresh_gone.to_string_lossy().replace(['/', '.'], "-");
        let fresh_dir = projects.join(&enc_fresh);
        fs::create_dir_all(&fresh_dir).unwrap();
        fs::write(fresh_dir.join("t.jsonl"), b"x").unwrap();

        let orphans = scan_orphan_projects(&claude_home);
        assert_eq!(orphans.len(), 1);
        let o = &orphans[0];
        assert_eq!(o.kind, "orphan-project");
        assert_eq!(o.label, "孤儿项目残留");
        assert_eq!(o.path, orphan_dir);
        assert_eq!(o.size_bytes, 2048);
    }
}
