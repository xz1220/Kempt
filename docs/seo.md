# GitHub 平台 SEO 策略(Kempt)

> 目标:让搜 "claude code cleanup"、"agent debt"、"codex 清理"、"AI agent health"
> 的人找到 Kempt。GitHub 自身是开发者搜索的第一入口,其结果也被 Google 高权重收录。

## GitHub 搜索的排序信号(按可控性整理)

1. **仓库名与 description 的关键词命中** —— GitHub 搜索对 name/description 的字面命中权重最高。
2. **Topics** —— 既是搜索面也是发现面(topic 页本身有流量)。
3. **Stars / fork / 近期活跃度** —— 排序的社会信号;commit 频率影响 "recently updated" 排序。
4. **README 内容** —— GitHub 全文索引 README;Google 同样收录(`site:github.com` 查询常直达 README 段落)。
5. **Release 与 tag** —— 出现在 GitHub 全站 "Releases" 搜索与 RSS;带二进制的 release 提升可信度。

## 已落实 ✅

| 项 | 状态 |
|---|---|
| Description 关键词化 | ✅ `Agent-debt scanner & reversible cleaner for Claude Code / Codex — health-score your AI coding agent's local state (memory, skills, MCP, caches) via desktop app, CLI, and agent skills. Local-only, read-only by default.`(覆盖 claude code / codex / agent / cleaner / health 等高频词) |
| Topics ×14 | ✅ `ai-agents` `claude-code` `codex` `agent-debt` `context-engineering` `cleanup-tool` `developer-tools` `cli` `tauri` `rust` `typescript` `llm` `ai-coding` `macos` |
| README 双语 | ✅ EN 主 + zh-CN(双语 README 同时命中中英搜索词;互相链接) |
| README 首屏关键词 | ✅ H1 + 第一段包含 "agent debt"、"Claude Code"、"Codex"、"cleaner"、"health score" |
| 视觉与演示 | ✅ banner、7 张应用截图、CLI 终端图、mermaid 架构图(GitHub 原生渲染) |
| 徽章 | ✅ CI / License / Platform / Node / Tauri / PRs-welcome(shields.io) |
| 社区文件 | ✅ LICENSE(MIT)/ CONTRIBUTING / CHANGELOG / issue 模板 ×2 / PR 模板 / CI workflow |

## 待手动操作(需要仓库管理员)📋

1. **Social preview 图**:Settings → General → Social preview → 上传
   `docs/assets/banner.png`(1280×640 已按规范出图)。这是 Twitter/X、微信、Slack
   分享卡片的关键,GitHub API 不支持自动设置。
2. **首个 Release**:`v0.1.0` + `Kempt_0.1.0_aarch64.dmg` 附件。
   有二进制下载的 release 在搜索里的点击率远高于纯源码仓库。
3. **GitHub Pages / homepage URL**(可选):把 repo homepage 指向 release 或文档页,
   description 旁的链接位会被收录。

## 内容渠道打法(发布期)

- **awesome 列表 PR**:`awesome-claude-code`、`awesome-ai-agents`、`awesome-claude`
  等列表是 topic 流量的主要放大器;Kempt 的差异点(跨 Runtime × 打分 × 可逆)写一行带上。
- **发布叙事**:主打两个钩子 ——
  ① "你的 Agent 不是变笨了,是欠债了"(agent debt 概念位);
  ② "34 个'闲置'技能其实 30 个在用 —— 只看 mtime 的清理工具都在冤枉好人"(heat score 技术位)。
  适合 HN(Show HN)、Reddit r/ClaudeAI、X、即刻/V2EX(中文)。
- **关键词节奏**:README 与 release notes 持续使用固定词组 "agent debt"、
  "reversible cleaner"、"agent health check",让这些词的搜索结果被 Kempt 占住。

## 度量

- GitHub Insights → Traffic(referrer / popular content)每周看一次。
- 搜索验证:GitHub 搜 `claude code cleaner`、`agent debt`;Google 搜
  `github claude code cleanup tool`,确认排名变化。
