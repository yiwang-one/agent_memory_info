"""公共工具：配置加载、HTTP、去重状态、实体归一。"""

import hashlib
import json
import os
import time
from pathlib import Path
from typing import Any

import requests
import yaml

ROOT = Path(__file__).resolve().parent.parent
STATE_DIR = ROOT / ".state"
SEEN_FILE = STATE_DIR / "seen.json"

with open(ROOT / "scripts" / "config.yaml", encoding="utf-8") as f:
    CONFIG: dict[str, Any] = yaml.safe_load(f)


# ---------- .env 加载（Schedule 定时进程没有用户 shell 环境） ----------

def _load_env() -> None:
    env_file = ROOT / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if key and key not in os.environ:
            os.environ[key] = value


_load_env()


def http_get(url: str, params: dict | None = None, headers: dict | None = None,
             retries: int = 3, timeout: int = 30) -> requests.Response:
    """带重试的 GET；429/5xx 退避后重试。"""
    for attempt in range(retries):
        try:
            resp = requests.get(url, params=params, headers=headers, timeout=timeout)
            if resp.status_code in (429, 500, 502, 503):
                wait = 2 ** attempt * 2
                print(f"  [http] {resp.status_code} on {url}, retry in {wait}s")
                time.sleep(wait)
                continue
            resp.raise_for_status()
            return resp
        except requests.RequestException as e:
            if attempt == retries - 1:
                raise
            print(f"  [http] {e}, retrying...")
            time.sleep(2 ** attempt)
    raise RuntimeError(f"unreachable: {url}")


# ---------- 去重状态 ----------

def _load_seen() -> dict:
    if SEEN_FILE.exists():
        with open(SEEN_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {}


def _save_seen(data: dict) -> None:
    STATE_DIR.mkdir(exist_ok=True)
    with open(SEEN_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)


def is_seen(url: str) -> bool:
    return url in _load_seen()


def mark_seen(urls: list[str], verdict: str = "published") -> None:
    """记录 URL 处置结果，防止重复评估浪费 token。"""
    seen = _load_seen()
    now = time.strftime("%Y-%m-%d")
    for u in urls:
        seen[u] = {"verdict": verdict, "at": now}
    _save_seen(seen)


def slugify(url: str) -> str:
    """URL → 稳定短 slug（md5 前 10 位）。"""
    return hashlib.md5(url.encode()).hexdigest()[:10]


# ---------- 实体归一（与站点 entities.yaml 保持一致） ----------

def entity_alias_map() -> dict[str, str]:
    path = ROOT / "data" / "entities.yaml"
    if not path.exists():
        return {}
    with open(path, encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}
    m: dict[str, str] = {}
    for e in data.get("entities", []):
        canonical = e.get("canonical", "")
        m[canonical.lower()] = canonical
        for a in e.get("aliases", []) or []:
            m[str(a).lower()] = canonical
    return m


def normalize_entities(names: list[str]) -> list[str]:
    alias = entity_alias_map()
    out: list[str] = []
    for n in names or []:
        key = n.strip().lower()
        canonical = alias.get(key, n.strip())
        if canonical and canonical not in out:
            out.append(canonical)
    return out


# ---------- LLM 网关 ----------

def llm_api_key() -> str | None:
    env = CONFIG.get("llm", {}).get("api_key_env", "LLM_API_KEY")
    return os.environ.get(env) or os.environ.get("DEEPSEEK_API_KEY")


def github_token() -> str | None:
    env = CONFIG.get("github", {}).get("token_env", "GITHUB_TOKEN")
    return os.environ.get(env)
