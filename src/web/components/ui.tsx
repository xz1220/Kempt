import React from "react";
import { Icon } from "./Icon";
import type { Severity } from "../../core/types";

/** Shared SVG gradient defs (referenced by ScoreRing via url(#vg)). Render once. */
export function SvgDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        <linearGradient id="vg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#34D399" />
          <stop offset="1" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function Button({
  children,
  variant = "dark",
  size = "md",
  arrow = false,
  onClick,
  disabled,
  type = "button",
}: {
  children: React.ReactNode;
  variant?: "dark" | "glass" | "mint" | "danger";
  size?: "md" | "sm";
  arrow?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={`pill-btn ${variant}${size === "sm" ? " sm" : ""}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
      {/* Forward chevron = "proceed in this in-app workflow". An external-link glyph
          (↗) is reserved for targets actually opened outside the app. */}
      {arrow && <span className="ar">→</span>}
    </button>
  );
}

export function StatusPill({ sev, children }: { sev: Severity; children: React.ReactNode }) {
  return <span className={`st ${sev}`}>{children}</span>;
}

export function Badge({ children }: { children: React.ReactNode }) {
  return <span className="badge">{children}</span>;
}

export function Toggle({
  on,
  locked,
  onChange,
}: {
  on: boolean;
  locked?: boolean;
  onChange?: (next: boolean) => void;
}) {
  return (
    <div
      role="switch"
      aria-checked={on}
      aria-disabled={locked}
      className={`toggle${on ? " on" : ""}${locked ? " lock" : ""}`}
      onClick={() => !locked && onChange?.(!on)}
      onKeyDown={(e) => {
        if (!locked && (e.key === "Enter" || e.key === " ")) onChange?.(!on);
      }}
      tabIndex={locked ? -1 : 0}
    />
  );
}

export function Segmented({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { label: string; value: string }[];
  value: string;
  onChange?: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className={`segsel${disabled ? " disabled" : ""}`} role="tablist" aria-disabled={disabled}>
      {options.map((o) => (
        <b
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          aria-disabled={disabled}
          className={o.value === value ? "on" : ""}
          onClick={() => !disabled && onChange?.(o.value)}
        >
          {o.label}
        </b>
      ))}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange?: (next: boolean) => void;
}) {
  return (
    <div
      role="checkbox"
      aria-checked={checked}
      tabIndex={0}
      className={`cb${checked ? " on" : ""}`}
      onClick={() => onChange?.(!checked)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onChange?.(!checked);
      }}
    >
      {checked && <Icon name="check" size={14} strokeWidth={3} />}
    </div>
  );
}

export function ScoreRing({ score, size = 120, label }: { score: number; size?: number; label?: string }) {
  const sw = size * 0.066;
  const r = size / 2 - sw;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, score));
  const off = c * (1 - clamped / 100);
  return (
    <div style={{ width: size, height: size, position: "relative", flex: "none" }}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(17,24,39,.08)" strokeWidth={sw} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="url(#vg)"
          strokeWidth={sw}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={off}
        />
      </svg>
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <b style={{ fontSize: size * 0.27, fontWeight: 300, letterSpacing: "-0.03em", lineHeight: 1 }}>{clamped}</b>
        {label && (
          <span
            style={{
              fontFamily: "var(--mono)",
              fontSize: size * 0.09,
              color: "var(--faint)",
              textTransform: "uppercase",
              letterSpacing: "0.08em",
              marginTop: 3,
            }}
          >
            {label}
          </span>
        )}
      </div>
    </div>
  );
}

export function Orb({ pale, size = 168 }: { pale?: boolean; size?: number }) {
  return <div className={`orb${pale ? " pale" : ""}`} style={{ width: size, height: size }} />;
}

export function Spinner() {
  return <span className="spinner" />;
}

export function fmtBytes(n?: number): string {
  if (!n || n <= 0) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
