"""GitHub 白名单仓库 Releases + Commits 抓取。

输出：候选列表（stdout JSON）。
- release 条目（原逻辑）：repo / title / url / date / version / stars / lang / notes / tag
- commit 动态条目（channel=commits）：仓库默认分支近 commit_hours（默认 36h）合入的
  commit 批次，按最新 commit 的 URL 去重，走 news 通道精筛，字段：
  channel / repo / commit_count / title / url / date / source_name / summary / pre_filtered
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


def fetch_commits(full_name: str, since: dt.datetime) -> list[dict]:
    """默认分支上 since 之后合入的 commit（GitHub API 按时间过滤，最新在前）。"""
    params = {"since": since.strftime("%Y-%m-%dT%H:%M:%SZ"), "per_page": 50}
    r = http_get(f"{GH_API}/repos/{full_name}/commits", params=params, headers=gh_headers())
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

        # commit 动态条目：news 通道，按最新 commit URL 去重
        try:
            since = dt.datetime.now(dt.UTC) - dt.timedelta(hours=cfg.get("commit_hours", 36))
            commits = fetch_commits(full_name, since)
        except Exception as e:
            print(f"[gh] {full_name} commits: {e}", file=sys.stderr)
            commits = []
        if commits:
            n = len(commits)
            latest_c = commits[0]
            msgs = []
            for c in commits[:20]:
                line = (c.get("commit", {}).get("message") or "").splitlines()
                line = line[0][:80] if line else ""
                sha = (c.get("sha") or "")[:7]
                if line:
                    msgs.append(f"{sha} {line}")
            out.append({
                "channel": "commits",
                "source": "github",
                "repo": full_name,
                "commit_count": n,
                "title": f"{full_name} 合入 {n} 个 commit",
                "url": latest_c.get("html_url", "") or f"https://github.com/{full_name}",
                "date": (latest_c.get("commit", {}).get("author", {}).get("date") or "")[:10]
                or today.strftime("%Y-%m-%d"),
                "source_name": "GitHub",
                "summary": "；".join(msgs)[:900],
                "pre_filtered": True,
            })
            print(f"[gh] {full_name} commits={n}", file=sys.stderr)

    return out


def main() -> None:
    print(json.dumps(collect(), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
