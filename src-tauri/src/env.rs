//! Resolved locations the engine may read/write (Rust port of env.ts).
use std::path::PathBuf;

pub const APP_VERSION: &str = "0.1.0";

#[derive(Clone, Debug)]
pub struct KemptEnv {
    pub claude_home: PathBuf,
    pub codex_home: PathBuf,
    pub data_dir: PathBuf,
    pub app_version: String,
}

impl KemptEnv {
    pub fn resolve() -> Self {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let claude_home = std::env::var_os("CLAUDE_CONFIG_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".claude"));
        let codex_home = std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".codex"));
        let data_dir = std::env::var_os("KEMPT_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".kempt"));
        KemptEnv {
            claude_home,
            codex_home,
            data_dir,
            app_version: APP_VERSION.to_string(),
        }
    }

    pub fn homes(&self) -> Vec<(String, std::path::PathBuf)> {
        vec![
            ("claude".to_string(), self.claude_home.clone()),
            ("codex".to_string(), self.codex_home.clone()),
        ]
    }
}
