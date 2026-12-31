// 只接收 Trae 交付的四份原稿，写入校验时读取的原始字节。
import {
  closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateBusiness } from '../src/lib/business-schema.mjs';

const files = { china: 'china.json', globalA: 'global-a.json', globalB: 'global-b.json', overview: 'overview.json' };
const names = Object.values(files);
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const create = (path, bytes) => writeFileSync(path, bytes, { flag: 'wx', flush: true });

function directory(path, allowCreate = false) {
  if (allowCreate && !stat(path)) mkdirSync(path);
  if (!stat(path)?.isDirectory()) throw Error('缺少目录或目录是链接：' + path);
  return path;
}

function read(path) {
  if (!stat(path)?.isFile()) throw Error('缺少文件或文件是链接：' + path);
  return readFileSync(path);
}

function edition(folder, formal) {
  directory(folder);
  if (formal && readdirSync(folder).some(name => !names.includes(name))) {
    throw Error('正式商业资料目录包含未知文件：' + folder);
  }
  const raw = new Map();
  const doc = {};
  for (const [key, name] of Object.entries(files)) {
    const bytes = read(join(folder, name));
    raw.set(name, bytes);
    try {
      doc[key] = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      throw Error('不是有效的 UTF-8 JSON：' + name);
    }
  }
  const { china, globalA, globalB, overview } = validateBusiness(doc);
  const companies = new Map([china, globalA, globalB].flatMap(group =>
    group.companies.map(item => [item.slug, item.verified])));
  return { raw, date: overview.date, companies };
}

function checkUpdate(old, next) {
  if (next.date < old.date) throw Error('拒绝商业观察日期回退');
  for (const [slug, verified] of old.companies) {
    if (!next.companies.has(slug)) throw Error('请保留已发布公司的稳定标识：' + slug);
    if (next.companies.get(slug) < verified) throw Error('拒绝公司核验日期回退：' + slug);
  }
}

// 目录可能长期被 Windows 监视器占用。只替换文件，重试前再次比对目标文件。
function replace(source, target, expected, rename) {
  for (let attempt = 1; ; attempt++) {
    if (expected ? !read(target).equals(expected) : stat(target)) throw Error('接收期间文件已变化：' + target);
    try {
      if (source) rename(source, target);
      else unlinkSync(target);
      return;
    } catch (error) {
      if (process.platform !== 'win32' || attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * attempt);
    }
  }
}

function install(drafts, output, next, old, recovery, rename, log) {
  const changed = names.filter(name => !old?.raw.get(name).equals(next.raw.get(name)));
  const stage = mkdtempSync(join(drafts, '.incoming-'));
  try {
    for (const name of changed) create(join(stage, name), next.raw.get(name));
    let backup = null;
    if (old) {
      backup = mkdtempSync(join(directory(join(drafts, 'previous'), true), old.date + '-'));
      for (const [name, bytes] of old.raw) create(join(backup, name), bytes);
    }
    // 进程意外中断或回滚不完整时，禁止下一轮直接发布混合版本。
    create(recovery, JSON.stringify({ output, backup, files: changed }));
    const written = [];
    let created = false;
    let complete = false;
    try {
      if (!stat(output)) {
        if (old) throw Error('接收期间正式目录已变化');
        mkdirSync(output);
        created = true;
      }
      directory(output);
      for (const name of changed) {
        replace(join(stage, name), join(output, name), old?.raw.get(name), rename);
        written.push(name);
      }
      // 检查原样保留的文件，避免接收过程中外部改动造成混版。
      if (readdirSync(output).length !== names.length ||
          names.some(name => !read(join(output, name)).equals(next.raw.get(name)))) {
        throw Error('接收期间正式文件发生变化');
      }
      complete = true;
    } catch (cause) {
      const failures = [];
      for (const name of written.reverse()) {
        try {
          const temp = old ? join(stage, name) : null;
          if (old) create(temp, old.raw.get(name));
          replace(temp, join(output, name), next.raw.get(name), rename);
        } catch (error) {
          failures.push(name + ' · ' + error.message);
        }
      }
      if (created) {
        try { rmdirSync(output); }
        catch (error) { failures.push(error.message); }
      }
      if (failures.length) {
        throw Error('自动还原失败，请核对 ' + recovery + '\n' + failures.join('\n'), { cause });
      }
      complete = true;
      throw cause;
    } finally {
      if (complete) unlinkSync(recovery);
    }
  } finally {
    try {
      for (const name of changed) {
        const file = join(stage, name);
        if (stat(file)) unlinkSync(file);
      }
      rmdirSync(stage);
    } catch (error) {
      const warning = '临时目录尚未清理：' + stage + ' · ' + error.message;
      if (log.warn) log.warn(warning);
      else log.log(warning);
    }
  }
}

export function importBusiness(root, args, log = console, rename = renameSync) {
  const check = args[0] === '--check';
  const dryRun = args[0] === '--dry-run';
  if (args.length > 1 || (args.length && !check && !dryRun)) {
    throw Error('用法：node scripts/import-business.mjs [--dry-run | --check]');
  }
  const output = join(directory(join(directory(root), 'data')), 'business');
  const drafts = join(root, '.state', 'business');
  if (!check) {
    directory(join(root, '.state'));
    directory(drafts);
  }
  const lock = join(drafts, '.import.lock');
  const recovery = join(drafts, '.recovery-required.json');
  if (stat(lock)) throw Error('已有商业资料接收锁：' + lock);
  const fd = !check && !dryRun ? openSync(lock, 'wx') : undefined;
  try {
    if (stat(recovery)) {
      throw Error('存在未完成的商业资料还原，请核对 ' + recovery +
        '。按 backup 恢复 output，首次入库无备份时核对 files 中的残留文件，确认还原后再移除标记。');
    }
    const next = edition(check ? output : drafts, check);
    const label = next.date + ' · ' + next.companies.size + ' 家公司';
    if (check) {
      log.log(label + ' · 已校验');
      return 0;
    }
    const old = stat(output) && readdirSync(directory(output)).length ? edition(output, true) : null;
    if (old) {
      checkUpdate(old, next);
      if (names.every(name => old.raw.get(name).equals(next.raw.get(name)))) {
        log.log(label + ' · 未变');
        return 0;
      }
    }
    if (!dryRun) install(drafts, output, next, old, recovery, rename, log);
    log.log(label + (dryRun ? ' · 待接收' : ' · 已接收'));
    return 0;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
      unlinkSync(lock);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = importBusiness(fileURLToPath(new URL('../', import.meta.url)), process.argv.slice(2));
  } catch (error) {
    console.error(error.issues?.map(issue => issue.path.join('.') + ' · ' + issue.message).join('\n') ?? error.message);
    process.exitCode = 1;
  }
}
