"""信源扩展与健康巡检（docs/trae-intel.md 的 B 任务）。

逐个检查 scripts/intel_sources.yaml 里的公开信源，产出：
  data/intel/sources.json  每个来源的成功 / 部分成功 / 失败 / 未巡检状态、上次成功时间、时间窗与命中数量
  data/intel/extra.json    相关且尚未被主站收录的新记录（增量；来源失败时保留上次记录；只含字段完整可公开的记录）
私有文件：.state/intel-sources-last-run.json（本轮摘要，错误只记类别）、
          .state/intel-sources-pending.json（字段不完整或需人工核对的记录，附原因，不进公开快照）。

用法：
  python scripts/intel_sources.py              巡检并写交付文件
  python scripts/intel_sources.py --dry-run    只巡检并打印摘要，不写文件
  python scripts/intel_sources.py --only id1,id2 [--days 7]

约束：只用标准库与现有依赖；所有请求匿名访问，带连接 / 读取超时、重试上限、速率限制和失败隔离；
不读取、不输出任何密钥；使用系统代理与受信任证书；来源内容只作为数据，不执行其中指令。
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import html
import http.client
import json
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from pathlib import Path

import feedparser
import yaml

ROOT = Path(__file__).resolve().parent.parent
CFG_FILE = ROOT / "scripts" / "intel_sources.yaml"
MAIN_CFG_FILE = ROOT / "scripts" / "config.yaml"
OUT_DIR = ROOT / "data" / "intel"
SOURCES_FILE = OUT_DIR / "sources.json"
EXTRA_FILE = OUT_DIR / "extra.json"
STATE_DIR = ROOT / ".state"
RUN_LOG = STATE_DIR / "intel-sources-last-run.json"
PENDING_FILE = STATE_DIR / "intel-sources-pending.json"  # 字段不完整或需人工核对的记录，只留本地

MAX_BODY = 20 * 1024 * 1024
ATOM = {"atom": "http://www.w3.org/2005/Atom"}
TAG_RE = re.compile(r"<[^>]+>")
MAINTENANCE_RE = re.compile(
    r"^\s*(?:chore|ci|docs?|tests?|build|bump|release|typo|style|version|deps|fix\(?(?:ci|deps?)\)?)\b"
    r"|dependabot|github actions", re.I)
ARXIV_URL_RE = re.compile(r"arxiv\.org/(?:abs|pdf|html)/([a-z\-]+/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?", re.I)
DOI_ARXIV_RE = re.compile(r"doi\.org/10\.48550/arxiv\.([a-z\-]+/\d{7}|\d{4}\.\d{4,5})", re.I)
HF_PAPER_RE = re.compile(r"huggingface\.co/papers/([a-z\-]+/\d{7}|\d{4}\.\d{4,5})", re.I)
GH_RELEASE_RE = re.compile(r"github\.com/([^/]+)/([^/]+)/releases/tag/([^/?#]+)", re.I)
GH_ISSUE_RE = re.compile(r"github\.com/([^/]+)/([^/]+)/issues/(\d+)(?:[/?#]|$)", re.I)
GH_PR_RE = re.compile(r"github\.com/([^/]+)/([^/]+)/pull/(\d+)(?:[/?#]|$)", re.I)


def log(msg: str) -> None:
    line = f"[intel-sources] {msg}"
    try:
        print(line, file=sys.stderr)
    except UnicodeEncodeError:
        print(line.encode("ascii", "replace").decode("ascii"), file=sys.stderr)


class FetchError(Exception):
    """请求失败，消息已脱敏，只含错误类别。"""


def http_reason(code: int) -> str:
    known = {
        401: "需要认证（HTTP 401），本脚本不使用凭据",
        403: "拒绝匿名访问（HTTP 403，可能为匿名配额用尽）",
        404: "地址不存在（HTTP 404）",
        406: "不接受匿名请求（HTTP 406）",
        429: "被限流（HTTP 429）",
    }
    if code in known:
        return known[code]
    if code == 202:
        return "服务端排队，未返回结果（HTTP 202）"
    if code >= 500:
        return f"服务端错误（HTTP {code}）"
    return f"请求被拒绝（HTTP {code}）"


def describe_error(exc: BaseException) -> str:
    """把异常归成简短中文类别，不暴露原始异常文本。"""
    if isinstance(exc, FetchError):
        return str(exc)
    if isinstance(exc, urllib.error.HTTPError):
        return http_reason(exc.code)
    if isinstance(exc, (TimeoutError,)):
        return "连接或读取超时"
    if isinstance(exc, urllib.error.URLError):
        reason = exc.reason
        if isinstance(reason, (TimeoutError,)):
            return "连接或读取超时"
        if isinstance(reason, ssl.SSLError):
            return "证书校验失败"
        if isinstance(reason, ConnectionRefusedError):
            return "代理或目标拒绝连接"
        text = str(reason)
        if "Tunnel connection failed" in text:
            m = re.search(r"\b(\d{3})\b", text)
            return f"代理拒绝建立隧道（HTTP {m.group(1)}）" if m else "代理拒绝建立隧道"
        return f"网络不可达（{type(reason).__name__}）"
    if isinstance(exc, (http.client.IncompleteRead, ConnectionResetError)):
        return "连接中断"
    if isinstance(exc, json.JSONDecodeError):
        return "响应不是有效 JSON"
    if isinstance(exc, ET.ParseError):
        return "响应不是有效 XML"
    return f"未知错误（{type(exc).__name__}）"


# ---------------------------------------------------------------- HTTP

def _certifi_path() -> str:
    try:
        import certifi
        return certifi.where()
    except Exception:
        return ""


def default_ca_bundle(defaults: dict) -> str:
    """配置里指定的受信 CA 包（项目现有 cert-bundle.pem）；没有配置时退回 certifi。"""
    return str(defaults.get("ca_bundle") or "")


class Http:
    """匿名 GET：超时、重试上限、同主机限速、失败主机记忆、GitHub 匿名配额跟踪。"""

    def __init__(self, defaults: dict, deadline: float) -> None:
        self.timeout = int(defaults.get("timeout", 30))
        self.retries = max(1, int(defaults.get("retries", 2)))
        self.retry_after_max = int(defaults.get("retry_after_max", 10))
        self.min_interval = float(defaults.get("min_interval", 1.0))
        self.ua = str(defaults.get("user_agent", "agent-memory-info"))
        self.deadline = deadline
        self._last: dict[str, float] = {}
        self.broken: dict[str, str] = {}
        self.github_remaining: int | None = None
        ctx = ssl.create_default_context()
        for bundle in (default_ca_bundle(defaults), _certifi_path()):
            if bundle and Path(bundle).exists():
                try:
                    ctx.load_verify_locations(bundle)
                    break
                except (OSError, ssl.SSLError):
                    continue
        # build_opener 默认带 ProxyHandler（读取环境变量与系统代理）和重定向处理
        self.opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))

    def _throttle(self, host: str) -> None:
        wait = self._last.get(host, 0.0) + self.min_interval - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last[host] = time.monotonic()

    def _backoff(self, retry_after: str | None, attempt: int) -> float:
        wait = 2 ** attempt
        if retry_after:
            try:
                wait = min(int(float(retry_after)), self.retry_after_max)
            except ValueError:
                wait = min(wait, self.retry_after_max)
        return max(1, min(wait, self.retry_after_max))

    def track_github(self, headers: dict) -> None:
        raw = headers.get("X-RateLimit-Remaining") or headers.get("x-ratelimit-remaining")
        if raw is not None:
            try:
                self.github_remaining = int(raw)
            except ValueError:
                pass

    def github_allowed(self, reserve: int) -> tuple[bool, str]:
        if self.github_remaining is None or self.github_remaining > reserve:
            return True, ""
        return False, f"GitHub 匿名配额剩余 {self.github_remaining}，低于保留值 {reserve}"

    def get(self, url: str, params: dict | None = None, accept: str = "*/*",
            timeout: int | None = None) -> tuple[int, bytes, dict]:
        if params:
            url = f"{url}?{urllib.parse.urlencode(params)}"
        host = urllib.parse.urlsplit(url).netloc
        if host in self.broken:
            raise FetchError(f"该主机本轮已不可达（{self.broken[host]}）")
        headers = {"User-Agent": self.ua, "Accept": accept, "Accept-Encoding": "identity"}
        attempts = self.retries
        for attempt in range(attempts):
            if time.monotonic() > self.deadline:
                raise FetchError("超出本轮运行时长预算")
            self._throttle(host)
            try:
                req = urllib.request.Request(url, headers=headers)
                with self.opener.open(req, timeout=timeout or self.timeout) as resp:
                    body = resp.read(MAX_BODY + 1)
                    if len(body) > MAX_BODY:
                        body = body[:MAX_BODY]
                    if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
                        body = gzip.decompress(body)
                    if host == "api.github.com":
                        self.track_github(resp.headers)
                    return resp.status, body, dict(resp.headers)
            except urllib.error.HTTPError as exc:
                if host == "api.github.com":
                    self.track_github(exc.headers or {})
                if exc.code in (429, 500, 502, 503, 504) and attempt < attempts - 1:
                    time.sleep(self._backoff(exc.headers.get("Retry-After") if exc.headers else None, attempt))
                    continue
                raise
            except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException, OSError) as exc:
                reason = describe_error(exc)
                if attempt < attempts - 1:
                    time.sleep(self._backoff(None, attempt))
                    continue
                # 连接层失败（超时、代理拒绝）本轮对该主机不再重试；HTTP 4xx 不走这里
                self.broken[host] = reason
                raise FetchError(reason) from None
        raise FetchError("请求失败")


# ---------------------------------------------------------------- 文本、日期、键

def plain(text: str, limit: int = 400) -> str:
    """去 HTML / 轻量 Markdown，折叠空白，截断。"""
    if not text:
        return ""
    text = html.unescape(str(text))
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = TAG_RE.sub(" ", text)
    text = re.sub(r"^\s*-\s*\[[ xX]\]\s*", "", text, flags=re.M)  # 去掉 issue 模板里的勾选项
    text = re.sub(r"^#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"[`*_>]+", " ", text)
    return " ".join(text.split())[:limit]


# 摘要清理：不保留 Issue 原始配置、日志、令牌、邮箱或联系方式
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
URL_CRED_RE = re.compile(r"https?://[^/\s:@]+:[^/\s@]+@")
TOKEN_RE = re.compile(r"\b(?:ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|hf_|xox[baprs]-|sk-|AKIA|AIza)"
                      r"[A-Za-z0-9_\-]{8,}|\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+")
BEARER_RE = re.compile(r"\bBearer\s+[A-Za-z0-9._\-]+", re.I)
SECRET_KV_RE = re.compile(r"\b(?:api[ _\-]?key|access[ _\-]?key|secret[ _\-]?key|private[ _\-]?key|token|secret"
                          r"|password|passwd|pwd|authorization|credentials?)\s*[=:]\s*[\"']?[^\s\"',;]{4,}", re.I)
CONTACT_RE = re.compile(r"\b(?:telegram|discord|wechat|weixin|whatsapp|skype|slack|phone|tel|mobile|email|e-mail"
                        r"|contact|微信|电报|手机|电话|邮箱|联系)\s*[:：#]\s*[^\s,;，；]+", re.I)
HANDLE_RE = re.compile(r"\B@[A-Za-z0-9_\-]{2,}")
CN_MOBILE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
ENV_LINE_RE = re.compile(r"^\s*[A-Z][A-Z0-9_]{2,}=\S+\s*$", re.M)
LOG_LINE_RE = re.compile(r"^\s*(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?.*"
                         r"|\[(?:INFO|WARN(?:ING)?|ERROR|DEBUG|TRACE|FATAL)\].*|Traceback \(most recent call last\).*"
                         r"|File \"[^\"]+\", line \d+.*|\s*at [A-Za-z_][\w.<>]*\(.*:\d+\)\s*)$", re.M)
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2}))?$")


def sanitize_text(text: str) -> str:
    if not text:
        return ""
    text = URL_CRED_RE.sub("https://", str(text))
    for rx in (EMAIL_RE, TOKEN_RE, BEARER_RE, SECRET_KV_RE, CONTACT_RE, HANDLE_RE, CN_MOBILE_RE, ENV_LINE_RE, LOG_LINE_RE):
        text = rx.sub(" ", text)
    return " ".join(text.split())


def record_issues(rec: dict, today: dt.date) -> list[str]:
    """公开快照只收完整可验证的记录；返回不完整项的中文原因，空列表表示可公开。"""
    issues = []
    date = str(rec.get("date") or "")
    if not ISO_DATE_RE.match(date) or date[:10] > (today + dt.timedelta(days=1)).isoformat():
        issues.append("日期无效")
    if not str(rec.get("title") or "").strip():
        issues.append("标题缺失")
    if not str(rec.get("url") or "").startswith("https://"):
        issues.append("链接非 HTTPS")
    if not str(rec.get("summary") or "").strip():
        issues.append("摘要缺失")
    if not str(rec.get("project") or "").strip():
        issues.append("缺项目名")
    return issues


def parse_date(value) -> str:
    """原始时间 → 带时区 ISO 8601；日粒度保留 YYYY-MM-DD；无法解析返回空串，不用今天顶替。"""
    if value in (None, ""):
        return ""
    s = str(value).strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return s
    d: dt.datetime | None = None
    try:
        d = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        try:
            d = parsedate_to_datetime(s)
        except (TypeError, ValueError, OverflowError):
            d = None
    if d is None:
        m = re.match(r"^(\d{4}-\d{2}-\d{2})", s)
        return m.group(1) if m else ""
    if d.tzinfo is None:
        return d.date().isoformat()
    return d.astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def arxiv_id_of(url: str) -> str:
    for rx in (ARXIV_URL_RE, DOI_ARXIV_RE, HF_PAPER_RE):
        m = rx.search(url or "")
        if m:
            return m.group(1).lower()
    return ""


def url_key(url: str) -> str:
    """去重键：论文按 arXiv 编号（忽略版本），GitHub 按仓库 + 版本 / 编号，其余按规范 URL。"""
    u = (url or "").strip()
    if not u:
        return ""
    aid = arxiv_id_of(u)
    if aid:
        return f"arxiv:{aid}"
    m = GH_RELEASE_RE.search(u)
    if m:
        tag = urllib.parse.unquote(m.group(3)).lower()
        return f"gh-release:{m.group(1).lower()}/{m.group(2).lower()}#{tag}"
    m = GH_ISSUE_RE.search(u)
    if m:
        return f"gh-issue:{m.group(1).lower()}/{m.group(2).lower()}#{m.group(3)}"
    m = GH_PR_RE.search(u)
    if m:
        return f"gh-pr:{m.group(1).lower()}/{m.group(2).lower()}#{m.group(3)}"
    parts = urllib.parse.urlsplit(u)
    query = [(k, v) for k, v in urllib.parse.parse_qsl(parts.query)
             if not k.lower().startswith("utm_") and k.lower() not in ("ref", "source", "si")]
    return "url:" + urllib.parse.urlunsplit(
        (parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), urllib.parse.urlencode(query), ""))


def is_maintenance(title: str) -> bool:
    return bool(MAINTENANCE_RE.search(title or ""))


PR_TEMPLATE_RE = re.compile(r"Acceptance Criteria|Pre-submission Checklist", re.I)


def release_summary(body) -> str:
    """发布说明正文；子包自动发布的 PR 模板正文只留一句说明，避免模板噪音。"""
    text = plain(body, 400)
    if PR_TEMPLATE_RE.search(text):
        return "发布说明为合并 PR 的模板正文（子包自动发布），无额外说明。"
    return text


# ---------------------------------------------------------------- 相关性、项目、主题

class Matcher:
    def __init__(self, cfg: dict) -> None:
        kw = cfg.get("keywords", {})
        self.mem = [t.lower() for t in kw.get("memory_terms", [])]
        self.dom = [t.lower() for t in kw.get("domain_terms", [])]
        self.strong = [t.lower() for t in kw.get("strong_terms", [])]
        self.excl = [t.lower() for t in kw.get("exclude_terms", [])]
        self.projects: list[tuple[str, re.Pattern]] = []
        for p in cfg.get("projects", []):
            for alias in p.get("aliases", []):
                flags = 0 if p.get("case_sensitive") else re.IGNORECASE
                rx = re.compile(r"(?<![A-Za-z0-9])" + re.escape(alias) + r"(?![A-Za-z0-9])", flags)
                self.projects.append((p["name"], rx))
        self.topics = [(t["label"], [x.lower() for x in t.get("patterns", [])]) for t in cfg.get("topics", [])]

    @staticmethod
    def norm(text: str) -> str:
        return re.sub(r"[-_]", " ", (text or "").lower())

    def relevant(self, text: str) -> bool:
        low = self.norm(text)
        if not low.strip():
            return False
        if any(t in low for t in self.strong):
            return True
        if any(t in low for t in self.excl):
            return False
        if self.project_of(text):
            return True
        return any(t in low for t in self.mem) and any(t in low for t in self.dom)

    def project_of(self, text: str) -> str:
        for name, rx in self.projects:
            if rx.search(text or ""):
                return name
        return ""

    def topics_of(self, text: str, limit: int = 4) -> list[str]:
        low = self.norm(text)
        out = []
        for label, pats in self.topics:
            if any(p in low for p in pats):
                out.append(label)
            if len(out) >= limit:
                break
        return out


GH_REPO_URL_RE = re.compile(r"github\.com/([^/]+)/([^/]+?)(?:\.git)?(?:/|$)", re.I)
HF_DS_URL_RE = re.compile(r"huggingface\.co/datasets/([^/]+)/([^/?#]+)", re.I)


def complete_from_url(rec: dict) -> dict:
    """只按链接补齐可核实的字段：GitHub 仓库名 / HF 数据集名作为项目名；没有发布说明的版本如实写明。"""
    if not rec.get("project"):
        m = HF_DS_URL_RE.search(rec["url"]) if rec.get("type") == "benchmark" else None
        if m:
            rec["project"] = m.group(2)
        elif rec.get("type") == "product":
            m = GH_REPO_URL_RE.search(rec["url"])
            if m:
                rec["project"] = m.group(2)
    if rec.get("type") == "release" and not rec.get("summary"):
        m = GH_RELEASE_RE.search(rec["url"])
        tag = urllib.parse.unquote(m.group(3)) if m else ""
        rec["summary"] = f"官方未提供发布说明（版本 {tag}）。" if tag else "官方未提供发布说明。"
    return rec


def make_record(title, url, date, rtype: str, project: str, summary: str, topics: list[str]) -> dict | None:
    url = str(url or "").strip()
    if url.startswith("http://"):
        url = "https://" + url[len("http://"):]
    if not url.startswith("https://"):
        return None
    return complete_from_url({
        "title": sanitize_text(plain(title, 300)) or url,
        "url": url,
        "date": parse_date(date),
        "type": rtype,
        "project": (project or "").strip(),
        "summary": sanitize_text(plain(summary, 400)),
        "topics": [t for t in topics if t][:4],
    })


# ---------------------------------------------------------------- 运行时

class Runtime:
    def __init__(self, cfg: dict, days_override: int | None) -> None:
        self.cfg = cfg
        self.defaults = cfg.get("defaults", {})
        self.now = dt.datetime.now().astimezone()
        self.deadline = time.monotonic() + int(self.defaults.get("time_budget", 900))
        self.http = Http(self.defaults, self.deadline)
        self.matcher = Matcher(cfg)
        self.days_override = days_override
        self.now_iso = self.now.isoformat(timespec="seconds")
        self.reserve = int(self.defaults.get("github_reserve", 6))
        self.max_items = int(self.defaults.get("max_items", 40))

    def days_of(self, src: dict) -> int:
        return int(self.days_override or src.get("days") or self.defaults.get("days", 14))

    def window_start(self, src: dict) -> dt.date:
        return (self.now - dt.timedelta(days=self.days_of(src))).date()

    def window_text(self, src: dict) -> str:
        start = self.window_start(src)
        return f"近 {self.days_of(src)} 天（{start.isoformat()} 至 {self.now.date().isoformat()}）"


# ---------------------------------------------------------------- 抓取器：返回 (记录列表, 信息)

def _cap(recs: list[dict], src: dict, rt: Runtime) -> list[dict]:
    return recs[: int(src.get("max_items") or rt.max_items)]


def fetch_arxiv(src: dict, rt: Runtime):
    main = rt.cfg.get("_main") or {}
    cats = (main.get("arxiv") or {}).get("categories") or ["cs.AI", "cs.CL", "cs.LG"]
    mem_terms = [t for t in rt.matcher.mem if t.isascii()]
    dom_terms = [t for t in rt.matcher.dom if t.isascii()]
    query = (f"({' OR '.join(f'cat:{c}' for c in cats)}) AND ("
             f"({' OR '.join(f'abs:\"{t}\"' for t in mem_terms)}) AND "
             f"({' OR '.join(f'abs:\"{t}\"' for t in dom_terms)}))")
    _, body, _ = rt.http.get("https://export.arxiv.org/api/query", {
        "search_query": query, "sortBy": "submittedDate", "sortOrder": "descending",
        "max_results": int(src.get("max_items") or 60)})
    root = ET.fromstring(body)
    start = rt.window_start(src).isoformat()
    recs, in_window = [], 0
    for e in root.findall("atom:entry", ATOM):
        published = (e.findtext("atom:published", "", ATOM) or "")[:10]
        if not published or published < start:
            continue
        in_window += 1
        title = " ".join((e.findtext("atom:title", "", ATOM) or "").split())
        summary = " ".join((e.findtext("atom:summary", "", ATOM) or "").split())
        text = f"{title} {summary}"
        if not rt.matcher.relevant(text):
            continue
        aid = arxiv_id_of(e.findtext("atom:id", "", ATOM) or "")
        url = f"https://arxiv.org/abs/{aid}" if aid else (e.findtext("atom:id", "", ATOM) or "").replace("http://", "https://")
        rec = make_record(title, url, published, "paper", rt.matcher.project_of(title), summary, rt.matcher.topics_of(text))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


def _invert_abstract(inv) -> str:
    if not isinstance(inv, dict):
        return ""
    pos: dict[int, str] = {}
    for word, idxs in inv.items():
        for i in (idxs or [])[:400]:
            try:
                pos[int(i)] = str(word)
            except (TypeError, ValueError):
                continue
    return " ".join(pos[i] for i in sorted(pos))[:700]


def fetch_openalex(src: dict, rt: Runtime):
    start = rt.window_start(src).isoformat()
    _, body, _ = rt.http.get("https://api.openalex.org/works", {
        "search": src["query"], "filter": f"from_publication_date:{start}",
        "per-page": int(src.get("max_items") or 50)}, accept="application/json")
    data = json.loads(body)
    recs, in_window = [], 0
    for w in data.get("results", []) if isinstance(data, dict) else []:
        date = (w.get("publication_date") or "")[:10]
        if not date or date < start:
            continue
        in_window += 1
        title = w.get("title") or w.get("display_name") or ""
        abstract = _invert_abstract(w.get("abstract_inverted_index"))
        text = f"{title} {abstract}"
        if not rt.matcher.relevant(text):
            continue
        aid = arxiv_id_of(w.get("doi") or "")
        for loc in [w.get("primary_location") or {}, *(w.get("locations") or [])]:
            if aid:
                break
            aid = arxiv_id_of((loc or {}).get("landing_page_url") or "") or arxiv_id_of((loc or {}).get("pdf_url") or "")
        url = f"https://arxiv.org/abs/{aid}" if aid else (w.get("doi") or "").replace("http://", "https://")
        if not url.startswith("https://"):
            url = ((w.get("primary_location") or {}).get("landing_page_url") or "").replace("http://", "https://")
        rec = make_record(title, url, date, "paper", rt.matcher.project_of(title), abstract or title, rt.matcher.topics_of(text))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


def fetch_s2_search(src: dict, rt: Runtime):
    start = rt.window_start(src).isoformat()
    _, body, _ = rt.http.get("https://api.semanticscholar.org/graph/v1/paper/search", {
        "query": src["query"], "year": f"{rt.now.year}-",
        "fields": "title,externalIds,publicationDate,abstract,url",
        "limit": int(src.get("max_items") or 50)}, accept="application/json")
    data = json.loads(body)
    recs, in_window = [], 0
    for p in data.get("data", []) if isinstance(data, dict) else []:
        date = (p.get("publicationDate") or "")[:10]
        if not date or date < start:
            continue
        in_window += 1
        title = p.get("title") or ""
        abstract = p.get("abstract") or ""
        text = f"{title} {abstract}"
        if not rt.matcher.relevant(text):
            continue
        aid = ((p.get("externalIds") or {}).get("ArXiv") or "").lower()
        url = f"https://arxiv.org/abs/{aid}" if aid else (p.get("url") or "")
        rec = make_record(title, url, date, "paper", rt.matcher.project_of(title), abstract or title, rt.matcher.topics_of(text))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


def fetch_s2_anchors(src: dict, rt: Runtime):
    main = rt.cfg.get("_main") or {}
    anchors = (main.get("anchors") or {}).get("papers") or [{"name": "Generative Agents", "arxiv": "2304.03442"}]
    sample = anchors[: int(src.get("sample", 1))]
    start = rt.window_start(src).isoformat()
    recs, in_window, failures = [], 0, []
    for a in sample:
        try:
            _, body, _ = rt.http.get(
                f"https://api.semanticscholar.org/graph/v1/paper/arXiv:{a['arxiv']}/citations",
                {"fields": "title,externalIds,publicationDate,abstract", "limit": 100}, accept="application/json")
            data = json.loads(body)
        except Exception as exc:
            failures.append(f"{a.get('name', a.get('arxiv'))}: {describe_error(exc)}")
            continue
        for c in data.get("data", []) if isinstance(data, dict) else []:
            p = c.get("citingPaper") or {}
            date = (p.get("publicationDate") or "")[:10]
            if not date or date < start:
                continue
            in_window += 1
            title = p.get("title") or ""
            abstract = p.get("abstract") or ""
            text = f"{title} {abstract}"
            if not rt.matcher.relevant(text):
                continue
            aid = ((p.get("externalIds") or {}).get("ArXiv") or "").lower()
            if not aid:
                continue
            rec = make_record(title, f"https://arxiv.org/abs/{aid}", date, "paper",
                              rt.matcher.project_of(title), abstract or title, rt.matcher.topics_of(text))
            if rec:
                recs.append(rec)
    info = {"in_window": in_window, "extra": "抽检锚点：" + "、".join(a.get("name", a.get("arxiv", "")) for a in sample)}
    if failures and not in_window:
        raise FetchError("；".join(failures))
    if failures:
        info["status"] = "partial"
        info["extra"] += "；失败：" + "；".join(failures)
    return _cap(recs, src, rt), info


def fetch_dblp(src: dict, rt: Runtime):
    year = rt.now.year
    params = {"q": f"{src['query']} year:{year}", "format": "json", "h": int(src.get("max_items") or 40)}
    status, body, _ = rt.http.get("https://dblp.org/search/publ/api", params, accept="application/json")
    if status == 202:  # dblp 限流时会先返回 202，稍等一次再取
        time.sleep(2)
        status, body, _ = rt.http.get("https://dblp.org/search/publ/api", params, accept="application/json")
    if status == 202:
        raise FetchError(http_reason(202))
    data = json.loads(body)
    hits = (((data.get("result") or {}).get("hits") or {}).get("hit")) or []
    if isinstance(hits, dict):
        hits = [hits]
    recs = []
    for h in hits:
        info = h.get("info") if isinstance(h, dict) else None
        if not isinstance(info, dict):
            continue
        title = info.get("title") or ""
        venue = info.get("venue") or ""
        if isinstance(venue, list):
            venue = " / ".join(venue)
        if not rt.matcher.relevant(f"{title} {venue}"):
            continue
        ee = info.get("ee") or []
        ee = [ee] if isinstance(ee, str) else [x for x in ee if isinstance(x, str)]
        url = next((x for x in ee if arxiv_id_of(x)), "") or next((x for x in ee if x.startswith("https://")), "")
        aid = arxiv_id_of(url)
        if aid:
            url = f"https://arxiv.org/abs/{aid}"
        elif not url and str(info.get("url") or "").startswith("https://"):
            url = info["url"]
        kind = "arXiv 预印本" if aid else (info.get("type") or "")
        parts = [p for p in (venue, str(info.get("year") or year), kind) if p]
        rec = make_record(title, url, "", "paper", rt.matcher.project_of(f"{title} {venue}"),
                          "DBLP 收录：" + "，".join(parts), rt.matcher.topics_of(f"{title} {venue}"))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": len(hits), "window": f"按年份过滤（{year} 年，接口不支持按天筛选）"}


def fetch_openreview(src: dict, rt: Runtime):
    _, body, _ = rt.http.get("https://api2.openreview.net/notes/search", {
        "term": src["query"], "limit": int(src.get("max_items") or 40) + 10, "source": "all"}, accept="application/json")
    notes = json.loads(body).get("notes", [])
    start_ts = dt.datetime.combine(rt.window_start(src), dt.time.min, tzinfo=dt.UTC).timestamp() * 1000
    recs, in_window = [], 0
    for n in notes:
        c = n.get("content") or {}

        def val(key: str) -> str:
            v = c.get(key)
            return (v.get("value") or "") if isinstance(v, dict) else (v or "")

        ts = n.get("pdate") or n.get("cdate") or n.get("mdate") or 0
        try:
            ts = float(ts)
        except (TypeError, ValueError):
            ts = 0
        if ts < start_ts:
            continue
        in_window += 1
        title, abstract, venue = val("title"), val("abstract"), val("venue")
        text = f"{title} {abstract}"
        if not rt.matcher.relevant(text):
            continue
        date = dt.datetime.fromtimestamp(ts / 1000, tz=dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
        forum = n.get("forum") or n.get("id") or ""
        rec = make_record(title, f"https://openreview.net/forum?id={forum}", date, "paper",
                          rt.matcher.project_of(text), f"{venue}：{abstract}" if venue else abstract, rt.matcher.topics_of(text))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


def _hf_json(rt: Runtime, path: str, params: dict) -> tuple[object, bool, list[str]]:
    """官方接口不可达时改用 hf-mirror；返回 (数据, 是否用了镜像, 错误类别列表)。"""
    errors: list[str] = []
    for api in (f"https://huggingface.co{path}", f"https://hf-mirror.com{path}"):
        try:
            _, body, _ = rt.http.get(api, params, accept="application/json")
            return json.loads(body), "hf-mirror.com" in api, errors
        except Exception as exc:
            errors.append(f"{'镜像' if 'hf-mirror' in api else '官方'}接口 {describe_error(exc)}")
    return None, False, errors


def fetch_hf_daily(src: dict, rt: Runtime):
    data, used_mirror, errors = _hf_json(rt, "/api/daily_papers", {})
    if data is None:
        raise FetchError("；".join(errors) or "所有接口不可达")
    start = rt.window_start(src).isoformat()
    recs, in_window = [], 0
    for p in data if isinstance(data, list) else []:
        paper = p.get("paper") or {}
        pid = paper.get("id") or ""
        title = paper.get("title") or ""
        summary = paper.get("summary") or ""
        date = (paper.get("publishedAt") or p.get("publishedAt") or "")[:10]
        if not pid or not date or date < start:
            continue
        in_window += 1
        text = f"{title} {summary}"
        if not rt.matcher.relevant(text):
            continue
        rec = make_record(title, f"https://huggingface.co/papers/{pid}", date, "paper",
                          rt.matcher.project_of(text), summary or title, rt.matcher.topics_of(text))
        if rec:
            recs.append(rec)
    info: dict = {"in_window": in_window}
    if used_mirror:
        info["status"] = "partial"
        info["extra"] = "官方接口不可达，改用 hf-mirror 镜像（数据可能滞后数天）"
    return _cap(recs, src, rt), info


def _gh_json(rt: Runtime, path: str, params: dict | None = None) -> tuple[object, dict]:
    status, body, headers = rt.http.get(f"https://api.github.com{path}", params, accept="application/vnd.github+json")
    return json.loads(body), headers


def fetch_github_releases(src: dict, rt: Runtime):
    repo, project = src["repo"], src["project"]
    start = rt.window_start(src).isoformat()
    allowed, why = rt.http.github_allowed(rt.reserve)
    api_error = "" if allowed else why
    releases = None
    if allowed:
        try:
            releases, _ = _gh_json(rt, f"/repos/{repo}/releases", {"per_page": 30})
            if not isinstance(releases, list):
                api_error, releases = "响应结构异常", None
        except Exception as exc:
            api_error, releases = describe_error(exc), None
    recs, in_window = [], 0
    if releases is None:
        # API 失败或配额不足时用不占配额的 Atom 源兜底，状态记为部分成功
        _, body, _ = rt.http.get(f"https://github.com/{repo}/releases.atom", accept="application/atom+xml")
        fp = feedparser.parse(body)
        if fp.bozo and not fp.entries:
            raise FetchError(f"API 失败（{api_error}），Atom 源也无法解析")
        for e in fp.entries:
            date = parse_date(e.get("updated") or e.get("published"))
            if not date or date[:10] < start:
                continue
            in_window += 1
            link = next((l.get("href") for l in e.get("links", []) if l.get("rel") == "alternate"), e.get("link", ""))
            content = e.get("content") or e.get("summary") or ""
            if isinstance(content, list):
                content = content[0].get("value", "") if content else ""
            rec = make_record(e.get("title") or project, link, date, "release", project, release_summary(content),
                              rt.matcher.topics_of(f"{e.get('title', '')} {plain(content, 400)}"))
            if rec:
                recs.append(rec)
        return _cap(recs, src, rt), {"in_window": in_window, "status": "partial",
                                     "extra": f"API 不可用（{api_error}），改用 Atom 源"}
    for r in releases:
        if not isinstance(r, dict) or r.get("draft"):
            continue
        published = r.get("published_at") or ""
        if not published[:10] or published[:10] < start:
            continue
        in_window += 1
        tag, name = r.get("tag_name") or "", r.get("name") or r.get("tag_name") or ""
        title = name if project.lower() in name.lower() else f"{project} {name}".strip()
        body_txt = release_summary(r.get("body") or "")
        prefix = "预发布版本。" if r.get("prerelease") else ""
        if is_maintenance(name):
            prefix += "维护类更新："
        rec = make_record(title, r.get("html_url"), published, "release", project, prefix + body_txt,
                          rt.matcher.topics_of(f"{name} {body_txt}"))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


def fetch_github_issues(src: dict, rt: Runtime):
    repo, project = src["repo"], src["project"]
    allowed, why = rt.http.github_allowed(rt.reserve)
    if not allowed:
        return [], {"status": "pending", "extra": why}
    since = f"{rt.window_start(src).isoformat()}T00:00:00Z"
    items, _ = _gh_json(rt, f"/repos/{repo}/issues", {
        "state": "all", "sort": "updated", "direction": "desc", "since": since, "per_page": 40})
    start = rt.window_start(src).isoformat()
    recs, in_window = [], 0
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict) or "pull_request" in it:
            continue  # 已合并 PR 由需求雷达负责，这里只收问题讨论，避免与合并事件混淆
        created, updated = (it.get("created_at") or ""), (it.get("updated_at") or "")[:10]
        if created[:10] < start and updated < start:
            continue
        in_window += 1
        title = it.get("title") or ""
        prefix = "已关闭的问题。" if it.get("state") == "closed" else "开放中的问题。"
        if created[:10] < start:
            prefix += f"旧问题近期有更新（{updated}）。"
        if is_maintenance(title):
            prefix += "维护类："
        labels = "、".join(l.get("name", "") for l in (it.get("labels") or [])[:5] if isinstance(l, dict))
        body_txt = plain(it.get("body") or "", 300)
        summary = prefix + (f"标签：{labels}。" if labels else "") + body_txt
        rec = make_record(title, it.get("html_url"), created, "discussion", project, summary,
                          rt.matcher.topics_of(f"{title} {body_txt}"))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


def fetch_github_search(src: dict, rt: Runtime):
    allowed, why = rt.http.github_allowed(rt.reserve)
    if not allowed:
        return [], {"status": "pending", "extra": why}
    q = f"{src['query']} created:>{rt.window_start(src).isoformat()}"
    data, _ = _gh_json(rt, "/search/repositories", {"q": q, "sort": "stars", "order": "desc", "per_page": 30})
    recs, in_window = [], 0
    for it in (data.get("items", []) if isinstance(data, dict) else []):
        if not isinstance(it, dict):
            continue
        in_window += 1
        name, desc = it.get("full_name") or "", it.get("description") or ""
        topic_text = " ".join(it.get("topics") or [])
        text = f"{name} {desc} {topic_text}"
        if (it.get("stargazers_count") or 0) < int(src.get("min_stars", 0)) or not rt.matcher.relevant(text):
            continue
        summary = (f"新建开源仓库，{it.get('stargazers_count') or 0} 星"
                   + (f"，{it.get('language')}" if it.get("language") else "") + (f"：{desc}" if desc else ""))
        rec = make_record(f"{name}：{desc}" if desc else name, it.get("html_url"), it.get("created_at"),
                          "product", rt.matcher.project_of(text) or it.get("name") or "", summary, rt.matcher.topics_of(text))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


def fetch_rss(src: dict, rt: Runtime):
    errors: list[str] = []
    fp, used_mirror = None, False
    for url in [src["url"], *( [src["mirror_url"]] if src.get("mirror_url") else [])]:
        try:
            _, body, _ = rt.http.get(url, accept="application/rss+xml, application/atom+xml, application/xml, text/xml, */*")
        except Exception as exc:
            errors.append(f"{describe_error(exc)}")
            continue
        parsed = feedparser.parse(body)
        if parsed.bozo and not parsed.entries:
            errors.append("返回内容不是可解析的订阅")
            continue
        fp, used_mirror = parsed, url != src["url"]
        break
    if fp is None:
        raise FetchError("；".join(dict.fromkeys(errors)) or "订阅不可用")
    start, today = rt.window_start(src).isoformat(), rt.now.date().isoformat()
    recs, in_window = [], 0
    for e in fp.entries[: max(200, int(src.get("max_items") or rt.max_items) * 4)]:
        date = parse_date(e.get("published") or e.get("updated") or e.get("created"))
        if not date or not (start <= date[:10] <= today):
            continue
        in_window += 1
        title = e.get("title") or ""
        content = e.get("summary") or e.get("description") or e.get("content") or ""
        if isinstance(content, list):
            content = content[0].get("value", "") if content else ""
        summary = plain(content, 400)
        if not rt.matcher.relevant(f"{title} {summary}"):
            continue
        rec = make_record(title, e.get("link") or "", date, src["type"], rt.matcher.project_of(title) or src.get("project", ""),
                          summary or title, rt.matcher.topics_of(f"{title} {summary}"))
        if rec:
            recs.append(rec)
    info: dict = {"in_window": in_window}
    if used_mirror:
        info["status"] = "partial"
        info["extra"] = "官方源不可达，改用 hf-mirror 镜像"
    return _cap(recs, src, rt), info


def fetch_hf_datasets(src: dict, rt: Runtime):
    by_id: dict[str, dict] = {}
    errors: list[str] = []
    used_mirror = False
    for q in src["queries"]:
        data, mirror, errs = _hf_json(rt, "/api/datasets", {
            "search": q, "limit": 50, "sort": "lastModified", "direction": -1, "full": "true"})
        used_mirror = used_mirror or mirror
        errors.extend(errs)
        for d in data if isinstance(data, list) else []:
            if isinstance(d, dict) and d.get("id"):
                by_id.setdefault(d["id"], d)
    if not by_id:
        raise FetchError("；".join(dict.fromkeys(errors)) or "没有取得任何数据集")
    start = rt.window_start(src).isoformat()
    recs, in_window = [], 0
    for d in by_id.values():
        created, modified = (d.get("createdAt") or "")[:10], (d.get("lastModified") or "")[:10]
        if max(created, modified) < start:
            continue
        in_window += 1
        did, desc = d.get("id") or "", plain(d.get("description") or "", 200)
        tags = " ".join(d.get("tags") or [])
        text = f"{did} {desc} {tags}"
        if not rt.matcher.relevant(text):
            continue
        is_new = bool(created) and created >= start
        date = created if is_new else modified
        summary = (f"数据集{'新建' if is_new else '更新'}，下载 {d.get('downloads') or 0} 次，点赞 {d.get('likes') or 0} 次"
                   + (f"：{desc}" if desc else ""))
        rec = make_record(did, f"https://huggingface.co/datasets/{did}", date, "benchmark",
                          rt.matcher.project_of(text) or did.split("/")[-1], summary, rt.matcher.topics_of(text))
        if rec:
            recs.append(rec)
    info: dict = {"in_window": in_window}
    if errors or used_mirror:
        info["status"] = "partial"
        info["extra"] = "；".join(dict.fromkeys(errors)) if errors else "官方接口不可达，改用 hf-mirror 镜像"
    return _cap(recs, src, rt), info


def fetch_hn(src: dict, rt: Runtime):
    start_ts = int(dt.datetime.combine(rt.window_start(src), dt.time.min, tzinfo=dt.UTC).timestamp())
    _, body, _ = rt.http.get("https://hn.algolia.com/api/v1/search_by_date", {
        "query": src["query"], "tags": "story", "hitsPerPage": int(src.get("max_items") or 40),
        "numericFilters": f"created_at_i>{start_ts}"}, accept="application/json")
    hits = json.loads(body).get("hits", [])
    recs, in_window = [], 0
    for h in hits:
        if not isinstance(h, dict):
            continue
        in_window += 1
        title = h.get("title") or h.get("story_title") or ""
        link = h.get("url") or ""
        if not rt.matcher.relevant(f"{title} {link}"):
            continue
        if not link.startswith("https://"):
            link = f"https://news.ycombinator.com/item?id={h.get('objectID', '')}"
        summary = f"Hacker News 讨论，{h.get('points') or 0} 分，{h.get('num_comments') or 0} 条评论"
        rec = make_record(title, link, h.get("created_at"), "discussion", rt.matcher.project_of(title),
                          summary, rt.matcher.topics_of(title))
        if rec:
            recs.append(rec)
    return _cap(recs, src, rt), {"in_window": in_window}


FETCHERS = {
    "arxiv_search": fetch_arxiv,
    "openalex": fetch_openalex,
    "s2_search": fetch_s2_search,
    "s2_anchors": fetch_s2_anchors,
    "dblp": fetch_dblp,
    "openreview": fetch_openreview,
    "hf_daily": fetch_hf_daily,
    "github_releases": fetch_github_releases,
    "github_issues": fetch_github_issues,
    "github_search": fetch_github_search,
    "rss": fetch_rss,
    "hf_datasets": fetch_hf_datasets,
    "hn": fetch_hn,
}


# ---------------------------------------------------------------- 配置与已有数据

def load_config() -> dict:
    with open(CFG_FILE, encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    main: dict = {}
    if MAIN_CFG_FILE.exists():
        try:
            with open(MAIN_CFG_FILE, encoding="utf-8") as f:
                main = yaml.safe_load(f) or {}
        except yaml.YAMLError:
            main = {}
    cfg["_main"] = main
    return cfg


def expand_sources(cfg: dict) -> list[dict]:
    """把配置展开成逐源条目：每个 GitHub 仓库的发布 / 问题各算一个来源，便于逐源记录健康状态。"""
    out: list[dict] = []
    for s in cfg.get("academic", []):
        out.append(dict(s, category="论文与学术索引"))
    gh = cfg.get("github") or {}
    if gh.get("search"):
        out.append(dict(gh["search"], kind="github_search", category="GitHub 项目发现"))
    main_repos = set(((cfg.get("_main") or {}).get("github") or {}).get("repos") or [])
    # 问题讨论只能走 GitHub API（无免配额的订阅源），排在版本发布之前，以便匿名配额紧张时优先请求；
    # 版本发布在配额不足时会退回不占配额的 Atom 源。
    issue_sources, release_sources = [], []
    for r in gh.get("repos", []):
        slug = r["repo"].replace("/", "-").lower()
        origin = "原有采集仓库" if r["repo"] in main_repos else "新增跟踪仓库"
        if r.get("issues"):
            issue_sources.append({"id": f"gh-issues-{slug}", "name": f"{r['project']} 问题讨论",
                                  "url": f"https://github.com/{r['repo']}/issues", "category": "GitHub 问题讨论",
                                  "kind": "github_issues", "repo": r["repo"], "project": r["project"],
                                  "desc": f"{origin}，窗口内新建或有更新的问题（不含 PR）"})
        if r.get("releases"):
            release_sources.append({"id": f"gh-release-{slug}", "name": f"{r['project']} 版本发布",
                                     "url": f"https://github.com/{r['repo']}/releases", "category": "GitHub 版本发布",
                                     "kind": "github_releases", "repo": r["repo"], "project": r["project"],
                                     "desc": f"{origin}，逐版本保留发布说明，不覆盖历史版本"})
    out.extend(issue_sources)
    out.extend(release_sources)
    for f in cfg.get("feeds", []):
        out.append(dict(f, kind="rss", category="官方博客与技术文章" if f.get("type") == "blog" else "产品日志与新闻"))
    if cfg.get("datasets"):
        out.append(dict(cfg["datasets"], category="记忆评测与数据集"))
    for c in cfg.get("community", []):
        out.append(dict(c, category="社区讨论"))
    seen: set[str] = set()
    unique = []
    for s in out:
        if s["id"] not in seen:
            seen.add(s["id"])
            unique.append(s)
    return unique


def read_json(path: Path) -> object | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def load_existing_keys() -> set[str]:
    """主站已发布条目、需求雷达已收录的 PR / 论文，以及主采集已处理过的 URL。"""
    keys: set[str] = set()

    def add(url) -> None:
        k = url_key(str(url or ""))
        if k:
            keys.add(k)

    for sub in ("papers", "news", "repos"):
        for path in (ROOT / "src" / "content" / sub).rglob("*.md"):
            try:
                text = path.read_text(encoding="utf-8")[:4000]
            except OSError:
                continue
            if not text.startswith("---") or text.count("---") < 2:
                continue
            for m in re.finditer(r"^(?:url|release_url):\s*[\"']?([^\"'\n]+)", text.split("---", 2)[1], re.M):
                add(m.group(1).strip())
    for path in (ROOT / "data" / "requirements").rglob("*.json"):
        data = read_json(path)
        if not isinstance(data, dict):
            continue
        for group in ("requirements", "small_prs", "small_papers"):
            for item in data.get(group) or []:
                if not isinstance(item, dict):
                    continue
                for field in ("html_url", "url"):
                    add(item.get(field))
                for p in item.get("prs") or []:
                    add((p or {}).get("html_url") if isinstance(p, dict) else "")
                for p in item.get("papers") or []:
                    add((p or {}).get("url") if isinstance(p, dict) else "")
    seen = read_json(STATE_DIR / "seen.json")
    if isinstance(seen, dict):
        # 只把主采集已发布（published）的条目视为已存在；曾被判为低分丢弃的条目不永久排除，
        # 由本脚本的主题过滤重新决定是否进入快照。
        for u, meta in seen.items():
            if isinstance(meta, dict) and meta.get("verdict") == "published":
                add(u)
    return keys


def write_json(path: Path, obj) -> None:
    """UTF-8 无 BOM、严格 JSON；先写 .state 临时文件再原子替换，避免半截文件。"""
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_DIR / (path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp.replace(path)


# ---------------------------------------------------------------- 主流程

def main() -> int:
    parser = argparse.ArgumentParser(description="信源扩展与健康巡检（B 任务）")
    parser.add_argument("--dry-run", action="store_true", help="只巡检并打印摘要，不写交付文件")
    parser.add_argument("--only", default="", help="只巡检这些来源 id（逗号分隔）")
    parser.add_argument("--days", type=int, default=None, help="覆盖默认时间窗（天）")
    args = parser.parse_args()

    cfg = load_config()
    sources = expand_sources(cfg)
    if args.only:
        wanted = {s.strip() for s in args.only.split(",") if s.strip()}
        sources = [s for s in sources if s["id"] in wanted]
        if not sources:
            log("--only 没有匹配到任何来源")
            return 2
    rt = Runtime(cfg, args.days)

    prev_sources = read_json(SOURCES_FILE)
    prev_by_id = {s.get("id"): s for s in (prev_sources or {}).get("sources", []) if isinstance(s, dict)} \
        if isinstance(prev_sources, dict) else {}
    prev_extra = read_json(EXTRA_FILE)
    prev_records = [r for r in (prev_extra or {}).get("records", []) if isinstance(r, dict)] \
        if isinstance(prev_extra, dict) else []

    records: dict[str, dict] = {}
    for r in prev_records:
        k = url_key(r.get("url", ""))
        if k:
            records.setdefault(k, r)
    prev_pending = read_json(PENDING_FILE)
    pending: dict[str, dict] = {}
    for r in (prev_pending or {}).get("records", []) if isinstance(prev_pending, dict) else []:
        k = url_key(r.get("url", "")) if isinstance(r, dict) else ""
        if k:
            pending.setdefault(k, r)
    existing = load_existing_keys()
    today = rt.now.date()

    out_sources: list[dict] = []
    summary = {"ok": [], "partial": [], "error": [], "pending": []}
    for src in sources:
        prev = prev_by_id.get(src["id"], {})
        desc = src.get("desc", "")
        entry = {
            "id": src["id"], "name": src["name"], "url": src["url"], "category": src["category"],
            "status": "pending", "checkedAt": "", "lastSuccess": prev.get("lastSuccess", "") or "",
            "count": None, "window": rt.window_text(src), "note": desc,
        }
        last_ok = (f"；上次成功 {entry['lastSuccess']}，其间已入库的记录保留" if entry["lastSuccess"]
                   else "；尚无成功记录")
        if time.monotonic() > rt.deadline:
            entry["note"] = f"{desc}；本轮未巡检：超出运行时长预算{last_ok}"
            summary["pending"].append(src["id"])
            out_sources.append(entry)
            continue
        try:
            recs, info = FETCHERS[src["kind"]](src, rt)
            if (info.get("status") or "ok") == "error":  # 抓取器自报失败：同样不更新上次成功，count 置空
                raise FetchError(info.get("extra") or "来源返回错误")
        except Exception as exc:
            reason = describe_error(exc)
            entry.update(status="error", checkedAt=rt.now_iso, count=None,
                         note=f"{desc}；本轮失败：{reason}{last_ok}")
            summary["error"].append(f"{src['id']}（{reason}）")
            log(f"✗ {src['id']}: {reason}")
            out_sources.append(entry)
            continue

        status = info.get("status") or "ok"
        if "window" in info:
            entry["window"] = info["window"]
        if status == "pending":
            entry["note"] = f"{desc}；本轮未巡检：{info.get('extra', '')}{last_ok}"
            summary["pending"].append(src["id"])
            out_sources.append(entry)
            continue

        in_window = int(info.get("in_window", len(recs)))
        new = dup = held = upgraded = 0
        for rec in recs:
            k = url_key(rec["url"])
            if not k:
                continue
            if k in existing:
                dup += 1
                continue
            issues = record_issues(rec, today)
            old = records.get(k) or pending.get(k)
            if old is not None:
                # 旧记录完整或新记录仍不完整：保留旧记录；旧记录不完整而新记录完整：用新记录替换
                if issues or not record_issues(old, today):
                    dup += 1
                    continue
                pending.pop(k, None)
                records[k] = rec
                upgraded += 1
                continue
            if issues:  # 字段不完整的记录只进本地待核文件，不进公开快照，也不用当天补日期
                pending[k] = dict(rec, issues=issues)
                held += 1
                continue
            records[k] = rec
            new += 1
        note = f"{desc}；{entry['window']}：窗口内 {in_window} 条，相关 {len(recs)} 条，新增 {new} 条"
        if dup:
            note += f"，已被主站收录或已在快照 / 待核中 {dup} 条"
        if held:
            note += f"，字段不完整转本地待核 {held} 条"
        if upgraded:
            note += f"，补全并替换旧记录 {upgraded} 条"
        if info.get("extra"):
            note += f"；{info['extra']}"
        entry.update(status=status, checkedAt=rt.now_iso, lastSuccess=rt.now_iso, count=len(recs), note=note)
        summary[status].append(src["id"])
        log(f"{'~' if status == 'partial' else '✓'} {src['id']}: 窗口内 {in_window}，相关 {len(recs)}，新增 {new}"
            + (f"，已存在 {dup}" if dup else "") + (f"，待核 {held}" if held else "")
            + (f"，补全 {upgraded}" if upgraded else "")
            + (f"；{info['extra']}" if info.get("extra") else ""))
        out_sources.append(entry)

    # --only 模式下，未巡检的来源沿用上次记录，保证 sources.json 始终是全量快照
    out_ids = {s["id"] for s in out_sources}
    out_sources.extend(prev for sid, prev in prev_by_id.items() if sid not in out_ids)

    # 旧快照里的记录同样逐条复核：清理敏感片段、按链接补齐可核实的项目名后仍不完整的，移入本地待核
    moved = 0
    for k, rec in list(records.items()):
        rec["title"] = sanitize_text(rec.get("title", ""))
        rec["summary"] = sanitize_text(rec.get("summary", ""))
        complete_from_url(rec)
        issues = record_issues(rec, today)
        if issues:
            pending[k] = dict(rec, issues=issues)
            del records[k]
            moved += 1
    promoted = 0
    for k, rec in list(pending.items()):
        if k in records:
            continue
        rec["title"] = sanitize_text(rec.get("title", ""))
        rec["summary"] = sanitize_text(rec.get("summary", ""))
        complete_from_url(rec)
        if not record_issues(rec, today):  # 待核记录补齐后重新进入公开快照
            rec.pop("issues", None)
            records[k] = rec
            del pending[k]
            promoted += 1

    max_records = int(rt.defaults.get("max_records", 2000))
    all_records = sorted(records.values(), key=lambda r: str(r.get("date", "")), reverse=True)
    dropped = max(0, len(all_records) - max_records)
    all_records = all_records[:max_records]
    pending_records = sorted(pending.values(), key=lambda r: str(r.get("date", "")), reverse=True)
    out = {"checkedAt": rt.now_iso, "sources": out_sources}
    extra = {"records": all_records}
    new_total = len(all_records) - len(prev_records) + dropped + moved - promoted

    log(f"来源 {len(out_sources)} 个：ok {len(summary['ok'])}，partial {len(summary['partial'])}，"
        f"error {len(summary['error'])}，pending {len(summary['pending'])}；公开记录 {len(all_records)} 条"
        f"（新增 {new_total}，淘汰最旧 {dropped}，旧记录转待核 {moved}，待核补全转公开 {promoted}）；本地待核 {len(pending_records)} 条")
    run_log = {
        "ranAt": rt.now_iso, "dryRun": bool(args.dry_run), "days": args.days,
        "sources": len(out_sources), "status": {k: len(v) for k, v in summary.items()},
        "failed": summary["error"], "pending": summary["pending"],
        "records": len(all_records), "newRecords": new_total, "dropped": dropped,
        "heldRecords": len(pending_records), "movedToPending": moved, "promotedFromPending": promoted,
    }
    if args.dry_run:
        log("dry-run：未写入文件")
        return 0
    write_json(SOURCES_FILE, out)
    write_json(EXTRA_FILE, extra)
    write_json(PENDING_FILE, {"checkedAt": rt.now_iso, "records": pending_records})
    write_json(RUN_LOG, run_log)
    log(f"已写入 {SOURCES_FILE.relative_to(ROOT)}、{EXTRA_FILE.relative_to(ROOT)} 与本地待核文件")
    return 0


if __name__ == "__main__":
    sys.exit(main())
