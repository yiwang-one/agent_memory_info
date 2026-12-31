import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { importObservations } from './import-observations.mjs';

const first = '2024-02-29', second = '2024-03-01', third = '2024-03-02';
const logger = { log() {} };

function edition(date, ref) {
  const cases = [{ ref: 'a#' + ref, text: '甲' }, { ref: 'b#s', text: '乙' }];
  const period = {
    date, verdict: '测试',
    trends: ['T01', 'T02', 'T03'].map(track => ({
      track, title: '标题', direction: '方向', summary: '摘要', why: '原因', cases, counter: '反例', watch: '观察',
    })),
  };
  return {
    brief: { date, checked: ['a', 'b'], note: '测试', yesterday: [], week: [] },
    month: period, quarter: period, half: period,
    questions: {
      date,
      items: ['Q01', 'Q02', 'Q03', 'Q04', 'Q05'].map(id => ({
        id, title: '问题', position: '判断', change: '变化', support: [cases[0]], counter: [cases[1]],
        unknown: '未知', revisit: '复查',
      })),
    },
  };
}

function fixture(t) {
  const base = realpathSync(tmpdir());
  const root = mkdtempSync(join(base, 'yishu-observation-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), base);
    assert.ok(basename(root).startsWith('yishu-observation-'));
    rmSync(root, { recursive: true, force: true });
  });
  const agents = join(root, 'data', 'agents');
  const drafts = join(root, '.state', 'agents', 'observations');
  const output = join(root, 'data', 'agent-observations');
  const previous = join(drafts, 'previous');
  const run = (...args) => importObservations(root, args, logger);
  mkdirSync(agents, { recursive: true });
  function agent(slug, ids) {
    writeFileSync(join(agents, slug + '.json'), JSON.stringify({
      slug, company: slug, sources: ids.map(id => ({ id })),
    }));
  }
  agent('a', ['s', 'old']);
  agent('b', ['s']);
  function draft(date, ref = 's') {
    const folder = join(drafts, date);
    mkdirSync(folder, { recursive: true });
    for (const [key, value] of Object.entries(edition(date, ref))) {
      writeFileSync(join(folder, key + '.json'), '\uFEFF' + JSON.stringify(value, null, 2) + '\r\n');
    }
    return folder;
  }
  return { root, agents, agent, drafts, draft, output, previous, run };
}

function bytes(folder) {
  return Object.fromEntries(readdirSync(folder).map(name => [name, readFileSync(join(folder, name))]));
}

test('先校验不落盘，整期原字节接收，重复执行不备份，不依赖交付区检查历史', t => {
  const { agent, agents, drafts, draft, output, previous, run } = fixture(t);
  const source = draft(first);
  const files = bytes(source), products = bytes(agents);
  assert.throws(() => run('--check'), /暂无/);
  assert.equal(run('--dry-run', first), 0);
  assert.ok(!existsSync(output));
  assert.deepEqual(readdirSync(drafts), [first]);
  assert.equal(run(first), 0);
  assert.deepEqual(bytes(join(output, first)), files);
  assert.equal(run(first), 0);
  assert.ok(!existsSync(previous));
  assert.deepEqual(bytes(agents), products);
  assert.deepEqual(bytes(source), files);
  renameSync(drafts, drafts + '-offline');
  assert.equal(run('--check'), 0);
  agent('a', ['old']);
  assert.throws(() => run('--check'), /未找到/);
});

test('同日多次修订分别保留整期，历史日期禁止回退', t => {
  const { draft, output, previous, run } = fixture(t);
  const original = bytes(draft(first));
  run(first);
  const changed = bytes(draft(first, 'old'));
  run(first);
  const [backup] = readdirSync(previous);
  assert.deepEqual(bytes(join(previous, backup)), original);
  assert.deepEqual(bytes(join(output, first)), changed);
  draft(first);
  run(first);
  const backups = readdirSync(previous);
  assert.equal(backups.length, 2);
  assert.deepEqual(bytes(join(previous, backups.find(name => name !== backup))), changed);
  draft(second);
  run(second);
  assert.throws(() => run('--dry-run', first), /回退/);
  assert.throws(() => run(first), /回退/);
  assert.deepEqual(bytes(join(output, first)), original);
  assert.equal(run('--check'), 0);
});

