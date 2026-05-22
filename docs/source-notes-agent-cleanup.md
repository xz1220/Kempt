# Agent 清理能力源码走查笔记

日期：2026-05-22
版本：v0.5（与 PRD 同步）
范围：`/Users/danielxing/repos/life-os/intake/github-trending/agent-frameworks/codex` 与 `claude-code`

这份笔记把源码中的本地状态结构转成 Agent 管家的扫描规则。后续实现扫描器时，以 PRD 为产品口径，以本文为源码依据。

## 1. 产品结论

Agent 管家的“瘦身”不应该只做空间清理。Codex 和 Claude Code 的本地状态可以分成四类：

- 可回收空间：旧日志、trace、临时缓存、确认死亡的 PID 文件、可重建的 HTTP/连接器缓存。
- 可归档上下文：旧 session、transcript、subagent 记录、远端任务 sidecar、auto-memory、子代理 worktree。
- 可降噪配置：过多 skills、MCP tools、hooks、plugins、项目说明文件、durable cron job、自动发现路径。
- 可关闭的常驻运行：daemon、telemetry exporter、auto-updater、HTTP hook 监听器、并发 PID。

用户真正需要的是“哪些东西让 Agent 变重、哪些东西只是历史、哪些东西绝不能碰”。所以 v0 必须把空间、启动成本、上下文噪声、隐私风险和常驻运行分开展示。

## 2. Codex 源码线索

### 2.1 Home 与日志

源码依据：

- `codex-rs/utils/home-dir/src/lib.rs`
- `codex-rs/config/src/config_toml.rs`
- `docs/install.md`

结论：

- Codex home 优先 `CODEX_HOME`，否则 `~/.codex`。
- 日志默认 `$CODEX_HOME/log`，TUI 日志常见为 `codex-tui.log`，但配置可通过 `log_dir` 覆盖。
- 旧日志可以成为 `safe_to_clean`，前提是超过阈值且没有活跃进程引用。

### 2.2 Sessions 与归档

源码依据：

- `codex-rs/rollout/src/lib.rs`
- `codex-rs/rollout/src/recorder.rs`
- `codex-rs/thread-store/src/local/archive_thread.rs`

结论：

- 活跃 rollout 在 `$CODEX_HOME/sessions`。
- 源码测试显示日期分片形态类似 `sessions/2026/01/27/rollout-2026-01-27T12-34-56-{uuid}.jsonl`。
- Codex 自身有 archive 语义，会把 rollout 移到 `$CODEX_HOME/archived_sessions`，并更新 SQLite metadata。
- Agent 管家应该优先建议“归档旧 rollout”，而不是直接删除。

### 2.3 SQLite 状态

源码依据：

- `codex-rs/state/src/lib.rs`
- `codex-rs/state/src/runtime.rs`
- `codex-rs/config/src/config_toml.rs`

结论：

- SQLite home 优先 `CODEX_SQLITE_HOME`，否则跟随 Codex home。
- 关键文件包括 `state_5.sqlite`、`logs_2.sqlite`、`goals_1.sqlite`。
- SQLite、WAL、SHM 只能做体积、完整性和异常膨胀诊断，不进入 `safe_to_clean`。

### 2.4 Prompt history 与密钥

源码依据：

- `codex-rs/message-history/src/lib.rs`
- `codex-rs/login/src/auth/storage.rs`
- `codex-rs/secrets/src/local.rs`

结论：

- `history.jsonl` 是全局 prompt history，包含用户输入文本，默认 `manual_review`。
- `auth.json` 保存 API key 或 token 相关数据。
- `secrets/` 存放加密 secrets，密钥在系统 keyring。
- `auth.json` 和 `secrets/` 永远 `do_not_touch`，不读取内容。

### 2.5 MCP、skills、hooks 与插件

源码依据：

- `codex-rs/config/src/mcp_edit.rs`
- `codex-rs/core-skills/src/loader.rs`
- `codex-rs/core-skills/src/render.rs`
- `codex-rs/config/src/hook_config.rs`
- `codex-rs/plugin/src/lib.rs`
- `codex-rs/app-server/README.md`

结论：

