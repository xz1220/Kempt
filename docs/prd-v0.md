# Agent 管家 v0 PRD

状态：草案
日期：2026-05-22
版本：v0.1

## 1. 背景

Codex、Claude Code 等 AI Coding Agent 的重度用户，会在本地电脑上积累大量运行痕迹、配置碎片和工具链状态：

- session、logs、traces、cache、memory 等运行数据持续膨胀。
- `AGENTS.md`、`CLAUDE.md`、settings、hooks、skills、MCP 配置分散在不同目录。
- 旧的 dev server、孤儿进程、临时文件可能影响性能和权限体验。
- 用户很难判断哪些文件可以清理，哪些文件代表当前工作、密钥或活跃会话。

Agent 管家长期会成为本地 AI Coding Agent 的体检、防护、诊所和软件管家。v0 先做最小闭环：本地只读扫描，并给出 dry-run 清理建议。

## 2. 产品目标

v0 的目标是让用户在不承担误删风险的前提下，理解自己的 Agent 环境状态，并得到可信的清理建议。

具体目标：

- 扫描 Codex 和 Claude Code 的常见本地数据、配置和运行态。
- 识别可清理、需确认、不可清理三类项目。
- 对每个建议解释原因、风险、预计收益和恢复方式。
- 默认只读、默认 dry-run，不自动删除任何文件。
- 为后续真正执行清理、防护、诊所和软件管家能力打下数据模型基础。

## 3. 非目标

v0 不做以下事情：

- 不自动删除文件、目录、session 或配置。
- 不修改用户的 Agent 配置、shell 配置、IDE 配置或项目文件。
- 不读取或展示密钥内容。
- 不上传扫描结果到远端。
- 不做常驻守护进程、实时拦截或系统级权限控制。
- 不支持图形界面。
- 不试图覆盖所有 Agent 产品，只优先支持 Codex 和 Claude Code。

## 4. 目标用户

### 4.1 重度 Agent 用户

每天使用 Codex、Claude Code 或多个 Agent 工具写代码。痛点是本地状态越来越重，工具偶发变慢、权限请求变多、上下文和历史记录混乱。

### 4.2 Agent 工具链维护者

维护团队内 Agent 配置、MCP、hooks、skills 的工程师。痛点是难以快速判断一台机器上的 Agent 环境是否健康。

### 4.3 谨慎型个人开发者

想清理空间和历史痕迹，但非常担心误删代码、未保存工作、密钥或重要上下文。

## 5. 使用场景

### 5.1 我想知道为什么 Agent 变慢了

用户运行扫描命令后，看到 session、logs、cache、历史上下文和进程状态的摘要。工具标出疑似膨胀项，并说明是否可以清理。

### 5.2 我想清理 Agent 残留，但不想冒险

用户运行 dry-run 清理命令，获得清理计划。每个项目都显示路径、大小、年龄、可恢复性、风险等级和清理理由。

### 5.3 我想知道本机 Agent 配置有没有明显问题

工具扫描 `AGENTS.md`、`CLAUDE.md`、settings、hooks、skills、MCP 配置，发现重复、过期、不可访问或高风险项，并输出解释。

### 5.4 我想找出跑着没用的 Agent 相关进程

工具列出可能由 Agent 启动的孤儿进程、dev server 和长期运行的子进程，只给出建议，不主动结束进程。

## 6. v0 范围

### 6.1 支持平台

v0 优先支持 macOS。Linux 可以保留数据模型和路径抽象，但不作为首发验收范围。Windows 暂不支持。

### 6.2 支持产品

首发优先级：

1. Codex
2. Claude Code

后续可扩展：

- Cursor
- Gemini CLI
- Aider
- Continue

### 6.3 扫描类型

v0 包含以下扫描器：

- 数据扫描：session、logs、traces、cache、memory、临时文件。
- 配置扫描：`AGENTS.md`、`CLAUDE.md`、settings、hooks、skills、MCP。
- 运行态扫描：Agent 相关进程、孤儿进程、常见 dev server。
- 安全扫描：密钥文件名、疑似密钥文本、敏感路径、危险 hook 和高风险 MCP 配置。
- 健康扫描：缺失目录、不可读配置、重复配置、过期配置、体积异常。

## 7. 命令设计

### 7.1 `agent-manager scan`

执行只读扫描，并输出环境摘要。

默认行为：

- 不修改文件。
- 不展示密钥内容。
- 默认扫描 Codex 和 Claude Code。
- 输出 human-readable 文本。

参数：

- `--agent codex|claude|all`：限定扫描对象，默认 `all`。
- `--json`：输出 JSON，方便后续 GUI 或自动化使用。
- `--verbose`：展示更详细的路径和判断依据。
- `--no-process`：跳过进程扫描。

