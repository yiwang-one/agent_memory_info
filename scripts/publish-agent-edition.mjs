// 只发布 Trae 已经接收的正式文件。禁止根据工作区中出现的其他文件扩大范围。
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, unlinkSync,
} from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { researchModules, verifyDeployment } from './verify-agent-deployment.mjs';

const target = 'https://github.com/yiwang-one/agent_memory_info.git';
const main = 'refs/heads/main';
const catalog = 'data/agent-catalog.json';
const scope = [catalog, 'data/agents', 'data/agent-observations', 'data/research', 'data/business'];
const parts = ['brief', 'month', 'quarter', 'half', 'questions'];
const services = ['mem0', 'memos', 'openviking', 'tdb-memory', 'zep', 'letta', 'hindsight', 'supermemory'];
const business = ['overview', 'china', 'global-a', 'global-b'];
const sectionNames = { services: '记忆服务', papers: '论文', business: '商业动态' };
const usage = '用法：node scripts/publish-agent-edition.mjs [--dry-run] YYYY-MM-DD [--services] [--papers] [--business] [slug ...]';
const beijing = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const stat = file => lstatSync(file, { throwIfNoEntry: false });

function ensure(condition, message) {
  if (!condition) throw Error(message);
}
function folder(path, create = false) {
  if (create && !stat(path)) mkdirSync(path);
  ensure(stat(path)?.isDirectory(), '目录缺失或存在链接：' + path);
  return path;
}
function bytes(path) {
  ensure(stat(path)?.isFile(), '文件缺失或不是普通文件：' + path);
  return readFileSync(path);
}

function allowedPaths(root, date, slugs, modules) {
  const data = folder(join(root, 'data'));
  folder(join(data, 'agents'));
  const dir = 'data/agent-observations/' + date;
  const issue = folder(join(folder(join(root, 'data/agent-observations')), date));
  ensure(readdirSync(issue).length === parts.length, '本期必须恰好包含五份正式文件');
  const products = JSON.parse(bytes(join(root, catalog)).toString('utf8').replace(/^\uFEFF/, ''));
  const allowed = new Set(products.map(item => item.slug));
  ensure(slugs.every(slug => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && allowed.has(slug)), '未列入清单的产品');
  const paths = [...parts.map(key => dir + '/' + key + '.json'), ...new Set(slugs.map(slug => 'data/agents/' + slug + '.json'))];
  if (modules.includes('services') || modules.includes('papers')) folder(join(data, 'research'));
  if (modules.includes('services')) {
    folder(join(data, 'research', 'services'));
    paths.push('data/research/services.json', ...services.map(slug => 'data/research/services/' + slug + '.json'));
  }
  if (modules.includes('papers')) paths.push('data/research/papers.json', 'data/research/subjects.json');
  if (modules.includes('business')) {
    folder(join(data, 'business'));
    paths.push(...business.map(name => 'data/business/' + name + '.json'));
  }
  return paths;
}

