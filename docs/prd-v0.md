# Agent 管家 v0 PRD

状态：草案
日期：2026-05-22
版本：v0.3
形态：桌面端 / 本地 Web 应用

## 1. 背景

Codex、Claude Code 等 AI Coding Agent 的重度用户，会在本地电脑上积累大量运行痕迹、配置碎片和工具链状态：

- session、logs、traces、cache、memory 等运行数据持续膨胀。
- `AGENTS.md`、`CLAUDE.md`、settings、hooks、skills、MCP 配置分散在不同目录。
- 旧的 dev server、孤儿进程、临时文件可能影响性能和权限体验。
- 用户很难判断哪些文件可以清理，哪些文件代表当前工作、密钥或活跃会话。

Agent 管家长期会成为本地 AI Coding Agent 的体检、防护、诊所和软件管家。v0 不应该只是一个命令行 Cleaner，而应该是一个本地优先的桌面端 / Web 应用：用户打开一个清楚、可解释、可确认的界面，看懂本机 Agent 环境，并生成安全的清理计划。

## 2. 产品定位

Agent 管家是 AI Coding Agent 重度用户的本地电脑管家。

v0 的核心体验：

- 打开应用后，先看到本机 Agent 环境的总体健康状态。
- 用户可以一键扫描 Codex 和 Claude Code 的数据、配置和运行态。
- 应用以可视化分组展示可清理、建议归档、需要确认和不会处理的项目。
- 所有清理建议都必须解释原因、风险、收益和恢复方式。
- v0 默认只读、默认 dry-run，不提供真实删除能力。

产品气质应接近“可信的本地管家”，而不是“吓人的系统清理器”。

## 3. 产品目标

v0 的目标是让用户在不承担误删风险的前提下，理解自己的 Agent 环境状态，并得到可信的清理建议。

具体目标：

- 提供桌面端或本地 Web UI，而不是以 CLI 作为主入口。
- 扫描 Codex 和 Claude Code 的常见本地数据、配置和运行态。
- 识别可清理、建议归档、需要确认、不会处理四类项目。
- 用仪表盘展示空间占用、风险分布、最近活跃状态和关键问题。
- 对每个建议解释原因、风险、预计收益和恢复方式。
- 默认只读、默认 dry-run，不自动删除任何文件。
- 为后续真正执行清理、防护、诊所和软件管家能力打下数据模型基础。

## 4. 非目标

v0 不做以下事情：

- 不自动删除文件、目录、session 或配置。
- 不提供真实执行清理的 `apply` 能力。
- 不修改用户的 Agent 配置、shell 配置、IDE 配置或项目文件。
- 不读取或展示密钥内容。
- 不上传扫描结果到远端。
- 不做常驻守护进程、实时拦截或系统级权限控制。
- 不做账号体系、云同步或团队控制台。
- 不试图覆盖所有 Agent 产品，只优先支持 Codex 和 Claude Code。
- 不把 CLI 作为主要产品体验。

## 5. 目标用户

### 5.1 重度 Agent 用户

每天使用 Codex、Claude Code 或多个 Agent 工具写代码。痛点是本地状态越来越重，工具偶发变慢、权限请求变多、上下文和历史记录混乱。

### 5.2 Agent 工具链维护者

维护团队内 Agent 配置、MCP、hooks、skills 的工程师。痛点是难以快速判断一台机器上的 Agent 环境是否健康，并希望通过可视化报告向其他人解释问题。

### 5.3 谨慎型个人开发者

想清理空间和历史痕迹，但非常担心误删代码、未保存工作、密钥或重要上下文。相比终端输出，这类用户更需要明确分组、确认状态和可恢复说明。

## 6. 使用场景

### 6.1 我想知道为什么 Agent 变慢了

用户打开应用，在首页看到 Codex、Claude Code 的空间占用、历史 session 数、日志体积、配置问题和进程状态。应用标出疑似膨胀项，并说明是否可以清理。

### 6.2 我想清理 Agent 残留，但不想冒险

用户进入“清理计划”页面，看到 dry-run 结果。每个项目都显示路径、大小、年龄、可恢复性、风险等级和清理理由。v0 只允许用户查看、筛选和导出计划，不执行删除。

