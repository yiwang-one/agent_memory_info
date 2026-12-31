// 只检查构建产物中的页面、链接和版面结构，不读取研究数据或请求外部网站。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'parse5';
import config from '../astro.config.mjs';
import { questionIds, trackIds } from '../src/lib/observation-schema.mjs';

const site = new URL(config.base.replace(/\/$/, '') + '/', config.site);
const archive = 'agents/observe/';
const ranges = ['month', 'quarter', 'half'];
const tracks = new Set(trackIds.map(id => id.toLowerCase()));
const questions = new Set(questionIds.map(id => id.toLowerCase()));
const attr = (el, key) => el.attrs?.find(a => a.name === key)?.value;
const subdirs = route => readdirSync(join('dist', route), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
const anchors = new Map();
const articleLinks = new Set();
let count = 0;

function elements(root) {
  const nodes = [];
  function visit(el) {
    if (el.tagName) nodes.push(el);
    el.childNodes?.forEach(visit);
  }
  visit(root);
  return nodes;
}

function localTarget(url, context) {
  assert.ok(url.pathname.startsWith(site.pathname), context + ' 缺少站点基础路径');
  const path = decodeURIComponent(url.pathname.slice(site.pathname.length));
  assert.ok(!/[\\:\0]/.test(path) && !path.split('/').includes('..'), context + ' 路径无效');
  let file = join('dist', path);
  if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) file = join(file, 'index.html');
  assert.ok(statSync(file, { throwIfNoEntry: false })?.isFile(), context + ' 目标不存在');
  if (url.hash && file.endsWith('.html')) {
    if (!anchors.has(file)) {
      const nodes = elements(parse(readFileSync(file, 'utf8')));
      anchors.set(file, new Set(nodes.map(el => attr(el, 'id')).filter(Boolean)));
    }
    assert.ok(anchors.get(file).has(decodeURIComponent(url.hash.slice(1))), context + ' 锚点不存在');
  }
  return path.replace(/\/?$/, '/');
}

function page(route) {
  const file = join('dist', route, 'index.html');
  const nodes = elements(parse(readFileSync(file, 'utf8')));
  const tags = name => nodes.filter(el => el.tagName === name);
  assert.equal(tags('main').length, 1, file + ' 应有一个正文区域');
  assert.equal(tags('h1').length, 1, file + ' 应有一个一级标题');
  const main = new Set(elements(tags('main')[0]));
  const links = new Map();
  const external = new Set();
  for (const el of tags('a')) {
    const href = attr(el, 'href')?.trim();
    assert.ok(href && href !== '#', file + ' 存在空链接');
    const context = file + ' → ' + href;
    const url = new URL(href, new URL(route, site));
    assert.equal(url.protocol, 'https:', context + ' 应使用 HTTPS');
    if (url.origin === site.origin) {
      const target = localTarget(url, context);
      if (main.has(el)) links.set(el, target);
    } else if (main.has(el)) {
      external.add(url.href);
    }
  }
  count++;
  const paths = new Set(links.values());
  return {
    paths, external,
    bookmark: tags('button').find(el => attr(el, 'data-item')),
    link: target => assert.ok(paths.has(target), file + ' 正文缺少链接 ' + target),
    panel(range) {
      const panels = [...main].filter(el => attr(el, 'data-range') === range);
      assert.equal(panels.length, 1, file + ' 应有一个趋势面板 ' + range);
      return new Set(elements(panels[0]).map(el => links.get(el)).filter(Boolean));
    },
  };
}

function article(route) {
  const { paths, external, bookmark } = page(route);
  const path = new URL(route, site).pathname;
  articleLinks.add(path);
  assert.ok(bookmark && attr(bookmark, 'data-item') === path, route + ' 应收藏固定日期地址');
  assert.ok(external.size, route + ' 正文缺少外部来源');
  assert.ok([...paths].some(path => /^agents\/(?!observe\/|catalog\/|saved\/)[a-z0-9-]+\/$/.test(path)),
    route + ' 正文缺少产品档案链接');
}

function edition(route) {
  const groups = new Map();
  for (const group of subdirs(route)) {
    assert.ok([...ranges, 'news', 'questions'].includes(group), route + ' 未知栏目 ' + group);
    const ids = subdirs(route + group);
    if (group === 'questions') {
      assert.deepEqual(new Set(ids), questions, route + ' 长期问题页不完整');
    } else if (group !== 'news') {
      assert.ok(ids.length >= 3 && ids.length <= 5, route + group + ' 应有 3 至 5 个趋势页');
    }
    const pages = new Set();
    for (const id of ids) {
      if (group === 'news') assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, route + ' 重点标识无效');
      if (ranges.includes(group)) assert.ok(tracks.has(id), route + group + ' 趋势标识无效 ' + id);
      const path = route + group + '/' + id + '/';
      article(path);
      pages.add(path);
    }
    groups.set(group, pages);
  }
  for (const key of [...ranges, 'questions']) assert.ok(groups.has(key), route + ' 缺少栏目 ' + key);
  return groups;
}

function overview(route, groups) {
  const p = page(route);
  if (route === 'agents/') p.link(archive);
  for (const paths of groups.values()) paths.forEach(p.link);
  for (const range of ranges) {
    const links = p.panel(range);
    for (const path of groups.get(range)) assert.ok(links.has(path), route + ' 趋势面板缺少链接 ' + path);
  }
}

const index = page(archive);
const dates = subdirs(archive);
assert.ok(dates.length, archive + ' 缺少固定日期的观察页');
for (const date of dates) {
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/, '往期目录日期无效 ' + date);
  const route = archive + date + '/';
  index.link(route);
  const groups = edition(route);
  overview(route, groups);
  if (date === dates.at(-1)) overview('agents/', groups);
}
const saved = parse(readFileSync(join('dist', 'agents', 'saved', 'index.html'), 'utf8'));
const template = elements(saved).find(el => attr(el, 'data-observations'));
assert.ok(template?.content, '缺少技术观察收藏模板');
assert.ok(!elements(template.content).some(el => el.tagName === 'script'), '收藏脚本不能放在惰性模板里');
const savedLinks = JSON.parse(attr(template, 'data-observations')).map(([path]) => path);
assert.deepEqual(new Set(savedLinks), articleLinks, '观察收藏索引须与所有历史文章对应');
console.log('技术观察共 ' + dates.length + ' 期、' + count + ' 页，趋势面板、长期问题、来源、收藏和站内路径校验通过。');
