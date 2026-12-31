import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { serviceSlugs, subjectIds, validateResearch } from '../src/lib/research-schema.mjs';
import { importResearch } from './import-research.mjs';

const date = '2024-03-01';
const before = '2024-02-29';
const logger = { log() {} };
const source = { label: '来源', url: 'https://example.org/a' };
const report = { date, title: '标题', summary: '摘要', coverage: '范围', yesterday: '昨日' };
const key = '2024/02/a.1';

function sample() {
  const services = serviceSlugs.map(slug => ({
    slug, name: slug, vendor: '厂商', date, kind: '托管', intro: '介绍', verdict: '判断',
    yesterday: '昨日', month: '近月', business: '商业', limits: '局限',
    architecture: ['甲', '乙', '丙'].map(stage => ({ ...source, stage, text: '机制' })),
    adoptions: [{
      ...source, agent: 'A', agentSlug: 'a', level: '官方可选', use: '使用', scale: '未披露', scaleUrl: '',
    }],
    metrics: [{ ...source, type: '产品规模', value: '未披露', scope: '范围' }],
    opportunities: ['一', '二'].map(title => ({ title, hypothesis: '假设', test: '验证' })),
    sources: [source, { ...source, url: 'https://example.org/b' }],
  }));
  const targets = serviceSlugs.slice(0, 3);
  const overview = {
    ...report, month: '月', watch: [],
    signals: targets.map(slug => ({ ...source, title: slug, text: '正文', services: [slug] })),
    bets: targets.map(slug => ({
      title: slug, buyer: '买方', workload: '负载', test: '测试', stop: '条件', services: [slug],
    })),
  };
  const subjects = { date, classes: { [key]: 'R01' } };
  const papers = {
    ...report, latest: ['p-0'], hot: ['p-1'],
    papers: subjectIds.map((subject, i) => ({
      id: 'p-' + i, title: '论文', name: '名称', subject, published: before,
      authors: '作者', url: 'https://example.org/' + i, reason: '理由', problem: '问题',
      novelty: '创新', result: '结果', limit: '局限', landing: '落地', code: '', product: '',
      exercise: '练习', services: [],
    })),
    trends: ['month', 'month', 'half', 'half'].map((period, i) => ({
      period, subject: subjectIds[i], title: '主题', why: '原因', next: '信号', papers: ['p-' + i],
    })),
  };
  return { services, overview, subjects, papers };
}

test('完整校验保留输入顺序与内容，允许旧档案、独立核验日和空的外部 Agent 标识', () => {
  const data = sample();
  data.services[1].date = before;
  data.services[2].adoptions = [];
  data.services.reverse();
  data.services[0].adoptions.push({
    ...data.services[0].adoptions[0], agent: 'B', agentSlug: '', scale: '2024 年 2 次', scaleUrl: source.url,
  });
  data.papers.date = data.subjects.date = '2024-03-02';
  assert.deepEqual(validateResearch(data, ['a']), data);
});

test('拒绝无效日期、枚举、数量、空白、额外字段、重复关系与不配对的规模来源', () => {
  for (const mutate of [
    s => s.date = '2023-02-29', s => s.date = '2024-03-02', s => s.kind = '其他',
    s => s.name = '  ', s => s.extra = 'x', s => s.architecture.pop(),
    s => s.architecture[0].stage = s.architecture[1].stage, s => s.opportunities.pop(),
    s => s.sources.pop(), s => s.metrics[0].type = '未知',
    s => s.adoptions.push({ ...s.adoptions[0], agentSlug: '' }),
    s => s.adoptions.push({ ...s.adoptions[0], agent: 'B' }),
    s => s.adoptions[0].agentSlug = 'unknown', s => s.adoptions[0].level = '兼容',
    s => s.adoptions[0].scale = '2024 年 2 次', s => s.adoptions[0].scaleUrl = source.url,
    s => Object.assign(s.adoptions[0], { scale: '2024 年节省 50% 成本', scaleUrl: source.url }),
    s => Object.assign(s.adoptions[0], { scale: '50 万次', scaleUrl: source.url }),
  ]) {
    const data = sample();
    mutate(data.services[0]);
    assert.throws(() => validateResearch(data, ['a']), String(mutate));
  }
});

