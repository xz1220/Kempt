# Changelog

All notable changes to Kempt are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow SemVer.

## [0.1.0] - 2026-06-10

First public release. 🎉

### Added

- **Five-dimension agent-debt scan** for Claude Code (`~/.claude`) and Codex
  (`~/.codex`): memory pollution, tool/skill overlap, cross-runtime instruction
  conflicts, runtime residue, reclaimable disk.
- **Research-grounded scoring**: per-item keep/clean scores and a 0–100 health
  score (see `docs/research.md` for the papers and heuristics behind it).
- **Reversible cleaner**: everything moves to a retention-windowed recycle bin;
  one-command batch undo; nothing is ever hard-deleted implicitly.
- **Three surfaces, one engine**:
  - Desktop app (Tauri shell, ~5 MB `.app`; Rust port of the engine),
  - `kempt` CLI (`scan` / `report` / `plan` / `clean` / `history` / `restore` /
    `empty-recycle` / `settings`, with `--json`, `--lang zh|en`, `--fail-under`),
  - AI agent skills (`skills/kempt-checkup`, `skills/kempt-clean`).
- **Privacy-first telemetry (opt-in, default off)**: anonymous kept/cleaned
  counts only; custom skill names hashed; no content, paths or secrets ever.
- Security hardening from 3 adversarial CodeX↔Claude validation rounds
  (29 real defects fixed): symlink-safe recycle, session-token + Host/Origin
  checks, path redaction in all client-facing payloads.
