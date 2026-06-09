# Kempt

> Keep your agents kempt. — 让你的 AI Agent 看得见、收拾干净。

Kempt 是给 Codex、Claude Code 等 AI coding agent 重度用户的本地桌面管家，专治"agent 债"——重度使用后在本地悄悄堆起、让 Agent 越来越慢越来越爱抽风却没人知道为什么的那堆东西：冲突的指令、被污染的记忆、重叠的 MCP 工具、杀不掉的常驻进程。它跨 Runtime、跨项目地把这些看不见的本地状态一次性显形，给你一份有观点的"Agent 债报告"——直接告诉你此刻哪里坏了、该怎么收拾，而不是再丢给你一堆历史记录和图表。

## 什么是 agent 债

你快速拼凑一套 Agent 配置却从不清理，时间一长：系统提示互相冲突、记忆被污染、工具重叠、进程杀不干净。几个月后 Agent 开始做奇怪的事，没人知道为什么。这些看不见的本地残留就是 agent 债。

## Kempt 怎么做

把全机的 agent 债按维度显形，每一项都告诉你"为什么是问题"和"怎么收拾"：

- **指令冲突** —— CLAUDE.md / AGENTS.md / skills / hooks 互相打架的规则。
- **记忆污染** —— 陈旧、自相矛盾、跨项目串味的记忆。
- **工具重叠** —— 重复或闲置的 MCP、skills、命令，以及它们偷吃的上下文。
- **常驻运行态** —— 杀不掉的 daemon、僵尸进程、吃内存的后台。
- **可回收残留** —— 旧日志、缓存、归档候选 session 与磁盘占用。

设计铁律：**现在时、有观点、动作优先**——不是历史浏览器，不是一墙图表。

## 谁该用

每天重度使用 Codex、Claude Code（以及 Cursor、Gemini CLI、Aider 等）的开发者。首发优先支持 Codex 与 Claude Code，跨 Runtime 是核心差异化。

## 原则

- 默认只读、默认 dry-run，本地完成、不上传。
- 不碰密钥、活跃 session、未保存改动，或用户不理解的文件。
- 跨 Runtime、第三方中立——第一方只会优化自家 Agent，Kempt 看全局。

## 状态

2026-06：定位收敛为 **Kempt / agent 债**，从"本地 Cleaner"转向"让黑盒 Agent 显形、给出有观点的 Agent 债报告"。

- [产品定位](docs/positioning.md)
