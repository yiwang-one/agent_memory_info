import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { validateBusiness } from '../src/lib/business-schema.mjs';
import { importBusiness } from './import-business.mjs';

const log = { log() {} };
const date = '2024-03-01';
const ref = { label: '测试来源', url: 'https://example.org/test' };
function company(slug, region) {
  return {
    slug, name: slug, region, location: '地区', kind: '创业公司', verified: date,
    profile: '介绍', verdict: '判断', limits: '限制',
    products: [{ ...ref, name: '产品', service: '', use: '用途' }],
    sales: [{ ...ref, type: '收费方式', fact: '事实' }],
    customers: [{
      ...ref, name: '测试客户', product: '产品', status: '试点', proof: '客户披露',
      use: '用途', payment: '未披露', scale: '未披露', scaleUrl: '',
    }],
    funding: ['2024-02', '2024-01-01'].map(day => ({
      ...ref, date: day, round: '轮次', amount: '未披露', investors: '未披露', scope: '范围',
    })),
    events: [{ ...ref, date: '2024-02-29', type: '经营', title: '事件', impact: '影响' }],
    opportunity: { ...ref, title: '机会', scenario: '场景', pilot: '测试', stop: '停止条件' },
  };
}
function sample() {
  const group = (prefix, region) => ({ date, companies: [1, 2, 3].map(i => company(prefix + i, region)) });
  const partners = ['cn1', 'a1', 'b1'];
  return {
    china: group('cn', '国内'), globalA: group('a', '海外'), globalB: group('b', '海外'),
    overview: {
      date, title: '标题', summary: '摘要', yesterday: '昨日', month: '近月', coverage: '范围', partners, watch: [],
      highlights: partners.map(slug => ({ ...ref, title: slug, text: '依据', companies: [slug] })),
    },
  };
}

test('公司分组、引用、核验日期和原稿顺序', () => {
  const doc = sample();
  const first = doc.china.companies[0];
  first.customers = first.events = first.funding = [];
  first.verified = '2023-01-01';
  first.products[0].service = 'mem0';
  Object.assign(doc.globalB.companies[0].customers[0], {
    scale: '2024 年 50 次调用', scaleUrl: ref.url, payment: '已公开付费',
  });
  assert.deepEqual(validateBusiness(doc), doc);
  for (const change of [
    d => d.china.companies.pop(), d => d.globalB.companies[0].region = '国内',
    d => d.globalA.companies[0].slug = 'cn1', d => d.globalB.date = '2024-02-29',
    d => d.overview.highlights.pop(), d => d.overview.highlights[0].companies = [],
    d => d.overview.highlights[0].companies = ['missing'], d => d.overview.partners.push('a1'),
    d => d.overview.partners = ['a1', 'b2', 'missing'], d => d.overview.extra = 1,
    d => d.overview.coverage = '待补 global-b.json',
    d => d.china.companies[1].limits = '见 .state/business/',
  ]) {
    const invalid = sample();
    change(invalid);
    assert.throws(() => validateBusiness(invalid), String(change));
  }
});

test('公司标识不能占用站点路径或 Windows 设备名，只拦截完整保留名', () => {
  const devices = ['com', 'lpt'].flatMap(prefix => Array.from({ length: 9 }, (_, i) => prefix + (i + 1)));
  const doc = sample();
  for (const name of ['companies', 'customers', 'funding', 'timeline', 'index', 'con', 'prn', 'aux', 'nul', ...devices]) {
    doc.china.companies[2].slug = name;
    assert.throws(() => validateBusiness(doc), /保留路径或 Windows 设备名/);
  }
  for (const name of ['companies-lab', 'index-2', 'aux-tech', 'com10', 'lpt12']) {
    doc.china.companies[2].slug = name;
    assert.deepEqual(validateBusiness(doc), doc);
  }
});

