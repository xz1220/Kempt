// Kempt's scoring core. Every mechanism here is lifted from a published, verified
// source (see docs/research.md for the full review and the honesty statement about
// which constants are research-backed vs engineering judgment):
//
// - heatScore:    MemoryOS (Kang et al., EMNLP 2025) Heat = α·N_visit + β·L_interaction
//                 + γ·R_recency with α=β=γ=1 — arXiv:2506.06326
// - recencyScore: exponential decay over time-since-last-USE (not creation), per
//                 Generative Agents (Park et al. 2023, arXiv:2304.03442) and
//                 MemoryBank's Ebbinghaus curve (arXiv:2305.10250)
// - evidence*:    SpamAssassin's additive evidence weights with a calibrated
//                 threshold and a visible fired-rule list
// - saturating + healthScore: CVSS/CodeScene-style weighted aggregation with smooth
//                 saturation — Context Rot (Chroma 2025) shows degradation is
//                 monotone and cliff-free, so penalties must be too.
//
// All inputs are computable from local files only (mtimes, byte sizes, transcript
// reference counts). No LLM, no network, at scan time.

import type { DebtDimension } from "./types.js";

/** exp(−age/τ) ∈ (0, 1]. τ defaults to 30 days (Kempt's choice; MemoryOS's code uses 24h, its paper ~116d). */
export function recencyScore(ageDays: number, tauDays = 30): number {
  if (!Number.isFinite(ageDays) || ageDays <= 0) return 1;
  return Math.exp(-ageDays / tauDays);
}

export interface HeatInput {
  /** Word-boundary mentions of the item in recent session transcripts (MemoryOS N_visit). */
  refs: number;
  /** Distinct transcript files mentioning it (MemoryOS L_interaction — engagement breadth). */
  engagedSources: number;
  /** Days since last activity = max(file mtime, newest transcript mention). */
  ageDays: number;
  tauDays?: number;
}

/**
 * MemoryOS heat, log-damped counts so one chatty session can't pin an item hot:
 * heat = ln(1+refs) + ln(1+sources) + e^(−age/τ). Range [0, ~∞), but in practice
 * an idle item decays toward 0 and anything referenced this week scores > 1.
 */
export function heatScore(h: HeatInput): number {
  return Math.log1p(h.refs) + Math.log1p(h.engagedSources) + recencyScore(h.ageDays, h.tauDays ?? 30);
}

/** Below this an item counts as idle (engineering judgment; ≈ untouched for ~42 days with zero references). */
export const HEAT_IDLE_THRESHOLD = 0.25;

export interface FiredRule {
  rule: string;
  weight: number;
}

export type EvidenceVerdict = "clean" | "review" | "keep";

/**
 * SpamAssassin-style additive evidence: sum the fired rules, compare to calibrated
 * thresholds, and always surface the rule list (the "X-Spam-Status" of cleanup).
 */
export function evidenceVerdict(fired: FiredRule[]): {
  score: number;
  verdict: EvidenceVerdict;
  trail: string;
} {
  const score = fired.reduce((a, r) => a + r.weight, 0);
  const verdict: EvidenceVerdict = score >= 4 ? "clean" : score >= 2 ? "review" : "keep";
  const trail =
    fired.map((r) => `${r.rule} ${r.weight > 0 ? "+" : ""}${r.weight.toFixed(1)}`).join(" · ") +
    ` → ${score.toFixed(1)}`;
  return { score, verdict, trail };
}

/** Memory-entry rule weights (initial hand-set values; see docs/research.md §2.3). */
export const MEMORY_RULES = {
  DEAD_REF: 2.5, // references a file that no longer exists
  DUPLICATE: 2.0, // near-duplicates are distractors — worse than junk (Context Rot)
  STALE_90D: 1.5,
  RECENT_TOUCH: -2.0, // recalled recently → reinforced (MemoryBank)
} as const;

/** Smooth saturation x/(x+half) ∈ [0,1): no cliffs, monotone, half = load at 0.5. */
export function saturating(x: number, half: number): number {
  if (x <= 0) return 0;
  return x / (x + half);
}

/**
 * Dimension weights: memory & conflict change agent BEHAVIOR (instruction compliance
 * is the causal pathway — ETH AGENTS.md study; conflicts degrade output — ConInstruct),
 * tools eat context budget (RAG-MCP), runtime/reclaimable only cost resources.
 */
export const DIMENSION_WEIGHTS: Record<DebtDimension, number> = {
  memory: 0.3,
  conflict: 0.25,
  tools: 0.2,
  reclaimable: 0.15,
  runtime: 0.1,
};

/** health = 100 × (1 − Σ w_d · load_d), with each load already in [0,1). */
export function healthScore(loads: Record<DebtDimension, number>): number {
  let penalty = 0;
  for (const d of Object.keys(DIMENSION_WEIGHTS) as DebtDimension[]) {
    const load = Math.max(0, Math.min(1, loads[d] ?? 0));
    penalty += DIMENSION_WEIGHTS[d] * load;
  }
  return Math.max(0, Math.min(100, Math.round(100 * (1 - penalty))));
}
