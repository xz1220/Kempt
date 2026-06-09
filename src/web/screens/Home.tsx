import { Button, Orb, ScoreRing } from "../components/ui";
import { Icon } from "../components/Icon";
import type { ScanReport, RuntimeInfo } from "../../core/types";

export function Home({
  report,
  runtimes,
  projectCount,
  onScan,
  onViewReport,
  onViewChecks,
}: {
  report: ScanReport | null;
  runtimes: RuntimeInfo[];
  projectCount: number;
  onScan: () => void;
  onViewReport: () => void;
  onViewChecks: () => void;
}) {
  const detected = runtimes.filter((r) => r.detected);
  if (!report) {
    return (
      <div className="hero">
        <div className="hero-text">
          <div className="bracket">[ 体检 / health-check ]</div>
          <h1>
            给你的 Agent
            <br />
            做一次体检。
          </h1>
          <p className="lead">
            扫一遍 Claude Code 与 Codex 的本地状态,几秒出一份有观点的 Agent 债报告——哪里坏了、该怎么收拾。
          </p>
          <div className="hero-actions">
            <Button variant="dark" arrow onClick={onScan}>
              立即扫描
            </Button>
            <Button variant="glass" onClick={onViewChecks}>
              看检测哪些项
            </Button>
          </div>
          <div className="reassure" style={{ marginTop: 40 }}>
            <span>
              <Icon name="eye" size={14} />
              只读扫描
            </span>
            <span>
              <Icon name="shield" size={14} />
              本地 · 不上传
            </span>
          </div>
        </div>
        <div className="floatcard">
          <div className="badges">
            <span className="badge">memory</span>
            <span className="badge">tools</span>
            <span className="badge">sessions</span>
          </div>
          <Orb />
          <div className="fc-stat">
            <span className="k">detected</span>
            <span className="v">
              {detected.length} Runtime · {projectCount} 项目
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Return state (B1')
  const worst = report.dimensions.filter((d) => d.severity !== "good").slice(0, 3);
  const ago = relativeTime(report.finishedAt);
  return (
    <div className="hero">
      <div className="hero-text">
        <div className="bracket">[ 体检 / 欢迎回来 ]</div>
        <h1>
          欢迎回来。
          <br />
          该再体检了吗?
        </h1>
        <p className="lead">距上次扫描已 {ago},随时可以重新扫一遍,看看 Agent 债涨了没。</p>
        <div className="hero-actions">
          <Button variant="dark" arrow onClick={onScan}>
            重新扫描
          </Button>
          <Button variant="glass" onClick={onViewReport}>
            查看上次报告
          </Button>
        </div>
      </div>
      <div className="lastcard">
        <div className="lc-h">
          <ScoreRing score={report.healthScore} size={84} />
          <div className="lt">
            <b>上次健康度</b>
            <span>{ago} · 全机</span>
          </div>
        </div>
        {worst.map((d) => (
          <div className="lc-row" key={d.dimension}>
            <span className={`dot ${d.severity}`} />
            {d.name} · {d.summary.slice(0, 16)}
          </div>
        ))}
      </div>
    </div>
  );
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m} 分钟前`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.round(h / 24)} 天前`;
}
