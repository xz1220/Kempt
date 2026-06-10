<div align="center">

<img src="docs/assets/banner.png" alt="Kempt — keep your coding agents kempt" width="820" />

# Kempt

**Keep your coding agents kempt.** The agent-debt scanner & reversible cleaner for
[Claude Code](https://claude.com/claude-code) and [Codex](https://developers.openai.com/codex).

[![CI](https://github.com/xz1220/Kempt/actions/workflows/ci.yml/badge.svg)](https://github.com/xz1220/Kempt/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS-111.svg?logo=apple)](https://github.com/xz1220/Kempt/releases)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933.svg?logo=node.js&logoColor=white)](package.json)
[![Tauri](https://img.shields.io/badge/desktop-Tauri%202-FFC131.svg?logo=tauri&logoColor=white)](src-tauri/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-34d399.svg)](CONTRIBUTING.md)

**English** · [简体中文](README.zh-CN.md)

</div>

---

Use Claude Code or Codex heavily for a few months and your agent quietly gets **slower,
moodier, and weirder** — and nobody can tell you why. The cause is **agent debt**: stale
memories that get re-read every session, skills you installed once and never used (each
one eats context budget), instructions that contradict each other across runtimes, and
gigabytes of dead sessions and caches.

Kempt makes that invisible local state visible — then cleans it **reversibly**.

<div align="center">
<img src="docs/assets/screen-report.png" alt="Kempt agent-debt report with health score" width="780" />
<br/><sub>One opinionated report: a 0–100 health score, the five debt dimensions ranked by severity, and a one-click reversible clean.</sub>
</div>

## Why Kempt

- 🔍 **Read-only scan** of `~/.claude` and `~/.codex` — never modifies, never follows
  symlinks, never reads secrets or active sessions.
- 🧮 **Research-grounded scoring**, not vibes: a MemoryOS-style *heat score* decides
  whether a skill is actually idle (transcript references, engagement breadth,
  exponential recency decay — not just file age), SpamAssassin-style *additive evidence*
  explains every memory verdict with a visible rule trail, and the health score uses
  CVSS/CodeScene-style saturating aggregation so it never panics to 1/100.
  The papers and formulas live in [docs/research.md](docs/research.md).
- ♻️ **Everything is undoable.** Cleaned items go to a retention-windowed recycle bin;
  one command (`kempt restore --last`) undoes the whole batch. The only hard delete is
  an explicit `empty-recycle`.
- 🔒 **Local-only.** No login, no upload, no cloud calls at scan time. Telemetry is
  opt-in, counts-only, default **off**.
- 🧰 **Three surfaces, one engine** — desktop app, CLI, and AI agent skills.

## What it checks

| Dimension | What piles up | Why it hurts your agent |
|---|---|---|
| 🧠 Memory pollution | Stale / duplicated / contradictory entries in `CLAUDE.md`, memory files | Re-read every session; near-duplicates are the #1 hallucination trigger ([Context Rot](https://www.trychroma.com/research/context-rot)) |
| 🧰 Tool overlap | Skills / MCP servers / commands you never use | Every catalog entry eats context budget ([RAG-MCP](https://arxiv.org/abs/2505.03275)) |
| ⚔️ Instruction conflict | Claude Code and Codex configs fighting each other | Conflicting instructions degrade output quality ([ConInstruct](https://arxiv.org/abs/2511.14342)) |
| 👻 Runtime residue | Orphan daemons, dead PID files, leftover locks | Background cost, startup weirdness |
| 🗑 Reclaimable junk | Old sessions, caches, logs | Pure disk waste — safely recyclable |

## Three ways to use it

### 1 · Desktop app

A calm, forensic macOS app (Tauri shell, **~5 MB**, with the engine ported to Rust).

```bash
git clone https://github.com/xz1220/Kempt.git && cd Kempt
npm install && npm run build
npx tauri build   # → src-tauri/target/release/bundle/macos/Kempt.app (+ .dmg)
```

<table>
<tr>
<td><img src="docs/assets/screen-onboarding.png" alt="Onboarding — detected runtimes"/></td>
<td><img src="docs/assets/screen-scanning.png" alt="Scanning with per-check progress"/></td>
</tr>
<tr>
<td><img src="docs/assets/screen-clean-confirm.png" alt="One-click clean confirmation with diff"/></td>
<td><img src="docs/assets/screen-detail-memory.png" alt="Memory pollution detail with evidence"/></td>
</tr>
</table>

### 2 · CLI

The same engine in your terminal — and in your cron jobs and CI.

<div align="center">
<img src="docs/assets/cli-report.png" alt="kempt scan terminal output" width="760" />
</div>

```bash
npm install && npm link     # installs the `kempt` command

kempt scan                  # read-only scan → report (exit 3 with --fail-under <score>)
kempt plan                  # what would be cleaned, grouped & sized
kempt clean                 # dry run (default!) — add --yes to apply
kempt restore --last        # undo the entire last batch
kempt history               # recycle-bin batches, what's still undoable
kempt settings set telemetry off
```

Every command takes `--json` for scripting and `--lang zh|en` for the UI language.

### 3 · AI agent skills

Let your agent run its own checkup. Two [Claude Code skills](skills/) ship in `skills/`:

```bash
cp -r skills/kempt-checkup skills/kempt-clean ~/.claude/skills/
```

- **`kempt-checkup`** — read-only diagnosis: scans, explains the report in plain
  language, never cleans.
- **`kempt-clean`** — guided cleanup: dry-run first, asks for explicit confirmation,
  always ends with the undo path. Hard rules forbid it from hard-deleting anything.

Then just ask: *“why does my agent feel slow?”* or *“clean up my agent debt”.*

## How the scoring works

```mermaid
graph LR
  subgraph engine["One engine · two equivalent ports (TypeScript + Rust)"]
    S["Scanner<br/>read-only, symlink-safe"] --> A["Analyzer<br/>heat · evidence · health"]
    A --> P["Clean plan<br/>safe / manual groups"]
    P --> C["Cleaner<br/>reversible moves"]
    C --> R[("Recycle bin<br/>batch undo · retention")]
  end
  GUI["Desktop app<br/>(Tauri, 5 MB)"] --> engine
  CLI["kempt CLI<br/>--json · --fail-under"] --> engine
  SK["Agent skills<br/>kempt-checkup · kempt-clean"] --> CLI
```

- **Skill heat** `= ln(1+refs) + ln(1+sessions) + e^(−age/30d)` — [MemoryOS](https://arxiv.org/abs/2506.06326)'s
  heat formula fed by *actual transcript references*, so a skill you used yesterday is
  never flagged just because its file mtime is old. On a real machine this cut false
  positives from 34 “unused” skills to 4.
- **Memory evidence** — additive weighted rules (`DEAD_REF +2.5 · STALE_90D +1.5 → 4.0`)
  with the fired-rule trail shown in the UI, SpamAssassin-style.
- **Health score** — `100 × (1 − Σ wᵈ·sat(loadᵈ))` with per-dimension saturating curves;
  weights favor what changes agent *behavior* (memory .30, conflict .25) over what
  merely wastes resources.

Full literature review, formulas, and the honesty statement about which constants are
research-backed vs engineering judgment: **[docs/research.md](docs/research.md)**.

## The safety contract

1. **Scanner is read-only** — never modifies, never follows symlinks, never reads
   `auth.json` / `secrets/` / keys.
2. **Cleaning is reversible** — recycle bin with retention (7/30/90 days), batch undo,
   no implicit hard deletes.
3. **Local-only** — content never leaves your machine; desktop API binds loopback with
   a per-launch session token + Host/Origin checks (anti-DNS-rebinding).
4. **Agent homes only** — Kempt never touches paths outside `~/.claude`, `~/.codex`,
   and its own `~/.kempt`.

Validated by adversarial CodeX ↔ Claude review workflows (3 rounds, 29 real defects
fixed before release) plus 70+ automated tests across both engine ports.

## Development

```bash
npm install          # also builds the CLI (bin/kempt.mjs)
npm run dev          # Vite UI :5174 + Express API :8787
npm test             # vitest: engine / HTTP / CLI / skills / components
npx tsc --noEmit
cd src-tauri && cargo test --lib
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and ground rules.
中文 issue / PR 完全欢迎。

## License

[MIT](LICENSE) © 2026 danielxing
