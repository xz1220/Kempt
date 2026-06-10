<div align="center">

<img src="docs/assets/banner.png" alt="Kempt — 给你的 AI Agent 做一次体检" width="820" />

# Kempt

**给你的 AI Agent 做一次体检。** 面向 [Claude Code](https://claude.com/claude-code) 与
[Codex](https://developers.openai.com/codex) 的 Agent 债扫描器 + 可逆清理器。

[![CI](https://github.com/xz1220/Kempt/actions/workflows/ci.yml/badge.svg)](https://github.com/xz1220/Kempt/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS-111.svg?logo=apple)](https://github.com/xz1220/Kempt/releases)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933.svg?logo=node.js&logoColor=white)](package.json)
[![Tauri](https://img.shields.io/badge/desktop-Tauri%202-FFC131.svg?logo=tauri&logoColor=white)](src-tauri/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-34d399.svg)](CONTRIBUTING.md)

[English](README.md) · **简体中文**

</div>

---

重度使用 Claude Code / Codex 几个月后,Agent 会悄悄变得**更慢、更飘、更怪**——而且没人知道为什么。
原因就是 **Agent 债**:每次会话都被重读的陈旧记忆、装完就忘的技能(每个都在吃上下文预算)、
两套 Runtime 互相打架的指令,以及攒了几个 GB 的死会话和缓存。

Kempt 把这些看不见的本地状态显形,然后**可逆地**收拾干净。

<div align="center">
<img src="docs/assets/screen-report.png" alt="Kempt Agent 债报告与健康度" width="780" />
<br/><sub>一份有观点的报告:0–100 健康度、按严重度排序的五个债务维度、一键可逆清理。</sub>
</div>

## 为什么选 Kempt

- 🔍 **只读扫描** `~/.claude` 和 `~/.codex` —— 绝不改动、绝不跟符号链接、绝不读密钥与活跃会话。
- 🧮 **有研究背书的打分**,不靠拍脑袋:MemoryOS 式 **Heat 热度分**判断技能是否真闲置
  (会话转写引用 × 参与广度 × 指数衰减新近度,而不是只看文件年龄);SpamAssassin 式
  **加性证据**让每条记忆判定都带着可见的命中规则清单;健康度用 CVSS/CodeScene 式
  饱和加权聚合,绝不会吓人地崩到 1 分。论文与公式见 [docs/research.md](docs/research.md)。
- ♻️ **一切可撤回。** 清理项先进带保留期的回收站;一条命令(`kempt restore --last`)
  整批撤回。唯一的硬删除是显式的 `empty-recycle`。
- 🔒 **完全本地。** 无登录、不上传、扫描期零云端调用。埋点 opt-in、只传计数、默认**关**。
- 🧰 **三种入口,一个引擎** —— 桌面 App、CLI、AI Agent Skills。

## 它查什么

| 维度 | 堆积的是什么 | 为什么伤 Agent |
|---|---|---|
| 🧠 记忆污染 | `CLAUDE.md` / 记忆文件里陈旧、重复、互相矛盾的条目 | 每次会话都被重读;近重复是幻觉的头号诱因([Context Rot](https://www.trychroma.com/research/context-rot)) |
| 🧰 工具重叠 | 从来不用的技能 / MCP / 命令 | 目录里每一项都在吃上下文预算([RAG-MCP](https://arxiv.org/abs/2505.03275)) |
| ⚔️ 指令冲突 | Claude Code 与 Codex 配置互相打架 | 冲突指令显著劣化输出([ConInstruct](https://arxiv.org/abs/2511.14342)) |
| 👻 常驻运行态 | 孤儿 daemon、死 PID 文件、残留锁 | 后台开销、启动异常 |
| 🗑 可回收残留 | 旧 session、缓存、日志 | 纯占地方 —— 可安全回收 |

## 三种用法

### 1 · 桌面 App

冷静、克制的 macOS 应用(Tauri 外壳,**约 5 MB**,引擎为 Rust 移植)。

```bash
git clone https://github.com/xz1220/Kempt.git && cd Kempt
npm install && npm run build
npx tauri build   # → src-tauri/target/release/bundle/macos/Kempt.app(+ .dmg)
```

<table>
<tr>
<td><img src="docs/assets/screen-onboarding.png" alt="首次启动 — 已检测的 Runtime"/></td>
<td><img src="docs/assets/screen-scanning.png" alt="逐项可感知的扫描进度"/></td>
</tr>
<tr>
<td><img src="docs/assets/screen-clean-confirm.png" alt="一键清理确认弹窗"/></td>
<td><img src="docs/assets/screen-detail-memory.png" alt="记忆污染详情与证据"/></td>
</tr>
</table>

### 2 · CLI

同一个引擎,搬进终端 —— 也搬进你的 cron 和 CI。

<div align="center">
<img src="docs/assets/cli-report.png" alt="kempt scan 终端输出" width="760" />
</div>

```bash
npm install && npm link     # 安装 `kempt` 命令

kempt scan                  # 只读扫描出报告(--fail-under <分数> 时低于阈值退出码 3)
kempt plan                  # 看看会清什么,分组带大小
kempt clean                 # 默认试运行!加 --yes 才真正执行
kempt restore --last        # 整批撤回最近一次清理
kempt history               # 回收站批次,哪些还能撤
kempt settings set telemetry off
```

所有命令支持 `--json`(给脚本/Agent 用)和 `--lang zh|en`(界面语言)。

### 3 · AI Agent Skills

让 Agent 自己给自己体检。`skills/` 里有两个 [Claude Code 技能](skills/):

```bash
cp -r skills/kempt-checkup skills/kempt-clean ~/.claude/skills/
```

- **`kempt-checkup`** —— 只读诊断:扫描、用人话解读报告,绝不动手清理。
- **`kempt-clean`** —— 引导式清理:先试运行、必须经你明确确认、结尾必给撤回路径,
  硬性规则禁止它做任何不可逆操作。

之后直接问:「*我的 Agent 怎么越来越慢?*」或「*把我的 Agent 债清一清*」。

## 打分是怎么算的

```mermaid
graph LR
  subgraph engine["一个引擎 · 两套等价实现(TypeScript + Rust)"]
    S["Scanner<br/>只读 · 防符号链接"] --> A["Analyzer<br/>heat · evidence · health"]
    A --> P["清理计划<br/>safe / manual 分组"]
    P --> C["Cleaner<br/>可逆移动"]
    C --> R[("回收站<br/>整批撤回 · 保留期")]
  end
  GUI["桌面 App<br/>(Tauri,5 MB)"] --> engine
  CLI["kempt CLI<br/>--json · --fail-under"] --> engine
  SK["Agent Skills<br/>kempt-checkup · kempt-clean"] --> CLI
```

- **技能热度** `= ln(1+引用数) + ln(1+会话数) + e^(−闲置天数/30)` ——
  [MemoryOS](https://arxiv.org/abs/2506.06326) 的 Heat 公式,喂的是**真实转写引用**,
  昨天刚用过的技能绝不会因为文件 mtime 旧就被冤枉。真机实测把误报从 34 个"闲置"技能降到 4 个。
- **记忆证据** —— 加权规则求和(`DEAD_REF +2.5 · STALE_90D +1.5 → 4.0`),
  命中规则清单直接显示在界面里,SpamAssassin 风格。
- **健康度** —— `100 × (1 − Σ wᵈ·sat(loadᵈ))`,各维度平滑饱和;权重偏向真正改变
  Agent **行为**的维度(记忆 .30、冲突 .25),而非只费资源的维度。

完整文献综述、公式、以及"哪些是研究背书、哪些是工程判断"的诚实声明:**[docs/research.md](docs/research.md)**。

## 安全契约

1. **扫描只读** —— 绝不改动、绝不跟符号链接、绝不读 `auth.json` / `secrets/` / 密钥。
2. **清理可逆** —— 回收站带保留期(7/30/90 天)、整批撤回、没有任何隐式硬删除。
3. **完全本地** —— 内容永不离开本机;桌面 API 只绑 loopback,每次启动会话令牌 +
   Host/Origin 精确校验(防 DNS rebinding)。
4. **只碰 Agent home** —— 除 `~/.claude`、`~/.codex` 和自己的 `~/.kempt` 外绝不触碰任何路径。

经 CodeX ↔ Claude 对抗校验工作流验证(3 轮,发布前修复 29 个真实缺陷),
两套引擎共 70+ 自动化测试。

## 开发

```bash
npm install          # 顺带构建 CLI(bin/kempt.mjs)
npm run dev          # Vite UI :5174 + Express API :8787
npm test             # vitest:引擎 / HTTP / CLI / skills / 组件
npx tsc --noEmit
cd src-tauri && cargo test --lib
```

项目结构与铁律见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE) © 2026 danielxing