### 7.2 `agent-manager clean --dry-run`

生成清理计划，但不执行清理。

默认行为：

- 只输出建议。
- 清理项按风险和收益分组。
- 所有高风险项必须标为 `manual_review`。

参数：

- `--agent codex|claude|all`：限定对象。
- `--older-than 7d|30d|90d`：只建议清理早于指定时间的项目。
- `--json`：输出结构化计划。
- `--include-low-confidence`：展示低置信度建议。

### 7.3 `agent-manager doctor`

解释环境问题，偏诊断而非清理。

默认关注：

- 配置冲突。
- MCP 可用性。
- hooks 风险。
- skills 重复和过期。
- 权限或路径异常。
- 可疑长期运行进程。

### 7.4 暂不实现的命令

以下命令可以预留名字，但 v0 不实现真实行为：

- `agent-manager clean --apply`
- `agent-manager protect`
- `agent-manager mcp`
- `agent-manager skills`
- `agent-manager watch`

## 8. 输出设计

### 8.1 人类可读输出

输出应先给结论，再给细节。建议结构：

```text
Agent 管家扫描完成

总体状态：需要整理
预计可安全清理：1.2 GB
需要你确认：420 MB
不会碰的内容：3 项

可安全清理
1. Codex 旧日志
   路径：~/.codex/logs
   大小：820 MB
   原因：超过 30 天，且不是当前活跃 session
   恢复：日志类文件删除后不可恢复，但不影响项目代码

需要确认
1. Claude Code 历史 session
   路径：~/.claude/projects/example
   大小：300 MB
   原因：体积较大，但可能包含对话上下文
   建议：归档，不直接删除
```

### 8.2 JSON 输出

JSON 结果用于后续 GUI、报告和自动化。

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

### 8.3 建议等级

每个扫描项必须归入一个等级：

- `safe_to_clean`：低风险，可作为未来默认清理候选。
- `archive_recommended`：建议归档，不建议直接删除。
- `manual_review`：需要用户理解后确认。
- `do_not_touch`：v0 明确不建议处理。
- `unknown`：无法判断，默认不处理。

## 9. 扫描项清单

### 9.1 Codex

候选路径需要实现为可配置规则，不能硬编码到业务逻辑深处。

首批扫描：

- Codex home 目录存在性和大小。
- session 历史数量、总大小、最近活跃时间。
- logs 和 traces 目录大小。
- cache 和临时文件大小。
- MCP 配置文件是否存在、是否可读、是否引用不存在的命令。
- skills 目录数量、重复项、异常大文件。
- hooks 或自动化配置中是否包含高风险命令。
- 当前活跃进程中是否有 Codex 相关子进程。

### 9.2 Claude Code

首批扫描：

- Claude home 目录存在性和大小。
- projects/session 历史数量、总大小、最近活跃时间。
- settings 文件是否存在、是否可读。
- `CLAUDE.md` 搜索结果和体积异常。
- MCP 配置是否存在无效命令或高风险权限。
- logs、cache、临时文件大小。
- Claude 相关长期运行进程。

### 9.3 项目目录

从当前工作目录向上和常见 workspace 目录扫描：

- `AGENTS.md`
- `CLAUDE.md`
- `.codex`
- `.claude`
- `.mcp.json`
- 常见 Agent 生成的日志或临时文件

项目目录扫描必须避免深度遍历 `node_modules`、`.git`、`dist`、`build`、`.next` 等目录。

### 9.4 进程

进程扫描只做观察：

- 识别疑似 Agent 启动的 dev server。
- 标出运行时间过长的子进程。
- 标出端口占用。
- 不结束进程。
- 不向进程发送信号。

## 10. 安全原则

v0 的所有实现必须遵守：

- 默认只读。
- 默认 dry-run。
- 没有 `--apply` 的真实删除能力。
- 不跟随可疑 symlink 删除或建议删除未知目标。
- 不展示疑似密钥的完整内容。
- 不建议删除当前活跃 session。
- 不建议删除最近 24 小时内改动过的 session、配置或项目文件。
- 不建议删除任何 Git 仓库里的未保存内容。
- 对不可读文件给出状态，不尝试提权。
- 对高风险项给出解释和路径，但推荐 `manual_review` 或 `do_not_touch`。

## 11. 判断规则

### 11.1 可安全清理

满足全部条件才可标为 `safe_to_clean`：

- 文件类别是 logs、traces、cache 或临时文件。
- 最后修改时间超过默认阈值，建议默认 30 天。
- 未关联当前活跃进程。
- 不在项目源码目录内，或可明确识别为工具缓存。
- 不匹配密钥、配置、session 正文或用户文档。