// 独立于正文校验，拦截常见的粘贴错误，日志只报文件名。
function publicFile(root, path, date) {
  const raw = bytes(join(root, path));
  const text = raw.toString('utf8');
  const key = /(?:\bgh[pousr]_\w{22,}|\bgithub_pat_\w{20,}|\bsk-[a-z\d_-]{20,}|\bAKIA[A-Z\d]{16}|-----BEGIN [\w ]*PRIVATE KEY|https?:\/\/[^/\s]+:[^/\s]+@|(?:api[_-]?key|access[_-]?token|client_secret|password)["']?\s*[:=]\s*["']?[\w./+-]{8,})/i;
  const local = /(?:file:\/\/\/|\b[a-z]:[\\/]+(?:users|project|software|documents and settings)[\\/]+|(?:^|["'\s(])\/(?:Users|home)\/[\w.-]+\/|https?:\/\/(?:localhost|127\.0\.0\.1)(?=[/:]))/i;
  ensure(!key.test(text) && !local.test(text), '疑似凭据或本机路径，停止发布：' + path);
  if (path.startsWith('data/research/') || path.startsWith('data/business/')) {
    let issue;
    try {
      issue = JSON.parse(text.replace(/^\uFEFF/, ''))?.date;
    } catch {
      throw Error('研究资料 JSON 不合法：' + path);
    }
    const detail = path.startsWith('data/research/services/');
    ensure(typeof issue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(issue) &&
      Number.isFinite(Date.parse(issue)) && new Date(issue).toISOString().slice(0, 10) === issue &&
      (detail ? issue <= date : issue === date), '研究资料日期不符：' + path);
  }
  return raw;
}

function run(root, tool, args, env = {}) {
  const result = spawnSync(tool, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: tool === 'git' ? 90_000 : 600_000,
    maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...env },
  });
  // Git 诊断可能带有远端凭据，不能原样回显。
  const label = tool === 'git' ? 'git ' + (args[0] === '-c' ? args[2] : args[0]) : '站点检查或构建';
  ensure(result.status === 0, label + ' 失败，退出状态 ' + (result.error?.code ?? result.status ?? result.signal));
  return result.stdout.trimEnd();
}
function buildSite(root) {
  const env = { PATH: [dirname(process.execPath), process.env.PATH].join(delimiter) };
  run(root, process.execPath, ['scripts/check-agents.mjs', '--complete'], env);
  if (process.platform === 'win32') run(root, 'cmd.exe', ['/d', '/c', 'npm.cmd run build'], env);
  else run(root, 'npm', ['run', 'build'], env);
}

// 第三个参数只供隔离测试注入临时 bare 仓库、日期与构建桩。命令行固定目标。
export function publishAgentEdition(root, args, { remote = target, today, build = buildSite } = {}) {
  const dry = args[0] === '--dry-run';
  const [date, ...options] = args.slice(dry ? 1 : 0);
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(date) && date === (today ?? beijing()), usage + '，只允许北京时间今天');
  const modules = researchModules(options.filter(option => option.startsWith('--')));
  const slugs = options.filter(option => !option.startsWith('--'));
  ensure(!process.env.GIT_DIR && !process.env.GIT_WORK_TREE && !process.env.GIT_INDEX_FILE, '不允许外部 Git 工作区或索引覆盖');
  const state = ['.state', 'agents', 'publish'].reduce((path, dir) => folder(join(path, dir), true), folder(root));
  const id = date + '-' + randomUUID();
  const log = join(state, id + '.log');
  const index = join(state, id + '.index');
  const lock = join(state, '.lock');
  const fd = openSync(lock, 'wx');
  const record = msg => appendFileSync(log, new Date().toISOString() + ' ' + msg + '\n');
  const git = (...argv) => run(root, 'git', argv);
  const isolated = (...argv) => run(root, 'git', argv, { GIT_INDEX_FILE: index });
  try {
    record(dry ? 'dry-run' : 'publish');
    const parent = git('rev-parse', '--verify', 'HEAD');
    function baseline() {
      ensure(git('rev-parse', '--show-prefix') === '', '请在项目根目录发布');
      ensure(git('symbolic-ref', 'HEAD') === main && git('rev-parse', 'HEAD') === parent, '当前分支或基线变化');
      ensure(git('remote', 'get-url', '--all', 'origin') === remote &&
        git('remote', 'get-url', '--push', '--all', 'origin') === remote, 'origin 与指定目标不符');
      ensure(git('ls-remote', '--exit-code', 'origin', main) === parent + '\t' + main, '远端 main 与本地基线不一致');
      ensure(!git('diff', '--cached', '--name-only', '-z', parent, '--', ...scope), '正式文件已有暂存，请先核对');
    }
    function snapshot() {
      // 原文由另一项采集任务发布。分类不能引用只在本机存在的文章。
      if (modules.includes('papers')) {
        const library = 'src/content/papers';
        ensure(!git('diff', '--name-only', '-z', parent, '--', library) &&
          !git('ls-files', '--others', '-z', '--', library),
          '论文库尚有未发布的变更，请待主库发布后再核对分类');
      }
      const paths = allowedPaths(root, date, slugs, modules);
      const changes = [
        git('diff', '--no-renames', '--name-only', '-z', parent, '--', ...scope),
        git('ls-files', '--others', '-z', '--', ...scope),
      ].join('').split('\0').filter(Boolean);
      ensure(changes.every(path => paths.includes(path)), '存在未授权的核心 Agent、研究资料或商业动态变动');
      return new Map(paths.map(path => [path, publicFile(root, path, date)]));
    }
    baseline();
    const before = snapshot();
    const paths = [...before.keys()];
    record('base ' + parent + ' files ' + paths.join(' '));
    // 临时索引从 HEAD 开始，不包含用户其他暂存内容。提交引用的树在构建前冻结。
    isolated('read-tree', parent);
    isolated('add', '--', ...paths);
    const tree = isolated('write-tree');
    build(root);
    record('build passed');
    baseline();
    const after = snapshot();
    ensure([...before].every(([path, raw]) => raw.equals(after.get(path))), '构建过程中正式文件发生变化');
    isolated('add', '--', ...paths);
    ensure(tree === isolated('write-tree'), '构建前后发布快照不一致');
    ensure(date === (today ?? beijing()), '构建已跨日，请按新日期重新核验');
    let sha = parent;
    let status = dry ? 'dry-run' : 'unchanged';
    if (!dry && tree !== git('rev-parse', parent + '^{tree}')) {
      const sections = ['核心 Agent 技术观察', ...modules.map(name => sectionNames[name])];
      sha = git('commit-tree', tree, '-p', parent, '-m', '忆术：更新' + sections.join('、') + ' ' + date);
      record('pushing ' + sha);
      // 只推确切提交。拒绝非快进，远端拒绝时本地分支及暂存区仍原样。
      try {
        git('-c', 'remote.origin.mirror=false', 'push', '--no-follow-tags', '--recurse-submodules=no', 'origin', sha + ':' + main);
      } catch (error) {
        // 连接可能在服务端更新之后才中断。只读回查精确提交，不能盲推或覆盖。
        let published;
        try {
          published = git('ls-remote', '--exit-code', 'origin', main);
        } catch {
          throw Error('推送结果未知，请核对远端 main 是否为 ' + sha + '，保留本地分支与暂存区。');
        }
        if (published !== sha + '\t' + main) throw error;
      }
      record('pushed ' + sha);
      ensure(git('symbolic-ref', 'HEAD') === main && !git('diff', '--cached', '--name-only', '-z', parent, '--', ...scope),
        '推送已成功，但本地分支或暂存区变化，请人工核对');
      git('update-ref', '-m', 'publish agent edition', main, sha, parent);
      git('restore', '--staged', '--source=' + sha, '--', ...paths);
      status = 'published';
    }
    record(status + ' ' + sha);
    return { status, sha, log, modules };
  } catch (error) {
    record('failed ' + (error instanceof SyntaxError ? '清单 JSON 不合法' : error.message));
    throw error;
  } finally {
    closeSync(fd);
    if (existsSync(index)) unlinkSync(index);
    unlinkSync(lock);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const { status, sha, log, modules } = publishAgentEdition(fileURLToPath(new URL('../', import.meta.url)), args);
    console.log(status, sha, log);
    if (status !== 'dry-run') {
      const date = args[0];
      const retry = ['node scripts/verify-agent-deployment.mjs', sha, date, ...modules.map(name => '--' + name)].join(' ');
      try {
        await verifyDeployment(sha, date, { modules });
        appendFileSync(log, new Date().toISOString() + ' verified ' + sha + '\n');
      } catch (error) {
        appendFileSync(log, new Date().toISOString() + ' unconfirmed, retry ' + retry + '\n');
        console.error(status === 'published' ? '已推送，尚未确认线上版本。' : '远端无变化，尚未确认线上版本。');
        console.error('单独复查：' + retry);
        throw error;
      }
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? '清单 JSON 不合法' : error.message);
    process.exitCode = 1;
  }
}
