# Agent 管家

给 Codex / Claude Code 等 AI Coding Agent 重度用户的本地电脑管家。

## 产品本体

Agent 管家不是一个单点 Cleaner。Cleaner / 清理加速只是第一项能力。

长期能力：

- 体检：扫描 Agent 环境状态，解释配置、session、MCP、hooks、skills、上下文和运行态问题。
- 清理加速：清理 Agent 残留、瘦身上下文、归档历史 session、提示重复/过期配置。
- 防护：拦危险命令、敏感文件读取、外传行为和高风险 MCP。
- 诊所：解释 Agent 为什么变慢、为什么一直要权限、为什么工具不可用。
- 软件管家：管理 MCP、skills、hooks、插件的安装、更新、启停、权限说明和风险评级。

## v0：Cleaner / 清理加速

第一版只做本地只读扫描和 dry-run 清理建议。

优先支持：

- Codex
- Claude Code

扫描范围：

- session / logs / traces
- `AGENTS.md` / `CLAUDE.md` / settings
- hooks / skills / MCP 配置
- memory / cache / 临时文件
- 插件缓存、auto-memory、prompt history、paste-cache、SQLite 状态
- 孤儿进程和常见 dev server 残留

安全原则：

- 默认只读。
- 默认 dry-run。
- 不自动删除代码、未保存改动、密钥、活跃 session 或用户不理解的文件。
- 所有清理项必须能解释“为什么可以清理”和“清理后如何恢复”。

## 状态

2026-05-22 立项，已完成 Codex / Claude Code 源码走查；v0 PRD 已收敛为 8 个主章节，源码细节沉淀到走查笔记。

- [Agent 管家 v0 PRD](docs/prd-v0.md)
- [Agent 清理能力源码走查笔记](docs/source-notes-agent-cleanup.md)