### 6.3 我想知道本机 Agent 配置有没有明显问题

用户进入“诊所”页面，应用扫描 `AGENTS.md`、`CLAUDE.md`、settings、hooks、skills、MCP 配置，发现重复、过期、不可访问或高风险项，并输出解释。

### 6.4 我想找出跑着没用的 Agent 相关进程

用户在“运行态”页面看到可能由 Agent 启动的孤儿进程、dev server 和长期运行的子进程。v0 只展示建议，不主动结束进程。

### 6.5 我想把扫描结果发给别人看

用户可以导出本地报告。报告默认脱敏，不包含密钥内容、完整敏感路径或 session 正文。

## 7. v0 范围

### 7.1 产品形态

v0 优先产品形态：

- 桌面端应用：适合后续申请本地权限、菜单栏入口、后台扫描和回收站能力。
- 本地 Web 应用：通过 localhost 打开 UI，适合快速迭代和复用 Web 技术栈。

两种形态应共享同一套扫描引擎和数据模型。技术实现可以先采用“本地扫描服务 + Web UI”，后续再包装成桌面端。

### 7.2 支持平台

v0 优先支持 macOS。Linux 可以保留数据模型和路径抽象，但不作为首发验收范围。Windows 暂不支持。

### 7.3 支持产品

首发优先级：

1. Codex
2. Claude Code

后续可扩展：

- Cursor
- Gemini CLI
- Aider
- Continue

### 7.4 扫描类型

v0 包含以下扫描器：

- 数据扫描：session、logs、traces、cache、memory、临时文件。
- 配置扫描：`AGENTS.md`、`CLAUDE.md`、settings、hooks、skills、MCP。
- 运行态扫描：Agent 相关进程、孤儿进程、常见 dev server。
- 安全扫描：密钥文件名、疑似密钥文本、敏感路径、危险 hook 和高风险 MCP 配置。
- 健康扫描：缺失目录、不可读配置、重复配置、过期配置、体积异常。

## 8. 应用结构

### 8.1 首页仪表盘

首页是用户打开应用后的第一屏。

必须展示：

- 总体状态：健康、需要整理、需要确认、发现风险。
- 已识别 Agent：Codex、Claude Code，以及未安装或未配置状态。
- 可安全清理空间估算。
- 需要用户确认的空间估算。
- 不会处理的项目数量。
- 最近一次扫描时间。
- 主要问题摘要。

首页操作：

- 开始扫描。
- 查看清理计划。
- 查看诊断问题。
- 导出报告。

### 8.2 清理计划

清理计划页面展示 dry-run 结果。

分组：

- 可安全清理。
- 建议归档。
- 需要确认。
- 我不会碰。
- 无法判断。

每个项目卡片必须展示：

- Agent 来源。
- 类别。
- 路径或脱敏路径。
- 大小。
- 最近修改时间。
- 风险等级。
- 推荐动作。
- 判断理由。
- 清理或归档后的影响。
- 恢复方式。

v0 不提供删除按钮。未来版本可以在该页面增加“归档到本地备份”和“移动到废纸篓”。

### 8.3 诊所

诊所页面解释 Agent 为什么变慢、为什么一直要权限、为什么工具不可用。

首批诊断项：

- 配置冲突。
- MCP 命令不存在或不可执行。
- hooks 风险。
- skills 重复、过期或体积异常。
- 权限或路径异常。
- 过大的 session 历史。
- 可疑长期运行进程。

每个诊断项必须有：

- 问题名称。
- 影响解释。
- 证据。
- 建议动作。
- 风险提示。

### 8.4 运行态

运行态页面展示进程和端口。

展示内容：

- 疑似 Agent 相关进程。
- 疑似 Agent 启动的 dev server。
- 运行时间过长的子进程。
- 端口占用。
- 进程命令脱敏展示。

v0 不提供结束进程能力。

### 8.5 配置与来源

配置页面展示应用扫描了哪些位置，以及每个位置是否存在、可读、被跳过。

用户可以：

