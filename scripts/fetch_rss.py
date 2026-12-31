"""RSS 抓取（机器之心 / 量子位）+ Hugging Face Daily Papers API。

先做关键词粗筛（与 arXiv 同一套记忆词），通过的条目才输出给 LLM 精筛，
没通过的也输出但标记 pre_filtered=false，由 pipeline 决定直接跳过（不烧 token）。

输出：候选列表（stdout JSON），字段：
  title / url / date / source_name / summary / pre_filtered
"""

import datetime as dt
import json
import re
import sys
from email.utils import parsedate_to_datetime

import feedparser
import requests

from common import CONFIG, http_get

HF_APIS = [
    "https://huggingface.co/api/daily_papers",   # 官方源（部分企业代理不可达，失败快速跳过）
    "https://hf-mirror.com/api/daily_papers",    # 镜像兜底，同一 API 数据
]

MEMORY_TERMS = ("记忆", "跨会话", "经验回放", "持续上下文", "memory", "memories", "cross-session")
DOMAIN_TERMS = ("智能体", "大模型", "语言模型", "多轮对话", "聊天机器人", "agent", "chatbot")
# 专名本身足够通过粗筛。精筛仍要求涉及 Agent 记忆的直接证据。
MEMORY_PROJECT = re.compile(
    r"(?<![a-z0-9])(?:mem0|memgpt|hipporag|openviking|longmemeval|locomo|graphiti)(?![a-z0-9])",
    re.IGNORECASE,
)


def matches(text: str) -> bool:
    """中英混合的记忆词与领域词，或明确的记忆项目名。"""
    cfg = CONFIG["arxiv"]
    low = (text or "").lower().replace("-", " ")
    if MEMORY_PROJECT.search(low) or "MemOS" in (text or ""):
        return True
    has_mem = any(t.lower().replace("-", " ") in low for t in (*cfg["memory_terms"], *MEMORY_TERMS))
    has_dom = any(t.lower().replace("-", " ") in low for t in (*cfg["domain_terms"], *DOMAIN_TERMS))
    return has_mem and has_dom


def source_date(value: str) -> str | None:
    """解析来源给出的 ISO 或 RSS 日期。无法确认的日期不能用抓取时间代替。"""
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        date = dt.datetime.fromisoformat(value.strip())
    except ValueError:
        try:
            date = parsedate_to_datetime(value.strip())
        except (TypeError, ValueError, OverflowError):
            return None
    if date.tzinfo:
        date = date.astimezone(dt.UTC)
    return date.date().isoformat()


def fetch_feed(name: str, url: str, days: int) -> list[dict]:
    today = dt.datetime.now(dt.UTC).date()
    cutoff = (today - dt.timedelta(days=days)).isoformat()
    out: list[dict] = []
    try:
        # 用 requests 抓文本（带 certifi，避开 feedparser 底层 urllib 的 SSL 验证问题）
        resp = requests.get(url, timeout=30, headers={"User-Agent": "agent-memory-info/0.1"})
        resp.raise_for_status()
        fp = feedparser.parse(resp.text)
        if fp.bozo and not fp.entries:
            raise RuntimeError(f"feed error: {fp.bozo_exception}")
        for e in fp.entries[: CONFIG["rss"]["max_per_feed"]]:
            date = source_date(e.get("published") or e.get("created") or e.get("updated"))
            if not date or not cutoff <= date <= today.isoformat():
                continue
            summary = (getattr(e, "summary", "") or "")[:600]
            text = f"{e.get('title', '')} {summary}"
            out.append({
                "title": e.get("title", "").strip(),
                "url": e.get("link", ""),
                "date": date,
                "source_name": name,
                "summary": " ".join(summary.split()),
                "pre_filtered": matches(text),
            })
    except Exception as e:
        print(f"[rss] {name}: {e}", file=sys.stderr)
    print(f"[rss] {name}: {len(out)} items within {days}d", file=sys.stderr)
    return out


def fetch_hf_papers(days: int) -> list[dict]:
    """HF Daily Papers 是全 AI 领域精选，仍需粗筛记忆词。

    官方源不可达（如企业代理限制）时用 hf-mirror.com 镜像兜底；镜像缓存可能
    滞后数天，此时放宽时间窗（至少 10 天）补齐断档期间的论文。
    """
    out: list[dict] = []
    window = days
    used_mirror = False
    try:
        data = None
        for api in HF_APIS:
            try:
                data = http_get(api, headers={"User-Agent": "agent-memory-info"}, retries=1).json()
                used_mirror = "hf-mirror.com" in api
                break
            except Exception as e:
                print(f"[hf] {api}: {e}", file=sys.stderr)
        if data is None:
            raise RuntimeError("all HF sources unreachable")
        window = max(days, 10) if used_mirror else days
        today = dt.datetime.now(dt.UTC).date()
        cutoff = (today - dt.timedelta(days=window)).isoformat()
        for p in data:
            paper = p.get("paper") or {}
            title = paper.get("title", "")
            summary = (paper.get("summary") or "")[:600]
            published = source_date(paper.get("publishedAt") or p.get("publishedAt"))
            if not published or not cutoff <= published <= today.isoformat():
                continue
            arxiv_id = paper.get("id", "")
            if not arxiv_id:
                continue
            out.append({
                "title": title,
                "url": f"https://huggingface.co/papers/{arxiv_id}",
                "date": published,
                "source_name": "Hugging Face",
                "summary": " ".join(summary.split()),
                "pre_filtered": matches(f"{title} {summary}"),
            })
    except Exception as e:
        print(f"[hf] {e}", file=sys.stderr)
        return out
    print(f"[hf] daily papers: {len(out)} within {window}d"
          + (" (mirror)" if used_mirror else ""), file=sys.stderr)
    return out


def collect() -> list[dict]:
    cfg = CONFIG["rss"]
    out: list[dict] = []
    for feed in cfg.get("feeds", []):
        out += fetch_feed(feed["name"], feed["url"], cfg["days"])
    if cfg.get("hf_papers"):
        out += fetch_hf_papers(cfg["days"])

    # 去重（同 URL 多源）
    seen: dict[str, dict] = {}
    for item in out:
        if item["url"]:
            seen.setdefault(item["url"], item)
    return list(seen.values())


def main() -> None:
    print(json.dumps(collect(), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
