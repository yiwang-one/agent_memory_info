"""GitHub 白名单仓库 Releases 抓取。

输出：候选发布列表（stdout JSON），字段：
  repo / title / url / date / version / stars / lang / notes / tag
"""

import datetime as dt
import json
import sys

from common import CONFIG, http_get

GH_API = "https://api.github.com"


def gh_headers() -> dict:
    from common import github_token
    h = {"Accept": "application/vnd.github+json", "User-Agent": "agent-memory-info"}
    token = github_token()
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def fetch_repo_meta(full_name: str) -> dict:
    r = http_get(f"{GH_API}/repos/{full_name}", headers=gh_headers()).json()
    return {
        "stars": r.get("stargazers_count", 0),
        "lang": r.get("language") or "",
        "description": r.get("description") or "",
    }


def fetch_releases(full_name: str) -> list[dict]:
    r = http_get(f"{GH_API}/repos/{full_name}/releases?per_page=10", headers=gh_headers())
    return r.json()


def collect() -> list[dict]:
    cfg = CONFIG["github"]
    today = dt.datetime.now(dt.UTC).date()
    out: list[dict] = []

    for full_name in cfg["repos"]:
        try:
            meta = fetch_repo_meta(full_name)
            releases = fetch_releases(full_name)
        except Exception as e:
            print(f"[gh] {full_name}: {e}", file=sys.stderr)
            continue

        published = [r for r in releases if not r.get("draft")]
        latest = published[0] if published else None
        if not latest:
            print(f"[gh] {full_name}: no releases", file=sys.stderr)
            continue

        published_at = (latest.get("published_at") or latest.get("created_at") or "")[:10]
        out.append({
            "repo": full_name,
            "title": f"{full_name} — {meta['description'][:60] if meta['description'] else full_name}",
            "url": latest.get("html_url") or f"https://github.com/{full_name}",
            "release_url": latest.get("html_url"),
            "date": published_at or today.strftime("%Y-%m-%d"),
            "version": latest.get("tag_name", ""),
            "tag": latest.get("tag_name", ""),
            "stars": meta["stars"],
            "lang": meta["lang"],
            "notes": (latest.get("body") or "")[:1500],
        })
        print(f"[gh] {full_name} latest={latest.get('tag_name')} @ {published_at}", file=sys.stderr)

    return out


def main() -> None:
    print(json.dumps(collect(), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
