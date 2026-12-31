import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { nodeIds } from '../src/lib/agent-schema.mjs';
import { importAgents } from './import-agents.mjs';

function fixture(slug = 'a') {
  const refs = ['ref'], summary = 'test', text = 'test', title = 'test';
  const trend = { summary, refs, events: [] };
  return {
    slug, name: 'test-' + slug, company: 'test', category: 'test', version: 'v1.9',
    updated: '2024-03-03', verifiedThrough: '2024-03-02', coverage: text,
    summary, architecture: text, overviewTrend: text,
    sources: [{ id: 'ref', title, label: text, url: 'https://example.org/' }],
    nodes: nodeIds.map(id => ({
      id, name: id, term: id, brief: text, question: text, how: text, tradeoff: text, refs, topic: 'one',
    })),
    events: [{ id: 'event', date: '2024-03-01', version: 'v1.9', title, summary, body: text, refs }],
    trends: { day: trend, month: trend, half: trend },
    topics: ['one', 'two', 'three'].map(id => ({
      id, title, label: text, lead: text, sections: Array(3).fill({ title, text }), refs,
    })),
    insight: { title, lead: text, scenario: text, groups: [{ name: text, text }], criteria: text, server: text, refs },
  };
}

function sandbox(t) {
  const temp = realpathSync(tmpdir());
  const root = mkdtempSync(join(temp, 'yishu-import-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), temp);
    assert.ok(basename(root).startsWith('yishu-import-'));
    rmSync(root, { recursive: true });
  });
  const drafts = join(root, '.state', 'agents');
  const output = join(root, 'data', 'agents');
  mkdirSync(drafts, { recursive: true });
  mkdirSync(dirname(output));
  writeFileSync(join(root, 'data', 'agent-catalog.json'), JSON.stringify(['a', 'b'].map((slug, i) => ({
    id: 'AG-0' + (i + 1), slug, name: 'test-' + slug, category: 'test',
  }))));
  const logs = [];
  const print = line => logs.push(line);
  return {
    drafts, output, logs,
    dest: join(output, 'a.json'),
    backup: join(drafts, 'previous', 'a.json'),
    put: (data, slug = 'a') => writeFileSync(join(drafts, slug + '.json'), JSON.stringify(data)),
    run: (...args) => importAgents(root, args, { log: print, error: print }),
  };
}

test('仅接收清单中存在的同名草稿，预检不写盘，保留原始字节与上一版本', t => {
  const { drafts, dest, output, backup, run, logs, put } = sandbox(t);
  const first = '\uFEFF' + JSON.stringify(fixture(), null, 4) + '\r\n';
  writeFileSync(join(drafts, 'a.json'), first);
  put({}, 'tsconfig');
  assert.equal(run('--all', '--dry-run'), 0);
  assert.equal(existsSync(output), false);
  assert.deepEqual(readdirSync(drafts).sort(), ['a.json', 'tsconfig.json']);
  assert.equal(run('--all'), 0);
  assert.equal(readFileSync(dest, 'utf8'), first);
  assert.equal(existsSync(backup), false);
  const next = { ...fixture(), version: 'v1.10' };
  put(next);
  assert.equal(run('a'), 0);
  assert.equal(readFileSync(backup, 'utf8'), first);
  assert.equal(readFileSync(dest, 'utf8'), JSON.stringify(next));
  assert.equal(run('a'), 0);
  assert.match(logs.at(-1), /未变/);
  assert.equal(readFileSync(backup, 'utf8'), first);
  assert.deepEqual(readdirSync(output), ['a.json']);
});

test('旧日期、版本回退、历史 id 丢失或错误身份不得覆盖', t => {
  const { put, dest, backup, run } = sandbox(t);
  const initial = fixture();
  put(initial);
  assert.equal(run('a'), 0);
  for (const delta of [
    { updated: '2024-03-02' }, { verifiedThrough: '2024-03-01' },
    { version: 'v1.8.99' }, { slug: 'b' }, { name: 'test-b' }, { summary: '' }, { events: [] },
    { topics: initial.topics.map((topic, i) => i === 1 ? { ...topic, id: 'other' } : topic) },
  ]) {
    put({ ...initial, ...delta });
    assert.equal(run('a'), 1);
    assert.equal(readFileSync(dest, 'utf8'), JSON.stringify(initial));
    assert.equal(existsSync(backup), false);
  }
});

test('保留未在档案正文引用的历史来源及其链接，允许新增、重排和修订标题', t => {
  const { put, dest, backup, run, logs } = sandbox(t);
  const initial = fixture();
  const [ref] = initial.sources;
  const archive = { ...ref, id: 'archive', url: 'https://example.org/archive' };
  initial.sources.push(archive);
  put(initial);
  assert.equal(run('a'), 0);

  const added = { ...ref, id: 'new', url: 'https://example.org/new' };
  for (const [sources, message] of [
    [[ref], /缺少历史来源 archive/],
    [[ref, { ...archive, id: 'renamed' }], /缺少历史来源 archive/],
    [[ref, { ...archive, url: added.url }], /历史来源 archive 的链接不可替换/],
  ]) {
    put({ ...initial, sources });
    assert.equal(run('a', '--dry-run'), 1);
    assert.match(logs.at(-1), message);
    assert.equal(run('a'), 1);
    assert.match(logs.at(-1), message);
    assert.equal(readFileSync(dest, 'utf8'), JSON.stringify(initial));
    assert.equal(existsSync(backup), false);
  }
  const next = { ...initial, sources: [added, { ...archive, title: '修订标题' }, ref] };
  put(next);
  assert.equal(run('a'), 0);
  assert.equal(readFileSync(backup, 'utf8'), JSON.stringify(initial));
  assert.equal(readFileSync(dest, 'utf8'), JSON.stringify(next));
});

test('单档失败不影响其他产品，拒绝缺档、目录穿越、错误的参数组合', t => {
  const { run, drafts, output, put, logs } = sandbox(t);
  assert.throws(() => run('--all'), /未找到/);
  assert.throws(() => run('--all', 'a'), /用法/);
  assert.equal(run('a', '../a', '..\\a', 'missing'), 1);
  assert.equal(existsSync(output), false);
  writeFileSync(join(drafts, 'a.json'), '{"private":"do-not-log"');
  put(fixture('b'), 'b');
  assert.equal(run('--all'), 1);
  assert.deepEqual(readdirSync(output), ['b.json']);
  assert.doesNotMatch(logs.join(' '), /do-not-log/);
});

test('目录链接或同产品已有写入锁时拒绝替换', t => {
  const { run, drafts, output, put } = sandbox(t);
  put(fixture());
  writeFileSync(join(drafts, '.a.lock'), '');
  assert.equal(run('a'), 1);
  assert.equal(existsSync(output), false);
  symlinkSync(drafts, output, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => run('a'), /链接/);
});
