import { Button } from "../components/ui";
import { Icon } from "../components/Icon";
import type { RuntimeInfo } from "../../core/types";

export function Onboarding({
  runtimes,
  projectCount,
  onStart,
}: {
  runtimes: RuntimeInfo[];
  projectCount: number;
  onStart: () => void;
}) {
  return (
    <div className="center" style={{ padding: "0 40px" }}>
      <div style={{ width: "100%", maxWidth: 760, margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: 36 }}>
          <div className="brand" style={{ justifyContent: "center", marginBottom: 20 }}>
            <span className="bmark" />
            <span className="bn">
              Kempt<span>.</span>
            </span>
          </div>
          <div className="bracket">[ setup / 首次启动 ]</div>
          <h1 className="thin" style={{ fontSize: "2.4rem", margin: "8px 0 12px" }}>
            先连上你的 Agent。
          </h1>
          <p style={{ fontSize: "1.02rem", color: "var(--muted)", maxWidth: 520, margin: "0 auto" }}>
            Kempt 只读地看一眼本机配置,<b style={{ color: "var(--text)", fontWeight: 600 }}>绝不改动、绝不上传</b>
            。检测到的 Runtime 会自动纳入体检,之后可在设置里开关。
          </p>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 22 }}>
          {(["claude-code", "codex"] as const).map((agent) => {
            const r = runtimes.find((x) => x.agent === agent);
            const detected = r?.detected ?? false;
            return (
              <div className="setrow" style={{ margin: 0 }} key={agent}>
                <span className="si" style={{ background: "var(--mint-bg)", color: "var(--mint-deep)" }}>
                  <Icon name={agent === "codex" ? "report" : "tools"} size={18} />
                </span>
                <div className="st2">
                  {agent === "codex" ? "Codex" : "Claude Code"}
                  <small>{detected ? `已检测 · ${r?.home ?? ""}` : "未检测到"}</small>
                </div>
                <div className="sc">
                  <span className="pilltag">{detected ? "已检测" : "未安装"}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div
          style={{ display: "flex", gap: 20, justifyContent: "center", marginBottom: 30, flexWrap: "wrap" }}
        >
          {[
            { icon: "eye", t: "只读扫描" },
            { icon: "shield", t: "本地完成 · 不上传" },
            { icon: "recycle", t: "一切改动可还原" },
            { icon: "x", t: "不碰密钥 / 活跃会话" },
          ].map((s) => (
            <span
              key={s.t}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                fontFamily: "var(--mono)",
                fontSize: ".72rem",
                color: "var(--muted)",
              }}
            >
              <span style={{ color: "var(--mint-deep)", display: "inline-flex" }}>
                <Icon name={s.icon} size={14} />
              </span>
              {s.t}
            </span>
          ))}
        </div>

        <div style={{ textAlign: "center" }}>
          <Button variant="dark" arrow onClick={onStart}>
            开始体检
          </Button>
          <div style={{ marginTop: 14, fontFamily: "var(--mono)", fontSize: ".72rem", color: "var(--faint)" }}>
            {runtimes.some((r) => r.detected)
              ? `检测到 ${runtimes.filter((r) => r.detected).length} 个 Runtime · ${projectCount} 个项目`
              : "未检测到 Claude Code 或 Codex —— 仍可进入,装好后再扫一遍。"}
          </div>
        </div>
      </div>
    </div>
  );
}
