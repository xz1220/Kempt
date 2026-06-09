import { useState } from "react";
import { Button } from "../components/ui";
import { Icon } from "../components/Icon";
import { FindingRow, SkillRow, iconFor } from "../components/blocks";
import type { ScanReport, DebtDimension, Finding } from "../../core/types";

const DIM_NAME: Record<DebtDimension, string> = {
  memory: "记忆污染",
  tools: "工具重叠",
  conflict: "指令冲突",
  runtime: "常驻运行态",
  reclaimable: "可回收残留",
};

export function Detail({
  dimension,
  report,
  selected,
  onToggle,
  onBack,
  onApply,
}: {
  dimension: DebtDimension;
  report: ScanReport;
  selected: Set<string>;
  onToggle: (id: string, next: boolean) => void;
  onBack: () => void;
  onApply: () => void;
}) {
  const dim = report.dimensions.find((d) => d.dimension === dimension);
  const findings = report.findings.filter((f) => f.dimension === dimension);
  const selCount = findings.filter((f) => selected.has(f.id)).length;
  const sevClass = dim?.severity ?? "warn";

  return (
    <>
      <div className="crumb" onClick={onBack} style={{ cursor: "pointer" }}>
        <Icon name="chevron-left" size={14} />
        Agent 债报告 / <b>{DIM_NAME[dimension]}</b>
      </div>
      <div className="dhead">
        <span className={`cic ${sevClass}`}>
          <Icon name={iconFor(dimension)} size={20} />
        </span>
        <h2>{DIM_NAME[dimension]}</h2>
        <span className={`st ${sevClass}`}>
          {findings.length} 个问题 · {sevClass === "crit" ? "严重" : sevClass === "warn" ? "注意" : "良好"}
        </span>
      </div>
      <div className="dsum">{summaryFor(dimension)}</div>

      {dimension === "tools" ? (
        <ToolsTable findings={findings} selected={selected} onToggle={onToggle} />
      ) : dimension === "conflict" ? (
        <ConflictList findings={findings} />
      ) : (
        findings.map((f) => (
          <FindingRow key={f.id} f={f} selected={selected.has(f.id)} onToggle={() => onToggle(f.id, !selected.has(f.id))} />
        ))
      )}

      {findings.length === 0 && <div className="dsum" style={{ marginTop: 20 }}>这个维度暂时没有发现问题 —— 一切正常。</div>}

      {dimension !== "conflict" && findings.length > 0 && (
        <div className="dbar">
          <div className="s">
            已选 <b>{selCount} / {findings.length}</b> 项
          </div>
          <div className="r">
            <Button variant="dark" arrow onClick={onApply}>
              加入清理清单
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function ToolsTable({
  findings,
  selected,
  onToggle,
}: {
  findings: Finding[];
  selected: Set<string>;
  onToggle: (id: string, next: boolean) => void;
}) {
  return (
    <div className="sktable">
      <div className="skhead">
        <span>技能 / MCP</span>
        <span>上次使用</span>
        <span>吃 token</span>
        <span>全网保留率</span>
        <span style={{ textAlign: "right" }}>操作</span>
      </div>
      {findings.map((f) => {
        const m = f.metric ?? { lastUsed: "—", lastUsedWarn: false, tokenCost: "—", retentionRate: 0, kind: "skill" as const };
        return (
          <SkillRow
            key={f.id}
            s={{
              id: f.id,
              name: f.title,
              sub: m.kind,
              lastUsed: m.lastUsed,
              lastUsedWarn: m.lastUsedWarn,
              tokenCost: m.tokenCost,
              retentionRate: m.retentionRate,
              action: selected.has(f.id) ? "clean" : "keep",
            }}
            onAction={(a) => onToggle(f.id, a === "clean")}
          />
        );
      })}
    </div>
  );
}

function ConflictList({ findings }: { findings: Finding[] }) {
  return (
    <>
      {findings.map((f) => (
        <ConflictPanel key={f.id} f={f} />
      ))}
    </>
  );
}

function ConflictPanel({ f }: { f: Finding }) {
  const [choice, setChoice] = useState<"left" | "right" | "both">("left");
  const c = f.conflict;
  if (!c) {
    return (
      <FindingRow f={f} selected={false} onToggle={() => {}} />
    );
  }
  return (
    <div className="conflict">
      <div className="ch">{c.title}</div>
      <div className="csub">{f.detail}</div>
      <div className="vs">
        <div className="rulep">
          <div className="src">
            <span className="tagp">{c.left.source}</span>
            {c.left.scope}
          </div>
          <div className="rule">{c.left.rule}</div>
        </div>
        <div className="vsmid">
          <span>VS</span>
        </div>
        <div className="rulep">
          <div className="src">
            <span className="tagp">{c.right.source}</span>
            {c.right.scope}
          </div>
          <div className="rule">{c.right.rule}</div>
        </div>
      </div>
      <div className="choices">
        <div className={`choice${choice === "left" ? " on" : ""}`} onClick={() => setChoice("left")}>
          <span className="radio" />以 {c.left.source} 为准
        </div>
        <div className={`choice${choice === "right" ? " on" : ""}`} onClick={() => setChoice("right")}>
          <span className="radio" />以 {c.right.source} 为准
        </div>
        <div className={`choice${choice === "both" ? " on" : ""}`} onClick={() => setChoice("both")}>
          <span className="radio" />都留,运行时再问我
        </div>
      </div>
    </div>
  );
}

function summaryFor(d: DebtDimension): string {
  switch (d) {
    case "memory":
      return '记忆是 Agent 每次会话都会读的"便利贴"。下面这些正在互相打架或已经失效,是行为飘忽的头号原因。勾选要收拾的,稍后一起处理。';
    case "tools":
      return '技能像一本目录,每次会话都要读一遍。下面这些三个月没碰过、白占上下文。"全网保留率"是其他用户里留着它的比例,低就说明确实没人用。';
    case "conflict":
      return "两套规则在打架,Agent 听谁全看运气。我把对立的两条摆出来,你挑一边,其余自动让路。";
    case "runtime":
      return "常驻进程、daemon、后台导出线程会悄悄吃启动成本与内存。下面是当前的运行态。";
    case "reclaimable":
      return "旧 session、缓存、日志是旧日记,留着只占地方。下面这些可安全回收(全部进回收站,可还原)。";
  }
}
