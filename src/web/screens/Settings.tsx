import { Toggle, Segmented, Button } from "../components/ui";
import { Icon } from "../components/Icon";
import { SettingRow } from "../components/blocks";
import type { Settings as SettingsT } from "../../core/types";

export function Settings({
  settings,
  onChange,
  onOpenPrivacy,
}: {
  settings: SettingsT;
  onChange: (patch: Partial<SettingsT>) => void;
  onOpenPrivacy: () => void;
}) {
  return (
    <div className="setpage">
      <h2>设置</h2>
      <div className="sp-sub">默认就是最安全的一套——只读、可还原、不上传。下面都可以按需调。</div>

      <div className="setsec">
        <div className="sl">Runtime</div>
        {settings.runtimes.map((r) => (
          <SettingRow
            key={r.agent}
            icon={r.agent === "codex" ? "report" : "tools"}
            title={r.agent === "codex" ? "Codex" : "Claude Code"}
            sub={r.agent === "codex" ? "~/.codex" : "~/.claude"}
          >
            <span className="pilltag">{r.enabled ? "已连接" : "已关闭"}</span>
            <Toggle
              on={r.enabled}
              onChange={(on) =>
                onChange({
                  runtimes: settings.runtimes.map((x) => (x.agent === r.agent ? { ...x, enabled: on } : x)),
                })
              }
            />
          </SettingRow>
        ))}
      </div>

      <div className="setsec">
        <div className="sl">扫描</div>
        <SettingRow icon="clock" title="定时自动体检" sub="后台静默扫描,有新债才提醒">
          <Segmented
            value={settings.schedule}
            onChange={(v) => onChange({ schedule: v as SettingsT["schedule"] })}
            options={[
              { label: "手动", value: "manual" },
              { label: "每天", value: "daily" },
              { label: "每周", value: "weekly" },
            ]}
          />
        </SettingRow>
        <SettingRow icon="scope" title="扫描范围" sub="全机所有项目 + 全局配置">
          <Segmented
            value={settings.scope}
            onChange={(v) => onChange({ scope: v as SettingsT["scope"] })}
            options={[
              { label: "全机", value: "all" },
              { label: "选定", value: "selected" },
            ]}
          />
        </SettingRow>
      </div>

      <div className="setsec">
        <div className="sl">清理与安全</div>
        <SettingRow icon="recycle" title="回收站保留时长" sub="到期前都能一键还原">
          <Segmented
            value={String(settings.recycleRetentionDays)}
            onChange={(v) => onChange({ recycleRetentionDays: Number(v) as SettingsT["recycleRetentionDays"] })}
            options={[
              { label: "7 天", value: "7" },
              { label: "30 天", value: "30" },
              { label: "90 天", value: "90" },
            ]}
          />
        </SettingRow>
        <SettingRow icon="shield" title="默认只读 · 移回收站不硬删" sub="核心安全保护,建议保持开启">
          <span className="micro">锁定</span>
          <Toggle on locked />
        </SettingRow>
      </div>

      <div className="setsec">
        <div className="sl">隐私与数据</div>
        <SettingRow icon="eye" title="本地完成 · 内容永不上传" sub="对话、文件、密钥从不离开本机">
          <span className="micro">锁定</span>
          <Toggle on locked />
        </SettingRow>
        <SettingRow icon="runtime" title="参与匿名埋点" sub='只报"留/清了哪些 skill",帮建全网图谱 · 可随时关'>
          <Button variant="glass" size="sm" onClick={onOpenPrivacy}>
            了解详情
          </Button>
          <Toggle on={settings.telemetryEnabled} onChange={(on) => onChange({ telemetryEnabled: on })} />
        </SettingRow>
      </div>
    </div>
  );
}

export function Privacy({
  settings,
  onChange,
  onBack,
}: {
  settings: SettingsT;
  onChange: (patch: Partial<SettingsT>) => void;
  onBack: () => void;
}) {
  return (
    <div className="privacy">
      <div className="crumb" onClick={onBack} style={{ cursor: "pointer" }}>
        <Icon name="chevron-left" size={14} />
        设置 / <b>隐私与埋点</b>
      </div>
      <div className="bracket">[ telemetry / opt-in ]</div>
      <h2>隐私与埋点</h2>
      <p className="lead2">
        同意后,我们只上报两类匿名事件:<b>① 你留下/清理了哪些 skill ② 各 skill 的调用频次</b>
        。汇总成全网"skill 有用度图谱",让 Kempt 的建议越来越准。默认关闭,随时可关。
      </p>
      <div className="twocol">
        <div className="pcol up">
          <div className="ph">
            <Icon name="check" size={20} />
            会上报(匿名)
          </div>
          <ul>
            <li>
              <span className="b" />
              公开 skill 名:<code>office-hours</code> 等真名
            </li>
            <li>
              <span className="b" />
              自定义 skill / MCP 名:<code>hash 后</code>,不含明文
            </li>
            <li>
              <span className="b" />
              留 / 清 / 调用次数等计数
            </li>
            <li>
              <span className="b" />
              一个匿名设备 ID(基于 MAC 哈希,可重置)
            </li>
          </ul>
        </div>
        <div className="pcol no">
          <div className="ph">
            <Icon name="x" size={20} />
            绝不上报
          </div>
          <ul>
            <li>
              <span className="b" />
              任何对话内容、消息原文
            </li>
            <li>
              <span className="b" />
              文件内容、代码、记忆正文
            </li>
            <li>
              <span className="b" />
              密钥、token、凭证
            </li>
            <li>
              <span className="b" />
              完整路径、项目名、employer/client 标识
            </li>
          </ul>
        </div>
      </div>
      <div className="optin">
        <div className="ot">
          <b>参与匿名埋点,帮 Kempt 变聪明</b>
          <p>你的"留/清"选择会让全网图谱更准——下次它能告诉你"留着这个的人里 89% 从没调用过"。</p>
        </div>
        <div className="oc">
          <span className="ostate">当前:{settings.telemetryEnabled ? "已开启" : "关闭"}</span>
          <Toggle on={settings.telemetryEnabled} onChange={(on) => onChange({ telemetryEnabled: on })} />
        </div>
      </div>
    </div>
  );
}
