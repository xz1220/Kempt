# Kempt 打分清理:研究综述与算法设计

> 本文回答一个问题:**"哪些 agent 状态该清、哪些该留,凭什么?"**
> 结论先行:Kempt 的评分核心组合了四个经过验证的机制 ——
> MemoryOS 的 **Heat 热度分**(留不留)、SpamAssassin 的**加性证据权重**(为什么清,可解释)、
> Generative Agents / MemoryBank 的**指数式遗忘衰减**(多久算旧)、
> CVSS / CodeScene 式的**饱和加权聚合**(健康度不悬崖跳水)。
> 全部信号**只来自本地文件**(mtime、字节数、转写引用计数),扫描期零 LLM、零网络。

研究方法:5 路并行扫荡(agent 记忆论文 / 上下文工程 / 开源记忆系统 / 清理工具竞品 / 经典系统启发式),
65 条去重发现,对 top 10 来源逐一深读核验(含对原文公式与官方代码的比对)。

---

## 1. 研究综述

### 1.1 Agent 记忆系统怎么决定"忘记"

| 系统 | 保留/遗忘机制 | 对 Kempt 的启示 |
|---|---|---|
| [Generative Agents (Park et al. 2023)](https://arxiv.org/abs/2304.03442) | 检索分 = recency + importance + relevance,recency = 0.995^(距上次访问小时数),分量 min-max 归一化后等权相加 | "上次**被用到**"比"创建时间"重要;衰减用指数不用硬阈值 |
| [MemoryOS (Kang et al., EMNLP 2025 Oral)](https://arxiv.org/abs/2506.06326) | Heat = α·N_visit + β·L_interaction + γ·R_recency(α=β=γ=1),容量满时驱逐最低热度段 | **访问次数 × 参与广度 × 新近度**三元热度分,直接可移植到"技能该不该下架" |
| [MemoryBank (Zhong et al. 2023)](https://arxiv.org/abs/2305.10250) | Ebbinghaus 遗忘曲线 S 强度,被召回一次强度 +1,衰减重置 | 被引用过的记忆应当"续命" |
| [ExpeL (Zhao et al., AAAI'24)](https://arxiv.org/abs/2308.10144) | 洞见计数器:ADD 初始 2 分,AGREE/EDIT +1,REMOVE −1(超额时 −3),≤0 即删 | 跨扫描的**持久计分生命周期**;预算压力下加速淘汰 |
| [Mem0 (Chhikara et al. 2025)](https://arxiv.org/abs/2504.19413) | 候选事实对照 top-10 语义邻居,LLM 选 ADD/UPDATE/DELETE/NOOP 四操作 | 清理动作的**词表**:去重/合并/删除/不动,逐项对照邻居决定 |
| [ACE (Zhang et al. 2025, Stanford)](https://arxiv.org/abs/2510.04618) | 上下文拆成带 helpful/harmful 计数器的 bullet,嵌入相似度 ≥0.9 去重;只做增量 delta、绝不全文重写(防 context collapse) | 记忆应按 **bullet 粒度**计分;清理走增量、可回滚 |
| [Zep/Graphiti](https://arxiv.org/abs/2501.13956)、[Letta/MemGPT](https://arxiv.org/abs/2310.08560)、[A-MEM](https://arxiv.org/abs/2502.12110)、[Voyager](https://arxiv.org/abs/2305.16291) | 双时态边失效 / 分页驱逐 / 笔记链接演化 / 验证成功才入库的技能库 | 佐证同一方向:留存必须可计分、可撤销 |

### 1.2 上下文质量研究:为什么"清"本身能提升 Agent

- [Context Rot(Chroma 2025)](https://www.trychroma.com/research/context-rot):18 个模型上,准确率随输入长度**单调下降**;
  与目标"语义相近但答非所问"的 **distractor**(相似度 0.6–0.95 区间)是幻觉的主要来源;
  300 token 的聚焦提示在所有受测模型上击败 113k 的全量提示。→ 近重复记忆比纯垃圾更危险;惩罚曲线应平滑饱和、无悬崖。
- [Evaluating AGENTS.md(ETH Zurich, 2026)](https://arxiv.org/abs/2602.11988):LLM 生成的上下文文件平均**降低**解题率(−0.5 ~ −2pp)且 +20–23% 成本;
  删除仓库文档后同一批文件反而 +2.7pp —— **一条上下文的价值 = 它相对已有文档的边际信息量**("redundant documentation")。
- [IFScale](https://arxiv.org/abs/2507.11538) / [ConInstruct (AAAI 2026)](https://arxiv.org/abs/2511.14342):指令数量增长会系统性压垮服从率;指令冲突显著劣化输出 → 冲突维度要高权重。
- [LLMLingua (EMNLP 2023)](https://arxiv.org/abs/2310.05736) / [Selective Context](https://github.com/liyucheng09/Selective_Context):低惊异度(可预测)内容先剪 —— "Always write clean code" 这类废话分最低。
- [Lost in the Middle](https://arxiv.org/abs/2307.03172)、[RAG-MCP](https://arxiv.org/abs/2505.03275):长提示中部信息被忽视;工具目录膨胀直接降低选对工具的概率。

### 1.3 经典系统启发式(几十年验证)

- [SpamAssassin](https://cwiki.apache.org/spamassassin/HowScoresAreAssigned):**加性证据权重 + 校准阈值(≥5.0)**,每个判定都附"命中规则清单"——可解释性的黄金标准。权重由对数几率回归(感知机)在标注语料上拟合。
- [GDSF 缓存驱逐](https://www.hpl.hp.com/personal/Lucy_Cherkasova/projects/gdfs.html):价值 = 频率 × 代价 / 体积 —— **大而少用的先走**。
- [Firefox frecency](https://firefox-source-docs.mozilla.org/browser/urlbar/ranking.html):类型加权 × 指数时间衰减,亿级用户验证的"常用优先"。
- [CodeScene hotspot](https://docs.enterprise.codescene.io/)(复杂度 × 改动频率)、[SQALE](https://docs.sonarsource.com/sonarqube-server/user-guide/code-quality/) 债务率分级、[CVSS](https://www.first.org/cvss/v3-1/specification-document) 加权因子:**聚合分要按维度加权、平滑饱和、分级呈现**。
- [git gc](https://git-scm.com/docs/git-gc)(可达性 + 宽限期)、[Vulture](https://github.com/jendrikseipp/vulture)/[knip](https://github.com/webpro-nl/knip)(置信度分级的死代码检测):**先宽限、可撤销,置信度必须外显**。

### 1.4 竞品差距(Kempt 的空位)

已有工具一律是**单信号、单 Runtime、不可逆或不打分**:
[skill-cleaner](https://github.com/steipete/agent-scripts)(LLM 判定,无确定性分数)、
[skills-janitor](https://github.com/khendzel/skills-janitor)、[claude-code-cleaner](https://github.com/GarrickZ2/claude-code-cleaner)、
[cc-health-check](https://github.com/yurukusa/cc-health-check)(只查不清)、
[claude-engram](https://github.com/mlapeter/claude-engram)(有遗忘曲线但只管记忆、不管技能/冲突/磁盘)、
kondo / npkill / docker prune(纯年龄阈值)。
**没有任何工具做到:跨 Runtime(Claude Code + Codex)× 多维证据打分 × 可解释命中规则 × 全程可逆。** 这就是 Kempt 的评分核心要占的位置。

---

## 2. Kempt 评分算法 v1

### 2.1 逐项保留分:Heat(留)与 Evidence(清)双轨

**技能 / MCP / 命令(tools 维度)—— Heat 热度分**(MemoryOS 公式逐字采用,α=β=γ=1):

```
heat(skill) = N_ref + S_engage + R_recency
  N_ref     = ln(1 + 近 30 天会话转写中该技能名的词边界命中次数)   # MemoryOS 的 N_visit
  S_engage  = ln(1 + 提及该技能的不同会话文件数)                  # L_interaction(参与广度)
  R_recency = exp(−距最近活动天数 / τ),τ = 30 天                 # 论文 R_recency;τ 是 Kempt 自己的选择
                # "最近活动" = max(SKILL.md mtime, 最近一次转写提及时间) —— Generative Agents 的
                # "上次被检索"语义,而非创建时间
heat < 0.25 → 闲置候选(按 heat 升序排,GDSF 思想:大者先清)
```

**记忆条目(memory 维度)—— Evidence 加性证据分**(SpamAssassin 架构):

```
cleanScore(entry) = Σ 命中规则权重
  DEAD_REF      +2.5   引用的文件已不存在(fs.stat 失败)
  DUPLICATE     +2.0   同项目同标题多份(Context Rot:近重复即 distractor,比垃圾更毒)
  STALE_90D     +1.5   文件 90 天未更新
  RECENT_TOUCH  −2.0   文件 14 天内有更新(MemoryBank:被召回即续命)
verdict: ≥4.0 清理候选(safe)· 2.0–3.9 复核(manual)· <2.0 保留
每个 finding 附带命中规则清单(SpamAssassin 的 X-Spam-Status),UI 直接可见。
```

### 2.2 健康度(0–100):饱和加权聚合

CVSS / CodeScene 式:每维先算"负载"∈ [0,1),再加权汇总。负载用**饱和曲线** `sat(x, h) = x/(x+h)`
(h = 半饱和点)—— Context Rot 实证劣化是平滑单调的,所以惩罚不悬崖、不会出现旧版"一堆发现直接干到 1 分"的崩塌。

```
load_memory      = sat(2.0·deadRef + 1.5·dupGroup + 1.0·stale, 8)
load_tools       = max(sat(unusedCount, 15), wastedContextPct/100)
load_conflict    = sat(2·conflicts, 4)          # IFScale/ConInstruct:冲突权重最高的依据
load_runtime     = sat(processes, 12)
load_reclaimable = sat(MB, 1024)                # 1GB 半饱和

health = round(100 × (1 − Σ w_d · load_d))
  w = { memory .30, conflict .25, tools .20, reclaimable .15, runtime .10 }
```

权重依据:memory/conflict 直接改变 Agent 行为(ETH:服从是因果通路;ConInstruct:冲突显著劣化),
tools 吃上下文预算(RAG-MCP),reclaimable/runtime 只费资源不改行为。

分级(SQALE 风格):≥80 整洁(kempt)· 60–79 该收拾了 · 40–59 债务明显 · <40 Agent 正被拖垮。

### 2.3 残留检测:按类别定性,不只按年龄

真机校准(3.4GB 双 Agent 环境)暴露了纯 mtime 阈值的失效模式:重度使用的新机器上,
"超过 30 天"量不出任何东西,而 1GB+ 的真实残留(归档会话、孤儿项目、生成媒体)全是 30 天内的。
v1.1 起残留按**类别定性**,年龄只做静默期闸门:

| 类别 | 定性依据 | 处置 |
|---|---|---|
| 已归档会话(archived_sessions) | 被 Runtime 自己归档 = 天生冷数据 | safe(2 天静默) |
| 孤儿项目(projects/ 编码目录) | 原始 cwd 经逐段消歧解析确认已删除 | safe(3 天静默) |
| 生成图片 / 录屏 | 产物,非状态 | safe(7 天静默) |
| 缓存 / 日志 / 编辑历史 / 卸载残留 | 无进程引用 | safe(7–30 天) |
| sqlite 家族(logs/state) | 进程常持有,动则损坏 | **只报告**,给 VACUUM 建议 |
| 技能内 node_modules/.git | 上下文不读、磁盘在养;清后需重装 | manual,默认不选 |

关键工程点:Claude 的项目目录编码是有损的(`/`、`-`、`.` 都变 `-`),
孤儿判定用带预算的 DFS 逐段消歧 + 目录存在性剪枝;搜索空间穷尽才判"已删除",
预算耗尽一律保守视为存在——宁可漏报,绝不错杀活项目。

### 2.4 诚实声明:哪些是研究、哪些是工程判断

- **研究背书**:Heat 三元结构与等权(MemoryOS 原文)、指数衰减形式(Generative Agents/MemoryBank)、
  加性证据 + 阈值 + 命中清单(SpamAssassin)、近重复比垃圾危险(Context Rot)、冗余=低价值(ETH 消融)、
  饱和无悬崖(Context Rot 的单调平滑劣化)。
- **工程判断(可调,未经标注语料拟合)**:τ=30 天、各规则权重数值、维度权重 w、半饱和点 h、阈值 0.25/4.0。
  SpamAssassin 的权重是感知机在语料上拟合的;Kempt v1 没有标注语料,权重为手设初值 ——
  路线图:用 opt-in 埋点的全网"留/清"决策做同样的对数几率回归校准。
- **明确不做**:扫描期调用 LLM(违背本地、即时、可审计);语义嵌入(依赖体积);自动改写冲突指令(高风险,保持人工裁决)。

## 3. 参考文献

见上文行内链接;深读核验过公式的来源:Generative Agents、MemoryOS、ExpeL、ACE、Mem0、LLMLingua、
SpamAssassin、Context Rot、Evaluating AGENTS.md。其余 56 条扫荡发现按主题归入 §1 各表。