test('同一公司的完全重复记录会被拒绝，字段顺序无关，实质更正和不同公司的记录均保留', () => {
  for (const [field, change] of [
    ['funding', { amount: '更正金额' }], ['events', { impact: '补充影响' }], ['customers', { status: '生产使用' }],
  ]) {
    const doc = sample();
    const rows = doc.globalA.companies[0][field];
    const copy = Object.fromEntries(Object.entries(rows.at(-1)).reverse());
    rows.push(copy);
    assert.throws(() => validateBusiness(doc), /记录完全重复/);
    Object.assign(copy, change);
    assert.deepEqual(validateBusiness(doc), doc);
  }
});

test('拒绝无效产品、客户、来源、规模、日期和融资顺序', () => {
  for (const change of [
    c => c.verified = '2024-03-02', c => c.slug = 'bad/slug', c => c.kind = '未知',
    c => c.profile = ' ', c => c.products.pop(), c => c.products[0].service = 'unknown',
    c => c.products.push(c.products[0]), c => c.sales.pop(), c => c.sales[0].type = '价格',
    c => c.customers[0].product = '公司没有的产品', c => c.customers[0].status = '适配',
    c => c.customers[0].proof = '传言', c => c.customers[0].payment = '付费',
    c => c.customers[0].scale = '2024 年 30 次', c => c.customers[0].scaleUrl = ref.url,
    ...['2024 年 90%', '100 次', '2024 年 100 名测试样本'].map(scale =>
      c => Object.assign(c.customers[0], { scale, scaleUrl: ref.url })),
    c => c.funding.reverse(), c => c.funding[0].date = '2024-03', c => c.events[0].date = '2023-02-29',
    c => c.events[0].date = date, c => c.events[0].type = '融资', c => c.events[0].extra = '错误',
    ...['http://example.org', 'https://localhost', 'https://a.local', 'https://127.0.0.1',
      'https://a:b@example.org', 'https://example.org/?access_token=x', 'https://example.org/?utm_source=x']
      .map(url => c => c.opportunity.url = url),
  ]) {
    const doc = sample();
    change(doc.china.companies[0]);
    assert.throws(() => validateBusiness(doc), String(change));
  }
});