test('论文与服务的列表、引用、日期、趋势周期、索引路径和外链', () => {
  for (const mutate of [
    d => d.services.pop(), d => d.services[1] = d.services[0], d => d.overview.bets.pop(),
    d => d.overview.signals[0].services = [], d => d.overview.signals[0].services = ['unknown'],
    d => d.papers.papers[0].services = ['unknown'], d => d.papers.papers[0].published = date,
    d => d.papers.papers[0].id = 'p-1', d => d.papers.papers[0].subject = 'R09',
    d => d.papers.latest.push('p-0'), d => d.papers.hot.push('missing'),
    d => d.papers.trends[0].period = 'half', d => d.papers.trends[0].papers = ['missing'],
    d => d.subjects.date = before, d => d.subjects.classes = {},
    d => d.subjects.classes['../escape'] = 'R01', d => d.subjects.classes[key + '.md'] = 'R01',
    d => d.subjects.classes[key] = 'R00', d => d.papers.papers[0].code = 'javascript:alert(1)',
    ...['http://example.org', 'https://a.local', 'https://a:b@example.org', 'https://example.org/?token=x',
      'https://127.0.0.1', 'https://...', 'https:///example.org', 'https://a..org'].map(url =>
      d => d.papers.papers[0].url = url),
  ]) {
    const data = sample();
    mutate(data);
    assert.throws(() => validateResearch(data, ['a']), String(mutate));
  }
});

