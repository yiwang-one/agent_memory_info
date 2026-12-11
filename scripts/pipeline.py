"""全流程串联：三路抓取 → LLM 精筛 → 写条目 → 生成 digest → git push。

用法：
  python3 pipeline.py            # 完整流程
  python3 pipeline.py --no-push  # 只跑采集不推送（调试）
  python3 pipeline.py --no-llm   # 只抓取不调 LLM（验证源可达）
"""

import datetime as dt
import json
import subprocess
import sys
from pathlib import Path

from common import CONFIG, ROOT, is_seen, mark_seen, normalize_entities, slugify

CONTENT = ROOT / "src" / "content"
DIGEST_FILE = ROOT / "data" / "digest.json"
DIGESTS_FILE = ROOT / "data" / "digests.json"   # 历期速览（新的在前）
DIGEST_HISTORY = 30                              # 最多保留期数


def run_fetch(module_name: str) -> list[dict]:
    """进程内调用抓取模块的 collect()，避免子进程输出解析。"""
    try:
        import importlib
        mod = importlib.import_module(module_name)
        return mod.collect()
    except Exception as e:
        print(f"[pipeline] {module_name} failed: {e}", file=sys.stderr)
        return []


def frontmatter(data: dict) -> str:
    """dict → YAML frontmatter（手工生成保证键序与可读性）。"""
    lines = ["---"]
    for key, value in data.items():
        if value is None or value == "" or value == []:
            continue
        if isinstance(value, str):
            if any(c in value for c in ":\"'{}[]#\n") or value.startswith(("\"", "'")):
                escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")
                lines.append(f'{key}: "{escaped}"')
            else:
                lines.append(f"{key}: {value}")
        elif isinstance(value, (int, float)):
            lines.append(f"{key}: {value}")
        elif isinstance(value, list):
            # 列表项一律输出带引号的字符串，避免纯数字被 YAML 解析成 number
            items = []
            for v in value:
                s = str(v).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")
                items.append(f'"{s}"')
            lines.append(f"{key}: [{', '.join(items)}]")
    lines.append("---")
    lines.append("")
    return "\n".join(lines)


