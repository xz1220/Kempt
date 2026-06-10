//! Read-only scan of both agents' local state (Rust port of scanner.ts).
//! Never reads secret files; never follows symlinks; caps text reads.
use crate::env::KemptEnv;
use crate::types::{Agent, RuntimeInfo, SkillKind};
use crate::util::*;
use regex::Regex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub struct RawSkill {
    pub agent: Agent,
    pub name: String,
    pub path: PathBuf,
    pub kind: SkillKind,
    pub frontmatter_tokens: usize,
    pub mtime_ms: f64,
    pub size_bytes: u64,
}

pub struct RawMemory {
    pub agent: Agent,
    pub name: String,
    pub path: PathBuf,
    pub project_root: Option<PathBuf>,
    pub mtime_ms: f64,
    pub size_bytes: u64,
    pub title: String,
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

fn ref_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[\[([^\]]+)\]\]|\]\(([^)]+)\)|([\w./-]+\.[A-Za-z]{1,5})").unwrap())
}
fn fm_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)^---\n(.*?)\n---").unwrap())
}

fn decode_project_dir(name: &str) -> Option<PathBuf> {
    if !name.starts_with('-') {
        return None;
    }
    let decoded = PathBuf::from(name.replace('-', "/"));
    if exists(&decoded) {
        Some(decoded)
    } else {
        None
    }
}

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

fn looks_like_url(s: &str) -> bool {
    s.starts_with("http://") || s.starts_with("https://") || s.starts_with("mailto:") || s.contains("://")
}

fn ends_with_ext(s: &str) -> bool {
    match s.rsplit_once('.') {
        Some((_, ext)) => !ext.is_empty() && ext.len() <= 5 && ext.chars().all(|c| c.is_ascii_alphabetic()),
        None => false,
    }
}

fn extract_references(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for cap in ref_regex().captures_iter(text) {
        let r = cap
            .get(1)
            .or_else(|| cap.get(2))
            .or_else(|| cap.get(3))
            .map(|m| m.as_str().trim().to_string());
        if let Some(r) = r {
            if r.is_empty() || r.len() >= 120 || !ends_with_ext(&r) || looks_like_url(&r) {
                continue;
            }
            if Path::new(&r).is_absolute() || r.starts_with('~') {
                continue;
            }
            if r.split(['/', '\\']).any(|seg| seg == "..") {
                continue;
            }
            if !out.contains(&r) {
                out.push(r);
            }
        }
    }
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
            path: skill_path,
            kind: SkillKind::Skill,
            frontmatter_tokens: count_frontmatter_tokens(text.as_deref()),
            mtime_ms: st.mtime_ms,
            size_bytes: st.size,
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
        let project_root = decode_project_dir(&pd.name);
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
            let refs = text.as_deref().map(extract_references).unwrap_or_default();
            let dead_references: Vec<String> = match &project_root {
                Some(root) => refs
                    .into_iter()
                    .filter(|r| !exists(&normalize(&root.join(r))))
                    .collect(),
                None => Vec::new(),
            };
            memories.push(RawMemory {
                agent: Agent::ClaudeCode,
                name: f.name.clone(),
                path: full,
                project_root: project_root.clone(),
                mtime_ms: st.mtime_ms,
                size_bytes: st.size,
                title: first_heading(text.as_deref()),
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

fn scan_junk(env: &KemptEnv) -> Vec<RawJunk> {
    let mut out = Vec::new();
    let mut add = |agent: Agent, kind: &str, st: &SafeStat, pa: Option<bool>| {
        out.push(RawJunk {
            agent,
            kind: kind.to_string(),
            path: st.path.clone(),
            mtime_ms: st.mtime_ms,
            size_bytes: st.size,
            pid_alive: pa,
        });
    };
    for st in walk_files(&env.codex_home.join("log"), 5000, 12) {
        add(Agent::Codex, "log", &st, None);
    }
    for st in walk_files(&env.codex_home.join("cache"), 5000, 12) {
        add(Agent::Codex, "cache", &st, None);
    }
    let daemon = env.codex_home.join("app-server-daemon");
    for d in read_dirents(&daemon) {
        if !d.name.ends_with(".pid") {
            continue;
        }
        let full = daemon.join(&d.name);
        if let Some(st) = stat_safe(&full) {
            let pid = read_text_safe(&full).and_then(|t| t.trim().parse::<i32>().ok());
            add(Agent::Codex, "dead-pid", &st, Some(pid.map(pid_alive).unwrap_or(false)));
        }
    }
    for st in walk_files(&env.claude_home.join("shell-snapshots"), 5000, 12) {
        add(Agent::ClaudeCode, "cache", &st, None);
    }
    let csess = env.claude_home.join("sessions");
    for d in read_dirents(&csess) {
        if !d.name.ends_with(".json") {
            continue;
        }
        let full = csess.join(&d.name);
        if let Some(st) = stat_safe(&full) {
            let pid = d.name.trim_end_matches(".json").parse::<i32>().ok();
            if let Some(pid) = pid {
                add(Agent::ClaudeCode, "dead-pid", &st, Some(pid_alive(pid)));
            }
        }
    }
    out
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