function fixture(t) {
  const base = realpathSync(tmpdir());
  const root = mkdtempSync(join(base, 'yishu-research-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), base);
    assert.ok(basename(root).startsWith('yishu-research-'));
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const drafts = join(root, '.state', 'research');
  const previous = join(drafts, 'previous');
  const output = join(root, 'data', 'research');
  const library = join(root, 'src', 'content', 'papers', '2024', '02');
  mkdirSync(join(drafts, 'services'), { recursive: true });
  mkdirSync(join(root, 'data'));
  mkdirSync(library, { recursive: true });
  writeFileSync(join(root, 'data', 'agent-catalog.json'), '[{"slug":"a"}]');
  writeFileSync(join(library, 'a.1.md'), '\uFEFF---\r\nstatus: "published"\r\n---\r\n测试');
  writeFileSync(join(library, 'draft.md'), '---\nstatus: draft\n---\nstatus: published');
  const run = (...args) => importResearch(root, args, logger);
  const write = (path, value) => writeFileSync(join(drafts, path), '\uFEFF' + JSON.stringify(value, null, 2) + '\r\n');
  const data = sample();
  function save() {
    for (const item of data.services) write('services/' + item.slug + '.json', item);
    write('services.json', data.overview);
    write('papers.json', data.papers);
    write('subjects.json', data.subjects);
  }
  save();
  return { root, drafts, previous, output, library, run, data, save };
}

function bytes(folder) {
  const files = readdirSync(folder, { recursive: true }).filter(name => name.endsWith('.json'));
  return Object.fromEntries(files.map(name => [name, readFileSync(join(folder, name))]));
}

test('预检不写盘，原字节接收，临时文件不接收，重复导入不创建备份，检查不依赖草稿', t => {
  const { drafts, output, previous, run } = fixture(t);
  const expected = bytes(drafts);
  writeFileSync(join(drafts, 'extra.json'), 'unrelated');
  writeFileSync(join(drafts, 'services', 'test.json'), 'unrelated');
  assert.equal(run('--dry-run'), 0);
  assert.ok(!existsSync(output));
  assert.equal(run(), 0);
  assert.deepEqual(bytes(output), expected);
  run();
  assert.ok(!existsSync(previous));
  renameSync(drafts, drafts + '-offline');
  assert.equal(run('--check'), 0);
});

test('可分次首次导入和更新，拒绝文件日期倒退，另一模块字节不变，整包备份', t => {
  const { output, previous, run, data, save } = fixture(t);
  run('--part', 'services');
  assert.equal(run('--check', '--part', 'services'), 0);
  assert.throws(() => run('--check'));
  data.services[0].name = '忽略的修改';
  save();
  const initial = bytes(output);
  run('--part', 'papers', '--dry-run');
  run('--part', 'papers');
  const original = bytes(output);
  assert.deepEqual(original[join('services', 'mem0.json')], initial[join('services', 'mem0.json')]);
  const [backup] = readdirSync(previous);
  assert.deepEqual(bytes(join(previous, backup)), initial);
  data.papers.title = '另一项修改';
  data.services[0].date = before;
  save();
  assert.throws(() => run('--part', 'services'), /回退/);
  assert.throws(() => run('--dry-run'), /回退/);
  assert.deepEqual(bytes(output), original);
  data.services[0].date = date;
  save();
  run('--part', 'services');
  const result = bytes(output);
  assert.deepEqual(result['papers.json'], original['papers.json']);
  assert.notDeepEqual(result[join('services', 'mem0.json')], initial[join('services', 'mem0.json')]);
  assert.equal(run('--check'), 0);
});

test('增量发布的论文在构建时告警，交付时必须分类，服务可独立更新', t => {
  const { root, library, run, data, save } = fixture(t);
  run();
  writeFileSync(join(library, 'b.mdx'), '---\nstatus: published\n---\n');
  const warnings = [];
  const log = { log() {}, warn(message) { warnings.push(message); } };
  assert.equal(importResearch(root, ['--check'], log), 0);
  assert.equal(importResearch(root, ['--part', 'papers', '--check'], log), 0);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /1 篇已发布论文待分类.*2024\/02\/b/);
  assert.throws(() => run('--dry-run'), /缺少已发布论文/);
  assert.throws(() => run(), /缺少已发布论文/);
  assert.throws(() => run('--part', 'papers'), /缺少已发布论文/);
  data.services[0].name = '更新';
  save();
  assert.equal(run('--part', 'services'), 0);
  assert.equal(importResearch(root, ['--part', 'services', '--check'], log), 0);
  data.subjects.classes['2024/02/b'] = 'R02';
  save();
  run('--part', 'papers');
  assert.equal(importResearch(root, ['--check'], log), 0);
  assert.equal(warnings.length, 2);
  data.subjects.classes['2024/02/draft'] = 'R02';
  save();
  assert.throws(() => run('--dry-run'), /未发布/);
});

test('构建仍拒绝悬空分类，以及已分类和未分类的重复路径', t => {
  const { library, run } = fixture(t);
  run();
  const content = '---\nstatus: published\n---\n';
  writeFileSync(join(library, 'a.1.mdx'), content);
  assert.throws(() => run('--check'), /论文键重复/);
  unlinkSync(join(library, 'a.1.mdx'));
  writeFileSync(join(library, 'b.md'), content);
  writeFileSync(join(library, 'b.mdx'), content);
  assert.throws(() => run('--check'), /论文键重复/);
  assert.throws(() => run('--dry-run'), /论文键重复/);
  unlinkSync(join(library, 'b.mdx'));
  unlinkSync(join(library, 'a.1.md'));
  assert.throws(() => run('--check'), /未发布或不存在/);
});

test('导读可积累超过 12 篇并按原 id 修订，替换或删除旧 id 均被拒绝', t => {
  const { run, data, save, output } = fixture(t);
  const papers = data.papers.papers;
  const last = papers.pop();
  assert.throws(() => validateResearch(data, ['a']));
  papers.push(last);
  run();
  for (let i = 8; i < 13; i++) {
    papers.push({ ...last, id: 'p-' + i, url: 'https://example.org/' + i });
  }
  papers[0].name = '更正标题';
  save();
  assert.equal(run('--dry-run'), 0);
  assert.equal(run('--part', 'papers'), 0);
  assert.equal(run('--check'), 0);
  const original = bytes(output);
  const stored = JSON.parse(original['papers.json'].toString().replace(/^\uFEFF/, '')).papers;
  assert.equal(stored.length, 13);
  assert.equal(stored[0].name, '更正标题');
  papers[12].id = 'p-new';
  save();
  assert.throws(() => run('--dry-run'), /保留.*p-12/);
  assert.throws(() => run('--part', 'papers'), /保留.*p-12/);
  papers.pop();
  save();
  assert.throws(() => run(), /保留.*p-12/);
  assert.deepEqual(bytes(output), original);
  assert.equal(run('--part', 'services'), 0);
});

test('拒绝非法参数、缺件、错名、非 UTF-8、锁冲突和意外正式文件', t => {
  const { drafts, output, run, save } = fixture(t);
  for (const args of [['--part'], ['--part', 'unknown'], ['--part', 'constructor'], ['--check', '--dry-run'], ['x']]) {
    assert.throws(() => run(...args), /用法/);
  }
  const lock = join(drafts, '.import.lock');
  writeFileSync(lock, '');
  assert.throws(() => run(), /接收锁/);
  unlinkSync(lock);
  const file = join(drafts, 'services', 'mem0.json');
  unlinkSync(file);
  assert.throws(() => run(), /缺少文件/);
  writeFileSync(file, '{"slug":"zep"}');
  assert.throws(() => run(), /文件名/);
  writeFileSync(file, Buffer.from([255, 0]));
  assert.throws(() => run(), /UTF-8/);
  assert.ok(!existsSync(output));
  save();
  run();
  writeFileSync(join(output, 'note.txt'), '保留');
  assert.throws(() => run('--part', 'papers'), /未知文件/);
  assert.equal(readFileSync(join(output, 'note.txt'), 'utf8'), '保留');
});

test('Windows 遇到瞬时目录占用时有限重试', { skip: process.platform !== 'win32' }, t => {
  const { root, run } = fixture(t);
  let attempts = 0;
  const busyOnce = (from, to) => {
    if (++attempts === 1) throw Object.assign(Error('占用'), { code: 'EPERM' });
    renameSync(from, to);
  };
  assert.equal(importResearch(root, [], logger, busyOnce), 0);
  assert.ok(attempts >= 2 && attempts <= 5);
  assert.equal(run('--check'), 0);
});

test('Windows 子目录持续被占用时回退到文件替换并在中途失败时恢复', { skip: process.platform !== 'win32' }, t => {
  const { root, run, output, drafts, data, save } = fixture(t);
  let fail = false;
  const busyDir = (from, to) => {
    if (!from.endsWith('.json')) throw Object.assign(Error('目录占用'), { code: 'EPERM' });
    if (fail && basename(from) === 'papers.json') throw Error('模拟论文写入失败');
    renameSync(from, to);
  };
  assert.equal(importResearch(root, [], logger, busyDir), 0);
  const original = bytes(output);
  data.papers.title = '复核';
  data.overview.title = '修改';
  save();
  fail = true;
  assert.throws(() => importResearch(root, [], logger, busyDir), /模拟论文写入失败/);
  assert.deepEqual(bytes(output), original);
  assert.ok(!readdirSync(drafts).some(name => name.startsWith('.')));
  fail = false;
  assert.equal(importResearch(root, [], logger, busyDir), 0);
  assert.notDeepEqual(bytes(output), original);
  assert.equal(run('--check'), 0);
});

test('Windows 回滚一项失败仍撤销其他项，恢复记录阻止混版检查和接收', { skip: process.platform !== 'win32' }, t => {
  const { root, output, drafts, run, data, save } = fixture(t);
  run();
  const original = bytes(output);
  data.overview.title = '新观察';
  data.services[0].name = '新档案';
  data.papers.title = '新论文';
  save();
  let reverting = false;
  const fail = (from, to) => {
    assert.ok(from.endsWith('.json'), '存量目录不能搬走');
    if (basename(from) === 'papers.json') {
      reverting = true;
      throw Error('写入失败');
    }
    if (reverting && basename(from) === 'mem0.json') throw Error('回滚失败');
    renameSync(from, to);
  };
  assert.throws(() => importResearch(root, [], logger, fail), /自动还原失败/);
  const marker = join(drafts, '.recovery-required.json');
  const record = JSON.parse(readFileSync(marker, 'utf8'));
  assert.equal(record.output, output);
  assert.deepEqual(bytes(record.backup), original);
  assert.deepEqual(bytes(output)['services.json'], original['services.json']);
  for (const args of [[], ['--dry-run'], ['--check'], ['--part', 'services']]) {
    assert.throws(() => run(...args), /未完成的研究资料还原/);
  }
  const name = join('services', 'mem0.json');
  writeFileSync(join(output, name), readFileSync(join(record.backup, name)));
  assert.deepEqual(bytes(output), original);
  unlinkSync(marker);
  assert.equal(run('--check'), 0);
});

test('Windows 临时目录残留只发警告，不覆盖接收结果', { skip: process.platform !== 'win32' }, t => {
  const { root, run, data, save } = fixture(t);
  run();
  data.papers.title = '修订稿';
  save();
  const warnings = [];
  const hold = (from, to) => {
    writeFileSync(join(dirname(from), 'held.tmp'), '');
    renameSync(from, to);
  };
  assert.equal(importResearch(root, [], { log() {}, warn(text) { warnings.push(text); } }, hold), 0);
  assert.match(warnings[0], /临时目录尚未清理/);
  assert.equal(run('--check'), 0);
});

test('替换失败自动还原原版、清理中间目录与接收锁', t => {
  const { root, drafts, output, run, data, save } = fixture(t);
  run();
  const original = bytes(output);
  data.papers.title = '修改';
  save();
  const fail = (from, to) => {
    if (basename(from).startsWith('.incoming-') || basename(from) === 'papers.json') throw Error('模拟换入失败');
    renameSync(from, to);
  };
  assert.throws(() => importResearch(root, [], logger, fail), /模拟换入失败/);
  assert.deepEqual(bytes(output), original);
  assert.ok(!readdirSync(drafts).some(name => name.startsWith('.')));
  assert.equal(run(), 0);
});
