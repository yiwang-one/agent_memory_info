"""DeepSeek 摘要 / 相关性打分 / 实体标签抽取。

输入：候选条目列表（stdin JSON 或 --input 文件）
输出：评分结果列表（stdout JSON），字段：
  summary / bullets / score / tags / entities / decision(published|discarded)
"""

import json
import os
import sys

import requests

from common import CONFIG, llm_api_key

SYSTEM_PROMPT = """你是「Agent 记忆领域」研究团队的资料编辑。给你一条来自 arXiv / GitHub / RSS 的原始内容，
请完成三件事：

1. 用中文写一段摘要（80~140 字），提炼它对 Agent 记忆研究的价值，直接说结论。
2. 提取 2~4 条要点（bullets），每条一句完整的话，写具体机制/数字/结论，不要空话。
3. 给出与「Agent 记忆（LLM/Agent 的长期记忆、记忆管理、记忆架构、记忆检索）」的相关性打分：
   9-10 = 核心主题就是 Agent 记忆
   8   = Agent 记忆是主要议题之一
   6-7 = 有记忆相关内容但以其他主题为主（如纯 RAG、纯硬件）
   <6  = 仅顺带提及或无关（如 GPU memory、memory allocation、操作系统内存）

另外抽取：
- tags：2~4 个英文小写标签（连字符分隔，如 long-term-memory、memory-os、retrieval）
- entities：出现的重要产品/框架/研究名，0~4 个（如 Mem0、Letta、HippoRAG）

严格按以下 JSON 输出，不要任何其他文字：
{"summary": "...", "bullets": ["...", "..."], "score": 8, "tags": ["..."], "entities": ["..."]}"""


def build_user_prompt(item: dict) -> str:
    parts = [f"标题：{item['title']}"]
    if item.get("type") == "repo":
        parts.append(f"类型：GitHub 仓库发布（{item.get('version', '')}）")
        if item.get("notes"):
            parts.append(f"Release Notes：{item['notes'][:1200]}")
    elif item.get("channel") == "commits":
        parts.append(
            f"类型：GitHub 仓库 {item.get('repo', '')} 近期合入的 {item.get('commit_count', 0)} 条 commit"
            "（首行消息见简介，评价这批改动对 Agent 记忆开发者的价值）"
        )
    elif item.get("authors"):
        parts.append(f"作者：{'、'.join(item['authors'][:6])}")
    if item.get("abstract"):
        parts.append(f"摘要：{item['abstract'][:1200]}")
    if item.get("summary"):
        parts.append(f"简介：{item['summary'][:600]}")
    if item.get("url"):
        parts.append(f"链接：{item['url']}")
    return "\n".join(parts)


def summarize_one(item: dict) -> dict:
    key = llm_api_key()
    if not key:
        raise RuntimeError("LLM_API_KEY 未设置（.env 或环境变量）")

    cfg = CONFIG["llm"]
    resp = requests.post(
        f"{cfg['base_url'].rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {key}"},
        json={
            "model": cfg["model"],
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": build_user_prompt(item)},
            ],
            "temperature": 0.2,
            "response_format": {"type": "json_object"},
        },
        timeout=90,
    )
    resp.raise_for_status()
    content = resp.json()["choices"][0]["message"]["content"]
    parsed = json.loads(content)

    score = int(parsed.get("score", 0))
    threshold = int(cfg["score_threshold"])
    return {
        "summary": (parsed.get("summary") or "").strip(),
        "bullets": [str(b).strip() for b in (parsed.get("bullets") or [])[: cfg["max_bullets"]] if str(b).strip()],
        "score": score,
        "tags": [str(t).strip().lower().replace(" ", "-") for t in (parsed.get("tags") or [])[: cfg["max_tags"]]],
        "entities": [str(e).strip() for e in (parsed.get("entities") or [])[:4]],
        "decision": "published" if score >= threshold else "discarded",
    }


def main() -> None:
    if len(sys.argv) > 2 and sys.argv[1] == "--input":
        with open(sys.argv[2], encoding="utf-8") as f:
            items = json.load(f)
    else:
        items = json.load(sys.stdin)

    out: list[dict] = []
    for i, item in enumerate(items):
        if not item.get("pre_filtered", True):
            print(f"[llm] skip (pre-filtered out): {item['title'][:50]}", file=sys.stderr)
            continue
        try:
            result = summarize_one(item)
            out.append({**item, **result})
            print(f"[llm] {result['score']}分 {item['title'][:60]}", file=sys.stderr)
        except Exception as e:
            print(f"[llm] failed: {item['title'][:50]} — {e}", file=sys.stderr)

    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
