// 仅校验 Trae 交付物与已构建的静态页面。既不联网，也不重算评分、归组或名单。
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'parse5';
import config from '../astro.config.mjs';

const base = config.base.replace(/\/$/, '') + '/';
const site = new URL(base, config.site);
const snapshot = (name) => {
  const body = readFileSync(`data/intel/${name}.json`, 'utf8');
  assert.ok(
    !/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\bgithub_pat_[a-zA-Z0-9_]{36,}|\bgh[pousr]_[A-Za-z0-9]{36,}|\bsk-(?:proj-)?[a-zA-Z0-9_-]{32,})/.test(
      body,
    ),
    `${name}.json 中发现疑似凭据，停止发布`,
  );
  return JSON.parse(body);
};
const feed = snapshot('feed');
const { sources } = snapshot('sources');
const extra = snapshot('extra');

// 错误只报告记录位置，避免把可能包含凭据的值写入构建日志。
function publicUrl(value, where) {
  assert.ok(typeof value === 'string' && URL.canParse(value), `${where} 缺少有效网址`);
  const url = new URL(value);
  const host = url.hostname.replace(/\.$/, '');
  assert.ok(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      host.includes('.') &&
      !/(^|\.)(localhost|local|internal)$|^\d+\.\d+\.\d+\.\d+$/.test(host),
    `${where} 必须使用公开 HTTPS 域名，不能含登录凭据`,
  );
  for (const key of url.searchParams.keys()) {
    assert.ok(
      !/^(?:api[_-]?key|(?:access[_-]?|private[_-]?)?token|authorization|password|client_secret|x-amz-signature)$/i.test(
        key,
      ),
      `${where} 网址含疑似私密参数`,
    );
  }
  return url.href;
}

// extra 不经过 Astro 的 feed 和 sources schema。只允许公开交付约定中的字段。
const kinds = new Set([
  'paper',
  'release',
  'pr',
  'commit',
  'blog',
  'news',
  'product',
  'discussion',
  'benchmark',
  'optimization',
]);
const fields = ['date', 'project', 'summary', 'title', 'topics', 'type', 'url'];
const text = (s) => typeof s === 'string' && s.trim().length > 0;
assert.ok(
  Array.isArray(extra?.records) && Object.keys(extra).length === 1,
  'extra.json 必须只含 records 数组',
);
for (const [i, record] of extra.records.entries()) {
  const where = `extra.records[${i}]`;
  assert.ok(
    record && Object.keys(record).sort().join('|') === fields.join('|'),
    `${where} 含未允许字段或缺失字段`,
  );
  assert.ok(text(record.title) && kinds.has(record.type), `${where} 标题或类型无效`);
  assert.ok(text(record.summary) && text(record.project), `${where} 项目或摘要缺失`);
  assert.ok(Array.isArray(record.topics) && record.topics.every(text), `${where} topics 必须是字符串数组`);
  assert.ok(
    text(record.date) &&
      /^\d{4}-\d\d-\d\d(?:T.*)?$/.test(record.date) &&
      Number.isFinite(Date.parse(record.date)),
    `${where} 日期无效`,
  );
  publicUrl(record.url, where);
}

// 将 Pages 的 base 路径还原为本地文件。锚点和查询参数不影响页面文件名。
const checked = new Set();
function checkTarget(url, where) {
  const path = url.pathname;
  assert.ok(path.startsWith(base) || path === base.slice(0, -1), `${where} 站内路径遗漏 ${base}`);
  if (checked.has(path)) return;
  const rel = decodeURIComponent(path.slice(base.length));
  assert.ok(!/[\\:\0]/.test(rel) && !rel.split('/').includes('..'), `${where} 站内路径无效`);
  let file = join('dist', rel);
  if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) file = join(file, 'index.html');
  assert.ok(statSync(file, { throwIfNoEntry: false })?.isFile(), `${where} 站内链接缺少文件 ${file}`);
  checked.add(path);
}