function fixture(t) {
  const base = realpathSync(tmpdir());
  const root = mkdtempSync(join(base, 'yishu-business-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), base);
    assert.ok(basename(root).startsWith('yishu-business-'));
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const drafts = join(root, '.state', 'business');
  const previous = join(drafts, 'previous');
  const output = join(root, 'data', 'business');
  mkdirSync(drafts, { recursive: true });
  mkdirSync(join(root, 'data'));
  const data = sample();
  const run = (...args) => importBusiness(root, args, log);
  const save = () => {
    const names = { china: 'china', globalA: 'global-a', globalB: 'global-b', overview: 'overview' };
    for (const [key, file] of Object.entries(names)) {
      writeFileSync(join(drafts, file + '.json'), '\uFEFF' + JSON.stringify(data[key], null, 2) + '\r\n');
    }
  };
  save();
  return { root, drafts, output, previous, data, save, run };
}
const bytes = folder => Object.fromEntries(readdirSync(folder).map(name => [name, readFileSync(join(folder, name))]));

test('只验草稿不写入，原字节交付和同版幂等，正式检查不依赖草稿', t => {
  const { drafts, output, previous, run } = fixture(t);
  const original = bytes(drafts);
  writeFileSync(join(drafts, 'tmp.json'), '忽略');
  assert.equal(run('--dry-run'), 0);
  assert.ok(!existsSync(output));
  assert.equal(run(), 0);
  assert.deepEqual(bytes(output), original);
  assert.equal(run(), 0);
  assert.ok(!existsSync(previous));
  renameSync(drafts, drafts + '-offline');
  assert.equal(run('--check'), 0);
});

test('公司可以新增，稳定标识、期次和核验日不回退，保留完整前版', t => {
  const { output, previous, run, data, save } = fixture(t);
  run();
  const first = bytes(output);
  data.china.companies.push(company('new', '国内'));
  save();
  assert.equal(run(), 0);
  assert.deepEqual(bytes(join(previous, readdirSync(previous)[0])), first);
  const second = bytes(output);
  data.china.companies.pop();
  save();
  assert.throws(() => run('--dry-run'), /稳定标识/);
  assert.throws(() => run(), /稳定标识/);
  data.china.companies.push({ ...company('new', '国内'), verified: '2024-02-29', events: [] });
  save();
  assert.throws(() => run(), /核验日期回退/);
  for (const group of Object.values(data)) {
    group.date = '2024-02-29';
    for (const item of group.companies ?? []) Object.assign(item, { verified: group.date, events: [] });
  }
  save();
  assert.throws(() => run(), /观察日期回退/);
  assert.deepEqual(bytes(output), second);
});

test('非法参数、接收锁、损坏或缺失文件、正式目录未知文件', t => {
  const { drafts, output, save, run } = fixture(t);
  assert.throws(() => run('--check', '--dry-run'), /用法/);
  assert.throws(() => run('--part'), /用法/);
  const lock = join(drafts, '.import.lock');
  writeFileSync(lock, '');
  assert.throws(() => run(), /接收锁/);
  unlinkSync(lock);
  const bad = join(drafts, 'china.json');
  unlinkSync(bad);
  assert.throws(() => run(), /缺少文件/);
  writeFileSync(bad, Buffer.from([255]));
  assert.throws(() => run(), /UTF-8/);
  save();
  run();
  writeFileSync(join(output, 'other.md'), '保留');
  assert.throws(() => run('--check'), /未知文件/);
  assert.throws(() => run(), /未知文件/);
});

test('目录长期占用仍可逐文件换入，首次及更新中途失败均撤销', t => {
  const { root, drafts, output, data, save, run } = fixture(t);
  let fail = true;
  const move = (from, to) => {
    assert.ok(from.endsWith('.json'));
    if (fail && basename(from) === 'overview.json') throw Error('模拟换入失败');
    renameSync(from, to);
  };
  const apply = () => importBusiness(root, [], log, move);
  assert.throws(apply, /模拟换入失败/);
  assert.ok(!existsSync(output));
  fail = false;
  assert.equal(apply(), 0);
  const original = bytes(output);
  data.china.companies[0].name = '新名';
  data.overview.title = '新标题';
  save();
  fail = true;
  assert.throws(apply, /模拟换入失败/);
  assert.deepEqual(bytes(output), original);
  assert.ok(!readdirSync(drafts).some(name => name.startsWith('.')));
  assert.equal(run('--check'), 0);
});

test('Windows 短暂文件占用有限重试，临时目录清理失败仅告警', { skip: process.platform !== 'win32' }, t => {
  const { root, run } = fixture(t);
  const warnings = [];
  let attempts = 0;
  const busy = (from, to) => {
    if (++attempts === 1) throw Object.assign(Error('临时占用'), { code: 'EPERM' });
    writeFileSync(join(dirname(from), 'held.tmp'), '模拟占用');
    renameSync(from, to);
  };
  assert.equal(importBusiness(root, [], { log() {}, warn(message) { warnings.push(message); } }, busy), 0);
  assert.ok(attempts >= 5 && attempts <= 20);
  assert.match(warnings[0], /临时目录尚未清理/);
  assert.equal(run('--check'), 0);
});

test('回滚一项失败仍恢复其余项，故障标记阻止检查和接收', t => {
  const { root, drafts, output, data, save, run } = fixture(t);
  run();
  const original = bytes(output);
  data.china.companies[0].name = '修改';
  data.globalA.companies[0].name = '更新';
  data.overview.title = '标题变动';
  save();
  let undo = false;
  const move = (from, to) => {
    if (basename(from) === 'overview.json') {
      undo = true;
      throw Error('换入失败');
    }
    if (undo && basename(from) === 'global-a.json') throw Error('还原失败');
    renameSync(from, to);
  };
  assert.throws(() => importBusiness(root, [], log, move), /自动还原失败/);
  const marker = join(drafts, '.recovery-required.json');
  const record = JSON.parse(readFileSync(marker, 'utf8'));
  assert.deepEqual(bytes(record.backup), original);
  assert.deepEqual(bytes(output)['china.json'], original['china.json']);
  for (const args of [[], ['--check'], ['--dry-run']]) assert.throws(() => run(...args), /未完成/);
  writeFileSync(join(output, 'global-a.json'), original['global-a.json']);
  unlinkSync(marker);
  assert.equal(run('--check'), 0);
});