- MCP 在 `config.toml` 的 `mcp_servers` 中，支持 stdio、HTTP、env、cwd、tool allow/deny、enabled/required 等配置。
- MCP 应扫描缺失命令、缺失 cwd、缺失 env var、重复 URL/command、过宽 tool list。
- skills 来源包括 `$CODEX_HOME/skills`、`$HOME/.agents/skills`、`$CODEX_HOME/skills/.system`、项目 `.agents/skills`、项目 `.codex/skills`、`/etc/codex/skills` 和 plugin roots。
- Codex 会把可用 skills 注入系统上下文，并有 skills context budget。过多 skills 或插件会直接造成上下文噪声。
- 插件缓存形态为 `$CODEX_HOME/plugins/cache/<marketplace>/<plugin>/<version>/...`，插件可能携带 skills、MCP、hooks 和 apps。
- hooks 有用户、项目、受管、插件等来源。因为 hook 会执行命令或访问网络，默认 `manual_review`。

### 2.6 app-server-daemon 状态

源码依据：

- `codex-rs/app-server-daemon/src/lib.rs:30-32`
- `codex-rs/app-server-daemon/README.md:111-113`

结论：

- daemon 目录默认在 `$CODEX_HOME/app-server-daemon/`，包含 `app-server.pid`、`app-server-updater.pid`、`daemon.lock`、`settings.json`。
- daemon 崩溃后 PID/lock 可能 stale；扫描器应只对“PID 已确认死亡”的文件建议清理，规则与 Claude Code `sessions/<pid>.json` 一致。
- daemon 进程本身要在“运行态”页面单独展示，不能和 dev server 混在一起。

### 2.7 Connector directory 缓存

源码依据：

- `codex-rs/connectors/src/directory_cache.rs:13`
- `codex-rs/connectors/src/lib.rs:91-183`

结论：

- 默认路径 `$CODEX_HOME/cache/codex_app_directory/`，每个 connector 一个 SHA-keyed JSON。
- 换工作区或下线 connector 后旧缓存不会自动清。
- 可作为 `safe_to_clean`：删除只触发下次 connector 使用时重新拉取。

### 2.8 Models cache

源码依据：

- `codex-rs/models-manager/src/manager.rs:24`

结论：

- 默认路径 `$CODEX_HOME/models_cache.json`，体积小但可能长期不刷新。
- 主要的产品价值在“诊所”：提示模型列表可能已过期，而不是当成清理候选。
- 建议 `manual_review`，原因写“长期不刷新可能看到旧型号”。

### 2.9 External agent session 导入 ledger

源码依据：

- `codex-rs/external-agent-sessions/src/ledger.rs:12`

结论：

- 默认路径 `$CODEX_HOME/external_agent_session_imports.json`，每次从 Cursor / Aider 等导入会话追加一条 `{source_path, content_sha256, imported_thread_id, imported_at}`。
- 不会自动收敛，重度用户会持续增长。
- 清空只丢“已导入过”的去重，不影响已导入的 thread。建议 `manual_review`，列出最早一条时间和总条数。

### 2.10 TUI 可选 session log

源码依据：

- `codex-rs/tui/src/session_log.rs:81-96`

结论：

- 默认关闭。当 `CODEX_TUI_RECORD_SESSION=1` 时写 `$CODEX_HOME/logs/session-YYYYMMDDTHHMMSSZ.jsonl`，路径可由 `CODEX_TUI_SESSION_LOG_PATH` 覆盖。
- 一旦开启，老 session log 属于诊断产物，按年龄 `safe_to_clean`。
- 扫描器还要提示用户：如果不需要诊断，建议关闭该环境变量。

### 2.11 OTel / 后台开关

源码依据：

- `codex-rs/otel/src/config.rs:51-62`
- `codex-rs/app-server/src/main.rs:33-34`

结论：

- `config.toml` 的 `[otel]` 支持 `exporter`、`trace_exporter`、`metrics_exporter`、`runtime_metrics`。关闭后可减少启动成本和后台导出线程。
- `CODEX_APP_SERVER_DISABLE_MANAGED_CONFIG=1` 跳过 managed config 层加载。
- `CODEX_APP_SERVER_LOGIN_ISSUER` 覆盖登录 issuer，与瘦身无关但属于“可解释配置”项。
- 这些不是文件级清理项，而是“活跃运行”轴的开关，应在诊所或运行态页面提示。

## 3. Claude Code 源码线索

### 3.1 Home 与 bare mode

源码依据：

- `src/utils/envUtils.ts`
- `src/main.tsx`

结论：

- Claude home 优先 `CLAUDE_CONFIG_DIR`，否则 `~/.claude`。
- `--bare` / `CLAUDE_CODE_SIMPLE` 会跳过 hooks、LSP、plugin sync、skill 目录遍历、attribution、后台预取、keychain 读取和 `CLAUDE.md` 自动发现。
- Agent 管家应该把 `--bare` 作为“轻量运行建议”，而不是把上下文文件删除掉。