- 查看扫描路径来源。
- 选择是否包含项目目录扫描。
- 选择是否包含进程扫描。
- 设置清理建议的默认时间阈值。
- 查看脱敏与隐私规则。

v0 不要求支持复杂规则编辑。

### 8.6 报告导出

用户可以导出本地报告。

报告格式：

- JSON：用于调试、后续自动化和 bug report。
- HTML：用于给自己或团队成员查看。

导出报告必须默认脱敏。

## 9. 核心交互

### 9.1 首次打开

首次打开应用时：

1. 展示产品说明：只读扫描、不会删除、不会上传。
2. 展示将扫描的默认范围。
3. 用户点击“开始扫描”。
4. 应用显示扫描进度。
5. 扫描完成后进入首页仪表盘。

### 9.2 重新扫描

用户可以从首页重新扫描。

扫描期间：

- 显示当前扫描阶段。
- 显示已完成的扫描器。
- 遇到权限问题时继续扫描其他项目。
- 扫描结束后汇总错误和跳过项。

### 9.3 查看项目详情

用户点击任意清理项或诊断项后，进入详情抽屉或详情页。

详情中展示：

- 证据。
- 判断规则。
- 风险原因。
- 恢复方式。
- 为什么 v0 会或不会建议处理它。

### 9.4 筛选和排序

清理计划支持：

- 按 Agent 筛选。
- 按类别筛选。
- 按风险筛选。
- 按大小排序。
- 按最近修改时间排序。
- 只看需要确认项目。

## 10. 输出与数据

### 10.1 UI 摘要

首页摘要应先给结论，再给细节。

示例：

```text
总体状态：需要整理
预计可安全清理：1.2 GB
需要你确认：420 MB
不会碰的内容：3 项
最近扫描：刚刚
```

### 10.2 JSON 报告

JSON 结果用于本地报告、调试和后续自动化。

