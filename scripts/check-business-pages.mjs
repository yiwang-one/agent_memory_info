// 仅验收商业页面的静态结构、期次与引用，不读取正文做判断，不请求外部网站。
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'parse5';
import config from '../astro.config.mjs';

const site = new URL(config.base.replace(/\/$/, '') + '/', config.site);
const revision = process.env.GITHUB_SHA;
const read = key => JSON.parse(readFileSync(join('data/business', key + '.json'), 'utf8').replace(/^\uFEFF/, ''));
const { date, partners, highlights, watch } = read('overview');
const companies = ['china', 'global-a', 'global-b'].flatMap(key => {
  const group = read(key);
  assert.equal(group.date, date, key + ' 与商业观察期次不一致');
  return group.companies;
});
const sections = ['companies', 'customers', 'funding', 'timeline'];
const route = key => 'business/' + key + '/';
const attr = (el, name) => el.attrs?.find(a => a.name === name)?.value;
const anchors = new Map();

function elements(root) {
  const nodes = [];
  function visit(node) {
    if (node.tagName) nodes.push(node);
    node.childNodes?.forEach(visit);
  }
  visit(root);
  return nodes;
}

function html(file) {
  const nodes = elements(parse(readFileSync(file, 'utf8')));
  anchors.set(file, new Set(nodes.map(el => attr(el, 'id')).filter(Boolean)));
  return nodes;
}

function target(url, context) {
  assert.equal(url.protocol, 'https:', context + ' 应使用 HTTPS');
  if (url.origin !== site.origin) return url.href;
  assert.ok(url.pathname.startsWith(site.pathname), context + ' 缺少站点基础路径');
  const path = decodeURIComponent(url.pathname.slice(site.pathname.length));
  assert.ok(!/[\\:\0]/.test(path) && !path.split('/').includes('..'), context + ' 路径无效');
  let file = join('dist', path);
  const directory = statSync(file, { throwIfNoEntry: false })?.isDirectory();
  if (directory) file = join(file, 'index.html');
  assert.ok(statSync(file, { throwIfNoEntry: false })?.isFile(), context + ' 目标不存在');
  if (url.hash && url.hash.toLowerCase() !== '#top' && file.endsWith('.html')) {
    if (!anchors.has(file)) html(file);
    assert.ok(anchors.get(file).has(decodeURIComponent(url.hash.slice(1))), context + ' 锚点不存在');
  }
  return directory ? path.replace(/\/?$/, '/') : path;
}

function page(path) {
  const file = join('dist', path, 'index.html');
  const nodes = html(file);
  const mains = nodes.filter(el => el.tagName === 'main');
  assert.equal(mains.length, 1, file + ' 应有一个正文区域');
  const main = elements(mains[0]);
  assert.equal(main.filter(el => el.tagName === 'h1').length, 1, file + ' 应有一个一级标题');
  assert.deepEqual(main.map(el => attr(el, 'data-issue')).filter(v => v !== undefined), [date], file + ' 期次不符');
  if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) {
    const release = nodes.find(el => el.tagName === 'meta' && attr(el, 'name') === 'yishu-release');
    assert.equal(release && attr(release, 'content'), revision, file + ' 部署版本不符');
  }
  const base = new URL(path, site);
  const links = new Map();
  for (const el of nodes.filter(el => el.tagName === 'a')) {
    const href = attr(el, 'href')?.trim();
    assert.ok(href && href !== '#', file + ' 存在空链接');
    links.set(el, target(new URL(href, base), file + ' → ' + href));
  }
  const body = new Set(main.map(el => links.get(el)).filter(Boolean));
  return {
    link: ref => assert.ok(body.has(ref), file + ' 正文缺少链接 ' + ref),
    rows(key, expected) {
      const slugs = main.map(el => attr(el, key)).filter(v => v !== undefined);
      // 保留重复项，同一公司有多笔融资或多条客户记录时须逐条呈现。
      assert.deepEqual(slugs.sort(), expected.sort(), file + ' ' + key + ' 条数或所属公司不符');
      return slugs.length;
    },
  };
}

const home = page('business/');
sections.forEach(key => home.link(route(key)));
partners.forEach(slug => home.link(route(slug)));
for (const entry of [...highlights, ...watch]) home.link(new URL(entry.url).href);
const directory = page(route('companies'));
directory.rows('data-company', companies.map(c => c.slug));
const customers = page(route('customers')).rows('data-customer', companies.flatMap(c => c.customers.map(() => c.slug)));
const funding = page(route('funding')).rows('data-funding', companies.flatMap(c => c.funding.map(() => c.slug)));
page(route('timeline')).rows('data-activity', companies.flatMap(c => [...c.events, ...c.funding].map(() => c.slug)));
for (const company of companies) {
  assert.match(company.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, '公司标识无效');
  assert.ok(!sections.includes(company.slug), '公司标识与商业栏目冲突：' + company.slug);
  const path = route(company.slug);
  directory.link(path);
  const detail = page(path);
  for (const evidence of [...company.sales, ...company.customers, ...company.funding, ...company.events, company.opportunity]) {
    detail.link(new URL(evidence.url).href);
    if (evidence.scaleUrl) detail.link(new URL(evidence.scaleUrl).href);
  }
  for (const product of company.products) {
    detail.link(new URL(product.url).href);
    if (product.service) detail.link('services/' + product.service + '/');
  }
}
console.log('商业动态 ' + date + ' · 公司 ' + companies.length + ' 家、客户记录 ' + customers +
  ' 条、融资记录 ' + funding + ' 条，期次、条数和链接校验通过。');
