//! Kempt (Tauri desktop shell). Runs the in-process Rust engine behind an axum server
//! on a random loopback port, then loads the embedded React UI in a window.
mod analyzer;
mod cleaner;
mod engine;
mod env;
mod scanner;
mod scoring;
mod server;
mod store;
mod telemetry;
mod types;
mod util;

use engine::Engine;
use tauri::{WebviewUrl, WebviewWindowBuilder};

fn random_token() -> String {
    let bytes: [u8; 32] = rand::random();
    hex::encode(bytes)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let token = random_token();
            let engine = Engine::new();
            let handle = app.handle().clone();
            let tok = token.clone();

            // Dedicated tokio runtime + axum server on a random loopback port.
            std::thread::spawn(move || {
                let rt = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
                    Ok(rt) => rt,
                    Err(e) => {
                        eprintln!("Kempt: failed to start runtime: {e}");
                        return;
                    }
                };
                rt.block_on(async move {
                    let listener = match tokio::net::TcpListener::bind("127.0.0.1:0").await {
                        Ok(l) => l,
                        Err(e) => {
                            eprintln!("Kempt: failed to bind loopback: {e}");
                            return;
                        }
                    };
                    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
                    let origin = format!("http://127.0.0.1:{port}");
                    let router = server::build_router(engine, tok.clone(), origin.clone());
                    let url = format!("{origin}/?t={tok}");

                    // Create the window on the main thread once we know the URL.
                    let h2 = handle.clone();
                    let _ = handle.run_on_main_thread(move || {
                        let parsed = match url.parse() {
                            Ok(u) => u,
                            Err(_) => return,
                        };
                        let mut b = WebviewWindowBuilder::new(&h2, "main", WebviewUrl::External(parsed))
                            .title("Kempt")
                            .inner_size(1280.0, 840.0)
                            .min_inner_size(1024.0, 680.0);
                        #[cfg(target_os = "macos")]
                        {
                            b = b.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
                        }
                        let _ = b.build();
                    });

                    if let Err(e) = axum::serve(listener, router).await {
                        eprintln!("Kempt: server error: {e}");
                    }
                });
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use crate::{analyzer, env::KemptEnv, scanner, store::Store, telemetry, util};
    use std::fs;
    use std::path::PathBuf;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("kempttest-{}", rand::random::<u32>()));
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn mk_env(base: &PathBuf) -> KemptEnv {
        KemptEnv {
            claude_home: base.join("claude"),
            codex_home: base.join("codex"),
            data_dir: base.join("data"),
            app_version: "0.1.0".into(),
        }
    }

    #[test]
    fn scan_and_analyze_five_dimensions() {
        let base = tmp();
        let env = mk_env(&base);
        fs::create_dir_all(env.claude_home.join("skills/legacy")).unwrap();
        fs::write(env.claude_home.join("skills/legacy/SKILL.md"), "---\nname: legacy\ndescription: x\n---\nbody").unwrap();
        fs::create_dir_all(env.claude_home.join("projects/p/memory")).unwrap();
        fs::write(env.claude_home.join("projects/p/s.jsonl"), "{}\n").unwrap();
        fs::write(env.claude_home.join("projects/p/memory/a.md"), "# Note\nhello").unwrap();
        let raw = scanner::scan(&env);
        assert!(raw.skills.iter().any(|s| s.name == "legacy"));
        // frontmatter-only token counting stays small
        let leg = raw.skills.iter().find(|s| s.name == "legacy").unwrap();
        assert!(leg.frontmatter_tokens < 30);
        let tel = telemetry::Telemetry::new(&env);
        let res = analyzer::analyze(&raw, &env, &tel, util::now_ms());
        assert_eq!(res.report.dimensions.len(), 5);
        assert!(res.report.health_score >= 0 && res.report.health_score <= 100);
        // no absolute paths leak into the client report
        let blob = serde_json::to_string(&res.report).unwrap();
        assert!(!blob.contains(env.claude_home.to_string_lossy().as_ref()));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn recycle_is_reversible_and_guarded() {
        let base = tmp();
        let env = mk_env(&base);
        fs::create_dir_all(&env.claude_home).unwrap();
        let f = env.claude_home.join("junk.log");
        fs::write(&f, "x").unwrap();
        let store = Store::new(env.clone());
        let roots = vec![env.claude_home.clone(), env.codex_home.clone()];
        let entry = store.move_to_recycle("rb-1", "junk", "test", &[f.clone()], &roots, None).unwrap();
        assert!(!f.exists());
        assert!(store.restore(&entry.id));
        assert!(f.exists());
        // never touches paths outside the agent homes
        assert!(store.move_to_recycle("rb-2", "x", "x", &[PathBuf::from("/etc/hosts")], &roots, None).is_err());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn telemetry_hashes_custom_skills() {
        let (s, hashed) = telemetry::mask_skill("acme-secret-deploy");
        assert!(hashed && s.starts_with("h:") && !s.contains("acme"));
        let (s2, h2) = telemetry::mask_skill("office-hours");
        assert!(!h2 && s2 == "office-hours");
    }

    #[test]
    fn settings_keep_safety_locked() {
        let base = tmp();
        let store = Store::new(mk_env(&base));
        let s = store.save_settings(serde_json::json!({ "telemetryEnabled": true, "readOnlyDefault": false }));
        assert!(s.read_only_default && s.local_only && s.telemetry_enabled);
        let _ = fs::remove_dir_all(&base);
    }
}