test('首期历史引用失效会阻止检查与后续接收，即使最近一期仍有效', t => {
  const { agent, draft, output, run } = fixture(t);
  draft(first, 'old');
  run(first);
  draft(second);
  run(second);
  agent('a', ['s']);
  draft(third);
  for (const args of [['--check'], ['--dry-run', third], [third]]) {
    assert.throws(() => run(...args), /2024-02-29.*\n.*未找到/);
  }
  assert.deepEqual(readdirSync(output).sort(), [first, second]);
});

test('拒绝非预期参数、日期、缺件、非法编码和来源', t => {
  const { draft, output, run } = fixture(t);
  const folder = draft(first);
  for (const args of [[], ['--dry-run'], ['--check', first], [first, second], ['..'], ['2023-02-29'], ['2024-2-29'], [first + '/..']]) {
    assert.throws(() => run(...args), /用法/);
  }
  const file = join(folder, 'brief.json');
  unlinkSync(file);
  assert.throws(() => run(first), /五份/);
  writeFileSync(file, JSON.stringify(edition(second, 's').brief));
  assert.throws(() => run(first), /日期/);
  writeFileSync(file, Buffer.from([0xff, 0x00]));
  assert.throws(() => run(first), /UTF-8/);
  draft(first, 'missing');
  assert.throws(() => run(first), /未找到/);
  assert.ok(!existsSync(output));
});

test('目录链接、并发接收和不相干文件均不得被覆盖', t => {
  const { root, drafts, draft, output, previous, run } = fixture(t);
  const source = draft(first);
  const lock = join(drafts, '.import.lock');
  writeFileSync(lock, 'busy');
  assert.throws(() => run(first), /锁/);
  assert.equal(readFileSync(lock, 'utf8'), 'busy');
  unlinkSync(lock);
  const link = process.platform === 'win32' ? 'junction' : 'dir';
  renameSync(source, join(root, 'other'));
  symlinkSync(join(root, 'other'), source, link);
  assert.throws(() => run(first), /链接/);
  unlinkSync(source);
  renameSync(join(root, 'other'), source);
  run(first);
  const keep = join(output, first, 'keep.txt');
  writeFileSync(keep, 'safe');
  draft(first, 'old');
  assert.throws(() => run(first), /五份/);
  assert.equal(readFileSync(keep, 'utf8'), 'safe');
  unlinkSync(keep);
  symlinkSync(source, previous, link);
  assert.throws(() => run(first), /链接/);
  assert.throws(() => run('--dry-run', first), /链接/);
  unlinkSync(previous);
  renameSync(output, output + '-old');
  symlinkSync(output + '-old', output, link);
  assert.throws(() => run('--check'), /链接/);
  assert.throws(() => run(first), /链接/);
  unlinkSync(output);
});

test('换入失败自动恢复，恢复遇阻也保留原件并告知备份路径', t => {
  const { root, drafts, draft, output, previous, run } = fixture(t);
  const original = bytes(draft(first));
  run(first);
  draft(first, 'old');
  const simulate = failRestore => {
    let count = 0;
    return importObservations(root, [first], logger, (source, dest) => {
      count++;
      if (count === 2 || (count === 3 && failRestore)) throw Error('模拟失败');
      renameSync(source, dest);
    });
  };
  assert.throws(() => simulate(false), /模拟失败/);
  assert.deepEqual(bytes(join(output, first)), original);
  assert.equal(run('--check'), 0);
  assert.throws(() => simulate(true), error => error.message.includes(previous));
  const [backup] = readdirSync(previous);
  assert.deepEqual(bytes(join(previous, backup)), original);
  assert.deepEqual(readdirSync(drafts).sort(), [first, 'previous']);
});
