# Agent 管家 v0 PRD

状态：草案
日期：2026-05-22
版本：v0.5
形态：桌面端 / 本地 Web 应用

## 1. 背景与目标

Codex、Claude Code 等 AI Coding Agent 的重度用户，会在本地积累大量 session、logs、cache、memory、skills、MCP、hooks、插件和运行态残留。用户真正困难的不是“找大文件”，而是判断哪些东西只是历史，哪些东西会影响 Agent 行为，哪些东西涉及密钥、上下文或当前工作，不能碰。

Agent 管家是 AI Coding Agent 重度用户的本地电脑管家。v0 的目标是用只读扫描和 dry-run 报告，让用户理解本机 Agent 环境，并得到可信的清理、归档、诊断和瘦身建议。

v0 必须做到：

- 支持 Codex 和 Claude Code。
- 展示本机 Agent 环境健康状态、空间占用、风险分布和最近活跃状态。
- 把建议分成可安全清理、建议归档、需要确认、不会处理和无法判断。
- 对每个建议解释原因、风险、预计收益和恢复方式。
- 默认只读、默认 dry-run，不修改或删除任何文件。
- 为后续真实清理、防护、诊所和软件管家能力打下数据模型基础。

产品气质应接近“可信的本地管家”，不是“吓人的系统清理器”。

## 2. 用户与场景

目标用户：

- 重度 Agent 用户：每天使用 Codex、Claude Code 或多个 Agent 工具写代码，痛点是本地状态变重、权限请求变多、上下文和历史记录混乱。
- Agent 工具链维护者：维护团队内 Agent 配置、MCP、hooks、skills，希望快速判断一台机器上的 Agent 环境是否健康。
- 谨慎型个人开发者：想清理空间和历史痕迹，但担心误删代码、密钥、活跃 session 或重要上下文。

核心场景：

- 我想知道为什么 Agent 变慢了：查看 session、日志、配置、skills、MCP、hooks、插件和进程状态。
- 我想清理 Agent 残留，但不想冒险：查看 dry-run 清理计划，不执行删除。
- 我想知道配置有没有明显问题：检查 MCP 命令、hooks、skills、项目说明文件和权限配置。
- 我想找出跑着没用的 Agent 相关进程：观察疑似 Agent 子进程、dev server 和端口占用。
- 我想把扫描结果发给别人看：导出默认脱敏的 JSON 或 HTML 报告。

## 3. v0 范围

产品形态：

- 首选本地 Web 应用或桌面端应用。
- 两种形态共享同一套扫描引擎和数据模型。
- CLI 可以作为调试入口，但不是主要体验。

支持平台：

- v0 优先支持 macOS。
- Linux 保留路径抽象，不作为首发验收范围。
- Windows 暂不支持。

支持产品：

- 首发：Codex、Claude Code。
- 后续可扩展：Cursor、Gemini CLI、Aider、Continue。

v0 不做：

- 不自动删除文件、目录、session 或配置。
- 不提供真实执行清理的 `apply` 能力。
- 不修改 Agent 配置、shell 配置、IDE 配置或项目文件。
- 不读取或展示密钥内容。
- 不上传扫描结果。
- 不做常驻守护进程、实时拦截、账号体系、云同步或团队控制台。

## 4. 核心体验

### 4.1 首页仪表盘

首页是第一屏，不做营销页。必须展示：

- 总体状态：健康、需要整理、需要确认、发现风险。
- 已识别 Agent：Codex、Claude Code，以及未安装或未配置状态。
- 可安全清理空间估算、需要确认空间估算、不会处理项目数量。
- 最近一次扫描时间。
- 主要问题摘要。

首页操作：

- 开始扫描。
- 查看清理计划。
- 查看诊断问题。
- 导出报告。

### 4.2 清理计划

清理计划展示 dry-run 结果，按建议等级分组：

- 可安全清理。
- 建议归档。
- 需要确认。
- 我不会碰。
- 无法判断。

每个项目必须展示 Agent 来源、类别、路径或脱敏路径、大小、最近修改时间、风险等级、推荐动作、判断理由、影响和恢复方式。

v0 不提供删除按钮。未来版本可以增加“归档到本地备份”和“移动到废纸篓”。

### 4.3 诊所

诊所解释 Agent 为什么变慢、为什么一直要权限、为什么工具不可用。

首批诊断项：

- 配置冲突。
- MCP 命令不存在、路径不可访问或权限过宽。
- hooks 风险。
- skills 重复、异常大、长期未使用或来源不清。
- 过大的 session / transcript / memory。
- 插件带来的 skills、MCP、hooks 和 persistent data。
- 可疑长期运行进程或 stale PID 文件。
- 用户合法启用但可关闭的常驻运行：daemon、telemetry exporter、auto-updater、HTTP hook 监听器等。

