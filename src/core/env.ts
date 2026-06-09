import os from "node:os";
import path from "node:path";

export const APP_VERSION = "0.1.0";

/** Resolved locations the engine is allowed to read / write. */
export interface KemptEnv {
  /** Claude Code home (read-only scan target). */
  claudeHome: string;
  /** Codex home (read-only scan target). */
  codexHome: string;
  /** Kempt's own writable data dir (reports, recycle bin, settings, telemetry). */
  dataDir: string;
  appVersion: string;
}

export interface EnvOverrides {
  claudeHome?: string;
  codexHome?: string;
  dataDir?: string;
}

/**
 * Resolve the engine environment. Honors CLAUDE_CONFIG_DIR / CODEX_HOME / KEMPT_DATA_DIR
 * (matching the agents' own resolution) and allows explicit overrides for tests/fixtures.
 */
export function resolveEnv(overrides: EnvOverrides = {}): KemptEnv {
  const home = os.homedir();
  return {
    claudeHome: overrides.claudeHome ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude"),
    codexHome: overrides.codexHome ?? process.env.CODEX_HOME ?? path.join(home, ".codex"),
    dataDir: overrides.dataDir ?? process.env.KEMPT_DATA_DIR ?? path.join(home, ".kempt"),
    appVersion: APP_VERSION,
  };
}
