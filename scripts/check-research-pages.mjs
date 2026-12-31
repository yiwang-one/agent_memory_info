// 只对照正式稿的日期、标识和引用验收静态页面，不联网，不改动研究内容。
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'parse5';
import config from '../astro.config.mjs';
import { serviceSlugs, subjectIds } from '../src/lib/research-schema.mjs';

const site = new URL(config.base.replace(/\/$/, '') + '/', config.site);
const read = key => JSON.parse(readFileSync(join('data/research', key + '.json'), 'utf8').replace(/^\uFEFF/, ''));
const attr = (el, key) => el.attrs?.find(a => a.name === key)?.value;
const anchors = new Map();
const revision = process.env.GITHUB_SHA;
const servicePath = slug => 'services/' + slug + '/';
const guidePath = id => 'papers/read/' + id + '/';
const libraryPath = id => 'papers/library/?subject=' + id;

function elements(root) {
  const nodes = [];
  function visit(el) {
    if (el.tagName) nodes.push(el);
    el.childNodes?.forEach(visit);
  }
  visit(root);
  return nodes;
}

function html(file) {
  const nodes = elements(parse(readFileSync(file, 'utf8')));
  anchors.set(file, new Set(nodes.map(el => attr(el, 'id')).filter(Boolean)));
  return nodes;
}

function localPath(url, context) {
  assert.ok(url.pathname.startsWith(site.pathname), context + ' 缺少站点基础路径');
  const path = decodeURIComponent(url.pathname.slice(site.pathname.length));
  assert.ok(!/[\\:\0]/.test(path) && !path.split('/').includes('..'), context + ' 路径无效');
  let file = join('dist', path);
  const directory = statSync(file, { throwIfNoEntry: false })?.isDirectory();
  if (directory) file = join(file, 'index.html');
  assert.ok(statSync(file, { throwIfNoEntry: false })?.isFile(), context + ' 目标不存在');
  // #top 是浏览器支持的回页首片段，无需同名元素。
  if (url.hash && url.hash.toLowerCase() !== '#top' && file.endsWith('.html')) {
    if (!anchors.has(file)) html(file);
    assert.ok(anchors.get(file).has(decodeURIComponent(url.hash.slice(1))), context + ' 锚点不存在');
  }
  return directory ? path.replace(/\/?$/, '/') : path;
}

function page(route, date) {
  const file = join('dist', route, 'index.html');
  const nodes = html(file);
  const mains = nodes.filter(el => el.tagName === 'main');
  assert.equal(mains.length, 1, file + ' 应有一个正文区域');
  const main = elements(mains[0]);
  assert.equal(main.filter(el => el.tagName === 'h1').length, 1, file + ' 应有一个一级标题');
  if (date) {
    assert.deepEqual(main.map(el => attr(el, 'data-issue')).filter(v => v !== undefined), [date], file + ' 期次不符');
  }
  if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) {
    const release = nodes.find(el => el.tagName === 'meta' && attr(el, 'name') === 'yishu-release');
    assert.equal(release && attr(release, 'content'), revision, file + ' 部署版本不符');
  }
  const links = new Map();
  const base = new URL(route, site);
  for (const el of nodes.filter(el => el.tagName === 'a')) {
    const href = attr(el, 'href')?.trim();
    assert.ok(href && href !== '#', file + ' 存在空链接');
    const url = new URL(href, base);
    assert.ok(['http:', 'https:'].includes(url.protocol), file + ' 存在无效链接协议');
    if (url.origin === site.origin) {
      const path = localPath(url, file + ' → ' + href);
      links.set(el, path + url.search);
    } else {
      links.set(el, url.href);
    }
  }
  const paths = nodes => new Set(nodes.map(el => links.get(el)).filter(Boolean));
  const body = paths(main);
  return {
    main, paths,
    link: path => assert.ok(body.has(path), file + ' 正文缺少链接 ' + path),
    group(key, id) {
      const groups = main.filter(el => attr(el, key) === id);
      assert.equal(groups.length, 1, file + ' 应有一个 ' + key + '=' + id);
      return paths(elements(groups[0]));
    },
  };
}