核心字段：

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
      "path": "~/.codex/logs",
      "size_bytes": 859832320,
      "age_days": 45,
      "recommendation": "safe_to_clean",
      "confidence": "high",
      "risk": "low",
      "reason": "超过 30 天，且未关联活跃 session",
      "recovery": "删除后日志不可恢复，但不影响代码和配置"
    }
  ]
}
```

### 10.3 建议等级

每个扫描项必须归入一个等级：

- `safe_to_clean`：低风险，可作为未来默认清理候选。
- `archive_recommended`：建议归档，不建议直接删除。
- `manual_review`：需要用户理解后确认。
- `do_not_touch`：v0 明确不建议处理。
- `unknown`：无法判断，默认不处理。

## 11. 源码校准后的扫描项清单

本清单基于 Codex 与 Claude Code 源码校准。扫描器实现时必须保留“路径来源”和“判断依据”，不能只输出泛化的目录大小。

### 11.1 Codex

候选路径需要实现为可配置规则，不能硬编码到业务逻辑深处。

路径来源：

- Codex home：优先读取 `CODEX_HOME`，否则使用 `~/.codex`。
- SQLite home：优先读取 `CODEX_SQLITE_HOME`，否则跟随 Codex home。
- 日志目录：默认 `$CODEX_HOME/log`，但需要识别配置里的 `log_dir` 覆盖。

首批扫描：

- `sessions/YYYY/MM/DD/rollout-*.jsonl`：活跃 session 与历史 rollout。统计数量、大小、最近修改时间、关联项目、是否仍被运行中进程使用。
- `archived_sessions/`：已归档 session。只统计占用和可检索性，不建议二次删除。
- `history.jsonl`：全局 prompt 历史。只统计大小、条数估算和修改时间，默认 `manual_review`，不读取正文。
- `state_5.sqlite`、`logs_2.sqlite`、`goals_1.sqlite` 及 WAL/SHM：只做大小、完整性和异常膨胀诊断，不直接建议删除。
- `log/codex-tui.log` 及旧日志：超过阈值且无活跃进程引用时可标为 `safe_to_clean`。
- `config.toml`：扫描 `projects`、`mcp_servers`、`plugins`、`marketplaces`、skills 配置和 token/context 相关限制。
- `requirements.toml`、受管配置和项目配置：识别是否限制 hooks、权限和功能开关。
- MCP：检查 `command`、`args`、`cwd`、`env`、`env_vars`、`bearer_token_env_var`、HTTP URL、allow/deny tools、disabled/required 状态。缺失命令、缺失目录、缺失环境变量、重复 server 签名进入诊所。
- skills：扫描 `$CODEX_HOME/skills`、`$HOME/.agents/skills`、`$CODEX_HOME/skills/.system`、项目 `.agents/skills`、项目 `.codex/skills`、`/etc/codex/skills` 和插件 skill roots。区分用户安装、系统缓存、项目、受管和插件来源。
- plugins：扫描 `$CODEX_HOME/plugins/cache/<marketplace>/<plugin>/<version>/...`。识别未启用插件的缓存、重复版本和插件带来的 skills/MCP/hooks。
- hooks：扫描 `hooks.json`、config inline hooks、受管 hooks 和插件 hooks。高风险命令、缺失命令、未信任 hook 默认 `manual_review`。
- `auth.json` 与 `secrets/`：只识别存在性和大小，永远 `do_not_touch`，不读取内容。
- 当前活跃进程中 Codex TUI、app-server、MCP 子进程和 dev server 的运行时间、命令来源和端口。

Codex 的瘦身建议优先级：

1. 旧 rollout 先建议“归档到 `archived_sessions/`”，不直接删除。
2. 旧日志、trace、临时缓存可以进入 `safe_to_clean`。
3. skills/MCP/plugins/hooks 默认做“禁用、精简、修复配置”的建议，v0 不建议删除用户内容。
4. 对 `project_doc_max_bytes`、`tool_output_token_limit`、`model_auto_compact_token_limit`、skills 上下文预算截断、过多 MCP tools 做上下文膨胀诊断。

### 11.2 Claude Code

路径来源：

- Claude home：优先读取 `CLAUDE_CONFIG_DIR`，否则使用 `~/.claude`。
- 项目 session：`~/.claude/projects/<sanitized-cwd>/`。
- 并发 session 注册：`~/.claude/sessions/<pid>.json`。

首批扫描：

- `projects/<sanitized-cwd>/<uuid>.jsonl`：主 transcript。只做 stat、head/tail 元数据和结构检测，避免读取大文件正文。
- `projects/<sanitized-cwd>/<sessionId>/subagents/**/agent-*.jsonl` 与 `.meta.json`：subagent transcript 和 sidecar 元数据。按父 session 聚合。
- `projects/<sanitized-cwd>/<sessionId>/remote-agents/remote-agent-*.meta.json`：远端任务恢复元数据。仍在运行的任务不处理。
- `history.jsonl`：全局 prompt history。默认 `manual_review`，不读取正文。
- `paste-cache/*.txt`：大段粘贴文本的内容寻址缓存。可能含敏感内容，按年龄和引用关系提示用户确认。
- settings：`settings.json`、`.claude/settings.json`、`.claude/settings.local.json`、managed settings。检查 `cleanupPeriodDays`、hooks、MCP、auto-memory、权限和模型限制。
- `cleanupPeriodDays`：默认保留 30 天；设置为 `0` 会禁用 session persistence，并在启动时删除已有 transcript。Agent 管家必须把该建议标为高风险说明项，而不是“一键优化”。
- `.mcp.json`：从当前目录向父目录合并，离 cwd 更近的配置覆盖父级。还要扫描 user、local、enterprise、plugin 和 claude.ai connector 来源。
- MCP：检查重复 command/URL 签名、未批准 project server、disabled/enabled server、缺失 env/cwd、企业 allow/deny policy、插件和 connector 去重结果。
- skills：扫描 `~/.claude/skills`、managed `.claude/skills`、项目 `.claude/skills`、`--add-dir` 目录和 legacy `/commands`。识别重复 realpath、体积异常、条件型 skill 和 legacy command 迁移候选。
- hooks：扫描 user、project、local、plugin、managed 和 session hooks。检查 `disableAllHooks`、`allowManagedHooksOnly`、HTTP hook URL/env allowlist、危险命令和重复 hook。
- plugins：扫描 `~/.claude/plugins` 及 `~/.claude/plugins/data/{id}/`。卸载插件时是否保留 persistent data 需要单独展示。
- auto-memory：扫描默认 memory 目录和 `autoMemoryDirectory` 覆盖。项目 settings 不能覆盖该目录；只把可信来源的 memory 作为扫描目标。
- `sessions/<pid>.json`：识别仍存活、已崩溃或跨 WSL/平台无法确认的并发 session。只建议清理可确认死亡进程的 PID 文件。
- `CLAUDE.md`：扫描自动发现路径和体积异常。若用户偏向轻量运行，建议 `--bare` 或显式 `--add-dir`，而不是删除文件。

Claude Code 的瘦身建议优先级：

1. 大 transcript 先建议按项目和 session 归档；v0 不删除。
2. 对一次性脚本或启动慢场景，建议 `--bare`、`--disable-slash-commands`、显式 `--tools`、显式 `--mcp-config`、关闭自动发现等轻量运行方式。
3. 对过多 skills/MCP/hooks/plugins，优先建议禁用、限作用域、去重或修复路径。
4. 对 prompt history、paste-cache、auto-memory 只做隐私与体积提醒，默认 `manual_review`。

### 11.3 项目目录

从当前工作目录向上和常见 workspace 目录扫描：

- `AGENTS.md`
- `CLAUDE.md`
- `.codex`
- `.claude`
- `.mcp.json`
- 常见 Agent 生成的日志或临时文件

项目目录扫描必须避免深度遍历 `node_modules`、`.git`、`dist`、`build`、`.next` 等目录。

项目目录扫描还必须识别“上下文膨胀源”：

- 过大的 `AGENTS.md`、`CLAUDE.md`、`MEMORY.md` 或自动记忆文件。
- 大量 project-local skills、commands、hooks 和 MCP server。
- 已不存在项目路径仍留在全局 config 的 trust 或 project 记录。
- 指向不存在目录、旧 worktree 或旧 monorepo checkout 的配置项。

### 11.4 进程

进程扫描只做观察：

- 识别疑似 Agent 启动的 dev server。
- 标出运行时间过长的子进程。
- 标出端口占用。
- 不结束进程。
- 不向进程发送信号。

进程诊断必须和文件建议互相校验：只要某个 session、日志、SQLite/WAL、MCP server 或 PID 文件可能被活跃进程引用，就不能进入 `safe_to_clean`。

## 12. 瘦身能力设计

v0 的“清理加速”不等于删除文件。Agent 管家需要把可节省的空间、可降低的启动成本、可减少的上下文噪声分开呈现。

### 12.1 Session 生命周期管理

- 按 Agent、项目、session、subagent、远端任务聚合历史。
- 展示最大 session、最久未使用 session、最近仍活跃 session。
- Codex 优先建议 archive rollout；Claude Code 优先建议按项目归档 transcript。
- 大文件只读取元数据和头尾结构，不扫描完整正文。

### 12.2 Skills 瘦身

- 区分 user、project、managed/system、plugin、legacy command 来源。
- 识别重复 skill、失效路径、异常大 `SKILL.md`、被禁用 skill 和长期未被 session 引用的候选项。
- 当 skills 描述预算被截断或数量异常时，提示“禁用未用 skills 或插件”，不直接删除。

### 12.3 MCP 瘦身

- 识别重复 command/URL 签名、缺失命令、缺失 cwd、缺失 env var、被禁用或未批准 server。
- 展示 MCP server 来源和覆盖关系：user、project、local、enterprise、plugin、connector。
- 建议使用 allow/deny tools、禁用无用 server、修复路径和收敛作用域。

### 12.4 Hook 和插件瘦身

- hooks 默认 `manual_review`，因为它们会执行命令或访问网络。
- 插件要拆成 skills、MCP、hooks、apps 和 persistent data 展示。
- 卸载插件缓存与保留插件数据要分开解释。

### 12.5 上下文膨胀诊断

- 识别大型项目说明文件、过多 skills、过多 MCP tools、过长 tool output、过宽自动记忆。
- 对 Codex 提示 `project_doc_max_bytes`、`tool_output_token_limit`、`model_auto_compact_token_limit` 等配置影响。
- 对 Claude Code 提示 `--bare`、`--disable-slash-commands`、显式 tools/MCP/config、`cleanupPeriodDays` 的影响和风险。

### 12.6 隐私与敏感缓存

- prompt history、paste-cache、auto-memory、session transcript 可能含用户原始意图和代码片段。
- auth、secrets、token、keychain 相关文件永远不展示内容，默认 `do_not_touch`。
- 隐私类清理建议只能输出“候选项和后果”，不能伪装成安全清理。

## 13. 安全原则

v0 的所有实现必须遵守：

- 默认只读。
- 默认 dry-run。
- 没有真实删除能力。
- UI 不展示危险的“一键清理”暗示。
- 不跟随可疑 symlink 删除或建议删除未知目标。
- 不展示疑似密钥的完整内容。
- 不建议删除当前活跃 session。
- 不建议删除最近 24 小时内改动过的 session、配置或项目文件。
- 不建议删除任何 Git 仓库里的未保存内容。
- 对不可读文件给出状态，不尝试提权。
- 对高风险项给出解释和路径，但推荐 `manual_review` 或 `do_not_touch`。
- 对 prompt history、paste-cache、session transcript、auto-memory 默认不读取正文。
- 对 SQLite、WAL、配置、hooks、skills、MCP、plugin data 默认不直接删除。

## 14. 判断规则

### 14.1 可安全清理

满足全部条件才可标为 `safe_to_clean`：

- 文件类别是 logs、traces、cache 或临时文件。
- 最后修改时间超过默认阈值，建议默认 30 天。
- 未关联当前活跃进程。
- 不在项目源码目录内，或可明确识别为工具缓存。
- 不匹配密钥、配置、session 正文或用户文档。

### 14.2 建议归档

满足任一条件时标为 `archive_recommended`：

- 历史 session 体积较大，但可能包含上下文。
- 旧项目 Agent 目录长期未使用。
- 用户可能需要后续检索或恢复。
- Codex rollout 可迁移到 `archived_sessions/`。
- Claude Code transcript 可按项目/session 归档到应用备份目录。

### 14.3 需要确认

满足任一条件时标为 `manual_review`：

- 文件类型无法可靠判断。
- 位于项目目录。
- 最近 30 天内有修改。
- 涉及配置、hooks、MCP、skills。
- 可能影响 Agent 行为。
- prompt history、paste-cache、auto-memory、plugin data。
- SQLite state/log/goal 数据库及其 WAL/SHM 文件。

### 14.4 不处理

满足任一条件时标为 `do_not_touch`：

- 疑似密钥、证书或凭据。
- 活跃 session。
- 正在被运行进程使用。
- Git 未保存内容。
- 用户源码、文档、图片、数据库或二进制资产。
- `auth.json`、`secrets/`、keychain/token 相关文件。

## 15. 数据模型

核心实体：

### 15.1 ScanTarget

- `agent`
- `name`
- `path`
- `target_type`
- `source`
- `exists`
- `readable`
- `origin_rule`
- `sensitivity`

### 15.2 ScanFinding

- `id`
- `agent`
- `category`
- `path`
- `size_bytes`
- `modified_at`
- `age_days`
- `recommendation`
- `confidence`
- `risk`
- `reason`
- `recovery`
- `evidence`
- `source_kind`
- `active_process_refs`
- `redaction_level`
- `native_action_hint`

### 15.3 ScanReport

- `started_at`
- `finished_at`
- `host`
- `platform`
- `app_version`
- `summary`
- `findings`
- `errors`

### 15.4 UiState

- `last_scan_id`
- `selected_agents`
- `active_filters`
- `sort_order`
- `privacy_mode`
- `report_exported_at`

## 16. 隐私与脱敏

应用处理的是用户本地开发环境，隐私默认值必须保守。

要求：

- 所有扫描在本地完成。
- 默认不联网。
- 默认不上传报告。
- 默认不展示密钥内容。
- 导出报告默认脱敏用户名、完整 home 路径、token、secret、password、private key。
- 用户可以查看“本次扫描访问过哪些路径”。
- 不记录 session 正文内容，只记录路径、大小、时间和类别。

## 17. 交互文案原则

文案应该像本地管家，而不是系统清理器。

原则：

- 先告诉用户结论，再展示路径。
- 对每个建议解释“为什么”和“后果”。
- 避免制造焦虑，不使用“危险”“严重”这类泛化词，除非确有安全风险。
- 对不确定的项目坦诚标注“不确定”。
- 对不可清理项目明确说“我不会碰它”。
- 操作按钮要说清楚结果，例如“查看详情”“导出报告”“重新扫描”。

示例：

```text
这批旧日志可以清理，但删除后不能恢复日志内容。它们不包含项目代码，也不影响 Agent 配置。
```

## 18. UI 原则

v0 的 UI 应该服务于理解和确认，不做营销型首页。

原则：

- 第一屏就是仪表盘，不做落地页。
- 信息密度适中，优先支持扫描、比较和决策。
- 用状态、分组、筛选和详情解释复杂性。
- 不用夸张的警告色制造焦虑。
- 对“不会碰”的内容给出明确安抚。
- 对路径、大小、时间、风险等级使用稳定布局，避免扫描结果变化导致界面跳动。
- 桌面端和 Web 端保持同一信息架构。

## 19. 验收标准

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

## 20. 成功指标

首版成功不以“清掉多少空间”为唯一指标，而以信任建立为核心。

可观察指标：

- 用户能在 1 分钟内通过仪表盘理解本机 Agent 环境大概状态。
- 用户能明确区分可清理、需归档、需确认和不会处理的内容。
- dry-run 输出中每个清理建议都有可理解理由。
- 用户能从 UI 找到扫描范围和隐私规则。
- 扫描过程没有误报密钥内容。
- 扫描过程没有修改文件。

## 21. 风险

### 21.1 误删风险

v0 不提供真实删除能力，用 dry-run 建立信任。后续实现真实清理时必须引入确认、备份、归档和回滚设计。

### 21.2 路径规则不稳定

Codex 和 Claude Code 的本地目录结构可能变化。扫描器应把路径规则配置化，并允许用户通过配置覆盖。

### 21.3 密钥误展示

扫描器只判断疑似密钥，不展示完整内容。输出中最多展示脱敏片段或文件级风险。

### 21.4 用户不理解建议

每条建议必须包含 `reason` 和 `recovery`。缺少解释的项目不能进入 `safe_to_clean`。

### 21.5 桌面权限复杂

桌面端可能涉及文件访问授权、签名、公证和更新机制。v0 可以先采用本地 Web UI 降低复杂度，但信息架构必须按桌面应用设计。

## 22. 里程碑

### M1：PRD 和信息架构

- 完成 PRD。
- 完成首页、清理计划、诊所、运行态、设置的信息架构。
- 完成源码校准的 Codex 和 Claude Code 路径规则初稿。
- 完成输出 JSON schema 初稿。

### M2：应用骨架

- 实现本地 Web UI 或桌面端壳。
- 实现首页、清理计划、诊所、运行态、设置页面的空状态。
- 实现本地扫描服务的 API 边界。
- 接入基础错误处理。

### M3：扫描器

- 实现 Codex 数据扫描器。
- 实现 Claude Code 数据扫描器。
- 实现配置扫描器。
- 实现进程扫描器。

### M4：规则、报告和测试

- 实现推荐等级判断。
- 实现 JSON 和 HTML 报告导出。
- 覆盖核心规则单元测试。
- 验证扫描和 dry-run 不修改文件系统。
- 覆盖关键 UI 流程端到端测试。

### M5：可用版

- 补齐 README 使用说明。
- 添加截图和示例报告。
- 真实机器 dogfood 一轮。

## 23. 开放问题

- v0 技术栈选择：Tauri、Electron、纯本地 Web、还是浏览器扩展式入口？
- 首版是否直接做桌面端安装包，还是先做 localhost Web UI？
- 扫描引擎用 Node、Rust、Go 还是 Python？
- Codex 和 Claude Code 的本地路径是否需要从真实机器样本中校准？
- HTML 报告是否需要支持分享前二次脱敏预览？
- 后续真实清理是先做归档，还是移动到废纸篓？