### 4.4 运行态与报告

运行态页面只观察，不结束进程。展示疑似 Agent 相关进程、Agent 启动的 dev server、运行时间过长的子进程、端口占用和脱敏命令。除 dev server 外，还要区分展示 Agent 自身的 daemon、telemetry exporter、auto-updater、HTTP hook 监听器等常驻进程，并说明各自来源。

报告导出支持：

- JSON：用于调试、自动化和 bug report。
- HTML：用于给自己或团队成员查看。

导出报告必须默认脱敏。

## 5. 功能需求

### 5.1 扫描流程

首次打开应用时：

1. 告知用户：只读扫描、不会删除、不会上传。
2. 展示默认扫描范围。
3. 用户点击“开始扫描”。
4. 应用显示扫描阶段和进度。
5. 扫描完成后进入首页仪表盘。

重新扫描时：

- 显示当前扫描阶段和已完成扫描器。
- 遇到权限问题时继续扫描其他项目。
- 扫描结束后汇总错误和跳过项。

### 5.2 详情与筛选

用户点击任意清理项或诊断项后，进入详情抽屉或详情页。详情中展示证据、判断规则、风险原因、恢复方式，以及为什么 v0 会或不会建议处理它。

清理计划支持按 Agent、类别、风险筛选，按大小和最近修改时间排序，并支持只看需要确认项目。

### 5.3 输出数据

JSON 报告的核心字段：

```json
{
  "summary": {
    "status": "needs_cleanup",
    "safe_reclaim_bytes": 1288490188,
    "manual_review_bytes": 440401920,
    "blocked_count": 3
  },
  "items": [
    {
      "id": "codex.logs.old.001",
      "agent": "codex",
      "category": "logs",
      "path": "~/.codex/log/codex-tui.log",
      "size_bytes": 859832320,
      "age_days": 45,
      "recommendation": "safe_to_clean",
      "confidence": "high",
      "risk": "low",
      "reason": "超过 30 天，且未关联活跃进程",
      "recovery": "删除后日志不可恢复，但不影响代码和配置"
    }
  ]
}
```

核心实体：

- `ScanTarget`：`agent`、`name`、`path`、`target_type`、`source`、`exists`、`readable`、`origin_rule`、`sensitivity`。
- `ScanFinding`：`id`、`agent`、`category`、`path`、`size_bytes`、`modified_at`、`recommendation`、`confidence`、`risk`、`reason`、`recovery`、`evidence`、`source_kind`、`active_process_refs`、`redaction_level`。
- `ScanReport`：`started_at`、`finished_at`、`host`、`platform`、`app_version`、`summary`、`findings`、`errors`。

## 6. 扫描与建议规则

详细源码依据见 [Agent 清理能力源码走查笔记](source-notes-agent-cleanup.md)。PRD 只保留产品层规则。

### 6.1 扫描对象

Codex：

- Codex home：优先 `CODEX_HOME`，否则 `~/.codex`。
- session rollout、archived sessions、history、logs、SQLite state/log/goal 数据库。
- `config.toml`、`requirements.toml`、MCP、skills、hooks、plugins。
- `auth.json`、`secrets/` 只识别存在性和大小，永远不读取内容。
- Codex TUI、app-server、MCP 子进程和 dev server。

Claude Code：

- Claude home：优先 `CLAUDE_CONFIG_DIR`，否则 `~/.claude`。
- project transcript、subagent transcript、remote-agent sidecar、history、paste-cache。
- settings、`.mcp.json`、MCP、skills、hooks、plugins、auto-memory。
- `sessions/<pid>.json` 并发 session 注册文件。
- `CLAUDE.md` 自动发现路径和体积异常。

项目目录：

- `AGENTS.md`、`CLAUDE.md`、`.codex`、`.claude`、`.mcp.json`。
- project-local skills、commands、hooks、MCP server。
- 已不存在项目路径仍留在全局配置中的记录。

项目扫描必须避免深度遍历 `node_modules`、`.git`、`dist`、`build`、`.next` 等目录。

### 6.2 建议等级

- `safe_to_clean`：旧日志、trace、临时缓存、确认死亡的 PID 文件。必须超过阈值、无活跃进程引用、不含配置、密钥、session 正文或用户文档。
- `archive_recommended`：旧 session、旧 transcript、subagent 记录、远端任务 sidecar、auto-memory 快照。默认建议归档，不建议直接删除。
- `manual_review`：prompt history、paste-cache、MCP、skills、hooks、plugins、SQLite、配置文件、plugin data。
- `do_not_touch`：auth、secrets、token/keychain 相关文件、活跃 session、正在运行进程引用的文件、Git 未保存内容。
- `unknown`：路径来源不明、类型无法判断、跨平台状态无法确认。

