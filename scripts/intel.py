#!/usr/bin/env python3
"""事件与重点编辑（docs/trae-intel.md 的 A 任务）：把本地已发布的公开记录整理成 data/intel/feed.json。

用法：
  python scripts/intel.py             解析输入、评分、选窗口、校验并写出 data/intel/feed.json
  python scripts/intel.py --dry-run   只解析与统计，不写任何文件
  python scripts/intel.py --check     只校验现有 data/intel/feed.json

输入（全部为本地文件，不发网络请求、不调用模型）：
  src/content 下 status=published 的 papers / news / repos / optimizations
  data/requirements/repos/*.json 的全部已合并 PR（需求组 + 小改动）与 data/requirements/papers.json（研究需求 + 单篇）
  data/intel/extra.json（B 任务交付则有则读取）
输出：
  data/intel/feed.json   运行摘要 .state/intel-run.json
依赖：标准库 + 现有流水线已安装的 PyYAML。

规则摘要（与 docs/trae-intel.md 一致）：
  - 去重键：arXiv 编号、规范 URL、仓库+PR 编号、仓库+版本、commit SHA；同一需求组的 PR / 论文只作为该组事件的证据链，不重复成单条。
  - 事件按解析后的带时区时间倒序；未来时间的记录不进快照。重要性 = 创新25 + 工程价值25 + 影响15 + 证据15 + 可复现10 + 时效10，
    与 GitHub 热度、来源重复次数无关；领域相关性单独计算，低相关事件只保留在动态里。
  - 滚动 24h / 7d / 30d 三个窗口独立选取（30d 含最近 7 天），各最多五条，按重要性排序，同一窗口内不出现共享证据的事件，同一项目最多两条，
    日粒度事件按当天 12:00 判断归属。只有「日常维护」之外、至少有一条非 candidate 来源支撑、且理由 / 人群 / 行动都有具体内容的事件才能进重点。
  - 重点的理由 / 人群 / 行动来自两处：CURATED 表里 Trae 针对原证据写的校订文案（只覆盖文字，不改分数、不指定排名），
    或雷达需求里已经编辑过的 why / audience / delivered / boundary 与具体 PR、论文编号。普通事件没有可靠内容时 reason / audience / action 留空。
  - 站内摘要任务若在新收录的 papers / news / repos 顶层写了 headline、reason、audience、action（四项齐全的纯文本），
    脚本直接读取：headline 作中文标题，其余作重点文案，并在证据分里体现「已编辑」；selection: candidate 与日常维护照样不能入选，CURATED 仍优先。
  - 评分各分项只看事件自身材料（新东西、量化结果、代码 / 安装方式、官方来源、说明条数、站内分析），类别只定基准分，
    高价值的资讯、官方产品、实测记录和外部论文都有机会达到重点线。
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

try:
    import yaml
except ImportError:  # pragma: no cover - 现有流水线环境已安装
    yaml = None

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "src" / "content"
REQ_DIR = ROOT / "data" / "requirements"
EXTRA_FILE = ROOT / "data" / "intel" / "extra.json"
OUT_FILE = ROOT / "data" / "intel" / "feed.json"
RUN_LOG = ROOT / ".state" / "intel-run.json"

TYPES = ("paper", "release", "pr", "commit", "blog", "news", "product", "discussion", "benchmark", "optimization")
WINDOWS = ("24h", "7d", "30d")
MAX_PICKS = 5
MIN_HIGHLIGHT = 60          # 进入重点窗口的最低重要性
MIN_RELEVANCE = 0.7         # 进入重点窗口的最低领域相关性
MAX_PER_PROJECT = 2         # 同一窗口内同一项目（仓库 / 来源）最多入选条数

STAGE_PAPER = "研究观点"
STAGE_MERGED = "代码已合并"
STAGE_RELEASED = "版本已发布"
STAGE_MEASURED = "效果已实测"
STAGE_REPORTED = "公开报道"
STAGE_DISCUSSION = "讨论中"
STAGE_PRODUCT = "产品动态"

# 仓库的统一展示名（project 字段），键为小写 owner/repo
REPO_NAMES = {
    "getzep/graphiti": "Graphiti",
    "langchain-ai/langgraph": "LangGraph",
    "lang-ai/lang-graph": "LangGraph",
    "mem0ai/mem0": "mem0",
    "memtensor/memos": "MemOS",
    "volcengine/openviking": "OpenViking",
    "letta-ai/letta": "Letta",
}
# 站内仓库记录里写错的地址，按 data/requirements/*/meta.repo_url 统一到真实仓库
REPO_URL_ALIASES = {
    "github.com/lang-ai/lang-graph": "github.com/langchain-ai/langgraph",
}
SOURCE_SLUGS = {"hugging face": "hugging-face", "机器之心": "jiqizhixin", "量子位": "qbitai", "github": "github"}

# 主题标签 → 中文主题（按顺序匹配，第一条命中生效）
TOPIC_RULES = (
    (r"benchmark|dataset|testbed", "评测基准"),
    (r"evaluat|eval-|metric", "评测方法"),
    (r"retriev|rerank|search", "检索与利用"),
    (r"forget|unlearn|delet|revoc|removal", "遗忘与删除"),
    (r"conflict|consisten|reliab|hallucinat|verif|faithful|correct|truthful|uncertain", "记忆可靠与更正"),
    (r"provenance|audit|governance|authoriz|access-control|permission|privacy|secur|poison|attack|safety|trust|admission|grounding|grounded", "写入治理与安全"),
    (r"context|compaction|kv-cache|prefix-cach|token-budget|long-context|caching", "上下文与缓存"),
    (r"procedural|skill|experience|self-evolv|self-improv|learning|credit|reinforce|reflect|distill|self-improv", "经验与技能复用"),
    (r"multimodal|visual|video|embodied|robot|navigation|speech", "多模态与具身"),
    (r"personal|user-model|user-memory|persona|preference|emotion|affective|social|theory-of-mind|role-play|recommendation|e-commerce", "个性化与用户记忆"),
    (r"multi-agent|shared-memory|multi-user|shared-agent|society|social-cognition", "多智能体与共享记忆"),
    (r"on-device|edge|iot|efficien|cost|compression|serving|latency|allocation|schedul|memory-os|low-cost|token", "端侧与低成本"),
    (r"episodic|semantic|working-memory|consolidat|lifecycle|organiz|architecture|structured|hierarch|graph|hypergraph|ontolog|schema|taxonomy|relational|latent|parametric|fast-weight|lora|embedding|memory-model|memory-token|world-model|knowledge-base", "记忆架构与表示"),
    (r"clinic|biomedical|industr|task-management|coding-agent|search-agent|desktop|application|maintenance|qa", "垂直场景应用"),
    (r"release|plugin|checkpoint|stateful|mcp|server|ingestion|infrastructure|pgvector|vector|database|deployment|production|driver|api|sdk|harness", "工程与基础设施"),
    (r"paper-digest|industry-news|news", "资讯"),
    (r"long-term|agent-memory|memory-layer|agentic-memory|external-memory|persistent|lifelong|long-horizon|long-lived|continual|session|dialogue|memory-stream|zettelkasten|memory", "长期记忆"),
)
MAINTENANCE_PR_TYPES = {"docs", "test", "chore", "style", "revert"}
MAINTENANCE_PR_MODULE = {"docs", "ci", "deps", "tests", "test"}


# --------------------------------------------------------------------------------------
# 人工校订表：Trae 针对原证据逐条提炼的重点文案。
# 键 = 事件 id；只覆盖 title / summary / reason / audience / action / topics 这些文字，不改分数、不指定入选窗口，
# 入选与否完全由 select_window 的统一规则决定，新资料靠雷达里已编辑的分析同样可以入选。
# 文案只用大白话中文，内容只能来自事件证据（PR 说明、论文摘要、发布记录）。
# --------------------------------------------------------------------------------------
CURATED: dict[str, dict[str, Any]] = {
    # ---- 本周（7 天）校订 ----
    "req-memos-project-memory-add-reliability": {
        "title": "MemOS 项目记忆写入链路大修：44 个 PR 把后台整理拆成可重试的小步",
        "summary": "项目记忆的 Add 链路从「一批混着跑、一处失败整批卡住」改成摘要、决策、经验、时间线分路抽取、各自重试：单条核验失败只回退这一条，Topic 概览和 Stage 4 条目准备好一条就发布一条，Space 清空后旧的失败任务不会再把内容写回来。核心改动是 #2695（73 个文件）和 #2759（92 个文件），并补了结构化日志与按完成度发布。",
        "reason": "这是 MemOS 近期改动最集中的一条线，解决的是后台异步写入在生产里最常见的「一批卡死、重复写入、概览迟迟不出现」；PR 说明里把重试、证据保留、主题归属和发布时机讲得很具体。",
        "audience": "部署或维护 MemOS 项目记忆服务的人，以及在做异步记忆写入流水线的开发者。",
        "action": "建议：升级前对照 #2695、#2741、#2759 的说明确认 API、队列 worker 与数据库一起升级，并按 #2781 的说明手动建索引。边界：这些都是已合并的代码，是否进入正式发行版以 MemOS 的 release 为准；Add 链路仍有需要部署方显式配置的默认值和门控，存量数据库不会自动补建索引。",
    },
    "req-graphiti-graphiti-1-0-release": {
        "title": "Graphiti 1.0 稳定版落地：group 必填、迁移指南与给编程 Agent 的迁移提示词",
        "summary": "release/v1.0.0 合入 main 带来整套破坏性变更（写入、更新、删除都要带 group_id，搜索改为 Graphiti.search，节点和边方法移入命名空间），随后补了 MIGRATION.md 和供编程 Agent 照做的 MIGRATION_PROMPT.md；因 v1.0.0 标签指向的提交仍是 rc1，稳定版从 1.0.1 开始，MCP Server 2.0.0 固定搭配 graphiti-core 1.0.1。",
        "reason": "这是 Graphiti 从 0.x 到 1.0 的一次明确契约变更，影响所有 graphiti-core 用户；合并记录把迁移路径、安全依赖替换（orjson 换成 meteorjson）和版本修正串成了一条完整的因果链，站内也记录了 mcp-v2.0.0 的发布。",
        "audience": "使用 graphiti-core 的 Python 开发者，以及准备从 0.x 升级的团队。",
        "action": "建议：升级前先读 MIGRATION.md，可按迁移提示词让编程 Agent 逐项改调用；注意 Python 最低 3.11、groq 与 neo4j-opensearch 等旧 extras 和部分 MCP 旧设置已移除。边界：v1.0.0 标签指向的仍是 rc1，请直接用 1.0.1 及以上；PyPI 各包的实际版本以官方发布页为准。",
    },
    "req-openviking-api-slim": {
        "title": "OpenViking 公开接口做减法：MCP 工具 28 → 18，多处破坏性变更没有兼容层",
        "summary": "内置 MCP 工具从 28 个精简到 18 个：检索、文件读写和记忆等常用操作留在 MCP，Compile、Watch、Privacy、ACL 交给 ov CLI Skill，rm 替换 forget、新增 mv；规则编译统一走 Compile API，/api/v1/search/recall 与 ensure_directory_index 直接下线；检索 tag 改为大小写敏感并按第一个等号分隔键值。",
        "reason": "这是一次少见的「减接口」而非加功能：所有 MCP 用户、规则编译调用方和 SDK 使用者升级都会碰到，而且 PR 明确没有兼容别名或过渡期。",
        "audience": "通过 MCP 使用 OpenViking 的 Agent 开发者、调用规则编译接口的团队，以及升级 SDK 的使用者。",
        "action": "建议：升级前对照 #9399、#9514、#9810、#9557、#9296 逐项检查调用方，把 forget 改成 rm、recall 接口改成 search。边界：以上均为已合并的破坏性变更，随哪个版本对外发布以 OpenViking 的 release 为准。",
    },
    "paper-2612-38570": {
        "title": "MemAP：让 Agent「运行」经验而不是「重读」经验，WebArena 成功率 61.9%",
        "summary": "把积累的记忆痕迹通过可编程符号接口编译成可执行程序，直接计算基于回报的动作价值并强制动作可行，而不是把检索到的记忆当建议性上下文交给模型解释；反馈只在线更新程序状态，程序定义保持固定。WebArena 上配合 GPT-4o 取得 61.9% 成功率。",
        "reason": "把程序性记忆从「文本提示」推进到「可执行程序」，是经验复用路线里一个有明确量化结果的代表性方案。",
        "audience": "研究 Agent 经验复用与程序性记忆的研究者，以及想让 Agent 复用历史轨迹的工程师。",
        "action": "建议：与同期的 DCB（把反思锚定在程序执行上）和 12 月中旬的 ExperienceCompiler（把经验编译为参数化工具）对照阅读，看三条路线怎样保证「经验可不可信」。边界：结果来自 WebArena 单一基准与 GPT-4o，代码是否公开以论文页为准。",
    },
    "research-revoke-forget-control": {
        "title": "删掉一条记忆不等于真正忘掉：14 篇论文把撤回、遗忘与用户控制权摊开来讲",
        "summary": "「Losing Track of Sources」在 Graphiti、Mem0、Cognee 上用 10 个场景、40 个双来源案例测撤回错误，指出要记录声明级支持来源；Remnant 把删除残留拆成复制、谱系、推断三类；MemCtrl 基准发现六个记忆系统和 ChatGPT、Claude 都无法可靠执行不入库、遗忘、暂不使用三类指令；Uproot、MemSurgeon、MUTE 分别处理再推导路径、投毒修复和双路径遗忘。",
        "reason": "这是本月最集中的一条研究线：从测量（撤回错误、删除粒度、用户控制基准）到修复（溯源剪枝、切断再推导、投毒追溯）已经成体系，适合一次读全。",
        "audience": "做记忆删除、合规与隐私控制的研究者和平台开发者。",
        "action": "建议：先读两篇测量类论文（2612.28144、2612.16892）了解问题规模，再看修复类论文；做产品的先检查自己的删除是否只删了原文、而摘要、实体索引和推断结论里还能恢复。边界：多数结果基于合成数据或小规模用户研究，落地前需在自己的数据上复测。",
    },
    # ---- 本月更早的校订（7 天之前，供 30 天窗口）----
    "paper-2612-25673": {
        "title": "「我妈」不是「你妈」：120 组双人对话基准测出记忆系统会错误合并指称",
        "summary": "两位用户各说 my mom 实指两个不同的人，但记忆系统常把它们合并成一个；基于电视语料统计与 120 组双人对话的预注册基准测试三个开源记忆系统，相对措辞下事实合并、错归显著增多（Graphiti 39/120 对 3/120）。",
        "reason": "用很小的例子暴露了记忆写入里实体消歧的系统性缺陷，对多用户共享记忆的设计是直接警示。",
        "audience": "设计多用户记忆写入与实体消歧的开发者，以及做记忆评测的研究者。",
        "action": "建议：检查自己的写入链路是否按说话人区分指称，并把「说话人相关指称」加进多用户产品的回归测试。边界：只测了三个开源系统，数字来自论文的 120 组对话设置。",
    },
    "paper-2612-29384": {
        "title": "上下文压缩会诱发 Agent 自锁：六款 harness 复现「重读文件→压缩→再丢文件」循环",
        "summary": "用摘要替换旧消息的压缩会丢掉模型仍需的文件，形成自诱导活锁；作者用脚本替代模型复现六款 harness 的循环，预注册预测 62 次命中 60 次，Hermes 单次空耗 1.32 亿输入 token。结论是压缩式记忆管理的信息保真度是长时运行 Agent 可靠性的关键瓶颈。",
        "reason": "把「压缩会丢关键信息」做成了可复现的故障模式，对任何做长时运行 Agent 的人都实用。",
        "audience": "开发 Agent harness、上下文管理与长时运行任务的工程师。",
        "action": "建议：检查自己的 harness 压缩后是否保留被引用的文件内容，并监控重复读取同一文件的循环。边界：复现用的是脚本替代模型，真实模型下的触发频率需另行测量。",
    },
    "paper-2612-26010": {
        "title": "LifeArcBench：个人智能体的数月长周期事务基准，12 个模型最佳成功率仅 78%",
        "summary": "要求从数月的账单、消息与会话中推断隐含前提并利用家庭长期记忆；12 个模型最佳成功率仅 78.00%，BM25 加稠密检索可带来 11.7 到 15 分提升，放入长历史上下文也显著改善，表明长程记忆检索是个人 Agent 的关键瓶颈。",
        "reason": "把「长期记忆检索值多少分」量化到了个人事务场景，检索方案的收益比换模型更直接。",
        "audience": "做个人助理类 Agent 的开发者与评测长期记忆的研究者。",
        "action": "建议：先在自己的任务上分别试 BM25、稠密检索与两者组合，再决定是否上更复杂的记忆层。边界：结论基于该基准的数据集与 12 个模型，其他场景需复测。",
    },
    "req-openviking-ovpack-backup": {
        "title": "OpenViking 备份恢复从「能演示」到「能迁移」：异步全量备份、不限大小、恢复提速",
        "summary": "ovpack 新增 ROOT 专属的异步全量备份与恢复（提交返回 202 和任务 ID，用任务命令查进度，CLI 与 Python、Go、TypeScript SDK 都能异步提交），取消默认 32 GiB / 1 万个文件的导出限制，向量快照恢复改为分批 upsert_many，账号恢复批次之间不再固定等待。",
        "reason": "集中解决备份恢复在生产迁移里的几个硬伤：大小限制、同步阻塞、恢复速度与权限边界，十几个 PR 接力完成，每一步都有可核对的改动说明。",
        "audience": "需要整账号备份迁移的运维和平台管理员。",
        "action": "建议：迁移前确认自己以 ROOT 身份调用，并用任务命令跟踪进度。边界：全量备份与恢复目前仅 ROOT 可用，多用户账号会被拒绝；type=full 的完整编排、ACL 迁移与 Live Context mount 迁移尚未公开。",
    },
    "release-memtensor-memos-v1-0-0": {
        "title": "MemOS 发布 v1.0.0：论文官方实现落地，提供 MemCube 抽象与记忆调度",
        "summary": "MemOS 论文的官方实现发布 v1.0.0，提供 MemCube 抽象、记忆调度与文本、激活（KV）、参数三种记忆形态的转换能力，仓库含 LangGraph、Letta 接入示例；站内同期收录了机器之心的报道《MemOS 发布 1.0：把记忆调度做成可观测的服务》，提到新增调度面板与离线固化任务。",
        "reason": "这是一个记忆系统从论文走向 1.0 的标志，调度面板和固化任务让「记忆调优」有了可观测的入口。",
        "audience": "评估是否引入记忆调度层的应用开发者，以及关注记忆操作系统的研究者。",
        "action": "建议：先跑 examples/quickstart 感受一次记忆在 KV 与向量之间迁移，再决定是否引入调度层；固化后的参数记忆如何回滚、多租户下如何隔离，生产采用前需自行验证。边界：以上来自仓库记录与公开报道，性能与隔离性需自行实测。",
    },
    # ---- 24 小时重点 ----
    "req-openviking-superagent-runtime": {
        "title": "OpenViking SuperAgent 运行时与 worker 管理：模型能选对、worker 能配、进程不再莫名挂",
        "summary": "新实例会先认识 Owner；/runtime 能可靠发现 qoder、agy 等动态模型，也能列出 TraeX 的自定义模型并按各自 provider 运行；/worker 卡片可以切换按任务指定模型；daemon 锁按进程身份判断，安装器按实测速度选源，Windows 下能识别服务启动后才安装的运行时。",
        "reason": "近一天合入 PR 最多的一组（23 个），集中修 SuperAgent 在多运行时环境下的模型发现、worker 配置和进程稳定性。",
        "audience": "部署 OpenViking SuperAgent、需要接入多种模型运行时的开发者。",
        "action": "建议：升级后到 /runtime 与 /worker 卡片确认模型发现和按任务指定模型是否生效。边界：为已合并代码，是否进入发行版以 release 为准。",
    },
    "req-openviking-storage-unified": {
        "title": "OpenViking 元数据存储收成一个口子：本地默认 SQLite，集群用 PostgreSQL / MySQL",
        "summary": "账号、任务、Watch、编译四套元数据存储原本各配各的，现在由一个统一入口管理，并提供 File 到 SQLite 的迁移工具，老数据能原样搬过去；仅新建配置时默认启用 SQLite 元存储，已有配置不被改动。",
        "reason": "元数据存储统一并默认 SQLite，直接影响新部署的配置方式和老数据迁移路径。",
        "audience": "自部署 OpenViking 的运维和平台开发者。",
        "action": "建议：老部署先用 #9515 提供的迁移工具从 File 迁到 SQLite，迁移前备份。边界：仅合并代码，发行版以 release 为准；PostgreSQL / MySQL 后端的适用范围以各 PR 说明为准。",
    },
}


# ---------------------------------------------------------------- 小工具
def eprint(*a: Any) -> None:
    print(*a, file=sys.stderr)


def slugify(value: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return s or "x"


def clip(text: str, limit: int, min_ratio: float = 0.35) -> str:
    """超过 limit 时优先在标点处截断，尽量不留省略号；只有完全找不到标点才用「…」。"""
    text = re.sub(r"\s+", " ", (text or "").strip())
    if len(text) <= limit:
        return text
    cut = text[:limit]
    best = max(cut.rfind(m) for m in "。；！？：,，;")
    if best >= limit * min_ratio:
        return cut[:best].rstrip("，,；; ")
    return cut.rstrip("，,；; ") + "…"


def first_sentence(text: str, limit: int = 60) -> str:
    text = re.sub(r"\s+", " ", (text or "").strip())
    m = re.search(r"[。！？；]", text)
    if m and m.start() >= 8:
        text = text[: m.start()]
    return clip(text, limit, min_ratio=0.25)


def plain_text(text: Any) -> str:
    """去掉 Markdown / HTML 标记，只留纯文本；雷达里的条目列表拼成一段话，而不是 Python 列表的字符串形式。"""
    if text is None:
        return ""
    if isinstance(text, (list, tuple)):
        items = [plain_text(x) for x in text if str(x).strip()]
        return "".join(x if x[-1] in "。；！？.;" else x + "；" for x in items).rstrip("；")
    s = str(text)
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", s)      # 链接与图片只留文字
    s = re.sub(r"<[^>]+>", "", s)                           # HTML 标签
    s = re.sub(r"\*\*|__|`+", "", s)                        # 粗体、代码标记
    s = re.sub(r"(?m)^\s*#{1,6}\s*", "", s)                 # 标题井号
    s = re.sub(r"\s+", " ", s)
    return s.strip()


ARXIV_RE = re.compile(r"(?:arxiv\.org/(?:abs|pdf|html)/|huggingface\.co/papers/|arxiv:)?(\d{4}\.\d{4,5})(v\d+)?", re.I)

EDITED_KEYS = ("headline", "reason", "audience", "action")


def edited_fields(data: dict[str, Any]) -> dict[str, str]:
    """站内摘要任务写在 Markdown 顶层的 headline / reason / audience / action：四项都是非空纯文本时才整体采用，
    缺任何一项或含 HTML / Markdown 就当作没写，避免半套字段把标题和理由拼错。"""
    out: dict[str, str] = {}
    for key in EDITED_KEYS:
        raw = str(data.get(key) or "").strip()
        if not raw or re.search(r"<[a-zA-Z/][^>]*>|\]\(|\*\*|`", raw):
            return {}
        out[key] = plain_text(raw)
    return out


def apply_edited(ev: dict[str, Any], data: dict[str, Any]) -> dict[str, str]:
    """把顶层四项套到事件上：headline 作中文标题，其余三项作为重点的理由 / 人群 / 行动；人工校订表在主流程里仍会覆盖这里。"""
    ed = edited_fields(data)
    if ed:
        ev["title"] = clip(ed["headline"], 64)
        ev["reason"], ev["audience"], ev["action"] = ed["reason"], ed["audience"], ed["action"]
        ev["_signals"]["edited"] = True
    return ed
SHA_RE = re.compile(r"github\.com/([^/]+)/([^/]+)/commit/([0-9a-f]{7,40})", re.I)
PR_RE = re.compile(r"github\.com/([^/]+)/([^/]+)/pull/(\d+)", re.I)


def arxiv_id_of(*values: Any) -> str:
    for v in values:
        if not v:
            continue
        m = ARXIV_RE.search(str(v))
        if m:
            return m.group(1)
    return ""


TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id", "utm_reader", "utm_name",
                   "fbclid", "gclid", "dclid", "msclkid", "igshid", "mc_cid", "mc_eid", "mkt_tok", "_hsenc", "_hsmi", "_ga", "_gl",
                   "spm", "spm_id_from", "vd_source", "share_source", "share_medium", "share_token", "from", "ref", "ref_src", "ref_url", "source", "scene"}


def canonical_url(url: Any) -> str:
    """只去掉跟踪参数和空片段；OpenReview 的 ?id=、其他查询参数和有意义的 #片段 都是链接身份的一部分，必须保留，
    否则同一天同一来源的多条稿件会被当成同一个链接而串位。"""
    if not url:
        return ""
    u = str(url).strip()
    parts = urlsplit(u)
    if not parts.scheme or not parts.netloc:
        return u
    scheme, host = parts.scheme.lower(), parts.netloc.lower()
    if host.startswith("www."):
        host = host[4:]
    path = parts.path
    path = path[:-1] if path.endswith("/") and len(path) > 1 else path
    alias_key = (host + path).lower()
    if alias_key in REPO_URL_ALIASES:
        return "https://" + REPO_URL_ALIASES[alias_key]
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k.lower() not in TRACKING_PARAMS]
    out = urlunsplit((scheme, host, path, urlencode(query, doseq=True), ""))
    fragment = parts.fragment
    # 浏览器的 #:~:text= 高亮片段不改变页面身份，其余片段（如 GitHub 评论锚点、章节）保留
    if fragment and not fragment.startswith(":~:text="):
        out += "#" + fragment
    return out


def repo_key_of(url: Any) -> str:
    """接受 GitHub 地址或 owner/name 两种写法，统一成小写 owner/name。"""
    if not url:
        return ""
    s = str(url).strip()
    m = re.match(r"^https?://(?:www\.)?github\.com/([^/]+)/([^/]+)", s, re.I)
    if m:
        key = f"{m.group(1)}/{re.sub(r'[.]git$', '', m.group(2))}".lower()
    else:
        m = re.fullmatch(r"\s*([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)\s*", s)
        if not m:
            return ""
        key = f"{m.group(1)}/{m.group(2)}".lower()
    return REPO_URL_ALIASES.get("github.com/" + key, "github.com/" + key).replace("github.com/", "", 1)


def release_tag_url(repo_key: str, version: str) -> str:
    """仓库记录里的 version 就是 GitHub 发布的 tag_name，对应发布页固定为 releases/tag/<tag>。"""
    return f"https://github.com/{repo_key}/releases/tag/{version}" if repo_key and version else ""


def repo_display(key: str) -> str:
    return REPO_NAMES.get(key, key.split("/")[-1] if key else "GitHub")


def parse_date(value: Any) -> tuple[str, dt.datetime | None]:
    """返回 (输出用日期字符串, 用于排序 / 窗口判断的时间)。日粒度按当天 12:00 本地时间参与窗口判断。"""
    if value is None or value == "":
        return "", None
    if isinstance(value, (dt.date, dt.datetime)):
        if isinstance(value, dt.datetime):
            return value.date().isoformat(), _noon(value.date())
        return value.isoformat(), _noon(value)
    s = str(value).strip()
    m = re.match(r"^(\d{4}-\d{2}-\d{2})$", s)
    if m:
        try:
            return s, _noon(dt.date.fromisoformat(s))
        except ValueError:
            return s, None
    m = re.match(r"^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$", s)
    if m:
        iso = f"{m.group(1)}T{m.group(2)}{m.group(3) or ''}"
        try:
            d = dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
        except ValueError:
            return s, None
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone(dt.timedelta(hours=8)))
        return d.isoformat(timespec="seconds"), d
    return s, None


def _noon(day: dt.date) -> dt.datetime:
    return dt.datetime.combine(day, dt.time(12, 0), tzinfo=LOCAL_TZ)


LOCAL_TZ = dt.timezone(dt.timedelta(hours=8))
NOW = dt.datetime.now(LOCAL_TZ)


def age_days(when: dt.datetime | None) -> float:
    if when is None:
        return 1e9
    return max(0.0, (NOW - when).total_seconds() / 86400)


def read_json(path: Path) -> Any:
    with open(path, encoding="utf-8-sig") as f:
        return json.load(f)


def read_frontmatter(path: Path) -> dict[str, Any] | None:
    text = path.read_text(encoding="utf-8-sig")
    if not text.startswith("---"):
        return None
    end = text.find("\n---", 3)
    if end == -1:
        return None
    if yaml is None:
        raise SystemExit("需要 PyYAML（现有流水线 scripts/requirements.txt 已包含）")
    try:
        data = yaml.safe_load(text[3:end])
    except yaml.YAMLError as exc:
        eprint(f"[intel] 跳过无法解析的 frontmatter: {path} ({exc})")
        return None
    return data if isinstance(data, dict) else None


def published_items(collection: str) -> list[tuple[str, dict[str, Any]]]:
    items: list[tuple[str, dict[str, Any]]] = []
    root = CONTENT / collection
    if not root.exists():
        return items
    for path in sorted(root.rglob("*.md")):
        if path.name.startswith("_"):
            continue
        data = read_frontmatter(path)
        if not data or data.get("status") != "published":
            continue
        slug = str(path.relative_to(root)).replace("\\", "/")[:-3]
        items.append((slug, data))
    return items


def topics_from_tags(tags: Any, limit: int = 5) -> list[str]:
    out: list[str] = []
    for tag in tags or []:
        label = None
        for pattern, name in TOPIC_RULES:
            if re.search(pattern, str(tag), re.I):
                label = name
                break
        if label and label not in out:
            out.append(label)
        if len(out) >= limit:
            break
    return out


# ---------------------------------------------------------------- 事件容器
class Feed:
    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []
        self.by_id: dict[str, dict[str, Any]] = {}
        self.by_arxiv: dict[str, str] = {}
        self.by_url: dict[str, str] = {}
        self.by_pr: dict[str, str] = {}
        self.by_release: dict[str, str] = {}
        self.by_sha: dict[str, str] = {}
        self.warnings: list[str] = []

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)
        eprint(f"[intel] {msg}")

    def unique_id(self, base: str) -> str:
        base = slugify(base)
        candidate, n = base, 2
        while candidate in self.by_id:
            candidate = f"{base}-{n}"
            n += 1
        return candidate

    def new_event(self, base_id: str, **fields: Any) -> dict[str, Any]:
        ev = {
            "id": self.unique_id(base_id),
            "date": "",
            "type": fields.pop("type"),
            "project": fields.pop("project", ""),
            "title": "",
            "summary": "",
            "topics": [],
            "stage": "",
            "importance": 0,
            "reason": "",
            "audience": "",
            "action": "",
            "evidence": [],
            "_kind": fields.pop("kind"),
            "_keys": set(),
            "_date": None,
            "_relevance": 1.0,
            "_signals": {},
            "_supports": set(),       # 支撑来源的置信级别：confirmed / candidate
            "_maintenance": False,    # 日常维护类记录，只供查阅
        }
        ev.update(fields)
        self.events.append(ev)
        self.by_id[ev["id"]] = ev
        return ev

    def support(self, ev: dict[str, Any], level: str) -> None:
        if level in ("confirmed", "candidate"):
            ev["_supports"].add(level)

    def register(self, ev: dict[str, Any], kind: str, key: str) -> None:
        if not key:
            return
        ev["_keys"].add(f"{kind}:{key}")
        table = {"arxiv": self.by_arxiv, "url": self.by_url, "pr": self.by_pr, "release": self.by_release, "sha": self.by_sha}[kind]
        table.setdefault(key, ev["id"])

    def find(self, *keys: str) -> dict[str, Any] | None:
        for full in keys:
            if not full:
                continue
            kind, _, key = full.partition(":")
            table = {"arxiv": self.by_arxiv, "url": self.by_url, "pr": self.by_pr, "release": self.by_release, "sha": self.by_sha}[kind]
            if key in table:
                return self.by_id[table[key]]
        return None

    def add_evidence(self, ev: dict[str, Any], title: str, url: str, date: Any, etype: str, local: str | None = None) -> None:
        if etype not in TYPES:
            self.warn(f"证据类型未知，已跳过: {etype} / {url}")
            return
        url = canonical_url(url)
        if not url.startswith("https://"):
            self.warn(f"证据不是 HTTPS 链接，已跳过: {url}")
            return
        if any(e["url"] == url for e in ev["evidence"]):
            return
        date_str, _ = parse_date(date)
        item = {"title": plain_text(title) or url, "url": url, "date": date_str, "type": etype}
        if local:
            # 站内路径可带 #锚点 用于核对章节是否存在；输出时不带锚点（前端只接受纯路径）
            path, _, anchor = str(local).partition("#")
            if local_exists(path, anchor):
                item["local"] = path
        ev["evidence"].append(item)


def heading_anchor(heading: str) -> str:
    """按 GitHub / Astro 常见规则把标题转成锚点：小写、去标点、空格变连字符。"""
    text = re.sub(r"[^\w\s\u4e00-\u9fff-]", "", plain_text(heading).lower())
    return re.sub(r"\s+", "-", text.strip())


def local_exists(path: str, anchor: str = "") -> bool:
    """站内详情路径必须对应真实存在的发布文件或雷达条目；带锚点时还要确认正文里有这个章节。"""
    parts = [p for p in path.split("/") if p]
    if not parts or path.startswith("//") or ".." in parts:
        return False
    head = parts[0]
    if head in ("papers", "news", "repos", "optimizations"):
        slug = "/".join(parts[1:])
        file = CONTENT / head / f"{slug}.md"
        if not file.exists():
            return False
        data = read_frontmatter(file)
        if not (data and data.get("status") == "published"):
            return False
        if anchor:
            text = file.read_text(encoding="utf-8-sig")
            heads = [heading_anchor(m.group(1)) for m in re.finditer(r"(?m)^#{1,6}\s+(.+?)\s*$", text)]
            return anchor.strip().lower() in heads
        return True
    if head == "requirements":
        try:
            if len(parts) == 4 and parts[1] == "repos":
                data = read_json(REQ_DIR / "repos" / f"{parts[2]}.json")
                return any(r.get("id") == parts[3] for r in data.get("requirements", []))
            if len(parts) == 3 and parts[1] == "papers":
                data = read_json(REQ_DIR / "papers.json")
                return any(r.get("id") == parts[2] for r in data.get("requirements", []))
        except (OSError, ValueError):
            return False
    return False


# ---------------------------------------------------------------- 各类事件
def build_papers(feed: Feed) -> None:
    # 1) 论文雷达（研究需求 + 单篇）
    radar: dict[str, Any] = {}
    if (REQ_DIR / "papers.json").exists():
        radar = read_json(REQ_DIR / "papers.json")
    direction_labels = radar.get("meta", {}).get("direction_labels", {})
    paper_meta: dict[str, dict[str, Any]] = {}
    for group in radar.get("requirements", []):
        for p in group.get("papers", []):
            paper_meta.setdefault(p.get("arxiv_id", ""), {}).update({"note": p.get("note", ""), "role": p.get("role", ""), "group": group.get("id", ""), "group_size": len(group.get("papers", []))})
    for p in radar.get("small_papers", []):
        paper_meta.setdefault(p.get("arxiv_id", ""), {}).update({"plain": p.get("plain", ""), "direction": p.get("direction", "")})

    # 2) 站内已发布论文 + 雷达单篇
    for slug, data in published_items("papers"):
        url = data.get("url", "")
        aid = arxiv_id_of(url, slug)
        if not aid:
            feed.warn(f"论文缺少 arXiv 编号，跳过: {slug}")
            continue
        meta = paper_meta.get(aid, {})
        entities = [str(e) for e in data.get("entities") or []]
        summary = plain_text(data.get("summary", "")) or plain_text(meta.get("plain", "")) or plain_text(meta.get("note", ""))
        name = paper_name(str(data.get("title", "")), entities, summary)
        title = zh_title(name, summary) or plain_text(data.get("title"))
        ev = feed.new_event(f"paper-{aid}", type="paper", kind="paper", project=name or "arXiv", title=title, summary=summary,
                            topics=topics_from_tags(data.get("tags")))
        ev["_signals"].update({"bullets": len(data.get("bullets") or []), "text": summary + " " + " ".join(map(str, data.get("bullets") or [])) + " " + str(meta.get("note", "")),
                               "role": meta.get("role", ""), "group_size": meta.get("group_size", 0), "note": bool(meta.get("note")), "has_page": True})
        apply_edited(ev, data)  # 摘要任务写好的 headline / reason / audience / action
        ev["stage"] = STAGE_PAPER
        if re.search(r"\b(benchmark|dataset|testbed)\b", str(data.get("title", "")), re.I) or any(re.search(r"benchmark|dataset", str(t), re.I) for t in data.get("tags") or []):
            ev["type"] = "benchmark"
        date_str, when = parse_date(data.get("date"))
        ev["date"], ev["_date"] = date_str, when
        feed.add_evidence(ev, data.get("title", ""), url, data.get("date"), "paper", local=f"/papers/{slug}")
        feed.register(ev, "arxiv", aid)
        feed.register(ev, "url", canonical_url(url))
        # 站内页面若只是 pipeline 标记的 candidate，就只算候选支撑；雷达里已编辑过的论文条目算确认支撑
        feed.support(ev, "candidate" if str(data.get("selection", "")).lower() == "candidate" else "confirmed")
        if meta.get("group") or meta.get("plain"):
            feed.support(ev, "confirmed")
        if meta.get("direction") == "other":
            ev["_relevance"] = 0.3
            ev["topics"] = ["相关性低"] + ev["topics"]

    # 3) 只在雷达里、站内没有页面的论文
    for p in radar.get("small_papers", []):
        aid = p.get("arxiv_id", "")
        if not aid or feed.by_arxiv.get(aid):
            continue
        summary = plain_text(p.get("plain", "")) or plain_text(p.get("note", ""))
        name = paper_name(p.get("title", ""), [])
        ev = feed.new_event(f"paper-{aid}", type="paper", kind="paper", project=name or "arXiv", title=zh_title(name, summary) or plain_text(p.get("title")), summary=summary,
                            topics=topics_from_tags([]) + ([direction_labels.get(p.get("direction", ""), "")] if direction_labels.get(p.get("direction", "")) else []))
        ev["stage"] = STAGE_PAPER
        ev["_signals"].update({"bullets": 0, "text": summary, "role": "small", "group_size": 0, "note": False, "has_page": False})
        date_str, when = parse_date(p.get("published_at"))
        ev["date"], ev["_date"] = date_str, when
        feed.add_evidence(ev, p.get("title", ""), p.get("url", ""), p.get("published_at"), "paper")
        feed.register(ev, "arxiv", aid)
        feed.register(ev, "url", canonical_url(p.get("url", "")))
        feed.support(ev, "confirmed")
        if p.get("direction") == "other":
            ev["_relevance"] = 0.3
            ev["topics"] = ["相关性低"] + ev["topics"]

    # 4) 研究需求（多篇论文围绕同一个研究缺口）→ 一个事件，论文作为证据链
    for group in radar.get("requirements", []):
        gid = slugify(group.get("id", ""))
        papers = [p for p in group.get("papers", []) if p.get("arxiv_id")]
        if not papers:
            continue
        direction = direction_labels.get(group.get("direction", ""), "")
        tags = [str(t) for t in group.get("tags") or [] if re.search(r"[\u4e00-\u9fff]", str(t))][:5]
        ev = feed.new_event(f"research-{gid}", type="paper", kind="research", project="arXiv", title=plain_text(group.get("title", "")), summary=plain_text(group.get("one_liner", "")),
                            topics=list(dict.fromkeys(([direction] if direction else []) + tags)))
        ev["stage"] = STAGE_PAPER
        ev["_signals"].update({"core": sum(1 for p in papers if p.get("role") == "core"), "count": len(papers), "text": " ".join(str(p.get("note", "")) for p in papers) + " " + plain_text(group.get("delivered", "")), "stage": group.get("stage", ""),
                               "why": plain_text(group.get("why", "")), "audience": plain_text(group.get("audience", "")), "delivered": plain_text(group.get("delivered", "")), "boundary": plain_text(group.get("boundary", "")),
                               "refs": [f"{p.get('arxiv_id', '')}（{plain_text(p.get('title', ''))[:40]}）" for p in papers if p.get("role") == "core"][:3]})
        feed.support(ev, "confirmed")
        date_str, when = parse_date(group.get("last_published"))
        ev["date"], ev["_date"] = date_str, when
        for p in sorted(papers, key=lambda x: {"core": 0, "support": 1}.get(x.get("role", ""), 2)):
            local = f"/papers/{p['local_slug']}" if p.get("local_slug") else None
            feed.add_evidence(ev, p.get("title", ""), p.get("url", ""), p.get("published_at"), "paper", local=local)
            feed.register(ev, "arxiv", p.get("arxiv_id", ""))
        if group.get("direction") == "other":
            ev["_relevance"] = 0.3


def name_from_title(title: str) -> str:
    """论文标题冒号前 ≤ 2 个词的方法名（如 BeliefGraph: ...），否则留空。"""
    head = title.split(":", 1)[0].strip()
    if ":" in title and 0 < len(head.split()) <= 2 and len(head) <= 24:
        return head
    return ""


def looks_like_name(word: str) -> bool:
    """CamelCase（MemAP）或全大写缩写（DCB、SKIM）才像方法名，普通连字符短语不算。"""
    return bool(re.search(r"[a-z][A-Z]", word) or re.fullmatch(r"[A-Z][A-Z0-9]+(?:-[A-Z0-9]+)*", word))


def paper_name(title: str, entities: list[str], summary: str = "") -> str:
    """论文的项目短名：优先标题里的方法名，其次标题中出现的实体，再次摘要开头提到的实体，避免把被评测的系统误当成项目。"""
    titled = name_from_title(title)
    if titled:
        return titled
    for word in str(title).replace(":", " ").split()[:2]:
        word = word.strip(",;()（）")
        if 2 < len(word) <= 20 and looks_like_name(word):
            return word
    for entity in entities:
        if entity.lower() in str(title).lower():
            return entity
    for entity in entities:
        if summary and entity.lower() in summary[:40].lower():
            return entity
    return ""


def release_title(name: str, version: str, summary: str) -> str:
    head = f"{name} 发布 {version}"
    sentence = first_sentence(summary, 120)
    clauses = re.split(r"[，,；;]", sentence, maxsplit=1)
    if len(clauses) > 1 and re.search(r"发布|推出|上新", clauses[0]):
        sentence = clauses[1]
    body = clip(sentence, 40).rstrip("，,；; ")
    return f"{head}：{body}" if body else head


def zh_title(name: str, summary: str) -> str:
    """用站内中文摘要的第一句当短标题，去掉「该论文 / 该文」这类指代开头，方法名没出现时补在前面。"""
    body = re.sub(r"^(?:该论文|该文|该工作|本文|本研究|这篇论文|该教程)\s*", "", first_sentence(summary, 44))
    if not body:
        return ""
    if name and name.lower() not in body.lower():
        return clip(f"{name}：{body}", 56, min_ratio=0.25)
    return clip(body, 52, min_ratio=0.25)


def build_repo_requirements(feed: Feed) -> None:
    for path in sorted((REQ_DIR / "repos").glob("*.json")) if (REQ_DIR / "repos").exists() else []:
        data = read_json(path)
        meta = data.get("meta", {})
        slug = meta.get("repo_slug") or path.stem
        key = repo_key_of(meta.get("repo_url", "")) or slug
        name = repo_display(key)
        module_labels = meta.get("module_labels", {})

        for req in data.get("requirements", []):
            prs = [p for p in req.get("prs", []) if p.get("url")]
            if not prs:
                continue
            tags = [str(t) for t in req.get("tags") or [] if re.search(r"[\u4e00-\u9fff]", str(t))][:4]
            module = module_labels.get(req.get("module", ""), req.get("module", ""))
            ev = feed.new_event(f"req-{slug}-{req.get('id', '')}", type="pr", kind="req", project=name, title=plain_text(req.get("title", "")), summary=plain_text(req.get("one_liner", "")),
                                topics=list(dict.fromkeys(([module] if module else []) + tags)))
            ev["stage"] = STAGE_MERGED
            prs_sorted = sorted(prs, key=lambda p: {"core": 0, "support": 1, "history": 2}.get(p.get("role", ""), 3))
            additions = sum(int(p.get("additions") or 0) for p in prs)
            files = sum(int(p.get("changed_files") or 0) for p in prs)
            types = {p.get("type", "") for p in prs}
            ev["_signals"].update({"repo": key, "count": len(prs), "core": sum(1 for p in prs if p.get("role") == "core"), "additions": additions, "files": files, "types": types,
                                   "notes": sum(1 for p in prs if p.get("note")), "stage": req.get("stage", ""), "text": " ".join(str(p.get("note", "")) for p in prs) + " " + plain_text(req.get("delivered", "")),
                                   "why": plain_text(req.get("why", "")), "audience": plain_text(req.get("audience", "")), "delivered": plain_text(req.get("delivered", "")), "boundary": plain_text(req.get("boundary", "")),
                                   "refs": [f"#{p.get('number')}" for p in prs_sorted if p.get("role") == "core"][:4] or [f"#{p.get('number')}" for p in prs_sorted[:2]]})
            feed.support(ev, "confirmed")
            dates = [parse_date(p.get("merged_at"))[1] for p in prs]
            dates = [d for d in dates if d]
            when = max(dates) if dates else None
            ev["date"] = req.get("last_merged") or (when.date().isoformat() if when else "")
            ev["_date"] = when
            local = f"/requirements/repos/{slug}/{req.get('id', '')}"
            for p in prs_sorted:
                pr_date = parse_date(p.get("merged_at"))[0]
                feed.add_evidence(ev, f"PR #{p.get('number')} {p.get('title', '')}", p.get("url", ""), pr_date, "pr", local=local)
                feed.register(ev, "pr", f"{key}#{p.get('number')}")
            if req.get("module") in MAINTENANCE_PR_MODULE or (types and types <= MAINTENANCE_PR_TYPES):
                ev["topics"] = list(dict.fromkeys(ev["topics"] + ["日常维护"]))
                ev["_relevance"] = min(ev["_relevance"], 0.6)
                ev["_maintenance"] = True

        for p in data.get("small_prs", []):
            if not p.get("url"):
                continue
            plain = plain_text(p.get("plain", "")) or plain_text(p.get("title", ""))
            module = module_labels.get(p.get("module", ""), p.get("module", ""))
            ev = feed.new_event(f"pr-{slug}-{p.get('number')}", type="pr", kind="small_pr", project=name, title=clip(plain, 56) or plain_text(p.get("title", "")), summary=plain,
                                topics=([module] if module else []) + ["合并 PR"])
            ev["stage"] = STAGE_MERGED
            ptype = p.get("type", "")
            ev["_signals"].update({"type": ptype, "additions": int(p.get("additions") or 0), "files": int(p.get("changed_files") or 0), "label": p.get("type_label", "")})
            if ptype in MAINTENANCE_PR_TYPES or p.get("module") in MAINTENANCE_PR_MODULE or (ptype == "other" and int(p.get("additions") or 0) < 30):
                ev["topics"] = list(dict.fromkeys(ev["topics"] + ["日常维护"]))
                ev["_relevance"] = min(ev["_relevance"], 0.6)
                ev["_maintenance"] = True
            feed.support(ev, "confirmed")
            date_str, when = parse_date(p.get("merged_at"))
            ev["date"], ev["_date"] = date_str, when
            feed.add_evidence(ev, f"PR #{p.get('number')} {p.get('title', '')}", p.get("url", ""), p.get("merged_at"), "pr", local=f"/requirements/repos/{slug}")
            feed.register(ev, "pr", f"{key}#{p.get('number')}")


def build_releases(feed: Feed) -> None:
    for slug, data in published_items("repos"):
        url = canonical_url(data.get("url", ""))
        key = repo_key_of(url)
        version = str(data.get("version") or "").strip()
        name = repo_display(key)
        summary = plain_text(data.get("summary", ""))
        if version:
            ev = feed.new_event(f"release-{slugify(key)}-{slugify(version)}", type="release", kind="release", project=name,
                                title=release_title(name, version, summary), summary=summary, topics=topics_from_tags(data.get("tags"))[:4] + ["版本发布"])
            ev["stage"] = STAGE_RELEASED
            ev["_signals"].update({"repo": key, "version": version, "bullets": len(data.get("bullets") or []), "major": bool(re.match(r"^(v)?[1-9]\d*\.0\.0$", version)),
                                   # 发布说明正文：只有里面明确引用的 PR 才能判断为「随版发布」
                                   "release_text": summary + " " + " ".join(plain_text(b) for b in data.get("bullets") or [])})
            apply_edited(ev, data)  # 摘要任务写好的 headline / reason / audience / action
            date_str, when = parse_date(data.get("date"))
            ev["date"], ev["_date"] = date_str, when
            # 发行证据优先用记录里的 release_url，其次按 tag 拼出的 GitHub 发布页，最后才用仓库地址
            release_url = canonical_url(data.get("release_url") or "") or release_tag_url(key, version) or url
            feed.add_evidence(ev, f"{name} {version}", release_url, data.get("date"), "release", local=f"/repos/{slug}")
            release_key = f"{key}@{re.sub(r'^v', '', version.lower())}"
            feed.register(ev, "release", release_key)
            ev["_signals"]["release_key"] = release_key
            feed.register(ev, "url", url)
            feed.support(ev, "candidate" if str(data.get("selection", "")).lower() == "candidate" else "confirmed")
        else:
            feed.warn(f"仓库记录缺少版本号，跳过: {slug}")


def build_news_and_commits(feed: Feed) -> None:
    items = published_items("news")
    # 同一天同一来源有多条稿件时，每条 id 都带上链接哈希，不靠处理顺序编号，避免两条稿件的 ID 串位
    groups: dict[tuple[str, str], int] = {}
    for _slug, _data in items:
        _url = canonical_url(_data.get("url", ""))
        if SHA_RE.search(_url) or (arxiv_id_of(_url) and "huggingface.co/papers" in _url):
            continue
        _source = str(_data.get("source_name") or "资讯")
        _key = (SOURCE_SLUGS.get(_source.lower(), slugify(_source)), slugify(str(_data.get("date"))))
        groups[_key] = groups.get(_key, 0) + 1
    for slug, data in items:
        url = canonical_url(data.get("url", ""))
        date = data.get("date")
        local = f"/news/{slug}"
        summary = plain_text(data.get("summary", ""))
        bullets = [plain_text(b) for b in data.get("bullets") or []]
        entities = [str(e) for e in data.get("entities") or []]
        aid = arxiv_id_of(url)
        sha_m = SHA_RE.search(url)

        if aid and "huggingface.co/papers" in url:
            # HF 论文页：并入对应论文事件作为补充证据，不单独成条
            existing = feed.find(f"arxiv:{aid}")
            if existing is None:
                existing = feed.new_event(f"paper-{aid}", type="paper", kind="paper", project=paper_name(str(data.get("title", "")), entities, summary) or "arXiv", title=plain_text(data.get("title", "")), summary=summary, topics=topics_from_tags(data.get("tags")))
                existing["stage"] = STAGE_PAPER
                existing["_signals"].update({"bullets": len(bullets), "text": summary + " " + " ".join(bullets), "has_page": True, "note": False, "group_size": 0})
                date_str, when = parse_date(date)
                existing["date"], existing["_date"] = date_str, when
                feed.register(existing, "arxiv", aid)
            feed.add_evidence(existing, data.get("title", ""), url, date, "paper", local=local)
            feed.register(existing, "url", url)
            continue

        if sha_m:
            key = f"{sha_m.group(1)}/{re.sub(r'[.]git$', '', sha_m.group(2))}".lower()
            key = REPO_URL_ALIASES.get("github.com/" + key, "github.com/" + key).replace("github.com/", "", 1)
            name = repo_display(key)
            m = re.search(r"合入\s*(\d+)\s*个?\s*commit", str(data.get("title", "")))
            head = f"{name} 合入 {m.group(1)} 个 commit" if m else plain_text(data.get("title", ""))
            lead = re.sub(r"^(?:commit\s+)?(?:[0-9a-f]{7,40}|#\d+)\s*", "", bullets[0]) if bullets else ""
            ev = feed.new_event(f"commit-{slugify(key)}-{sha_m.group(3)[:8]}", type="commit", kind="commit", project=name,
                                title=clip(f"{head}：{first_sentence(lead, 40)}" if lead else head, 64), summary=summary,
                                topics=list(dict.fromkeys(topics_from_tags(data.get("tags"))[:3] + ["代码提交"])))
            ev["stage"] = STAGE_MERGED
            text = summary + " " + " ".join(bullets)
            ev["_signals"].update({"maintenance": bool(re.search(r"维护为主|常规仓库维护|工程性工作|工程性改动|属常规|工具链升级|CLA", text)), "text": text})
            if ev["_signals"]["maintenance"]:
                ev["topics"].append("日常维护")
                ev["_maintenance"] = True
            feed.support(ev, "candidate" if str(data.get("selection", "")).lower() == "candidate" else "confirmed")
            date_str, when = parse_date(date)
            ev["date"], ev["_date"] = date_str, when
            feed.add_evidence(ev, data.get("title", ""), url, date, "commit", local=local)
            feed.register(ev, "sha", sha_m.group(3).lower())
            feed.register(ev, "url", url)
            # 与需求雷达里的 PR 重叠时共享证据键，避免同一批次重复入榜
            for num in re.findall(r"#(\d{3,5})\b", text):
                target = feed.by_pr.get(f"{key}#{num}")
                if target and feed.by_id.get(target) is not ev:
                    other = feed.by_id[target]
                    other["_keys"] |= ev["_keys"]
                    ev["_keys"] |= other["_keys"]
            continue

        source = str(data.get("source_name") or "资讯")
        project = source
        base = f"news-{SOURCE_SLUGS.get(source.lower(), slugify(source))}-{slugify(str(date))}"
        if groups.get((SOURCE_SLUGS.get(source.lower(), slugify(source)), slugify(str(date))), 0) > 1:
            base += "-" + hashlib.sha1(url.encode()).hexdigest()[:8]
        ev = feed.new_event(base, type="news", kind="news", project=project,
                            title=clip(plain_text(data.get("title", "")), 60), summary=summary, topics=list(dict.fromkeys(topics_from_tags(data.get("tags"))[:4] + ["资讯"])))
        ev["stage"] = STAGE_REPORTED
        ev["_signals"].update({"bullets": len(bullets), "text": summary + " " + " ".join(bullets)})
        apply_edited(ev, data)  # 摘要任务写好的 headline / reason / audience / action
        feed.support(ev, "candidate" if str(data.get("selection", "")).lower() == "candidate" else "confirmed")
        date_str, when = parse_date(date)
        ev["date"], ev["_date"] = date_str, when
        feed.add_evidence(ev, data.get("title", ""), url, date, "news", local=local)
        feed.register(ev, "url", url)


def build_optimizations(feed: Feed) -> None:
    for slug, data in published_items("optimizations"):
        repo = repo_key_of(data.get("repo", ""))  # 模板要求 owner/name，也接受完整 GitHub 地址
        if not repo:
            feed.warn(f"优化记录的 repo 不是 owner/name 或 GitHub 地址，跳过: {slug}")
            continue
        name = repo_display(repo)
        metrics = (data.get("verification") or {}).get("metrics") or []
        ev = feed.new_event(f"opt-{slugify(slug)}", type="optimization", kind="optimization", project=name, title=plain_text(data.get("title", "")),
                            summary=plain_text(data.get("summary", "")), topics=topics_from_tags(data.get("tags"))[:4] + ["优化实测"])
        ev["stage"] = STAGE_MEASURED
        ev["_signals"].update({"metrics": len(metrics), "metrics_list": [str(m) for m in metrics][:3], "bullets": 1, "method": bool((data.get("verification") or {}).get("method"))})
        feed.support(ev, "candidate" if str(data.get("selection", "")).lower() == "candidate" else "confirmed")
        date_str, when = parse_date(data.get("date"))
        ev["date"], ev["_date"] = date_str, when
        local = f"/optimizations/{slug}"
        pr = data.get("pr") or {}
        if pr.get("url"):
            # 复现章节存在时把本地路径核对到该锚点；输出仍是不带锚点的路径
            feed.add_evidence(ev, f"PR #{pr.get('number', '')} {data.get('title', '')}", pr["url"], data.get("date"), "pr", local=local + "#复现" if local_exists(local, "复现") else local)
            num = PR_RE.search(pr["url"])
            if num:
                feed.register(ev, "pr", f"{repo}#{num.group(3)}")
        else:
            branch = next((str(b.get("url")) for b in data.get("branches") or [] if isinstance(b, dict) and b.get("url")), "")
            feed.add_evidence(ev, data.get("title", ""), branch or f"https://github.com/{repo}", data.get("date"), "optimization", local=local)
        if not ev["evidence"]:
            feed.events.remove(ev)
            feed.by_id.pop(ev["id"], None)
            feed.warn(f"优化记录缺少可用的 HTTPS 证据，跳过: {slug}")


def link_releases(feed: Feed) -> int:
    """只有发布说明里明确引用了需求组里的 PR 编号，才把该发布记录并入这组证据链并标为「版本已发布」。
    同仓库与日期相近只是辅助条件；一项合并本身不能证明随版发布，旧版本的说明也不会误链到新版本的需求组。"""
    releases = [e for e in feed.events if e["type"] == "release" and e["evidence"] and e["_signals"].get("release_key")]
    linked = 0
    for ev in feed.events:
        if ev["_kind"] != "req":
            continue
        pr_numbers = {int(n) for n in re.findall(r"#(\d+)", " ".join(ev["_signals"].get("refs", [])))}
        for rel in releases:
            if rel["_signals"].get("repo") != ev["_signals"].get("repo"):
                continue
            referenced = {int(n) for n in re.findall(r"#(\d{3,6})\b", str(rel["_signals"].get("release_text", "")))}
            if not referenced or not referenced & pr_numbers:
                continue
            if ev["_date"] and rel["_date"] and not 0 <= (rel["_date"].astimezone(LOCAL_TZ).date() - ev["_date"].astimezone(LOCAL_TZ).date()).days <= 14:
                continue
            first = rel["evidence"][0]
            feed.add_evidence(ev, first["title"], first["url"], rel["date"], "release", local=first.get("local"))
            feed.register(ev, "release", rel["_signals"]["release_key"])
            ev["stage"] = STAGE_RELEASED
            ev["_signals"]["released"] = True
            linked += 1
    return linked


def build_extra(feed: Feed) -> int:
    if not EXTRA_FILE.exists():
        return 0
    try:
        loaded = read_json(EXTRA_FILE)
        records = loaded.get("records", []) if isinstance(loaded, dict) else []
        records = records if isinstance(records, list) else []
    except (OSError, ValueError) as exc:
        feed.warn(f"extra.json 无法读取，忽略: {exc}")
        return 0
    kept = 0
    for rec in records:
        if not isinstance(rec, dict) or rec.get("type") not in TYPES:
            feed.warn("extra.json 记录类型无效，跳过")
            continue
        url = canonical_url(rec.get("url", ""))
        if not url.startswith("https://"):
            feed.warn("extra.json 记录缺少 HTTPS 链接，跳过")
            continue
        title = clip(plain_text(rec.get("title", "")), 60) or url
        summary = plain_text(rec.get("summary", ""))
        aid, sha_m, pr_m = arxiv_id_of(url), SHA_RE.search(url), PR_RE.search(url)
        release_url = canonical_url(rec.get("release_url") or "")
        tag = repo = ""
        if rec["type"] == "release":
            # 发布页地址里的 tag 可能是 URL 编码（如 cli%400.5.8），解码后与站内仓库记录的 version 对齐
            for candidate in (release_url, url):
                ver = re.search(r"/tag/([^/?#]+)", candidate)
                if ver and repo_key_of(candidate):
                    tag, repo = unquote(ver.group(1)), repo_key_of(candidate)
                    break
        if not summary:
            if rec["type"] == "release" and tag:
                summary = f"{rec.get('project') or repo} 发布 {tag}，来源记录未附带版本说明。"
            else:
                feed.warn(f"extra.json 记录缺少摘要，跳过: {title}")
                continue
        date_str, when = parse_date(rec.get("date", ""))
        if not date_str or when is None:
            feed.warn(f"extra.json 记录缺少可解析的日期，跳过: {title}")
            continue
        kept += 1
        keys = []
        if aid:
            keys.append(f"arxiv:{aid}")
        if sha_m:
            keys.append(f"sha:{sha_m.group(3).lower()}")
        if pr_m:
            keys.append(f"pr:{pr_m.group(1)}/{pr_m.group(2)}#{pr_m.group(3)}".lower())
        keys.append(f"url:{url}")
        if tag:
            keys.append(f"release:{repo}@{re.sub(r'^v', '', tag.lower())}")
        support = "candidate" if str(rec.get("selection", "")).lower() == "candidate" else "confirmed"
        existing = feed.find(*keys)
        if existing is not None:
            feed.add_evidence(existing, title, release_url or url, rec.get("date", ""), rec["type"])
            feed.support(existing, support)
            feed._extra_merged = getattr(feed, "_extra_merged", 0) + 1  # type: ignore[attr-defined]
            # 同一个 tag 的外部发布记录并进来时，把它带的版本说明也并入，供「发布说明是否明确引用 PR」判断
            if tag and existing["_kind"] == "release":
                existing["_signals"]["release_text"] = str(existing["_signals"].get("release_text", "")) + " " + summary
            continue
        base = aid and f"paper-{aid}" or sha_m and f"commit-{slugify(repo_key_of(url))}-{sha_m.group(3)[:8]}" or pr_m and f"pr-{slugify(repo_key_of(url))}-{pr_m.group(3)}" \
            or tag and f"release-{slugify(repo)}-{slugify(tag)}" or f"{rec['type']}-{hashlib.sha1(url.encode()).hexdigest()[:8]}"
        project = str(rec.get("project") or "").strip()
        if not project and rec["type"] in ("paper", "benchmark"):
            project = paper_name(title, [], summary)
        ev = feed.new_event(base, type=rec["type"], kind="extra", project=project or "外部来源", title=title, summary=summary,
                            topics=[str(t) for t in rec.get("topics") or [] if re.search(r"[\u4e00-\u9fff]", str(t))][:5])
        ev["stage"] = {"paper": STAGE_PAPER, "benchmark": STAGE_PAPER, "release": STAGE_RELEASED, "pr": STAGE_MERGED, "commit": STAGE_MERGED, "optimization": STAGE_MEASURED,
                       "news": STAGE_REPORTED, "blog": STAGE_REPORTED, "product": STAGE_PRODUCT, "discussion": STAGE_DISCUSSION}[rec["type"]]
        date_str, when = parse_date(rec.get("date", ""))
        ev["date"], ev["_date"] = date_str, when
        feed.add_evidence(ev, title, release_url or url, rec.get("date", ""), rec["type"])
        for full in keys:
            kind, _, k = full.partition(":")
            feed.register(ev, kind, k)
        feed.support(ev, support)
        raw = str(rec.get("summary", ""))
        ev["_signals"].update({"text": summary, "bullets": len(re.findall(r"(?m)^\s*[-*]\s+\S", raw))})
        if tag:
            ev["_signals"]["release_key"] = f"{repo}@{re.sub(r'^v', '', tag.lower())}"
            ev["_signals"].update({"repo": repo, "version": tag, "release_text": summary, "major": bool(re.match(r"^v?\d+\.0\.0$", tag))})
            ev["topics"] = list(dict.fromkeys(ev["topics"] + ["版本发布"]))
        # B 在摘要里标了「维护类」的讨论，或只有修复、没有功能的补丁版本，按日常维护处理
        if raw.startswith("开放中的问题。维护类") or (rec["type"] == "release" and re.search(r"0 features", title)):
            ev["topics"] = list(dict.fromkeys(ev["topics"] + ["日常维护"]))
        if "日常维护" in ev["topics"]:
            ev["_maintenance"] = True
            ev["_relevance"] = 0.6
    return kept


# ---------------------------------------------------------------- 评分
def timeliness(when: dt.datetime | None) -> int:
    days = age_days(when)
    if days <= 3:
        return 10
    if days <= 7:
        return 8
    if days <= 14:
        return 6
    if days <= 30:
        return 4
    if days <= 90:
        return 2
    return 1


def score_event(ev: dict[str, Any]) -> dict[str, Any]:
    """重要性 = 创新25 + 工程价值25 + 影响15 + 证据15 + 可复现10 + 时效10。各分项只看事件自身材料里的信号
    （是否提出新东西、有没有量化结果、代码 / 安装方式、官方来源、说明条数、站内是否已写好分析），不看 star、不看来源重复次数；
    类别只决定基准分，资讯、产品、外部论文这类不再因为类别被固定在低分。"""
    s = ev["_signals"]
    text = str(s.get("text", ""))
    numbers = bool(re.search(r"\d+(?:\.\d+)?\s*(?:%|个百分点|点|x|倍)|提升|降低|提高|减少|准确率|improv|reduc|increase|outperform|achiev", text, re.I))
    code = bool(re.search(r"开源|代码|github|open[- ]source|可直接使用|已发布到|PyPI|npm", text, re.I))
    proposes = bool(re.search(r"提出|首次|引入|构建了|设计了|新(?:的)?(?:框架|机制|方法|策略|基准|协议)|we propose|we introduce|we present|\bnovel\b", text, re.I))
    edited = bool(s.get("edited"))  # 站内摘要任务已在顶层写好 headline / reason / audience / action
    kind = ev["_kind"]
    parts: dict[str, int] = {}

    if kind in ("paper", "research"):
        if kind == "paper":
            bullets = int(s.get("bullets", 0))
            core = s.get("role") == "core"
            artifact = ev["type"] == "benchmark"
            parts = {
                "创新": min(25, 8 + (5 if proposes else 0) + (5 if numbers else 0) + (4 if core else 0)),
                "工程价值": min(25, 6 + (6 if code else 0) + (4 if bullets >= 3 else 0) + (4 if s.get("note") else 0) + (3 if artifact else 0)),
                "影响": min(15, 3 + (4 if int(s.get("group_size", 0)) >= 3 else 0) + (4 if numbers else 0) + (2 if s.get("has_page") else 0)),
                "证据": min(15, 4 + (4 if bullets >= 3 else 0) + (4 if s.get("note") else 0) + (2 if s.get("has_page") and s.get("note") else 0) + (3 if edited else 0)),
                "可复现": min(10, 3 + (7 if code else 0)),
            }
        else:
            core, count = int(s.get("core", 0)), int(s.get("count", 0))
            parts = {
                "创新": min(25, 8 + min(8, core * 2) + (4 if numbers else 0)),
                "工程价值": min(25, 6 + (5 if code else 0) + (3 if numbers else 0)),
                "影响": min(15, 5 + min(6, count)),
                "证据": min(15, 8 + (4 if count >= 3 else 0) + (3 if core else 0)),
                "可复现": min(10, 2 + (4 if code else 0)),
            }
    elif kind == "req":
        types = s.get("types", set())
        additions, files, count = int(s.get("additions", 0)), int(s.get("files", 0)), int(s.get("count", 0))
        new_capability = bool(types & {"feat"}) and bool(re.search(r"新增|首次|引入|上线", text))
        parts = {
            "创新": min(25, 5 + (4 if types & {"feat"} else 0) + (3 if additions >= 1000 else 0) + (2 if count >= 3 else 0) + (3 if new_capability else 0)),
            "工程价值": min(25, 7 + (4 if files >= 10 or additions >= 300 else 0) + (3 if s.get("core") else 0) + (3 if additions >= 1000 else 0) + (3 if types & {"fix", "perf"} else 0)),
            "影响": min(15, 4 + (4 if count >= 5 else 0) + (3 if s.get("stage") == "shipped" else 0) + (3 if additions >= 2000 else 0)),
            "证据": min(15, 7 + (3 if count >= 2 else 0) + (3 if count and int(s.get("notes", 0)) == count else 0)),
            "可复现": min(10, 5 + (5 if additions >= 200 and files >= 3 else 0)),
        }
    elif kind == "small_pr":
        ptype, additions = str(s.get("type", "")), int(s.get("additions", 0))
        if ptype in MAINTENANCE_PR_TYPES:
            parts = {"创新": 2, "工程价值": 4, "影响": 2, "证据": 5, "可复现": 3}
        else:
            parts = {
                "创新": min(25, 4 + (4 if ptype == "feat" else 0) + (3 if additions >= 200 else 0)),
                "工程价值": min(25, 7 + (3 if additions >= 100 else 0) + (3 if ptype in ("fix", "perf", "feat") else 0)),
                "影响": min(15, 3 + (2 if ptype in ("feat", "perf") else 0)),
                "证据": 6,
                "可复现": min(10, 3 + (3 if additions >= 100 else 0)),
            }
    elif kind == "release":
        major, bullets = bool(s.get("major")), int(s.get("bullets", 0))
        parts = {"创新": (8 if major else 6) + (4 if major else 0) + (2 if bullets >= 5 else 0), "工程价值": 16 + (3 if major else 0), "影响": 10 + (3 if major else 0),
                 "证据": min(15, 7 + bullets + (3 if edited else 0)), "可复现": 10}
    elif kind == "commit":
        if s.get("maintenance"):
            parts = {"创新": 2, "工程价值": 5, "影响": 2, "证据": 8, "可复现": 4}
        else:
            parts = {"创新": 5, "工程价值": 9, "影响": 5, "证据": 9, "可复现": 5}
    elif kind == "news" or (kind == "extra" and ev["type"] in ("news", "blog", "product")):
        # 资讯与官方产品动态：分项看实际材料——是否发布新东西、有没有量化结果、代码与安装方式、是否官方来源、说明条数
        product = ev["type"] == "product"
        launch = bool(re.search(r"发布|推出|上线|launch|release|announc|introduc", text, re.I))
        official = bool(re.search(r"官方|正式发布|正式上线|official|release notes|发布说明|维护者|作者团队", text, re.I))
        install = bool(re.search(r"安装|install|\bpip\b|\bnpm\b|docker|快速开始|quick ?start|下载", text, re.I))
        parts = {
            "创新": min(25, 5 + (5 if launch or product else 0) + (4 if proposes else 0) + (4 if numbers else 0)),
            "工程价值": min(25, 5 + (6 if code else 0) + (4 if install else 0) + (4 if int(s.get("bullets", 0)) >= 3 else 0) + (3 if re.search(r"破坏性|不兼容|迁移|breaking|migration|升级|upgrade", text, re.I) else 0)),
            "影响": min(15, 6 + (4 if official or product else 0) + (3 if numbers else 0)),
            "证据": min(15, 6 + int(s.get("bullets", 0)) + (3 if edited else 0)),
            "可复现": min(10, 2 + (6 if code else 0) + (2 if install else 0)),
        }
    elif kind == "optimization":
        # 实测记录：有量化指标、有 PR 或分支可对照、写明验证方法才拿高分
        parts = {"创新": 6 + (4 if numbers else 0), "工程价值": 12 + (6 if code or any(x["type"] == "pr" for x in ev["evidence"]) else 0),
                 "影响": 8 + (2 if numbers else 0), "证据": min(15, 8 + int(s.get("metrics", 0))), "可复现": 10 if s.get("method") else 6}
    else:  # extra（B 交付的外部记录）：同类型按同一套信号打分，站内没有页面的事实只体现在证据分略低
        etype = ev["type"]
        bullets = int(s.get("bullets", 0))
        if etype == "release":
            major = bool(s.get("major"))
            parts = {"创新": (6 if major else 4) + (3 if major else 0), "工程价值": 14 + (2 if major else 0), "影响": 9 + (2 if major else 0), "证据": min(15, 6 + bullets), "可复现": 9}
        elif etype in ("paper", "benchmark"):
            parts = {
                "创新": min(25, 8 + (5 if proposes else 0) + (5 if numbers else 0)),
                "工程价值": min(25, 6 + (6 if code else 0) + (4 if bullets >= 3 else 0) + (3 if etype == "benchmark" else 0)),
                "影响": min(15, 3 + (4 if numbers else 0)),
                "证据": min(15, 4 + (4 if bullets >= 3 else 0) + (3 if edited else 0)),
                "可复现": min(10, 3 + (7 if code else 0)),
            }
        elif etype == "pr":
            parts = {"创新": 4, "工程价值": 6, "影响": 3, "证据": 6, "可复现": 3}
        elif etype == "commit":
            parts = {"创新": 3, "工程价值": 5, "影响": 3, "证据": 6, "可复现": 4}
        else:  # discussion
            parts = {"创新": 2, "工程价值": 3, "影响": 3, "证据": 5, "可复现": 2}
    parts["时效"] = timeliness(ev["_date"])
    return parts


def explain(parts: dict[str, int]) -> str:
    return "；".join(f"{k} {v}" for k, v in parts.items())


# ---------------------------------------------------------------- 窗口选择
def window_start(period: str) -> dt.datetime:
    hours = {"24h": 24, "7d": 24 * 7, "30d": 24 * 30}[period]
    return NOW - dt.timedelta(hours=hours)


def is_future(date_str: str, when: dt.datetime) -> bool:
    """只有日期精度的来源按日历日判断；带时间的来源按时刻判断，晚于生成时间的都算未来。"""
    if "T" in date_str:
        return when > NOW
    return when.date() > NOW.date()


def in_window(date_str: str, when: dt.datetime, start: dt.datetime, end: dt.datetime) -> bool:
    """只有日期精度的来源按日历日落入窗口；带时间的来源按时刻落入窗口。"""
    if "T" in date_str:
        return start <= when <= end
    return start.date() <= when.date() <= end.date()


def fill_highlight_texts(ev: dict[str, Any]) -> None:
    """重点文案的统一来源：需求组 / 研究组 / 发布记录直接提取雷达和发布说明里已经编辑过的分析，
    单篇论文、提交批次、资讯和外部来源只用 CURATED 表里 Trae 写好的文案。只填补空字段，不覆盖校订。"""
    kind, s = ev["_kind"], ev["_signals"]
    if kind in ("req", "research"):
        refs = "、".join(s.get("refs", []))
        unit = "PR" if kind == "req" else "论文"
        if not ev["reason"]:
            ev["reason"] = clip(s.get("why", "") or s.get("delivered", ""), 160) or ev["summary"]
        if not ev["audience"]:
            ev["audience"] = s.get("audience", "")
        if not ev["action"]:
            steps = [f"建议对照 {unit} {refs} 阅读改动说明与验证方式" if refs else "", f"边界：{s['boundary']}" if s.get("boundary") else ""]
            ev["action"] = "；".join(x for x in steps if x)
    elif kind == "release" or (kind == "extra" and ev["type"] == "release"):
        version = str(s.get("version", ""))
        if not ev["reason"]:
            ev["reason"] = first_sentence(ev["summary"], 90)
        if not ev["audience"]:
            ev["audience"] = f"正在使用 {ev['project']} 的开发者与运维"
        if not ev["action"]:
            ev["action"] = "；".join(x for x in [f"建议升级前先读 {ev['project']} {version} 的发布说明，核对不兼容变更与升级步骤" if version else "", f"本条只确认 {version} 已发布，未核对随版 PR" if version else ""] if x)
        # 外部来源的发布说明若不是中文（未经 Trae 编辑），不自动当重点文案，只能靠 CURATED 表补写
        if kind == "extra" and not re.search(r"[\u4e00-\u9fff]", ev["reason"]):
            ev["reason"] = ""
    elif kind == "optimization":
        metrics = "、".join(str(m) for m in (s.get("metrics_list") or [])[:3])
        if not ev["reason"]:
            ev["reason"] = first_sentence(ev["summary"], 90)
        if not ev["audience"]:
            ev["audience"] = f"维护 {ev['project']} 相关性能或稳定性的开发者"
        if not ev["action"]:
            ev["action"] = "建议按记录里的复现步骤在本地核对指标后再决定是否采用" + (f"；参考指标：{metrics}" if metrics else "")


def eligible(ev: dict[str, Any]) -> bool:
    """进重点的资格：有确认的支撑来源（不是只有 candidate）、不是日常维护、不在未来，并且理由 / 人群 / 行动都写具体了。"""
    return (not ev["_maintenance"] and "confirmed" in ev["_supports"]
            and bool(ev["reason"].strip()) and bool(ev["audience"].strip()) and bool(ev["action"].strip()))


def select_window(feed: Feed, period: str) -> list[dict[str, Any]]:
    """三个窗口各自独立滚动：只看时间范围、重要性、相关性和重点资格，同一事件可以同时出现在 7 天与 30 天窗口。"""
    start = window_start(period)
    cands = [e for e in feed.events if e["_date"] and in_window(e["date"], e["_date"], start, NOW)
             and e["_relevance"] >= MIN_RELEVANCE and e["importance"] >= MIN_HIGHLIGHT and eligible(e)]
    ranked = sorted(cands, key=lambda e: (-e["importance"], -(e["_date"] or NOW).timestamp(), e["id"]))
    picked: list[dict[str, Any]] = []
    used_keys: set[str] = set()
    per_project: dict[str, int] = {}
    for ev in ranked:
        if ev["_keys"] & used_keys:
            continue
        if per_project.get(ev["project"], 0) >= MAX_PER_PROJECT:
            continue
        picked.append(ev)
        used_keys |= ev["_keys"]
        per_project[ev["project"]] = per_project.get(ev["project"], 0) + 1
        if len(picked) >= MAX_PICKS:
            break
    return picked


# ---------------------------------------------------------------- 校验
EVENT_FIELDS = ("id", "date", "type", "project", "title", "summary", "topics", "stage", "importance", "reason", "audience", "action", "evidence")
EVIDENCE_FIELDS = ("title", "url", "date", "type")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?)?$")
LOCAL_RE = re.compile(r"^/(?!/)(?!.*(?:\\|\.\.))[^?#]+$")
BAD_TEXT_RE = re.compile(r"<[a-zA-Z/][^>]*>|\]\(|\*\*|`|\]\(/|^\s*#{1,6}\s|^\s*\[\s*['\"]", re.M)
SECRET_RE = re.compile(r"(?<![A-Za-z0-9_-])(?:sk-[A-Za-z0-9]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})")


def validate(feed_obj: dict[str, Any], now: dt.datetime) -> list[str]:
    errors: list[str] = []
    if set(feed_obj) != {"generatedAt", "windows", "events"}:
        errors.append("顶层字段必须恰好是 generatedAt / windows / events")
    if not DATE_RE.match(str(feed_obj.get("generatedAt", ""))) or "T" not in str(feed_obj.get("generatedAt", "")):
        errors.append("generatedAt 必须是带时区的 ISO 8601 时刻")
    windows = feed_obj.get("windows", {})
    if list(windows) != list(WINDOWS):
        errors.append("windows 必须恰好包含 24h / 7d / 30d")
    ids: set[str] = set()
    by_id: dict[str, dict[str, Any]] = {}
    dates: list[dt.datetime] = []
    for ev in feed_obj.get("events", []):
        where = f"事件 {ev.get('id', '?')}"
        if set(ev) != set(EVENT_FIELDS):
            errors.append(f"{where}: 字段不完整 {sorted(set(EVENT_FIELDS) ^ set(ev))}")
        if not ID_RE.match(str(ev.get("id", ""))) or ev.get("id") in ids:
            errors.append(f"{where}: id 非法或重复")
        ids.add(ev.get("id", ""))
        by_id[ev.get("id", "")] = ev
        if ev.get("type") not in TYPES:
            errors.append(f"{where}: type 不在枚举内")
        if not DATE_RE.match(str(ev.get("date", ""))):
            errors.append(f"{where}: date 格式无效")
        else:
            when = parse_date(ev["date"])[1]
            if when is None:
                errors.append(f"{where}: date 无法解析为日期")
            else:
                dates.append(when)
                if is_future(ev["date"], when):
                    errors.append(f"{where}: 日期晚于生成时间 {ev['date']}")
        if not isinstance(ev.get("importance"), (int, float)) or not 0 <= ev["importance"] <= 100:
            errors.append(f"{where}: importance 必须是 0 至 100")
        if not isinstance(ev.get("topics"), list) or not all(isinstance(t, str) and t for t in ev.get("topics", [])):
            errors.append(f"{where}: topics 必须是非空字符串数组")
        for field in ("project", "title", "summary", "stage", "reason", "audience", "action"):
            value = ev.get(field)
            if not isinstance(value, str):
                errors.append(f"{where}: {field} 必须是字符串")
                continue
            if BAD_TEXT_RE.search(value):
                errors.append(f"{where}: {field} 含 HTML / Markdown 标记")
            if SECRET_RE.search(value):
                errors.append(f"{where}: {field} 疑似包含凭据")
            if field in ("project", "title", "summary", "stage") and not value.strip():
                errors.append(f"{where}: {field} 不能为空")
        if not isinstance(ev.get("evidence"), list) or not ev.get("evidence"):
            errors.append(f"{where}: 至少需要一条证据")
            continue
        for e in ev.get("evidence", []):
            if set(e) not in (set(EVIDENCE_FIELDS), set(EVIDENCE_FIELDS) | {"local"}):
                errors.append(f"{where}: 证据字段不合法 {sorted(e)}")
            if not isinstance(e.get("title"), str) or not e["title"].strip():
                errors.append(f"{where}: 证据标题为空")
            if not str(e.get("url", "")).startswith("https://"):
                errors.append(f"{where}: 证据链接不是 HTTPS")
            if e.get("type") not in TYPES:
                errors.append(f"{where}: 证据 type 不在枚举内")
            if e.get("date") and not DATE_RE.match(str(e["date"])):
                errors.append(f"{where}: 证据 date 格式无效")
            if "local" in e and (not LOCAL_RE.match(e["local"]) or not local_exists(e["local"])):
                errors.append(f"{where}: local 路径不存在或非法 {e.get('local')}")
            if SECRET_RE.search(json.dumps(e, ensure_ascii=False)):
                errors.append(f"{where}: 证据疑似包含凭据")
    if dates != sorted(dates, reverse=True):
        errors.append("事件必须按解析后的时区时间倒序")
    for period in WINDOWS:
        picks = windows.get(period, [])
        if len(picks) > MAX_PICKS or len(set(picks)) != len(picks):
            errors.append(f"{period}: 最多五条且不能重复")
        start = now - dt.timedelta(hours={"24h": 24, "7d": 168, "30d": 720}[period])
        for pid in picks:
            ev = by_id.get(pid)
            if ev is None:
                errors.append(f"{period}: 引用了不存在的事件 {pid}")
                continue
            when = parse_date(ev["date"])[1]
            if when is None or not in_window(ev["date"], when, start, now):
                errors.append(f"{period}: 事件 {pid} 的日期 {ev['date']} 不在窗口内")
            if "日常维护" in (ev.get("topics") or []):
                errors.append(f"{period}: 日常维护事件 {pid} 不能进重点")
            for field in ("reason", "audience", "action"):
                if not str(ev.get(field, "")).strip():
                    errors.append(f"{period}: 重点 {pid} 缺少 {field}")
    return errors


# ---------------------------------------------------------------- 主流程
def carry_over(feed: Feed) -> list[str]:
    """保留已被仓库页新版本覆盖的发行记录。扩展来源的历史和撤回由 B 负责。"""
    if not OUT_FILE.exists():
        return []
    try:
        previous = read_json(OUT_FILE)
    except (OSError, ValueError) as exc:
        feed.warn(f"上一份 feed.json 无法读取，不做保留: {exc}")
        return []
    kept: list[str] = []
    for old in previous.get("events", []):
        if old.get("id") in feed.by_id or old.get("type") != "release":
            continue
        when = parse_date(old.get("date", ""))[1]
        if when is None:
            continue
        ev = {k: v for k, v in old.items() if k in EVENT_FIELDS}
        if not validate_event_minimal(ev):
            continue
        # 仅保留能定位到具体 tag 的历史版本，不把旧站内链接指向新版。
        evidence = [{k:v for k,v in e.items() if k != "local"} for e in ev["evidence"]
                    if e["type"] == "release" and "/releases/tag/" in e["url"]]
        if not evidence or any(canonical_url(e["url"]) in feed.by_url for e in evidence):
            continue
        full = feed.new_event(ev["id"], type=ev["type"], kind="carried", project=ev["project"], title=ev["title"], summary=ev["summary"], topics=list(ev["topics"]),
                              stage=ev["stage"], reason=ev.get("reason", ""), audience=ev.get("audience", ""), action=ev.get("action", ""))
        full["importance"] = ev["importance"]
        full["evidence"] = evidence
        full["date"], full["_date"] = ev["date"], when
        full["_relevance"] = 0.0
        kept.append(full["id"])
    return kept


def validate_event_minimal(ev: dict[str, Any]) -> bool:
    return all(f in ev for f in EVENT_FIELDS) and isinstance(ev.get("evidence"), list) and bool(ev["evidence"]) and all(str(e.get("url", "")).startswith("https://") for e in ev["evidence"])


def main() -> int:
    parser = argparse.ArgumentParser(description="事件与重点编辑（A）")
    parser.add_argument("--dry-run", action="store_true", help="只解析统计，不写文件")
    parser.add_argument("--check", action="store_true", help="只校验现有 feed.json")
    args = parser.parse_args()

    if args.check:
        if not OUT_FILE.exists():
            eprint(f"[intel] {OUT_FILE} 不存在")
            return 2
        problems = validate(read_json(OUT_FILE), NOW)
        for p in problems:
            eprint("[intel] " + p)
        print("[intel] 校验通过" if not problems else f"[intel] 校验失败 {len(problems)} 项")
        return 0 if not problems else 1

    feed = Feed()
    build_papers(feed)
    build_repo_requirements(feed)
    build_releases(feed)
    build_news_and_commits(feed)
    build_optimizations(feed)
    feed._extra_count = build_extra(feed)  # type: ignore[attr-defined]
    # B 的发布记录也要参与「发布说明明确引用 PR」的判断，所以先并入 extra 再关联
    linked = link_releases(feed)
    carried = carry_over(feed)

    kept_events: list[dict[str, Any]] = []
    for ev in feed.events:
        if not ev["evidence"]:
            feed.warn(f"事件没有任何证据，删除: {ev['id']}")
            feed.by_id.pop(ev["id"], None)
            continue
        if not ev["date"]:
            feed.warn(f"事件缺少日期，不进窗口: {ev['id']}")
        elif ev["_date"] and is_future(ev["date"], ev["_date"]):
            feed.warn(f"事件日期晚于生成时间，不收录: {ev['id']} {ev['date']}")
            feed.by_id.pop(ev["id"], None)
            continue
        parts = score_event(ev)
        ev["importance"] = min(100, sum(parts.values()))
        ev["_parts"] = parts
        edit = CURATED.get(ev["id"])
        if edit:
            # 校订表只覆盖文字；分数由统一规则算出，不在这里改
            for field in ("title", "summary", "reason", "audience", "action"):
                if edit.get(field):
                    ev[field] = plain_text(edit[field])
            if edit.get("topics"):
                ev["topics"] = list(edit["topics"])
        fill_highlight_texts(ev)
        kept_events.append(ev)
    feed.events = kept_events

    feed.events.sort(key=lambda e: (e["_date"] or dt.datetime.min.replace(tzinfo=LOCAL_TZ), e["importance"], e["id"]), reverse=True)

    windows: dict[str, list[str]] = {}
    picks: dict[str, list[dict[str, Any]]] = {}
    for period in WINDOWS:
        chosen = select_window(feed, period)
        picks[period] = chosen
        windows[period] = [e["id"] for e in chosen]

    events_out = [{k: v for k, v in ev.items() if k in EVENT_FIELDS} for ev in feed.events]
    feed_obj = {"generatedAt": NOW.isoformat(timespec="seconds"), "windows": windows, "events": events_out}
    problems = validate(feed_obj, NOW)

    counts: dict[str, int] = {}
    for ev in feed.events:
        counts[ev["type"]] = counts.get(ev["type"], 0) + 1
    print(f"[intel] 生成 {len(feed.events)} 条事件 {counts}；关联发布记录 {linked} 组；extra.json 记录 {feed._extra_count} 条（并入已有事件 {getattr(feed, '_extra_merged', 0)} 条）；保留上轮 {len(carried)} 条")  # type: ignore[attr-defined]
    for period in WINDOWS:
        print(f"[intel] {period} 重点 {len(picks[period])} 条:")
        for ev in picks[period]:
            print(f"   - [{ev['importance']}] {ev['date']} {ev['type']} {ev['project']} | {ev['title']} | {explain(ev['_parts'])}")
    for w in feed.warnings:
        eprint(f"[intel] 警告: {w}")
    for p in problems:
        eprint(f"[intel] 错误: {p}")
    if problems:
        return 1
    if args.dry_run:
        print("[intel] dry-run：未写入文件")
        return 0

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_FILE, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(feed_obj, ensure_ascii=False, indent=2) + "\n")
    log = {
        "generatedAt": feed_obj["generatedAt"],
        "events": len(feed.events),
        "counts": counts,
        "extra_count": feed._extra_count,  # type: ignore[attr-defined]
        "carried": carried,
        "linked_releases": linked,
        "windows": {p: [{"id": e["id"], "title": e["title"], "date": e["date"], "importance": e["importance"], "parts": e["_parts"], "curated": e["id"] in CURATED, "maintenance": e["_maintenance"]} for e in picks[p]] for p in WINDOWS},
        "warnings": feed.warnings,
    }
    RUN_LOG.parent.mkdir(parents=True, exist_ok=True)
    with open(RUN_LOG, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(log, ensure_ascii=False, indent=2) + "\n")
    print(f"[intel] 已写入 {OUT_FILE.relative_to(ROOT)} 与 {RUN_LOG.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
