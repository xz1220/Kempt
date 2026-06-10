//! Kempt's scoring core — Rust port of `src/core/scoring.ts`. The two engines must
//! stay behaviorally equivalent; change both or flag the gap (see CONTRIBUTING.md).
//!
//! Mechanisms and sources (full review in docs/research.md):
//! - heat_score:    MemoryOS Heat = N_visit + L_interaction + R_recency (arXiv:2506.06326)
//! - recency_score: exponential decay over time-since-last-USE (Generative Agents
//!                  arXiv:2304.03442; MemoryBank's Ebbinghaus curve arXiv:2305.10250)
//! - evidence_*:    SpamAssassin additive evidence weights + visible fired-rule trail
//! - saturating + health_score: CVSS/CodeScene-style weighted aggregation, smooth
//!                  saturation (Context Rot: degradation is monotone, cliff-free)

/// exp(−age/τ) ∈ (0, 1]. τ defaults to 30 days in callers (Kempt's choice).
pub fn recency_score(age_days: f64, tau_days: f64) -> f64 {
    if !age_days.is_finite() || age_days <= 0.0 {
        return 1.0;
    }
    (-age_days / tau_days).exp()
}

pub struct HeatInput {
    /// Word-boundary mentions in recent session transcripts (MemoryOS N_visit).
    pub refs: u64,
    /// Distinct transcript files mentioning it (MemoryOS L_interaction).
    pub engaged_sources: u64,
    /// Days since last activity = max(file mtime, newest transcript mention).
    pub age_days: f64,
}

/// heat = ln(1+refs) + ln(1+sources) + e^(−age/30d), log-damped counts.
pub fn heat_score(h: &HeatInput) -> f64 {
    (h.refs as f64).ln_1p() + (h.engaged_sources as f64).ln_1p() + recency_score(h.age_days, 30.0)
}

/// Below this an item counts as idle (≈ untouched ~42 days with zero references).
pub const HEAT_IDLE_THRESHOLD: f64 = 0.25;

pub struct FiredRule {
    pub rule: &'static str,
    pub weight: f64,
}

/// Additive evidence score plus the human-readable fired-rule trail
/// (the "X-Spam-Status" of cleanup). Matches TS `evidenceVerdict().trail`.
pub fn evidence_trail(fired: &[FiredRule]) -> (f64, String) {
    let score: f64 = fired.iter().map(|r| r.weight).sum();
    let rules = fired
        .iter()
        .map(|r| format!("{} {}{:.1}", r.rule, if r.weight > 0.0 { "+" } else { "" }, r.weight))
        .collect::<Vec<_>>()
        .join(" · ");
    (score, format!("{rules} → {score:.1}"))
}

pub const MEMORY_DEAD_REF: f64 = 2.5;
pub const MEMORY_DUPLICATE: f64 = 2.0;
pub const MEMORY_STALE_90D: f64 = 1.5;
pub const MEMORY_RECENT_TOUCH: f64 = -2.0;

/// Smooth saturation x/(x+half) ∈ [0,1): no cliffs, monotone.
pub fn saturating(x: f64, half: f64) -> f64 {
    if x <= 0.0 {
        0.0
    } else {
        x / (x + half)
    }
}

pub struct DimensionLoads {
    pub memory: f64,
    pub tools: f64,
    pub conflict: f64,
    pub runtime: f64,
    pub reclaimable: f64,
}

/// health = 100 × (1 − Σ w_d · load_d). Weights: memory .30 / conflict .25 /
/// tools .20 / reclaimable .15 / runtime .10 (rationale in docs/research.md §2.2).
pub fn health_score(l: &DimensionLoads) -> i32 {
    let c = |v: f64| v.clamp(0.0, 1.0);
    let penalty = 0.30 * c(l.memory)
        + 0.25 * c(l.conflict)
        + 0.20 * c(l.tools)
        + 0.15 * c(l.reclaimable)
        + 0.10 * c(l.runtime);
    (100.0 * (1.0 - penalty)).round().clamp(0.0, 100.0) as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heat_matches_ts_semantics() {
        // fresh install, zero refs → grace period
        assert!(heat_score(&HeatInput { refs: 0, engaged_sources: 0, age_days: 0.0 }) > HEAT_IDLE_THRESHOLD);
        // 90 days cold, zero refs → idle
        assert!(heat_score(&HeatInput { refs: 0, engaged_sources: 0, age_days: 90.0 }) < HEAT_IDLE_THRESHOLD);
        // one recent mention rescues
        assert!(heat_score(&HeatInput { refs: 1, engaged_sources: 1, age_days: 3.0 }) > HEAT_IDLE_THRESHOLD);
    }

    #[test]
    fn evidence_trail_formats_like_ts() {
        let (score, trail) = evidence_trail(&[
            FiredRule { rule: "DEAD_REF", weight: MEMORY_DEAD_REF },
            FiredRule { rule: "STALE_90D", weight: MEMORY_STALE_90D },
        ]);
        assert!((score - 4.0).abs() < 1e-9);
        assert!(trail.contains("DEAD_REF +2.5"));
        assert!(trail.ends_with("→ 4.0"));
    }

    #[test]
    fn health_is_calm_and_bounded() {
        let zero = DimensionLoads { memory: 0.0, tools: 0.0, conflict: 0.0, runtime: 0.0, reclaimable: 0.0 };
        assert_eq!(health_score(&zero), 100);
        let heavy = DimensionLoads { memory: 0.75, tools: 0.7, conflict: 0.0, runtime: 0.5, reclaimable: 0.1 };
        let h = health_score(&heavy);
        assert!(h > 40 && h < 80, "heavy real-world machine must not collapse to ~0, got {h}");
        let max = DimensionLoads { memory: 1.0, tools: 1.0, conflict: 1.0, runtime: 1.0, reclaimable: 1.0 };
        assert_eq!(health_score(&max), 0);
    }
}
