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
  /**
   * Pace between scan progress steps (ms). The raw scan is near-instant; the GUI
   * paces the five checks so the user can see what was inspected. Tests and the
   * CLI set 0 to skip the theater.
   */
  scanStepDelayMs: number;
}

export interface EnvOverrides {
  claudeHome?: string;
  codexHome?: string;
  dataDir?: string;
  scanStepDelayMs?: number;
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
    scanStepDelayMs:
      overrides.scanStepDelayMs ??
      (process.env.KEMPT_SCAN_STEP_MS !== undefined ? Number(process.env.KEMPT_SCAN_STEP_MS) : 620),
  };
}
