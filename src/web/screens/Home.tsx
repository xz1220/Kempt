import { useState } from "react";
import { Button, Orb, ScoreRing } from "../components/ui";
import { Icon } from "../components/Icon";
import { iconFor } from "../components/blocks";
import type { ScanReport, RuntimeInfo, DebtDimension } from "../../core/types";

const CHECKS: { d: DebtDimension; t: string; s: string }[] = [
  { d: "memory", t: "记忆污染", s: "CLAUDE.md / 记忆文件里过期、重复、互相矛盾的条目" },
  { d: "tools", t: "工具重叠", s: "长期没用过、互相覆盖的技能与 MCP,每次会话白占上下文" },
  { d: "conflict", t: "指令冲突", s: "Claude Code 与 Codex 两套配置里互相打架的规则" },
  { d: "runtime", t: "常驻运行态", s: "残留进程、孤儿 daemon、被占用的锁" },
  { d: "reclaimable", t: "可回收残留", s: "旧 session、缓存、日志 —— 安全回收,随时可还原" },
];

function ChecksDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dh">
          <div className="bracket">[ scanner / read-only ]</div>
          <h3 className="thin">体检会查这 5 件事</h3>
          <p>全程只读、本地完成。不读密钥与活跃会话,清理一律先进回收站。</p>
        </div>
        <div className="db">
          {CHECKS.map((c) => (
            <div className="setrow" style={{ margin: "0 0 10px" }} key={c.d}>
              <span className="si" style={{ background: "var(--mint-bg)", color: "var(--mint-deep)" }}>
                <Icon name={iconFor(c.d)} size={18} />
              </span>
              <div className="st2">
                {c.t}
                <small>{c.s}</small>
              </div>
            </div>
          ))}
        </div>
        <div className="dfoot">
          <span className="note">看完就可以放心扫了</span>
          <div className="r">
            <Button variant="dark" arrow onClick={onClose}>
              知道了
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Home({
  report,
  runtimes,
  projectCount,
  onScan,
  onViewReport,
}: {
  report: ScanReport | null;
  runtimes: RuntimeInfo[];
  projectCount: number;
  onScan: () => void;
  onViewReport: () => void;
}) {
  const [checksOpen, setChecksOpen] = useState(false);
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
            <Button variant="glass" onClick={() => setChecksOpen(true)}>
              看检测哪些项
            </Button>
          </div>
          {checksOpen && <ChecksDialog onClose={() => setChecksOpen(false)} />}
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