def write_paper(item: dict) -> Path:
    arxiv_id = item.get("arxiv_id") or slugify(item["url"])
    slug = arxiv_id.replace(".", "-")
    date = item["date"]
    path = CONTENT / "papers" / f"{date[:4]}/{date[5:7]}/{slug}.md"
    data = {
        "title": item["title"],
        "type": "paper",
        "source": "arxiv",
        "url": item["url"],
        "date": date,
        "tags": item.get("tags", []),
        "entities": normalize_entities(item.get("entities", [])),
        "summary": item["summary"],
        "bullets": item.get("bullets", []),
        "authors": item.get("authors", []),
        "status": "published",
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(frontmatter(data), encoding="utf-8")
    return path


def write_news(item: dict) -> Path:
    slug = slugify(item["url"])
    date = item["date"]
    path = CONTENT / "news" / f"{date[:4]}/{date[5:7]}/{slug}.md"
    data = {
        "title": item["title"],
        "type": "news",
        "source": "rss",
        "url": item["url"],
        "date": date,
        "source_name": item.get("source_name", ""),
        "tags": item.get("tags", []),
        "entities": normalize_entities(item.get("entities", [])),
        "summary": item["summary"],
        "bullets": item.get("bullets", []),
        "status": "published",
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(frontmatter(data), encoding="utf-8")
    return path


def write_repo(item: dict) -> Path:
    """一个仓库一个条目文件：新 release 时覆盖更新。"""
    repo = item["repo"].replace("/", "-").lower()
    path = CONTENT / "repos" / f"{repo}.md"
    data = {
        "title": item["title"],
        "type": "repo",
        "source": "github",
        "url": f"https://github.com/{item['repo']}",
        "date": item["date"],
        "tags": item.get("tags", []),
        "entities": normalize_entities(item.get("entities", [])),
        "summary": item["summary"],
        "bullets": item.get("bullets", []),
        "stars": item.get("stars"),
        "lang": item.get("lang", ""),
        "version": item.get("version", ""),
        "status": "published",
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(frontmatter(data), encoding="utf-8")
    return path


def load_digest_history() -> list[dict]:
    """读取历期速览；首次迁移旧的单期 digest.json。"""
    if DIGESTS_FILE.exists():
        try:
            return json.loads(DIGESTS_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
    if DIGEST_FILE.exists():
        try:
            old = json.loads(DIGEST_FILE.read_text(encoding="utf-8"))
            old.setdefault("issue", 1)
            return [old]
        except Exception:
            return []
    return []


def gen_digest(published: list[dict]) -> None:
    """本期速览：LLM 输出导语+要点，存入历期列表（新的在前）。"""
    if not published:
        print("[pipeline] no new items, digest unchanged", file=sys.stderr)
        return

    counts = {"total": len(published), "papers": 0, "repos": 0, "news": 0}
    lines = []
    for it in published:
        kind = it.get("kind", "news")
        counts[kind + "s"] = counts.get(kind + "s", 0) + 1
        lines.append(f"- [{it['title']}] {it['summary'][:120]}")

    prompt = (
        "以下是本周期新收录的 Agent 记忆领域条目（标题+摘要），请输出本周期领域速览：\n"
        "1. lead：一句话导语，点出本周期最重要的事，关键项目名用 **加粗**（不超过 60 字）\n"
        '2. points：3~4 条要点，每条一句话说具体工作/机制/趋势，关键项目名用 **加粗**\n\n'
        "严格按 JSON 输出：{\"lead\": \"...\", \"points\": [\"...\", \"...\"]}\n\n"
        + "\n".join(lines[:15])
    )

    import requests
    from common import llm_api_key

    cfg = CONFIG["llm"]
    key = llm_api_key()
    lead = f"本期新增 {len(published)} 条条目。"
    points: list[str] = []
    if key:
        try:
            resp = requests.post(
                f"{cfg['base_url'].rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "model": cfg["model"],
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.3,
                    "response_format": {"type": "json_object"},
                },
                timeout=60,
            )
            resp.raise_for_status()
            parsed = json.loads(resp.json()["choices"][0]["message"]["content"])
            lead = (parsed.get("lead") or lead).strip()
            points = [str(p).strip() for p in (parsed.get("points") or []) if str(p).strip()][:5]
        except Exception as e:
            print(f"[digest] llm failed: {e}", file=sys.stderr)

    history = load_digest_history()
    entry = {
        "issue": len(history) + 1,
        "date": dt.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "lead": lead,
        "points": points,
        "counts": counts,
    }
    history.insert(0, entry)
    history = history[:DIGEST_HISTORY]

    DIGESTS_FILE.parent.mkdir(exist_ok=True)
    DIGESTS_FILE.write_text(json.dumps(history, ensure_ascii=False, indent=2), encoding="utf-8")
    DIGEST_FILE.unlink(missing_ok=True)  # 旧单期文件退役
    print(f"[digest] issue #{entry['issue']} updated: {entry['date']}", file=sys.stderr)


def git_push(message: str) -> None:
    def git(*args: str) -> None:
        subprocess.run(["git", "-C", str(ROOT), *args], check=True)
    git("add", "-A")
    result = subprocess.run(
        ["git", "-C", str(ROOT), "status", "--porcelain"],
        capture_output=True, text=True,
    )
    if not result.stdout.strip():
        print("[pipeline] nothing to commit", file=sys.stderr)
        return
    git("-c", "commit.gpgsign=false", "commit", "-m", message)
    git("push")
    print("[pipeline] pushed", file=sys.stderr)


def main() -> None:
    no_push = "--no-push" in sys.argv
    no_llm = "--no-llm" in sys.argv

    # 1) 三路抓取
    papers = run_fetch("fetch_arxiv")
    repos = run_fetch("fetch_github")
    news = run_fetch("fetch_rss")
    print(f"[pipeline] fetched: {len(papers)} papers, {len(repos)} repos, {len(news)} news", file=sys.stderr)

    # 2) 去重：已在 seen.json 的直接跳过
    def fresh(items: list[dict], key_url: str = "url") -> list[dict]:
        out = []
        for it in items:
            u = it.get(key_url, "")
            if u and is_seen(u):
                continue
            it["_seen_key"] = u
            out.append(it)
        return out

    papers = fresh(papers)
    repos = fresh(repos)
    # 仓库：seen 记 release_url（新版本才算新），但文件按 repo 覆盖
    for r in repos:
        r["_seen_key"] = r.get("release_url") or r.get("url")
    repos = [r for r in repos if r["_seen_key"] and not is_seen(r["_seen_key"])]
    news = fresh(news)
    print(f"[pipeline] fresh: {len(papers)} papers, {len(repos)} repos, {len(news)} news", file=sys.stderr)

    # 3) LLM 精筛
    published: list[dict] = []
    if no_llm:
        print("[pipeline] --no-llm, skipping summarize", file=sys.stderr)
    else:
        for kind, items in (("paper", papers), ("repo", repos), ("news", news)):
            from summarize import summarize_one

            for it in items:
                if not it.get("pre_filtered", True) and kind == "news":
                    mark_seen([it["_seen_key"]], "pre-filtered")
                    continue
                try:
                    result = summarize_one(it)
                except Exception as e:
                    print(f"[sum] failed {it['title'][:40]}: {e}", file=sys.stderr)
                    continue
                if result["decision"] == "published":
                    it.update(result)
                    it["kind"] = kind
                    published.append(it)
                    print(f"[sum] ✓ {result['score']}分 {it['title'][:60]}", file=sys.stderr)
                else:
                    print(f"[sum] ✗ {result['score']}分 丢弃 {it['title'][:60]}", file=sys.stderr)
                mark_seen([it["_seen_key"]], result["decision"])

    # 4) 写条目
    for it in published:
        kind = it["kind"]
        path = write_paper(it) if kind == "paper" else write_repo(it) if kind == "repo" else write_news(it)
        print(f"[write] {path.relative_to(ROOT)}", file=sys.stderr)

    # 5) digest + push
    gen_digest(published)
    if no_push:
        print("[pipeline] --no-push, done", file=sys.stderr)
    else:
        git_push(CONFIG["pipeline"]["commit_message"])


if __name__ == "__main__":
    main()
