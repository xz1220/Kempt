import { Icon } from "../components/Icon";
import type { ScanProgress } from "../../core/types";

export function Scanning({ progress }: { progress: ScanProgress }) {
  const r = 100;
  const c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(100, progress.percent)) / 100);
  return (
    <div className="center">
      <div className="scan-orb">
        <div className="orb pale" />
        <svg viewBox="0 0 208 208">
          <circle className="track2" cx="104" cy="104" r="100" />
          <circle
            className="prog"
            cx="104"
            cy="104"
            r="100"
            strokeDasharray={c}
            strokeDashoffset={off}
          />
        </svg>
      </div>
      <div className="scan-cap">
        <div className="pct">
          {Math.round(progress.percent)}
          <small>%</small>
        </div>
        <div className="lbl">{progress.currentLabel}</div>
      </div>
      <div className="scanlist">
        {progress.steps.map((s) => (
          <div className={`scanitem ${s.status}`} key={s.key}>
            <span className="ic">
              {s.status === "done" ? (
                <Icon name="check" size={20} strokeWidth={2.4} />
              ) : s.status === "active" ? (
                <Icon name="spinner" size={20} strokeWidth={2.2} />
              ) : (
                <Icon name="circle" size={20} />
              )}
            </span>
            {s.label}
            <span className="m">{s.meta ?? (s.status === "todo" ? "等待" : "")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