function page(route) {
  const file = join('dist', route, 'index.html');
  const url = new URL(route, site);
  const links = new Set();
  const controls = new Set();
  const panels = new Map();
  let headings = 0;
  function visit(node, panel) {
    const attr = (name) => node.attrs?.find((item) => item.name === name)?.value;
    if (node.tagName === 'h1') headings++;
    if (attr('data-window')) controls.add(attr('data-window'));
    if (attr('data-panel')) {
      panel = new Set();
      panels.set(attr('data-panel'), panel);
    }
    if (node.tagName === 'a' && attr('href') !== undefined) {
      const href = attr('href');
      assert.ok(text(href) && URL.canParse(href, url), `${file} 链接格式错误`);
      const target = new URL(href, url);
      assert.ok(['https:', 'http:', 'mailto:'].includes(target.protocol), `${file} 链接协议无效`);
      if (target.origin === site.origin) checkTarget(target, file);
      links.add(target.href);
      panel?.add(target.href);
    }
    for (const child of node.childNodes ?? []) visit(child, panel);
  }
  visit(parse(readFileSync(file, 'utf8')));
  assert.equal(headings, 1, `${file} 应有且仅有一个一级标题`);
  return { links, controls, panels };
}

const home = page('');
const stream = page('feed/');
page('archive/');
const sourcePage = page('sources/');
for (const [i, source] of sources.entries()) {
  const url = publicUrl(source.url, `sources[${i}]`);
  assert.ok(sourcePage.links.has(url), `巡检页缺少来源链接 sources[${i}]`);
  if (['error', 'pending'].includes(source.status)) {
    assert.equal(source.count, null, `sources[${i}] 失败或未巡检时命中数应为 null`);
  }
  if (source.status === 'ok') {
    assert.ok(source.checkedAt && source.lastSuccess, `sources[${i}] 缺少成功时间`);
  }
}

const events = new Map(feed.events.map((event) => [event.id, event]));
for (const event of feed.events) {
  const detail = new URL(`events/${event.id}/`, site);
  assert.ok(stream.links.has(detail.href), `动态页缺少 ${event.id} 的详情入口`);
  const { links } = page(`events/${event.id}/`);
  for (const [i, evidence] of event.evidence.entries()) {
    const where = `${event.id}.evidence[${i}]`;
    assert.ok(links.has(publicUrl(evidence.url, where)), `${where} 未渲染原文入口`);
    if (evidence.local) {
      const local = new URL(base.slice(0, -1) + evidence.local, site);
      checkTarget(local, where);
      assert.ok(links.has(local.href), `${where} 未渲染站内详情入口`);
    }
  }
}

// 用快照生成时刻校验名单，不能让旧快照在稍后构建时无故过期。
const end = Date.parse(feed.generatedAt);
assert.ok(Number.isFinite(end) && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(feed.generatedAt), 'generatedAt 缺少时区');
for (const [period, hours] of Object.entries({ '24h': 24, '7d': 168, '30d': 720 })) {
  assert.ok(home.controls.has(period) && home.panels.has(period), `首页缺少 ${period} 切换入口或内容`);
  for (const id of feed.windows[period]) {
    const event = events.get(id);
    const where = `重点 ${period} / ${id}`;
    const detail = new URL(`events/${id}/`, site);
    assert.ok(home.panels.get(period).has(detail.href), `${where} 缺少详情入口`);
    for (const key of ['reason', 'audience', 'action']) {
      assert.ok(text(event[key]), `${where} 缺少 ${key}`);
    }
    // 仅有日期的记录不声称具体时分。按 Trae 的 UTC+8 日历检查与窗口是否相交。
    const dayOnly = event.date.length === 10;
    const from = Date.parse(dayOnly ? event.date + 'T00:00:00+08:00' : event.date);
    const until = from + (dayOnly ? 86400000 - 1 : 0);
    assert.ok(from <= end && until >= end - hours * 3600000, `${where} 时间超出窗口`);
  }
}

console.log(
  `Verified ${events.size} event pages, 3 highlight windows, ${sources.length} sources and ${checked.size} local paths.`,
);
