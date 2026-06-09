import { Icon } from "./Icon";
import type { RuntimeInfo } from "../../core/types";

export type NavKey = "home" | "report" | "clean" | "settings";

const NAV: { key: NavKey; label: string; icon: string }[] = [
  { key: "home", label: "体检", icon: "home" },
  { key: "report", label: "报告", icon: "report" },
  { key: "clean", label: "清理", icon: "clean" },
  { key: "settings", label: "设置", icon: "settings" },
];

export function Sidebar({
  active,
  onNavigate,
  runtimes,
  cleanBadge,
  projectCount = 0,
}: {
  active: NavKey;
  onNavigate: (k: NavKey) => void;
  runtimes: RuntimeInfo[];
  cleanBadge?: number;
  projectCount?: number;
}) {
  const detected = runtimes.filter((r) => r.detected);
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="bmark" />
        <span className="bn">
          Kempt<span>.</span>
        </span>
      </div>
      <div className="navlabel">Workspace</div>
      <nav>
        {NAV.map((n) => (
          <a
            key={n.key}
            className={`nav${active === n.key ? " active" : ""}`}
            onClick={() => onNavigate(n.key)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter") onNavigate(n.key);
            }}
          >
            <Icon name={n.icon} />
            {n.label}
            {n.key === "clean" && cleanBadge ? <span className="bdg">{cleanBadge}</span> : null}
          </a>
        ))}
      </nav>
      <div className="sp" />
      <div className="rt">
        <div className="micro">已接入 Runtime</div>
        {detected.length === 0 ? (
          <div className="rtrow" style={{ color: "var(--faint)" }}>
            未检测到
          </div>
        ) : (
          detected.map((r) => (
            <div className="rtrow" key={r.agent}>
              <span className="d" />
              {r.label}
            </div>
          ))
        )}
        <div className="rtfoot">{projectCount} 个项目 · 全机</div>
      </div>
    </aside>
  );
}
