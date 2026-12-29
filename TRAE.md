# Trae 定时任务与近期重点

## 事件与信源

仅在 Trae CN 现有「agent_memory_info 每日采集」中执行搜集、分析和编辑。原有时刻、工作目录、凭据与上传方式保持不变。请遵循 [.trae/rules/intel.md](.trae/rules/intel.md) 及 [交付约定](docs/trae-intel.md)。`scripts/pipeline.py` 已接入信源巡检和事件汇总，每轮只运行一次。GitHub Pages 构建只检验本地交付物、渲染页面和建立搜索索引。

- 首页按 `data/intel/feed.json` 中的三个独立滚动窗口展示 Trae 选出的重点。全部动态保留有据可查的普通事件。信源巡检展示 `data/intel/sources.json`，新增信源条目保存在 `data/intel/extra.json`。即使没有新的主库文章，仍更新窗口与巡检记录。
- 正式推送前必须通过 `npm run build`，其中包括事件、精选时间、证据和站内链接校验。使用 `--no-push` 时不会自动构建或上传。失败保留上次可用版本，报告原因和影响范围。

## 学习中心

定时更新时一并执行 [.trae/rules/learning.md](.trae/rules/learning.md)。首批任务和资料格式见 [docs/trae-learning.md](docs/trae-learning.md)。仅由 Trae 搜集、处理、核对资料。构建端只读取本地已发布文章，不请求模型或论文站点。不要把未完成的稿件当成全文精读。

## 研究简报

资料归档页 `/archive/` 读取 data/digests.json，数组第一项为最新一期。第 17 期是完整示例。

如果定时任务调用 scripts/pipeline.py，继续使用原命令。脚本按初筛得分取前 30 条供模型选材，根据返回的编号从原始记录填入链接。模型不可用时按得分展示最多三条原始摘要。没有新增时保留上一期。

如果 Trae 自行整理 Markdown 和 JSON，可将以下内容加入原任务的简报生成步骤。

> 只使用本轮已发布的材料。没有新增则不要新建期次。保留原有 issue、date、counts、lead、points 字段，增加 headline 和 picks。
>
> - headline 用 22 字以内的中文标题提出本期最值得关注的问题或发现。避免空泛的趋势判断。
> - lead 用 80 字以内说明它对开发者有什么影响。对比方案时说明适用条件或代价，不把论文报告的结果推广到其他任务。
> - picks 为按阅读优先级排列的数组，选 1 至 3 条互补材料。每项包含 label（项目简称或短标题）、text（55 字以内，解释机制、证据或适用场景）、url（逐字复制对应已发布 Markdown 的 url）。不用 Markdown 格式。不要编造数字或链接。
> - 新一期放在数组开头，期号为已有最大期号加一，保留最近 30 期。保留历史各期的全部字段。仅更新内容文件和简报数据，不要重写页面模板。
> - 上传前运行 npm run build，检查精选链接均能打开对应详情。沿用已有上传流程。

旧数据只有 lead 和 points 或 summary 时仍能阅读。若精选链接无法匹配已发布条目，页面只显示文字。

## 需求雷达（多仓库 PR + 最新论文每日沉淀）

栏目首页 `/requirements`，仓库栏目 `/requirements/repos/<slug>`，论文栏目 `/requirements/papers`。数据在 `data/requirements/repos/<slug>.json` 与 `data/requirements/papers.json`。页面只读取本地数据，不请求 GitHub、arXiv、Semantic Scholar 或模型。定时更新时一并执行 [.trae/rules/openviking-requirements.md](.trae/rules/openviking-requirements.md)。

