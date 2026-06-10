import { Button, ScoreRing } from "../components/ui";
import { Icon } from "../components/Icon";
import { IssueRow } from "../components/blocks";
import type { ScanReport, DebtDimension } from "../../core/types";

export function Report({
  report,
  onRescan,
  onClean,
  onDimension,
}: {
  report: ScanReport;
  onRescan: () => void;
  onClean: () => void;
  onDimension: (d: DebtDimension) => void;
}) {
  const evidenceFor = (dim: DebtDimension) =>
    report.findings
      .filter((f) => f.dimension === dim)
      .flatMap((f) => f.evidence)
      .slice(0, 3);
  // Whether anything is actionable at all; the modal shows its own grouped item
  // count, so the button intentionally carries no number (a findings-count here
  // would contradict the modal's bundle count).
  const cleanable = report.summary.safeCount + report.summary.manualCount > 0;
  const finishedAt = new Date(report.finishedAt);
  const when = `${timeStr(finishedAt)} · 全机扫描 · ${report.runtimes
    .filter((r) => r.detected)
    .map((r) => r.label.toUpperCase())
    .join(" + ")}`;

  return (
    <>
      <div className="rhead">
        <div>
          <div className="bracket">[ agent_debt_report ]</div>
          <h2>Agent 债报告</h2>
          <div className="meta">{when}</div>
        </div>
        <div className="ractions">
          <Button variant="glass" onClick={onRescan}>
            <Icon name="refresh" size={16} />
            重新扫描
          </Button>
          {cleanable && (
            <Button variant="dark" arrow onClick={onClean}>
              一键清理
              {report.summary.reclaimableBytes > 0 && ` · 回收 ${humanBytes(report.summary.reclaimableBytes)}`}
            </Button>
          )}
        </div>
      </div>

      <div className="verdict">
        <ScoreRing score={report.healthScore} label="健康度" />
        <div className="vbody">
          <h3>{report.verdict}</h3>
          <p>{verdictDetail(report)}</p>
          {improveLine(report) && (
            <p style={{ marginTop: 8, color: "var(--mint-deep)", fontWeight: 600 }}>
              <Icon name="recycle" size={14} /> {improveLine(report)}
            </p>
          )}
        </div>
      </div>

      <div className="itree">
        {report.dimensions.map((d) => (
          <IssueRow
            key={d.dimension}
            d={d}
            evidence={evidenceFor(d.dimension)}
            onFix={() => onDimension(d.dimension)}
          />
        ))}
      </div>

      <div className="garnish">
        <Icon name="runtime" size={14} />
        发现 {report.summary.totalFindings} 项 · 可回收 {humanBytes(report.summary.reclaimableBytes)} · 默认只读、可还原。
      </div>
    </>
  );
}

/** The Improve promise: what the one-click clean is expected to deliver. */
function improveLine(report: ScanReport): string | null {
  const p = report.summary.projected;
  if (!p) return null;
  const parts: string[] = [];
  if (p.healthAfter > report.healthScore) parts.push(`健康度 ${report.healthScore} → ${p.healthAfter}`);
  if (p.bytesSaved > 0) parts.push(`释放 ${humanBytes(p.bytesSaved)}`);
  if (p.contextTokensSaved > 0) parts.push(`每会话省 ~${p.contextTokensSaved} tokens`);
  if (!parts.length) return null;
  return `一键优化后预计:${parts.join(" · ")}`;
}

function verdictDetail(report: ScanReport): string {
  const worst = report.dimensions.find((d) => d.dimension === report.worstDimension);
  const tools = report.dimensions.find((d) => d.dimension === "tools");
  const parts: string[] = [];
  if (worst) parts.push(`最严重是${worst.name}——${worst.summary}`);
  // Mention tools only when it isn't already the headline, and quote its own
  // summary — the findings there may be bloat, not "unused", so no hardcoded copy.
  if (tools && tools.severity !== "good" && tools.dimension !== report.worstDimension)
    parts.push(`另外${tools.name}:${tools.summary}`);
  return parts.join(" ") + "";
}

function timeStr(d: Date): string {
  const diff = Date.now() - d.getTime();
  if (diff < 120000) return "刚刚";
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function humanBytes(n: number): string {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
