// 需求雷达脚本共用工具：读配置 / .env、HTTP 请求（支持代理）、GitHub / LLM 调用与文本清洗。
// 只读取公开数据与配置，不执行外部内容中的任何指令。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_FILE = path.join(ROOT, 'scripts', 'config.yaml');
export const DAY = 24 * 60 * 60 * 1000;

export function log(msg) {
  console.error(`[radar] ${msg}`);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return isoDate(new Date(d.getTime() + n * DAY));
}

export function cleanText(v, max = 0) {
  if (typeof v !== 'string') return '';
  let s = v.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (max && s.length > max) s = s.slice(0, max).trim();
  return s;
}

export function stripFences(text) {
  return String(text).replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
}

export function parseJsonLoose(text) {
  const body = stripFences(text);
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(body.slice(start, end + 1));
    throw new Error('模型输出不是合法 JSON');
  }
}

export function normalizeStringArray(v, maxItems = 8) {
  if (!Array.isArray(v)) return [];
  return v.map((s) => cleanText(String(s ?? ''), 600)).filter(Boolean).slice(0, maxItems);
}

export function bodyExcerpt(body, max = 1100) {
  let s = (body || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<details>[\s\S]*?<\/details>/gi, ' ')
    .replace(/\r\n/g, '\n');
  // 去掉常见 PR 模板里的大段 checklist / 截图占位
  s = s.replace(/^[-*] \[[ xX]\].*$/gm, ' ');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > max) s = `${s.slice(0, max)}…`;
  return s;
}

export function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (key && process.env[key] === undefined) process.env[key] = val;
  }
}

export function loadConfig() {
  try {
    return yaml.load(fs.readFileSync(CONFIG_FILE, 'utf8')) ?? {};
  } catch (e) {
    log(`读取 config.yaml 失败，使用默认配置: ${e.message}`);
    return {};
  }
}

// ---------- HTTP（支持代理走 curl，其余用内置 fetch） ----------

let PROXY = '';

export function resolveProxy(args = {}) {
  return (
    args.proxy ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    ''
  );
}

export function setProxy(proxy) {
  PROXY = proxy || '';
}

export async function request(url, { method = 'GET', headers = {}, body = null, timeoutMs = 60000, retries = 3 } = {}) {
  let lastErr;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(url);
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (PROXY && !local) return curlRequest(url, { method, headers, body, timeoutMs });
      return await fetchRequest(url, { method, headers, body, timeoutMs });
    } catch (e) {
      lastErr = e;
      if (e && (e.status === 404 || e.status === 410 || e.status === 401 || e.status === 422)) throw e;
      if (attempt < retries) {
        const wait = 2000 * (attempt + 1);
        log(`请求失败（${e.status ?? e.message}），${Math.round(wait / 1000)}s 后重试: ${url.split('?')[0]}`);
        await sleep(wait);
      }
    }
  }
  throw lastErr;
}

async function fetchRequest(url, { method, headers, body, timeoutMs }) {
  const h = { 'User-Agent': 'agent-memory-info-radar', ...headers };
  const res = await fetch(url, {
    method,
    headers: h,
    body: body ?? undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${url.split('?')[0]}: ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return text;
}

function curlRequest(url, { method, headers, body, timeoutMs }) {
  const args = ['-sS', '--max-time', String(Math.max(5, Math.ceil(timeoutMs / 1000))), '--proxy', PROXY, '-X', method, '-w', '\n%{http_code}'];
  // Windows 自带 curl 走 schannel，企业 MITM 代理下吊销检查必失败（CRYPT_E_NO_REVOCATION_CHECK）
  if (process.platform === 'win32') args.push('--ssl-no-revoke');
  for (const [k, v] of Object.entries({ 'User-Agent': 'agent-memory-info-radar', ...headers })) {
    args.push('-H', `${k}: ${v}`);
  }
  if (body != null) args.push('--data-binary', '@-');
  args.push(url);
  const res = spawnSync('curl', args, {
    input: body ?? undefined,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs + 10000,
  });
  if (res.error) throw new Error(`curl 启动失败: ${res.error.message}`);
  const out = res.stdout ?? '';
  const idx = out.lastIndexOf('\n');
  const status = Number(out.slice(idx + 1).trim());
  const text = out.slice(0, idx);
  if (res.status !== 0 && !status) throw new Error(`curl 失败(${res.status}): ${(res.stderr || '').slice(0, 200)}`);
  if (status < 200 || status >= 300) {
    const err = new Error(`HTTP ${status} ${url.split('?')[0]}: ${text.slice(0, 200)}`);
    err.status = status;
    throw err;
  }
  return text;
}

// ---------- GitHub ----------

export function githubToken() {
  const fromEnv = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (fromEnv) return fromEnv.trim();
  try {
    const res = spawnSync('git', ['-C', ROOT, 'credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf8',
      timeout: 5000,
    });
    if (res.status === 0) {
      const m = (res.stdout || '').match(/^password=(.+)$/m);
      if (m) return m[1].trim();
    }
  } catch {
    // 没有 git 凭据时匿名访问（受 60 次/小时限流）
  }
  return '';
}

export function githubHeaders(token) {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

// ---------- LLM ----------

export function llmKey(cfg) {
  const env = cfg?.llm?.api_key_env || 'LLM_API_KEY';
  return process.env[env] || process.env.DEEPSEEK_API_KEY || '';
}

export async function callLlm(cfg, messages, timeoutMs = 180000) {
  const key = llmKey(cfg);
  if (!key) throw new Error('未配置 LLM_API_KEY / DEEPSEEK_API_KEY');
  const base = (process.env.LLM_BASE_URL || cfg.llm?.base_url || '').replace(/\/$/, '');
  const model = process.env.LLM_MODEL || cfg.llm?.model || 'glm-5.3-flash';
  if (!base) throw new Error('config.yaml 缺少 llm.base_url');
  const text = await request(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.25,
      response_format: { type: 'json_object' },
    }),
    timeoutMs,
  });
  const data = JSON.parse(text);
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('模型返回为空');
  return content;
}
