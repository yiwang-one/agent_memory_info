// 只验收 Trae 已定稿的一整期文件，落盘使用校验时读取的原始字节。
import { randomUUID } from 'node:crypto';
import {
  closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateObservation } from '../src/lib/observation-schema.mjs';

const parts = ['brief', 'month', 'quarter', 'half', 'questions'];
const usage = '用法：node scripts/import-observations.mjs ([--dry-run] YYYY-MM-DD | --check)';
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
  && new Date(date).toISOString().slice(0, 10) === date;

function directory(path, create = false) {
  if (create && !stat(path)) mkdirSync(path);
  if (!stat(path)?.isDirectory()) throw Error('缺少目录或目录是链接：' + path);
  return path;
}

function readJson(file) {
  if (!stat(file)?.isFile()) throw Error('文件缺失、不是普通文件或是链接：' + file);
  const bytes = readFileSync(file);
  try {
    return { bytes, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    throw Error('不是有效的 UTF-8 JSON：' + file);
  }
}

function readAgents(folder) {
  return readdirSync(directory(folder)).filter(name => name.endsWith('.json')).map(name => {
    const { value } = readJson(join(folder, name));
    if (value?.slug !== name.slice(0, -5) || typeof value.company !== 'string'
        || !Array.isArray(value.sources) || value.sources.some(source => typeof source?.id !== 'string')) {
      throw Error('产品档案的标识或来源格式错误：' + name);
    }
    return value;
  });
}

function readEdition(parent, date, agents) {
  const folder = directory(join(parent, date));
  const files = readdirSync(folder);
  if (files.length !== parts.length || parts.some(key => !files.includes(key + '.json'))) {
    throw Error(folder + ' 只能包含本期五份完整的 JSON 文件');
  }
  const doc = {}, raw = {};
  for (const key of parts) {
    const file = join(folder, key + '.json');
    const { bytes, value } = readJson(file);
    if (value?.date !== date) throw Error('交付日期与目录不一致：' + file);
    doc[key] = value;
    raw[key] = bytes;
  }
  try {
    validateObservation(doc, agents);
  } catch (error) {
    throw Error(folder + ' 校验未通过\n' + error.message);
  }
  return raw;
}

// Windows 不能直接覆盖非空目录。先将原目录整体移至唯一备份，再换入完整新目录。
function install(drafts, output, date, raw, previous, rename) {
  const target = join(directory(output, true), date);
  const backup = previous && join(directory(previous, true), date + '-' + randomUUID());
  const stage = mkdtempSync(join(drafts, '.incoming-'));
  try {
    for (const key of parts) {
      writeFileSync(join(stage, key + '.json'), raw[key], { flag: 'wx', flush: true });
    }
    if (backup) rename(target, backup);
    try {
      rename(stage, target);
    } catch (error) {
      if (backup) {
        try {
          rename(backup, target);
        } catch {
          throw Error('替换及自动还原均失败，原版完整保留在 ' + backup + '\n' + error.message);
        }
      }
      throw error;
    }
  } finally {
    if (stat(stage)) {
      for (const key of parts) {
        const file = join(directory(stage), key + '.json');
        if (stat(file)) unlinkSync(file);
      }
      rmdirSync(stage);
    }
  }
}

export function importObservations(root, args, log = console, rename = renameSync) {
  const check = args.length === 1 && args[0] === '--check';
  const dryRun = args.length === 2 && args[0] === '--dry-run';
  const date = args.at(-1);
  if (!check && ((!dryRun && args.length !== 1) || !validDate(date))) throw Error(usage);
  const data = directory(join(directory(root), 'data'));
  const output = join(data, 'agent-observations');
  const drafts = check ? null : ['.state', 'agents', 'observations']
    .reduce((base, name) => directory(join(base, name)), root);
  const lock = drafts && join(drafts, '.import.lock');
  if (lock && stat(lock)) throw Error('已有观察接收锁：' + lock);
  const fd = !check && !dryRun ? openSync(lock, 'wx') : undefined;
  try {
    const agents = readAgents(join(data, 'agents'));
    const history = stat(output) ? readdirSync(directory(output)).sort() : [];
    let prior;
    for (const day of history) {
      if (!validDate(day)) throw Error('历史目录名不合法：' + day);
      const raw = readEdition(output, day, agents);
      if (day === date) prior = raw;
    }
    if (check) {
      if (!history.length) throw Error('暂无已接收的技术观察');
      log.log('已校验 ' + history.length + ' 期技术观察，最新一期 ' + history.at(-1));
      return 0;
    }
    if (date < history.at(-1)) throw Error('拒绝回退，最新一期为 ' + history.at(-1));
    const raw = readEdition(drafts, date, agents);
    if (prior && parts.every(key => prior[key].equals(raw[key]))) {
      log.log(date + ' · 未变');
      return 0;
    }
    const previous = prior && join(drafts, 'previous');
    if (previous && stat(previous)) directory(previous);
    if (!dryRun) install(drafts, output, date, raw, previous, rename);
    log.log(date + (dryRun ? ' · 待接收' : ' · 已接收'));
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
    process.exitCode = importObservations(fileURLToPath(new URL('../', import.meta.url)), process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
