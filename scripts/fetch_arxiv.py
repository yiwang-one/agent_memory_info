"""arXiv 关键词组合检索 + 锚点论文引用链（Semantic Scholar），双路取并集。

输出：候选论文列表（stdout JSON），字段：
  title / arxiv_id / url / date / authors / abstract
"""

import datetime as dt
import json
import sys
import time
import xml.etree.ElementTree as ET

from common import CONFIG, http_get

NS = {"atom": "http://www.w3.org/2005/Atom"}

ARXIV_API = "https://export.arxiv.org/api/query"
S2_API = "https://api.semanticscholar.org/graph/v1"


def build_query() -> str:
    cfg = CONFIG["arxiv"]
    mem = " OR ".join(f'abs:"{t}"' for t in cfg["memory_terms"])
    dom = " OR ".join(f'abs:"{t}"' for t in cfg["domain_terms"])
    cats = " OR ".join(f"cat:{c}" for c in cfg["categories"])
    return f"({cats}) AND (({mem}) AND ({dom}))"


def fetch_arxiv_search(cutoff: dt.datetime) -> list[dict]:
    cfg = CONFIG["arxiv"]
    out: list[dict] = []

    resp = http_get(ARXIV_API, params={
        "search_query": build_query(),
        "sortBy": "submittedDate",
        "sortOrder": "descending",
        "max_results": cfg["max_results"],
    })
    root = ET.fromstring(resp.text)

    for entry in root.findall("atom:entry", NS):
        url_node = entry.find("atom:id", NS)
        title = (entry.find("atom:title", NS).text or "").strip()
        url = (url_node.text or "").strip()
        arxiv_id = url.split("/abs/")[-1] if "/abs/" in url else url
        published = entry.find("atom:published", NS).text
        pub_date = dt.datetime.strptime(published[:10], "%Y-%m-%d").replace(tzinfo=dt.UTC)
        if pub_date.date() < cutoff.date():
            continue

        summary = (entry.find("atom:summary", NS).text or "").strip().replace("\n", " ")
        authors = [a.find("atom:name", NS).text for a in entry.findall("atom:author", NS)]
        out.append({
            "title": " ".join(title.split()),
            "arxiv_id": arxiv_id.split("v")[0],
            "url": f"https://arxiv.org/abs/{arxiv_id.split('v')[0]}",
            "date": pub_date.strftime("%Y-%m-%d"),
            "authors": authors[:6],
            "abstract": " ".join(summary.split())[:1200],
        })
    print(f"[arxiv] keyword search: {len(out)} within {cfg['days']}d", file=sys.stderr)
    return out


def fetch_anchor_citations(cutoff: dt.datetime) -> list[dict]:
    """锚点论文的最近引用者。关键词漏掉的靠引用链捞回。"""
    cfg = CONFIG["anchors"]
    out: list[dict] = []
    seen_ids: set[str] = set()

    for anchor in cfg.get("papers", []) or []:
        try:
            resp = http_get(
                f"{S2_API}/paper/arXiv:{anchor['arxiv']}/citations",
                params={
                    "fields": "title,externalIds,abstract,publicationDate,authors",
                    "limit": cfg.get("per_anchor", 100),
                },
                headers={"User-Agent": "agent-memory-info/0.1"},
            )
            data = resp.json()
        except Exception as e:  # 单锚点失败不影响其他锚点
            print(f"[s2] {anchor['name']}: {e}", file=sys.stderr)
            continue

        for c in data.get("data", []):
            p = c.get("citingPaper", {})
            ext = p.get("externalIds") or {}
            arxiv_id = ext.get("ArXiv")
            if not arxiv_id or arxiv_id in seen_ids:
                continue
            pub = p.get("publicationDate") or ""
            if not pub or pub < cutoff.strftime("%Y-%m-%d"):
                continue

            seen_ids.add(arxiv_id)
            out.append({
                "title": p.get("title", ""),
                "arxiv_id": arxiv_id,
                "url": f"https://arxiv.org/abs/{arxiv_id}",
                "date": pub,
                "authors": [a.get("name", "") for a in (p.get("authors") or [])][:6],
                "abstract": (p.get("abstract") or "")[:1200],
            })
        time.sleep(1.2)  # S2 无 key 限流礼貌间隔

    print(f"[s2] anchor citations: {len(out)}", file=sys.stderr)
    return out


def collect() -> list[dict]:
    now = dt.datetime.now(dt.UTC)
    cutoff = now - dt.timedelta(days=CONFIG["arxiv"]["days"])
    anchor_cutoff = now - dt.timedelta(days=CONFIG["anchors"].get("days", 30))
    candidates: dict[str, dict] = {}

    try:
        for p in fetch_arxiv_search(cutoff):
            candidates[p["arxiv_id"]] = p
    except Exception as e:
        print(f"[arxiv] search failed: {e}", file=sys.stderr)

    try:
        for p in fetch_anchor_citations(anchor_cutoff):
            candidates.setdefault(p["arxiv_id"], p)
    except Exception as e:
        print(f"[s2] citations failed: {e}", file=sys.stderr)

    print(f"[arxiv] total candidates: {len(candidates)}", file=sys.stderr)
    return list(candidates.values())


def main() -> None:
    print(json.dumps(collect(), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