### 3.2 Transcripts 与 subagents

源码依据：

- `src/utils/sessionStorage.ts`

结论：

- 项目 transcript 位于 `~/.claude/projects/<sanitized-cwd>/<sessionId>.jsonl`。
- subagent transcript 位于 `~/.claude/projects/<sanitized-cwd>/<sessionId>/subagents/**/agent-<agentId>.jsonl`。
- subagent 元数据为对应 `.meta.json`。
- 远端任务元数据位于 `remote-agents/remote-agent-<taskId>.meta.json`。
- 源码中 `MAX_TRANSCRIPT_READ_BYTES` 为 50 MB，并注明 session JSONL 可能增长到多 GB。
- 扫描器必须只做 stat、head/tail 和结构检测，避免全文读取。

### 3.3 cleanupPeriodDays、history 与 paste-cache

源码依据：

- `src/utils/settings/types.ts`
- `src/history.ts`
- `src/utils/pasteStore.ts`

结论：

- `cleanupPeriodDays` 默认 30 天；设置为 `0` 会禁用 session persistence，并在启动时删除已有 transcript。
- 这个配置是高风险优化项，只能在 UI 解释后让用户理解，不能作为默认建议。
- 全局 prompt history 位于 `~/.claude/history.jsonl`。
- 大段粘贴文本缓存位于 `~/.claude/paste-cache/<hash>.txt`，内容按 SHA-256 截断 hash 命名，文件模式为 `0600`。
- history 和 paste-cache 都可能包含敏感内容，默认 `manual_review`。

### 3.4 Settings、MCP、skills、hooks

源码依据：

- `src/utils/settings/settings.ts`
- `src/utils/settings/types.ts`
- `src/services/mcp/config.ts`
- `src/skills/loadSkillsDir.ts`
- `src/utils/hooks/hooksSettings.ts`

结论：

- settings 来源包括 user、project、local、managed 和 CLI flag。
- `.mcp.json` 会从 cwd 向父目录扫描，离 cwd 更近的配置覆盖父级。
- MCP 还包括 user、local、enterprise、plugin 和 claude.ai connector 来源。
- 项目 MCP 需要审批；disabled/enabled server 会记录在 project config。
- skills 来源包括 `~/.claude/skills`、managed `.claude/skills`、项目 `.claude/skills`、`--add-dir` 和 legacy `/commands`。
- `--bare` 跳过 managed/user/project 自动发现，只保留显式目录和内建技能。
- hooks 来源包括 user、project、local、plugin、managed、session 和 built-in。HTTP hook URL 与 header env var 有 allowlist 配置。

### 3.5 Auto-memory、plugins 与并发 session

源码依据：

- `src/memdir/paths.ts`
- `src/main.tsx`
- `src/utils/concurrentSessions.ts`

结论：

- auto-memory 默认在 memory base 的 `projects/<sanitized-git-root>/memory/` 下，可由可信来源的 `autoMemoryDirectory` 覆盖。
- 项目 `.claude/settings.json` 不能覆盖 auto-memory 目录，源码明确把这当成安全边界。
- 插件卸载支持 `--keep-data`，说明 `~/.claude/plugins/data/{id}/` 属于 persistent data，不能和插件缓存混为一类。
- 并发 session PID 文件在 `~/.claude/sessions/<pid>.json`。Claude Code 自身会在计数时删除可确认死亡进程的 stale PID 文件；Agent 管家也应只建议清理可确认死亡的 PID 文件。

### 3.6 Durable scheduled tasks

源码依据：

- `src/utils/cronTasks.ts:74`
- `src/utils/cronTasksLock.ts:23`
- `src/tools/ScheduleCronTool/prompt.ts:70-133`
- `src/bootstrap/state.ts:134-141`

结论：

- 路径为 `<project>/.claude/scheduled_tasks.json` 和同目录的 `scheduled_tasks.lock`。
- session-only cron 只在内存里，durable cron 才写盘。
- 重度用户会留下指向已删除项目、过期 prompt 或失效 slash command 的 durable 任务。
- 建议 `manual_review`：列出表达式、上次触发时间、所属项目，让用户判断是否还需要。

### 3.7 Subagent / swarm worktrees

源码依据：

- `src/tools/EnterWorktreeTool/prompt.ts:21`
- `src/utils/markdownConfigLoader.ts:187`
- `src/utils/swarm/teamHelpers.ts:499-504`

结论：