### 6.3 瘦身能力

v0 的瘦身不等于删除文件，必须把空间、启动成本、上下文噪声和隐私风险分开展示。

首批瘦身能力：

- Session 生命周期管理：按 Agent、项目、session、subagent、远端任务聚合历史；展示最大、最久未使用和最近活跃 session。
- Skills 瘦身：区分 user、project、managed/system、plugin、legacy command 来源；识别重复、失效、异常大、被禁用和长期未被引用的候选项。
- MCP 瘦身：识别重复 command/URL、缺失命令、缺失 cwd、缺失 env var、未批准或被禁用 server；建议收敛作用域和 tools allow/deny。
- Hook 和插件瘦身：hooks 默认需要确认；插件拆成 skills、MCP、hooks、apps 和 persistent data 展示。
- 上下文膨胀诊断：识别大型项目说明文件、过多 skills、过多 MCP tools、过长 tool output、过宽自动记忆。
- 轻量运行建议：对 Claude Code 可提示 `--bare`、`--disable-slash-commands`、显式 tools/MCP/config；对 Codex 可提示 token/context 相关配置影响。
- 活跃运行瘦身：识别 daemon、telemetry exporter、auto-updater、HTTP hook 监听器等用户合法启用、可关闭的常驻进程；给出关闭方式、关闭影响和重新启用方式。不区分良性与孤儿进程，不主动结束任何进程。

## 7. 隐私与安全

安全原则：

- 默认只读。
- 默认 dry-run。
- 没有真实删除能力。
- 不跟随可疑 symlink 删除或建议删除未知目标。
- 不展示疑似密钥的完整内容。
- 不建议删除当前活跃 session。
- 不建议删除最近 24 小时内改动过的 session、配置或项目文件。
- 不建议删除任何 Git 仓库里的未保存内容。
- 对不可读文件给出状态，不尝试提权。
- 对 prompt history、paste-cache、session transcript、auto-memory 默认不读取正文。
- 对 SQLite、WAL、配置、hooks、skills、MCP、plugin data 默认不直接删除。

脱敏要求：

- 所有扫描在本地完成。
- 默认不联网。
- 默认不上传报告。
- 默认不展示密钥内容。
- 导出报告默认脱敏用户名、完整 home 路径、token、secret、password、private key。
- 用户可以查看“本次扫描访问过哪些路径”。
- 不记录 session 正文内容，只记录路径、大小、时间和类别。

## 8. 验收、里程碑与开放问题

### 8.1 验收标准

v0 完成时必须满足：

- 在 macOS 上可打开桌面端应用或本地 Web UI。
- 用户可以从 UI 发起扫描。
- 未配置 Codex 或 Claude Code 时，UI 输出清楚的缺失说明，而不是报错退出。
- 首页展示总体状态、可安全清理空间、需要确认空间、不会处理项目数量和最近扫描时间。
- 清理计划页面按建议等级分组。
- 对 Codex 和 Claude Code 至少各有 5 类扫描项。
- 所有扫描项都有 recommendation、reason、risk 和 recovery。
- v0 不会修改或删除文件。
- JSON 报告可被解析，并包含 summary 和 items。
- HTML 报告可导出，且默认脱敏。
- 进程扫描不会结束或修改任何进程。
- 遇到权限不足时继续扫描其他项目，并把错误纳入报告。
- 有单元测试覆盖判断规则。
- 有集成测试验证扫描和 dry-run 不产生文件系统变更。
- 有端到端测试覆盖首次打开、扫描、查看清理计划和导出报告。

### 8.2 成功指标

- 用户能在 1 分钟内通过仪表盘理解本机 Agent 环境大概状态。
- 用户能明确区分可清理、需归档、需确认和不会处理的内容。
- dry-run 输出中每个清理建议都有可理解理由。
- 用户能从 UI 找到扫描范围和隐私规则。
- 扫描过程没有误报密钥内容。
- 扫描过程没有修改文件。

### 8.3 里程碑

- M1：完成 PRD、信息架构、源码校准路径规则和 JSON schema 初稿。
- M2：实现本地 Web UI 或桌面端壳，完成首页、清理计划、诊所、运行态、设置页面空状态。
- M3：实现 Codex、Claude Code、配置和进程扫描器。
- M4：实现推荐等级、JSON/HTML 报告、核心规则测试和 dry-run 不变更验证。
- M5：补齐 README 使用说明、截图、示例报告，并真实机器 dogfood 一轮。

### 8.4 开放问题

- v0 技术栈选择：Tauri、Electron、纯本地 Web，还是先做 localhost Web UI？
- 扫描引擎用 Node、Rust、Go 还是 Python？
- HTML 报告是否需要支持分享前二次脱敏预览？
- 后续真实清理是先做归档，还是移动到废纸篓？
