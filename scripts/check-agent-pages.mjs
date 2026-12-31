// 检查渲染结果与本地交付物是否对应，不联网访问来源。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'parse5';
import config from '../astro.config.mjs';
import { agentSchema } from '../src/lib/agent-schema.mjs';

const site = new URL(config.base.replace(/\/$/, '') + '/', config.site);
const attr = (el, name) => el.attrs.find(a => a.name === name)?.value;
const text = el => el.value ?? (el.childNodes ?? []).map(text).join('');
const compact = s => s.replace(/\s+/g, '');
let count = 0;
function page(route) {
  const file = join('dist', route, 'index.html');
  const elements = [];
  function walk(el) {
    if (el.tagName) elements.push(el);
    el.childNodes?.forEach(walk);
  }
  walk(parse(readFileSync(file, 'utf8')));
  count++;
  const tags = tag => elements.filter(el => el.tagName === tag);
  const meta = new Map(tags('meta').map(el => [attr(el, 'property') || attr(el, 'name'), attr(el, 'content')]));
  const title = text(tags('title')[0]);
  assert.ok(title.includes('忆术') && text(tags('header')[0]).includes('忆术'), file + ' 缺少品牌');
  assert.equal(meta.get('og:site_name'), '忆术', file);
  assert.equal(meta.get('og:title'), title, file);
  assert.ok(meta.get('description')?.trim() && meta.get('description') === meta.get('og:description'), file);
  assert.equal(tags('h1').length, 1, file + ' 应有一个一级标题');
  const links = new Set();
  for (const el of tags('a')) {
    const href = attr(el, 'href');
    assert.ok(href?.trim(), file + ' 空链接');
    const url = new URL(href, new URL(route, site));
    assert.equal(url.protocol, 'https:', file + ' 链接协议错误');
    links.add(url.href);
    if (url.origin !== site.origin) continue;
    assert.ok(url.pathname.startsWith(site.pathname), file + ' 基础路径缺失 ' + href);
    const path = decodeURIComponent(url.pathname.slice(site.pathname.length));
    assert.ok(!/[\\:\0]/.test(path) && !path.split('/').includes('..'), file + ' 路径无效');
    let target = join('dist', path);
    if (statSync(target, { throwIfNoEntry: false })?.isDirectory()) target = join(target, 'index.html');
    assert.ok(statSync(target, { throwIfNoEntry: false })?.isFile(), file + ' 目标不存在 ' + href);
  }
  const content = compact(text(tags('main')[0]));
  const keys = new Set(tags('button').map(el => attr(el, 'data-item')));
  if (route === 'agents/catalog/') {
    assert.ok(tags('input').some(el => attr(el, 'id') === 'agent-query'), file + ' 缺少搜索框');
    assert.ok(tags('button').some(el => attr(el, 'data-category') === ''), file + ' 缺少全部类型入口');
    const windows = new Set(tags('button').map(el => attr(el, 'data-window')).filter(Boolean));
    assert.deepEqual(windows, new Set(['day', 'month', 'half']), file + ' 时间范围不完整');
    assert.ok(!elements.some(el => attr(el, 'class')?.split(/\s+/).includes('feature')), file + ' 目录不应重复推荐单个产品');
  }
  return {
    has: value => assert.ok(content.includes(compact(value)), file + ' 缺少内容 ' + value.slice(0, 20)),
    link: path => assert.ok(links.has(new URL(path, site).href), file + ' 缺少链接 ' + path),
    bookmark: path => assert.ok(keys.has(new URL(path, site).pathname), file + ' 缺少收藏项 ' + path),
  };
}

const directory = page('agents/catalog/');
const saved = page('agents/saved/');
directory.link('agents/');
directory.link('agents/saved/');
saved.link('agents/catalog/');
const catalog = JSON.parse(readFileSync('data/agent-catalog.json', 'utf8'));
for (const product of catalog) {
  directory.has(product.id);
  directory.has(product.name);
}
for (const file of readdirSync('data/agents').filter(name => name.endsWith('.json'))) {
  const a = agentSchema.parse(JSON.parse(readFileSync(join('data/agents', file), 'utf8').replace(/^\uFEFF/, '')));
  const root = 'agents/' + a.slug + '/';
  directory.link(root);
  directory.link(root + 'trends/');
  directory.link(root + 'trends/day/');
  directory.link(root + 'trends/half/');
  for (const period of Object.values(a.trends)) directory.has(period.summary);
  directory.bookmark(root);
  const sources = new Map(a.sources.map(s => [s.id, s.url]));
  function check(path, values, refs = [], save = true) {
    const p = page(root + path);
    p.link('agents/');
    p.link('agents/catalog/');
    [a.name, ...values].forEach(p.has);
    refs.forEach(id => p.link(sources.get(id)));
    if (save) { p.bookmark(root + path); saved.bookmark(root + path); saved.link(root + path); }
    return p;
  }
  const overview = check('', [a.summary, a.overviewTrend]);
  overview.has(catalog.find(item => item.slug === a.slug).id);
  for (const section of ['architecture', 'trends', 'topics', 'insights', 'sources']) overview.link(root + section + '/');
  check('sources/', [a.coverage], [...sources.keys()], false);
  for (const n of a.nodes) {
    const p = check(n.id === 'rules' ? 'architecture/' : 'architecture/' + n.id + '/', [n.how, n.tradeoff], n.refs);
    p.link(root + 'topics/' + n.topic + '/');
  }
  for (const [key, t] of Object.entries(a.trends)) {
    const refs = a.events.filter(e => t.events.includes(e.id)).flatMap(e => e.refs);
    const p = check(key === 'month' ? 'trends/' : 'trends/' + key + '/', [t.summary], [...t.refs, ...refs], false);
    t.events.forEach(id => p.link(root + 'events/' + id + '/'));
    if (key === 'month') {
      const selected = new Set(Object.values(a.trends).flatMap(trend => trend.events));
      a.events.filter(e => !selected.has(e.id)).forEach(e => p.link(root + 'events/' + e.id + '/'));
    }
  }
  for (const e of a.events) check('events/' + e.id + '/', [e.title, e.body], e.refs);
  const topics = check('topics/', a.topics.map(t => t.title), [], false);
  for (const t of a.topics) {
    topics.link(root + 'topics/' + t.id + '/');
    check('topics/' + t.id + '/', t.sections.map(s => s.text), t.refs);
  }
  check('insights/', [a.insight.criteria, a.insight.server], a.insight.refs);
}
console.log(`核心 Agent 共 ${count} 页，内容、证据、收藏和站内路径校验通过。`);
