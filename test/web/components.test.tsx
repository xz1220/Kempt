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