- 路径为项目内 `.claude/worktrees/<branch>/`，每开一个子代理可能留一棵完整 worktree。
- 与上游 git 关系紧密，扫描器只观察、不删除；建议 `archive_recommended` 并提示用户用 `git worktree remove`。
- 需要和 git 状态联动：未 commit 的工作目录、未合并的分支不应被建议归档。

### 3.8 Team / swarm 共享状态

源码依据：

- `src/utils/swarm/teamHelpers.ts:169-181`
- `src/utils/swarm/permissionSync.ts:225-420`

结论：

- team 配置文件落盘在 `~/.claude` 下；pending permission request 与 lock 文件以队列形式持久化。
- 团队/多代理协作残留默认 `manual_review`，因为可能影响协作行为。
- 已退出 team 或长期未交互的协作槽位是潜在候选项，但扫描器不能假设其他成员的活跃状态。

### 3.9 File checkpoint 快照

源码依据：

- `src/utils/fileHistory.ts:63-91`
- `src/types/logs.ts:189`

结论：

- 每次 Edit / Write / NotebookEdit 都做快照用于 rewind，结果作为 `file-history-snapshot` 消息写进 session transcript。
- 重度重构会让 transcript 异常膨胀，原因不是对话长，而是文件快照量大。
- 扫描器要把 transcript 体积按 `message.type` 分桶（普通对话、tool result、file-history-snapshot），用语义化指标而不仅是文件大小解释膨胀原因。
- `CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING` 可关闭该机制，关闭后失去 rewind 能力，属于“启动开关”类建议。

### 3.10 WebFetch 缓存

源码依据：

- `src/tools/WebFetchTool/utils.ts:64-67`

结论：

- 路径在 Claude home 下，单实例上限 50 MB。
- 上限存在但仍是真实磁盘占用，按年龄可 `safe_to_clean`。
- 用户层文案要说明“删掉只影响下一次 WebFetch 重新拉取”。

### 3.11 启动 / 上下文开关

源码依据：

- `src/memdir/paths.ts:24-31`
- `src/utils/fileHistory.ts:69-76`
- `src/history.ts:414`

结论：

- `CLAUDE_CODE_DISABLE_AUTO_MEMORY` 关闭 auto-memory 注入。
- `CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING` 关闭文件快照，影响 transcript 增速。
- `CLAUDE_CODE_SKIP_PROMPT_HISTORY` 跳过加载 prompt history。
- 这些和 `--bare`、`--disable-slash-commands` 同属“启动开关”类建议，扫描器要给出影响和恢复方式，而不是默认推荐开启。

## 4. 推荐等级映射

- `safe_to_clean`：旧日志、trace、临时缓存、确认死亡的 PID 文件、Codex connector directory 缓存、Codex 可选 TUI session log、Claude Code WebFetch 缓存。
- `archive_recommended`：旧 rollout、旧 transcript、subagent transcript、远端任务 sidecar、auto-memory 快照、Claude Code subagent / swarm worktree。
- `manual_review`：prompt history、paste-cache、MCP、skills、hooks、plugins、SQLite、配置文件、plugin data、Codex `models_cache.json`、Codex external agent import ledger、Claude Code durable `scheduled_tasks.json`、team / permission-sync 状态。
- `do_not_touch`：auth、secrets、token/keychain 相关文件、活跃 session、正在运行进程引用的文件、Git 未保存内容、未确认死亡的 daemon PID/lock。
- `unknown`：路径来源不明、类型无法判断、跨平台状态无法确认。

## 5. v0 必须避免的误区

- 不把 `cleanupPeriodDays = 0` 包装成“清理优化”，它会改变 Claude Code 的持久化行为。
- 不全文读取 transcript、history、paste-cache 或 session 正文。
- 不把 skills、MCP、hooks、plugins 当作可直接删除的垃圾文件。
- 不清理 Codex SQLite/WAL，也不清理 Claude Code plugin data，除非未来版本有备份、恢复和明确确认。
- 不对活跃 session、活跃 MCP 进程、仍在跑的 dev server 给出 `safe_to_clean`。
- 不把 daemon、telemetry exporter、auto-updater、HTTP hook 监听器当成孤儿进程——它们是用户合法启用、可关闭的常驻运行，应在“活跃运行”轴单独解释，而不是 `safe_to_clean`。
- 不把 `CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING`、`CLAUDE_CODE_DISABLE_AUTO_MEMORY`、`CLAUDE_CODE_SKIP_PROMPT_HISTORY`、Codex `[otel]` 关闭项默认推荐打开；它们都有功能代价，需要解释后让用户选择。
- 不在 git worktree 仍有未提交内容时把 `.claude/worktrees/` 建议归档。
