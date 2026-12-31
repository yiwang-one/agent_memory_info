// 只使用临时工作树、本地裸库和虚拟样本。即使存在外部 Git 配置也不允许访问网络。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { publishAgentEdition } from './publish-agent-edition.mjs';

const today = '2027-01-01';
const previous = '2026-12-31';
const alpha = 'data/agents/alpha.json';
const beta = 'data/agents/beta.json';
const files = date => ['brief', 'month', 'quarter', 'half', 'questions']
  .map(part => 'data/agent-observations/' + date + '/' + part + '.json');
const [brief] = files(today);

function fixture(t) {
  const parent = realpathSync(tmpdir());
  const dir = mkdtempSync(join(parent, 'yishu-publish-'));
  const root = join(dir, 'local checkout');
  const bare = join(dir, 'remote.git');
  t.after(() => {
    assert.equal(dirname(realpathSync(dir)), parent);
    assert.ok(basename(dir).startsWith('yishu-publish-'));
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  // 不沿用调用者的索引、工作树、代理或全局 hooks。限制同样适用于发布器启动的 Git。
  const environment = process.env;
  const isolated = Object.fromEntries(Object.entries(environment).filter(([key]) => !/^GIT_/i.test(key)));
  process.env = {
    ...isolated, GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(dir, 'empty.gitconfig'), GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  t.after(() => { process.env = environment; });

  mkdirSync(root);
  const git = (...args) => execFileSync('git', args, {
    cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
  const upstream = (...args) => git('-C', bare, ...args);
  const head = () => git('rev-parse', 'HEAD');
  const live = () => upstream('rev-parse', 'refs/heads/main');
  const write = (path, content) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content) + '\n');
  };
  const edition = date => files(date).forEach(file => write(file, { date, test: basename(file) }));
  git('init', '--quiet', '--initial-branch=main', '--object-format=sha256');
  git('init', '--quiet', '--bare', '--initial-branch=main', '--object-format=sha256', bare);
  git('remote', 'add', 'origin', bare);
  const remote = git('remote', 'get-url', '--push', 'origin');
  write('.gitignore', '.state/\n');
  write('data/agent-catalog.json', [{ slug: 'alpha' }, { slug: 'beta' }]);
  write(alpha, { slug: 'alpha' });
  write(beta, { slug: 'beta' });
  write('notes.txt', 'original\n');
  edition(previous);
  git('add', '--', '.gitignore', 'notes.txt', 'data');
  git('commit', '-qm', 'seed');
  git('push', '--quiet', '-u', 'origin', 'main');
  const base = head();
  edition(today);
  const run = (args = [today], build = () => {}, target = remote) =>
    publishAgentEdition(root, args, { remote: target, today, build });
  function unchanged() {
    assert.equal(head(), base);
    assert.equal(live(), base);
  }
  return { root, write, git, upstream, head, live, run, unchanged, base };
}

test('预检不写入，发布只带当天五稿和显式产品，重复执行不产生空提交', t => {
  const { root, git, upstream, head, live, write, run, unchanged, base } = fixture(t);
  write('notes.txt', 'staged\n');
  git('add', '--', 'notes.txt');
  write('notes.txt', 'unstaged\n');
  write('data/other.json', { private: true });
  write('.state/agents/draft.txt', 'draft');
  write(alpha, { slug: 'alpha', revision: 2, url: 'https://docs.example.invalid/home/guide/start' });
  assert.equal(run(['--dry-run', today, 'alpha']).status, 'dry-run');
  unchanged();
  let checks = 0;
  const result = run([today, 'alpha'], () => { checks++; });
  assert.equal(checks, 1);
  assert.equal(result.status, 'published');
  assert.equal(result.sha, live());
  assert.equal(head(), result.sha);
  const paths = upstream('diff', '--name-only', base, result.sha).split('\n');
  assert.deepEqual(paths.sort(), [...files(today), alpha].sort());
  assert.equal(git('diff', '--cached', '--name-only'), 'notes.txt');
  assert.equal(git('show', ':notes.txt'), 'staged');
  assert.equal(readFileSync(join(root, 'notes.txt'), 'utf8'), 'unstaged\n');
  assert.equal(git('diff', '--name-only'), 'notes.txt');
  assert.equal(run([today]).status, 'unchanged');
  assert.equal(live(), result.sha);
  write(brief, { date: today, revision: 2 });
  assert.equal(run().status, 'published');
  assert.equal(upstream('diff', '--name-only', result.sha, live()), brief);
  assert.equal(git('show', ':notes.txt'), 'staged');
});

test('限制出刊日、产品清单和发布范围，拒绝缺稿、历史篡改、删除、已暂存资料与敏感字段', t => {
  const { write, root, git, run, unchanged } = fixture(t);
  for (const args of [[previous], [today, '../notes'], [today, 'missing'], [today, '--all']]) {
    assert.throws(() => run(args));
  }
  const extra = 'data/agent-observations/' + today + '/extra.json';
  write(extra, {});
  assert.throws(() => run());
  unlinkSync(join(root, extra));
  unlinkSync(join(root, brief));
  assert.throws(() => run());
  write(brief, { date: today, path: 'D:/Users/example/private.txt' });
  assert.throws(() => run());
  const secret = 'ghp_' + 'X'.repeat(36);
  write(brief, { date: today, text: secret });
  assert.throws(() => run(), err => !err.message.includes(secret));
  const logs = join(root, '.state', 'agents', 'publish');
  for (const file of readdirSync(logs)) {
    assert.ok(file.endsWith('.log'), '失败后必须释放锁并清理临时索引');
    assert.ok(!readFileSync(join(logs, file), 'utf8').includes(secret), '运行日志不应保留密钥');
  }
  write(brief, { date: today });
  write(beta, { slug: 'beta', revision: 3 });
  assert.throws(() => run([today, 'alpha']));
  unlinkSync(join(root, beta));
  assert.throws(() => run([today, 'beta']));
  write(beta, { slug: 'beta' });
  write(files(previous)[0], { date: previous, modified: true });
  assert.throws(() => run());
  write(files(previous)[0], { date: previous, test: 'brief.json' });
  git('add', '--', brief);
  assert.throws(() => run());
  assert.equal(git('diff', '--cached', '--name-only'), brief);
  unchanged();
});

test('校验失败或构建期间材料被替换，停止提交和推送', t => {
  const { write, run, unchanged } = fixture(t);
  let builds = 0;
  assert.throws(() => run([today], () => { builds++; throw Error('模拟校验失败'); }));
  assert.equal(builds, 1);
  unchanged();
  assert.throws(() => run([today], () => { builds++; write(brief, { date: today, revision: 4 }); }));
  assert.equal(builds, 2);
  unchanged();
});

test('远端拒绝推送后保留本地原分支，同期重试仅增加一次发布', t => {
  const { upstream, run, unchanged, head, live, base } = fixture(t);
  upstream('config', 'receive.hideRefs', 'refs/heads/main');
  assert.throws(() => run());
  unchanged();
  upstream('config', '--unset', 'receive.hideRefs');
  assert.equal(run().status, 'published');
  assert.equal(head(), live());
  assert.equal(upstream('rev-parse', 'HEAD^'), base);
});

test('错误目标、非 main 分支及远端有新提交时拒绝覆盖', t => {
  const { root, git, upstream, run, unchanged, head, live, base } = fixture(t);
  assert.throws(() => run([today], () => {}, join(root, 'unexpected.git')));
  git('switch', '-qc', 'unrelated');
  assert.throws(() => run());
  git('switch', '-q', 'main');
  unchanged();
  const other = upstream('commit-tree', 'HEAD^{tree}', '-p', base, '-m', 'other publisher');
  upstream('update-ref', 'refs/heads/main', other, base);
  assert.throws(() => run());
  assert.equal(live(), other);
  assert.equal(head(), base);
});