const { date: serviceDate } = read('services');
const overview = page('services/', serviceDate);
const { date, papers, latest, hot, trends } = read('papers');
overview.link('services/adoptions/');
overview.link('services/compare/');
page('services/compare/');
const adoptions = page('services/adoptions/', serviceDate);
const core = adoptions.group('id', 'core');
for (const product of JSON.parse(readFileSync('data/agent-catalog.json', 'utf8'))) {
  assert.ok(core.has('agents/' + product.slug + '/'), '核心 Agent 关系索引缺少 ' + product.slug);
}
const rows = adoptions.main.filter(el => attr(el, 'data-relation') !== undefined);
let relations = 0;
for (const slug of serviceSlugs) {
  const route = servicePath(slug);
  overview.link(route);
  const service = read('services/' + slug);
  const detail = page(route, service.date);
  for (const source of service.sources) detail.link(new URL(source.url).href);
  for (const paper of papers) if (paper.services.includes(slug)) detail.link(guidePath(paper.id));
  const cases = rows.filter(el => attr(el, 'data-relation') === slug).map(el =>
    new Set([...adoptions.paths(elements(el))].filter(path => !path.startsWith('services/'))));
  for (const item of service.adoptions) {
    if (item.agentSlug) {
      assert.ok(core.has('services/adoptions/?agent=' + item.agentSlug + '&service=' + slug), '核心 Agent 索引缺少接入关系');
    }
    const refs = new Set([new URL(item.url).href]);
    if (item.scaleUrl) refs.add(new URL(item.scaleUrl).href);
    if (item.agentSlug) refs.add('agents/' + item.agentSlug + '/');
    const match = cases.findIndex(paths => paths.size === refs.size && [...refs].every(ref => paths.has(ref)));
    assert.notEqual(match, -1, route + ' 接入记录缺少来源、规模证据或 Agent 链接');
    cases.splice(match, 1);
  }
  relations += service.adoptions.length;
}
assert.equal(rows.length, relations, '服务接入关系渲染数量不符');

const index = page('papers/', date);
const subjects = read('subjects');
const library = page('papers/library/', subjects.date);
index.link('papers/library/');
for (const id of ['month', 'half', 'latest', 'hot', 'guides']) {
  index.group('data-period', id);
}
for (const [id, refs] of Object.entries({ latest, hot, guides: papers.map(p => p.id) })) {
  const paths = index.group('id', id);
  assert.deepEqual([...paths].filter(path => path.startsWith('papers/read/')), refs.map(guidePath), id + ' 导读列表不符');
}
for (const period of ['month', 'half']) {
  index.group('id', period);
  trends.filter(t => t.period === period).forEach((trend, i) => {
    const key = period + '-' + (i + 1);
    const paths = index.group('id', key);
    assert.ok(paths.has(libraryPath(trend.subject)), key + ' 缺少方向链接');
    for (const id of trend.papers) assert.ok(paths.has(guidePath(id)), key + ' 缺少导读 ' + id);
  });
}
for (const paper of papers) {
  const route = guidePath(paper.id);
  const guide = page(route, date);
  guide.link(libraryPath(paper.subject));
  for (const slug of paper.services) guide.link(servicePath(slug));
  for (const ref of [paper.url, paper.code, paper.product].filter(Boolean)) {
    guide.link(new URL(ref).href);
  }
}

// 历史文章仅验收论文库中的分类归属和链接可达性，不要求旧模板具备新页面的标识。
const classes = Object.entries(subjects.classes);
for (const id of subjectIds) {
  index.link(libraryPath(id));
  library.link(libraryPath(id));
  const entries = classes.filter(([, subject]) => subject === id).map(([key]) => 'papers/' + key + '/');
  if (!entries.length) continue;
  const paths = library.group('data-subject', id);
  const archived = [...paths].filter(path => /^papers\/\d{4}\//.test(path));
  assert.deepEqual(new Set(archived), new Set(entries), id + ' 历史论文归类或链接不符');
}
console.log('记忆服务 ' + serviceSlugs.length + ' 份、接入关系 ' + relations + ' 条、论文导读 ' +
  papers.length + ' 篇、历史论文 ' + classes.length + ' 篇，期次、引用和站内链接校验通过。');
