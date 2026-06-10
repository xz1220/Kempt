import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Button, Toggle, ScoreRing } from "../../src/web/components/ui";
import { IssueRow } from "../../src/web/components/blocks";
import type { DimensionResult } from "../../src/core/types";

describe("web components", () => {
  it("Button renders label, arrow and fires onClick", () => {
    let clicked = false;
    render(
      <Button variant="dark" arrow onClick={() => (clicked = true)}>
        立即扫描
      </Button>,
    );
    const btn = screen.getByRole("button", { name: /立即扫描/ });
    expect(btn.className).toContain("pill-btn");
    expect(btn.className).toContain("dark");
    // Internal workflow affordance is a forward chevron, never the external-link glyph.
    expect(btn.textContent).toContain("→");
    expect(btn.textContent).not.toContain("↗");
    fireEvent.click(btn);
    expect(clicked).toBe(true);
  });

  it("Toggle respects locked state", () => {
    let value = true;
    const { rerender } = render(<Toggle on={value} locked onChange={(v) => (value = v)} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(value).toBe(true); // locked → no change
    rerender(<Toggle on={true} onChange={(v) => (value = v)} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(value).toBe(false);
  });

  it("IssueRow (report tree) shows the metric + tag and fires onFix", () => {
    let fixed = false;
    const d: DimensionResult = {
      dimension: "tools",
      name: "工具重叠",
      severity: "warn",
      metricValue: "31",
      summary: "个技能闲置",
      findingCount: 31,
      findingIds: [],
    };
    render(<IssueRow d={d} onFix={() => (fixed = true)} />);
    expect(screen.getByText("31")).toBeTruthy();
    // long-strip tag carries the count, not a giant bento card
    expect(screen.getByText(/注意 · 31 项/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /看详情/ }));
    expect(fixed).toBe(true);
  });

  it("ScoreRing renders the score", () => {
    render(
      <svg>
        <ScoreRing score={68} />
      </svg>,
    );
    expect(screen.getByText("68")).toBeTruthy();
  });
});

import { Report } from "../../src/web/screens/Report";
import type { ScanReport } from "../../src/core/types";

describe("Report screen — the Improve promise", () => {
  const base: ScanReport = {
    id: "rpt-x",
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    host: "h",
    platform: "darwin",
    appVersion: "0.1.0",
    healthScore: 82,
    verdict: "你的 Agent 有 2 处明显的债,正在变笨。",
    worstDimension: "reclaimable",
    runtimes: [
      { agent: "claude-code", label: "Claude Code", detected: true, home: "~/.claude", counts: {} },
    ],
    dimensions: [
      { dimension: "reclaimable", name: "可回收残留", severity: "warn", metricValue: "965", metricUnit: "MB", summary: "可回收", findingCount: 1, findingIds: [] },
    ],
    findings: [],
    summary: {
      reclaimableBytes: 311 * 1024 * 1024,
      safeCount: 4,
      manualCount: 1,
      doNotTouchCount: 1,
      totalFindings: 6,
      projected: { healthAfter: 90, contextTokensSaved: 1200, bytesSaved: 311 * 1024 * 1024, findingsResolved: 4 },
    },
    errors: [],
  };

  it("shows projected health, bytes and tokens when there is something to gain", () => {
    render(<Report report={base} onRescan={() => {}} onClean={() => {}} onDimension={() => {}} />);
    const line = screen.getByText(/一键优化后预计/);
    expect(line.textContent).toContain("82 → 90");
    expect(line.textContent).toContain("311 MB");
    expect(line.textContent).toContain("1200 tokens");
  });

  it("hides the promise when nothing would change", () => {
    const clean: ScanReport = {
      ...base,
      healthScore: 100,
      summary: { ...base.summary, reclaimableBytes: 0, safeCount: 0, projected: { healthAfter: 100, contextTokensSaved: 0, bytesSaved: 0, findingsResolved: 0 } },
    };
    render(<Report report={clean} onRescan={() => {}} onClean={() => {}} onDimension={() => {}} />);
    expect(screen.queryByText(/一键优化后预计/)).toBeNull();
  });
});
