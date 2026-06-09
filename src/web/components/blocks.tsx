import React from "react";
import { Icon } from "./Icon";
import { Checkbox, Button, fmtBytes } from "./ui";
import type { DimensionResult, DebtDimension, Finding, RecycleEntry } from "../../core/types";

export function iconFor(d: DebtDimension): string {
  return { memory: "memory", tools: "tools", conflict: "conflict", runtime: "runtime", reclaimable: "clean" }[d];
}

export function DimensionCard({ d, onFix }: { d: DimensionResult; onFix?: () => void }) {
  return (
    <div className="bcard">
      <div className="top">
        <span className={`cic ${d.severity}`}>
          <Icon name={iconFor(d.dimension)} size={19} />
        </span>
        <span className="cname">{d.name}</span>
        {d.severity === "good" && (
          <span className="st good" style={{ marginLeft: "auto" }}>
            良好
          </span>
        )}
      </div>
      <div className="metric">
        {d.metricValue}
        {d.metricUnit && <small>{d.metricUnit}</small>}
      </div>
      <div className="desc">{d.summary}</div>
      {d.severity === "good" ? (
        <span className="none">无需操作</span>
      ) : (
        <span className="fix" onClick={onFix}>
          {d.dimension === "reclaimable" ? "清理 →" : d.dimension === "conflict" ? "查看 →" : "收拾 →"}
        </span>
      )}
    </div>
  );
}

export function FeatureCard({
  d,
  evidence,
  onFix,
}: {
  d: DimensionResult;
  evidence: string[];
  onFix?: () => void;
}) {
  return (
    <div className="bcard feat">
      <div className="top">
        <span className="cic crit">
          <Icon name="memory" size={19} />
        </span>
        <span className="cname">{d.name}</span>
        <span className="st crit" style={{ marginLeft: "auto" }}>
          严重
        </span>
      </div>
      <div className="lead">{d.summary}</div>
      <div className="evid">
        <div className="micro">证据 · evidence</div>
        <div className="chips">
          {evidence.slice(0, 4).map((e, i) => (
            <span className="chip" key={i}>
              {e}
            </span>
          ))}
        </div>
      </div>
      <span className="fix" onClick={onFix}>
        看证据并收拾({d.findingCount} 项) →
      </span>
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

export function BinRow({ e, onRestore }: { e: RecycleEntry; onRestore: () => void }) {
  const days = Math.max(0, Math.ceil((new Date(e.expiresAt).getTime() - Date.now()) / 86400000));
  return (
    <div className="binrow">
      <span className="bic">
        <Icon name="report" size={17} />
      </span>
      <div className="bn">
        {e.name}
        <small>来自:{e.source}</small>
      </div>
      <span className="bsz">{fmtBytes(e.sizeBytes)}</span>
      <span className="bexp">{days} 天后永久删除</span>
      <Button variant="glass" size="sm" onClick={onRestore}>
        还原
      </Button>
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
