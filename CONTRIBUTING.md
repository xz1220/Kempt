# Contributing to Kempt

Thanks for helping keep agents kempt! · 感谢参与!中文 issue / PR 完全欢迎。

## Dev setup

```bash
npm install            # also builds the CLI to bin/kempt.mjs (prepare script)
npm run dev            # Vite UI (:5174) + Express API (:8787)
npm test               # vitest: engine / HTTP / CLI / skills / web components
npx tsc --noEmit       # typecheck
npx tauri dev          # desktop shell (Rust engine)
cd src-tauri && cargo test --lib   # Rust port tests
```

## Ground rules (the safety contract)

These are product invariants — PRs that weaken them will not be merged:

1. **Scanner is read-only.** It never modifies, never follows symlinks, never reads
   secrets (`auth.json`, `secrets/`, keys).
2. **Cleaning is reversible.** Everything goes through the recycle bin; the only
   hard-delete is an explicit `empty-recycle`.
3. **Local-only.** No content ever leaves the machine. Telemetry is opt-in,
   anonymous, counts-only.
4. **Never touch paths outside the agent homes** (`~/.claude`, `~/.codex`) and
   Kempt's own data dir (`~/.kempt`).

## Project layout

| Path | What |
|------|------|
| `src/core` | TypeScript engine: scanner → analyzer (scoring) → cleaner → store |
| `src/server` | Express API (loopback only, session-token gated in desktop mode) |
| `src/web` | React UI (design system in `src/web/design-system.css`) |
| `src/cli` | `kempt` CLI (same engine, `--json` for scripts/agents) |
| `skills/` | AI agent skills (Claude Code format) |
| `src-tauri` | Rust 1:1 port of the engine + desktop shell (distribution build) |
| `test/` | vitest suites + controllable home fixtures (`test/fixtures.ts`) |
| `design/mockup/full-v2.html` | The V2 design source of truth |

The TS engine and the Rust port must stay behaviorally equivalent — if you change
analyzer behavior in one, change it in both (or open an issue flagging the gap).

## PR checklist

- [ ] `npm test` and `npx tsc --noEmit` pass
- [ ] New behavior has a test (fixtures make scanner/cleaner tests cheap)
- [ ] Safety contract untouched (see above)
- [ ] UI changes match the V2 design language (calm, ranked rows, severity color only)

## Commit style

Conventional commits (`feat:`, `fix:`, `docs:`, `chore:`…), present tense.