### 11.2 建议归档

满足任一条件时标为 `archive_recommended`：

- 历史 session 体积较大，但可能包含上下文。
- 旧项目 Agent 目录长期未使用。
- 用户可能需要后续检索或恢复。

### 11.3 需要确认

满足任一条件时标为 `manual_review`：

- 文件类型无法可靠判断。
- 位于项目目录。
- 最近 30 天内有修改。
- 涉及配置、hooks、MCP、skills。
- 可能影响 Agent 行为。

### 11.4 不处理

满足任一条件时标为 `do_not_touch`：

- 疑似密钥、证书或凭据。
- 活跃 session。
- 正在被运行进程使用。
- Git 未保存内容。
- 用户源码、文档、图片、数据库或二进制资产。

## 12. 数据模型

核心实体：

### 12.1 ScanTarget

- `agent`
- `name`
- `path`
- `target_type`
- `source`
- `exists`
- `readable`

### 12.2 ScanFinding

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

### 12.3 ScanReport

- `started_at`
- `finished_at`
- `host`
- `platform`
- `version`
- `summary`
- `findings`
- `errors`

## 13. 交互文案原则

文案应该像本地管家，而不是系统清理器。

原则：

- 先告诉用户结论，再展示路径。
- 对每个建议解释“为什么”和“后果”。
- 避免制造焦虑，不使用“危险”“严重”这类泛化词，除非确有安全风险。
- 对不确定的项目坦诚标注“不确定”。
- 对不可清理项目明确说“我不会碰它”。

示例：

```text
这批旧日志可以清理，但删除后不能恢复日志内容。它们不包含项目代码，也不影响 Agent 配置。
```

## 14. 验收标准

v0 完成时必须满足：

- 在 macOS 上可通过一个 CLI 命令运行扫描。
- 未配置 Codex 或 Claude Code 时，输出清楚的缺失说明，而不是报错退出。
- 对 Codex 和 Claude Code 至少各有 5 类扫描项。
- 所有扫描项都有 recommendation、reason、risk 和 recovery。
- `scan` 和 `clean --dry-run` 不会修改文件。
- `--json` 输出可被解析，并包含 summary 和 items。
- 进程扫描不会结束或修改任何进程。
- 遇到权限不足时继续扫描其他项目，并把错误纳入报告。
- 有单元测试覆盖判断规则。
- 有集成测试验证 dry-run 不产生文件系统变更。

## 15. 成功指标

首版成功不以“清掉多少空间”为唯一指标，而以信任建立为核心。

可观察指标：

- 用户能在 1 分钟内理解本机 Agent 环境大概状态。
- 用户能明确区分可清理、需归档、需确认和不会处理的内容。
- dry-run 输出中每个清理建议都有可理解理由。
- 扫描过程没有误报密钥内容。
- 扫描过程没有修改文件。

## 16. 风险

### 16.1 误删风险

v0 不提供真实删除能力，用 dry-run 建立信任。后续实现 `--apply` 时必须引入确认、备份、归档和回滚设计。

### 16.2 路径规则不稳定

Codex 和 Claude Code 的本地目录结构可能变化。扫描器应把路径规则配置化，并允许用户通过配置覆盖。

### 16.3 密钥误展示

扫描器只判断疑似密钥，不展示完整内容。输出中最多展示脱敏片段或文件级风险。

### 16.4 用户不理解建议

每条建议必须包含 `reason` 和 `recovery`。缺少解释的项目不能进入 `safe_to_clean`。

## 17. 里程碑

### M1：PRD 和扫描清单

- 完成 PRD。
- 完成 Codex 和 Claude Code 路径规则初稿。
- 完成输出 JSON schema 初稿。

### M2：CLI 骨架

- 实现 `scan`、`clean --dry-run`、`doctor` 命令入口。
- 实现 human-readable 和 JSON 输出。
- 接入基础错误处理。

### M3：扫描器

- 实现 Codex 数据扫描器。
- 实现 Claude Code 数据扫描器。
- 实现配置扫描器。
- 实现进程扫描器。

### M4：规则和测试

- 实现推荐等级判断。
- 覆盖核心规则单元测试。
- 验证 dry-run 不修改文件系统。

### M5：可用版

- 补齐 README 使用说明。
- 添加示例输出。
- 真实机器 dogfood 一轮。

## 18. 开放问题

- v0 技术栈选择：Go、Rust、Node 还是 Python？
- 是否优先做单文件二进制分发？
- Codex 和 Claude Code 的本地路径是否需要从真实机器样本中校准？
- 是否需要生成一份本地 HTML 报告？
- 后续 `--apply` 是先做归档，还是直接删除加回收站？
