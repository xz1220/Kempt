import React from "react";
import { Icon } from "./Icon";
import { Checkbox, Button, fmtBytes } from "./ui";
import type { DimensionResult, DebtDimension, Finding, RecycleEntry } from "../../core/types";

export function iconFor(d: DebtDimension): string {
  return { memory: "memory", tools: "tools", conflict: "conflict", runtime: "runtime", reclaimable: "clean" }[d];
}

const METRIC_LABEL: Record<DebtDimension, string> = {
  memory: "问题",
  tools: "闲置",
  conflict: "冲突",
  runtime: "异常",
  reclaimable: "可回收",
};

/** A single long-strip row in the report tree (V2). One issue, one line, click for detail. */
export function IssueRow({
  d,
  evidence,
  onFix,
}: {
  d: DimensionResult;
  evidence?: string[];
  onFix?: () => void;
}) {
  const sev = d.severity;
  const sevLabel = sev === "crit" ? "严重" : sev === "warn" ? "注意" : "良好";
  const tag =
    sev === "good"
      ? "良好"
      : d.dimension !== "reclaimable" && d.findingCount > 0
        ? `${sevLabel} · ${d.findingCount} 项`
        : sevLabel;
  return (
    <div className="irow">
      <span className={`isev ${sev}`} />
      <div className="im">
        <div className="it">
          <span className="nm">{d.name}</span>
          <span className={`st ${sev}`}>{tag}</span>
        </div>
        <div className="desc2">{d.summary}</div>
        {evidence && evidence.length > 0 && (
          <div className="chips">
            {evidence.map((e, i) => (
              <span className="chip" key={i}>
                {e}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="imetric">
        <b>
          {d.metricValue}
          {d.metricUnit && <small>{d.metricUnit}</small>}
        </b>
        <span>{METRIC_LABEL[d.dimension] ?? "项"}</span>
      </div>
      {sev === "good" ? (
        <span className="inone">无需操作</span>
      ) : (
        <Button variant={sev === "crit" ? "dark" : "glass"} size="sm" arrow onClick={onFix}>
          看详情
        </Button>
      )}
    </div>
  );
}

export function FindingRow({
  f,
  selected,
  onToggle,
}: {
  f: Finding;
  selected: boolean;
  onToggle: () => void;
}) {
  const sev = f.risk === "high" ? "crit" : "warn";
  const high = f.confidence === "high";
  return (
    <div className="finding">
      <span className={`sev ${sev}`} />
      <div className="fm">
        <div className="ft">{f.title}</div>
        <div className="why">{f.detail}</div>
        {f.evidence.length > 0 && (
          <div className="chips">
            {f.evidence.map((e, i) => (
              <span className="chip" key={i}>
                {e}
              </span>
            ))}
          </div>
        )}
        <div className="frow">
          {f.suggestion && (
            <span className="sugg">
              <Icon name="check" size={14} />
              建议:{f.suggestion}
            </span>
          )}
          <span className={`conf ${high ? "high" : "rev"}`}>{high ? "高置信" : "待确认"}</span>
        </div>
      </div>
      <div className="check">
        <Checkbox checked={selected} onChange={onToggle} />
      </div>
    </div>
  );
}

export interface SkillRowData {
  id: string;
  name: string;
  sub: string;
  lastUsed: string;
  lastUsedWarn: boolean;
  tokenCost: string;
  retentionRate: number; // 0..1
  action: "clean" | "keep";
}

export function SkillRow({ s, onAction }: { s: SkillRowData; onAction: (a: "clean" | "keep") => void }) {
  const pct = Math.round(s.retentionRate * 100);
  const bar = pct < 20 ? "lo" : pct < 60 ? "mid" : "hi";
  return (
    <div className="skrow">
      <div className="skn">
        {s.name}
        <small>{s.sub}</small>
      </div>
      <div className={`skv${s.lastUsedWarn ? " warn" : ""}`}>{s.lastUsed}</div>
      <div className="skv">{s.tokenCost}</div>
      <div className="retain">
        <div className="bar">
          <i className={bar} style={{ width: `${pct}%` }} />
        </div>
        <span className="pc">{pct}%</span>
      </div>
      <div className="skact">
        <span className="seg">
          <b className={s.action === "clean" ? "on clean" : ""} onClick={() => onAction("clean")}>
            清理
          </b>
          <b className={s.action === "keep" ? "on keep" : ""} onClick={() => onAction("keep")}>
            保留
          </b>
        </span>
      </div>
    </div>
  );
}

/**
 * History rows (V2 C5). The most-recent clean batch is undoable (`recent`);
 * older records are view-only — no "还原 / 不可撤回" affordance, just source + expiry.
 */
export function HistoryRow({
  e,
  recent,
  onUndo,
}: {
  e: RecycleEntry;
  recent?: boolean;
  onUndo?: () => void;
}) {
  const days = Math.max(0, Math.ceil((new Date(e.expiresAt).getTime() - Date.now()) / 86400000));
  return (
    <div className={`binrow${recent ? " recent" : ""}`}>
      <span className="bic">
        <Icon name={recent ? "history" : "report"} size={17} />
      </span>
      <div className="bn">
        {e.name}
        <small>
          来自:{e.source}
          {e.sizeBytes ? ` · ${fmtBytes(e.sizeBytes)}` : ""}
        </small>
      </div>
      <div className="bacts">
        {recent ? (
          <>
            <span className="st good">最近一次 · 可撤回</span>
            <Button variant="dark" size="sm" arrow onClick={onUndo}>
              撤回最近一次
            </Button>
          </>
        ) : (
          <span className="bexp">{days} 天后自动清空</span>
        )}
      </div>
    </div>
  );
}

export function SettingRow({
  icon,
  title,
  sub,
  children,
}: {
  icon?: string;
  title: string;
  sub: string;
  children: React.ReactNode;
}) {
  return (
    <div className="setrow">
      <span className="si">{icon && <Icon name={icon} size={18} />}</span>
      <div className="st2">
        {title}
        <small>{sub}</small>
      </div>
      <div className="sc">{children}</div>
    </div>
  );
}