- 跟踪的仓库在 `scripts/config.yaml` 的 `requirements.repos`（当前 OpenViking、MemOS、mem0、Graphiti、LangGraph），新增仓库在配置里加一项即可；论文方向在 `requirements.papers.directions`。每天由本地 Trae 原有定时任务随采集一并运行（不走 GitHub Actions，也不新增定时器）：`scripts/pipeline.py` 已包含 `run_radar`，会自动运行 `node scripts/repo-requirements.mjs` 与 `node scripts/paper-requirements.mjs`——前者按仓库抓新合入的 PR，后者按与「论文」栏目同源（arXiv 关键词检索 + Semantic Scholar 锚点引用链，统一读 `arxiv` / `anchors` 配置，时间窗同 `arxiv.days`）抓最新记忆论文，交给 `scripts/config.yaml` 的 `llm` 网关判断：能归入已有需求的追加进去，成体系的新 PR 组合 / 多篇论文归成新需求，其余记为小改动或单篇小条目。如果定时任务不走 `pipeline.py`，在任务里加跑这两条命令（或 `npm run radar`）。
- 密钥只放本机 `.env`（已被 `.gitignore` 忽略，不进仓库、不进工作流）：`LLM_API_KEY`（或 `DEEPSEEK_API_KEY`）必填，可选 `LLM_BASE_URL`、`LLM_MODEL` 覆盖网关；抓 GitHub 用 `GITHUB_TOKEN` 或本机 git 凭据，需要代理时设 `HTTPS_PROXY` 或传 `--proxy`。没配 LLM key 时两个脚本都会直接报错退出、不写数据；只有显式 `--no-llm` 才用规则兜底（调试用），兜底或部分失败时 `meta.mode` 会标成 fallback / mixed，`meta.runs` 记录 `fallback` 数量，需人工核对。
- 线上同步：脚本更新 `data/requirements/` 后，先用 `npm run build`（含 `scripts/check-requirements.mjs` 校验）确认通过，再随原有每日采集一起提交并推送到 `main`；现有 `.github/workflows/deploy.yml` 监听 `main` 的 push，会自动重新构建并部署 GitHub Pages，所以**合并入口 PR 一次之后，每天不需要再开 PR**。需要补抓时：`node scripts/repo-requirements.mjs --repo memos --since YYYY-MM-DD`（或 `--backfill`）、`node scripts/paper-requirements.mjs --backfill`；`--dry-run` 只看结果不写文件。
- 维护规范见 [.trae/rules/openviking-requirements.md](.trae/rules/openviking-requirements.md)。
- 数据约定：每个仓库里每条已合并 PR 恰好出现一次（在某条需求的 `prs` 里，或在 `small_prs` 里）；论文栏目里每篇论文（`arxiv_id`）恰好出现一次（在某条研究需求的 `papers` 里，或在 `small_papers` 里）；`meta` 记录时间窗、统计与最近 30 次运行（`runs`）。首期数据由人工通读各仓库 2026-12-08 至 2026-12-22 的已合并 PR（OpenViking 170、MemOS 58、mem0 3、Graphiti 10、LangGraph 61）与站点已收录的 62 篇近期论文整理，之后每日增量更新。
- 需求详情页给出：用户想要什么、原来哪里不方便、这次交付了什么、边界与后续、为什么算一个需求、适合谁看，以及可逐条核对的相关 PR 时间线；论文研究需求详情页按同样结构给出研究者想要什么、现有做法哪里不够、这批论文给了什么线索、证据边界与后续，以及可点回 arXiv / 站内摘要的论文时间线。所有文案用大白话，只依据 PR 或论文信息，不编造内容；拿不准就归入已有需求、小改动或单篇小条目。
- 修改数据后运行 `npm run build`（内含 `scripts/check-requirements.mjs`，校验各仓库与论文数据自洽、PR / 论文不重不漏、页面与站内链接完整）。

## 优化点（人工维护）

`src/content/optimizations/` 存放本地合入记忆开源仓库的优化记录，由人工维护，采集流水线不会改动它。`_template.md` 是模板，不会出现在站点上。

- 新增：复制 `_template.md` 为 `<仓库>-<主题>.md`，填写 `repo`、`branches`（源码分支列表）、`pr`、`environment`、`verification` 与正文，最后把 `status` 改成 `published`。
- `status: draft` 的条目只做 schema 校验，不会生成页面。
- 优化点会自动出现在 `/optimizations` 列表、对应仓库详情页、实体页与标签页；`/optimizations` 按仓库分组并列出各仓库涉及的源码分支。
