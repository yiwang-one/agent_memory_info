// 接收 Trae 定稿。校验与写入共用同一批字节，按模块替换时保留另一个模块的原文件。
import { randomUUID } from 'node:crypto';
import {
  closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';
import { serviceSlugs, validateServices, validatePapers } from '../src/lib/research-schema.mjs';

const parts = {
  services: ['services.json', ...serviceSlugs.map(slug => 'services/' + slug + '.json')],
  papers: ['papers.json', 'subjects.json'],
};
const usage = '用法：node scripts/import-research.mjs [--check | --dry-run] [--part services | --part papers]';
const stat = path => lstatSync(path, { throwIfNoEntry: false });

function options(args) {
  const flags = [...args];
  const index = flags.indexOf('--part');
  let selected = Object.keys(parts);
  if (index !== -1) {
    const [, part] = flags.splice(index, 2);
    if (!Object.hasOwn(parts, part)) throw Error(usage);
    selected = [part];
  }
  if (flags.length > 1 || (flags.length && !['--check', '--dry-run'].includes(flags[0]))) throw Error(usage);
  return { selected, check: flags[0] === '--check', dryRun: flags[0] === '--dry-run' };
}

function directory(path, create = false) {
  if (create && !stat(path)) mkdirSync(path);
  if (!stat(path)?.isDirectory()) throw Error('缺少目录或目录是链接：' + path);
  return path;
}

function readJson(file) {
  if (!stat(file)?.isFile()) throw Error('缺少文件或不是普通文件：' + file);
  const bytes = readFileSync(file);
  try {
    return { bytes, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    throw Error('不是有效的 UTF-8 JSON：' + file);
  }
}

// 与 Astro 一样只计 status 为 published 的文件。分块读取到头部结束，不解析正文。
function published(file) {
  const fd = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(2048);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let header = '';
    for (;;) {
      const size = readSync(fd, buffer);
      if (!size) throw Error('未找到完整的论文元数据：' + file);
      header += decoder.decode(buffer.subarray(0, size), { stream: true });
      const match = header.match(/^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m);
      if (match?.index === 0) return loadYaml(match[1])?.status === 'published';
    }
  } finally {
    closeSync(fd);
  }
}

function checkIndex(root, classes) {
  const library = ['src', 'content', 'papers'].reduce((base, name) => directory(join(base, name)), root);
  const pending = new Set(Object.keys(classes));
  const seen = new Set();
  const missing = [];
  function visit(folder, prefix) {
    for (const name of readdirSync(folder)) {
      if (name.startsWith('.')) continue;
      const path = join(folder, name);
      const info = stat(path);
      if (info?.isDirectory()) visit(path, prefix + name + '/');
      else if (!info?.isFile()) throw Error('论文目录下存在链接或特殊文件：' + path);
      else if (/\.mdx?$/.test(name) && published(path)) {
        const key = prefix + name.replace(/\.mdx?$/, '');
        if (seen.has(key)) throw Error('已发布论文键重复：' + key);
        seen.add(key);
        if (!pending.delete(key)) missing.push(key);
      }
    }
  }
  visit(library, '');
  if (pending.size) throw Error('索引引用未发布或不存在的论文：' + [...pending].slice(0, 5).join('、'));
  return missing;
}

// 正式目录仅允许完整的已知模块。草稿目录可以有临时文件，永远不复制名单外的文件。
function installed(folder) {
  if (!stat(folder)) return [];
  const files = readdirSync(directory(folder));
  if (files.includes('services')) {
    files.splice(files.indexOf('services'), 1);
    const names = readdirSync(directory(join(folder, 'services')));
    if (!names.length) throw Error('正式服务目录为空');
    files.push(...names.map(name => 'services/' + name));
  }
  const found = Object.keys(parts).filter(part => parts[part].every(name => files.includes(name)));
  if (found.flatMap(part => parts[part]).length !== files.length) {
    throw Error('正式目录中存在未完成的模块或未知文件：' + folder);
  }
  return found;
}

function readFiles(folder, selected) {
  directory(folder);
  if (selected.includes('services')) directory(join(folder, 'services'));
  const files = new Map();
  for (const part of selected) {
    for (const name of parts[part]) {
      const entry = readJson(join(folder, name));
      if (name.startsWith('services/') && name !== 'services/' + entry.value?.slug + '.json') {
        throw Error('文件名与服务标识不一致：' + name);
      }
      files.set(name, entry);
    }
  }
  return files;
}

function validate(root, files, selected, verifyIndex = true) {
  const value = name => files.get(name).value;
  if (selected.includes('services')) {
    const catalog = readJson(join(root, 'data', 'agent-catalog.json')).value;
    validateServices({
      services: parts.services.slice(1).map(value), overview: value('services.json'),
    }, catalog.map(item => item.slug));
  }
  if (selected.includes('papers')) {
    const { subjects } = validatePapers({ papers: value('papers.json'), subjects: value('subjects.json') });
    if (verifyIndex) return checkIndex(root, subjects.classes);
  }
  return [];
}

const busy = error => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error.code);

// Windows 上目录监视器可能长期占住子目录。保留同一个接收锁，先备份旧版，
// 再按文件原子换入。一次换入失败就倒序撤销，备份只读保留。
function replaceFiles(stage, output, files, old, backup, rename, recovery) {
  const changed = [];
  const fresh = !stat(output);
  const createServices = files.has('services.json') && !stat(join(output, 'services'));
  if (backup) {
    mkdirSync(backup);
    if (old.has('services.json')) mkdirSync(join(backup, 'services'));
    for (const [name, entry] of old) writeFileSync(join(backup, name), entry.bytes, { flag: 'wx', flush: true });
  }
  // 中断或撤销失败时保留恢复记录，防止把半期内容当作可发布的正式版。
  writeFileSync(recovery, JSON.stringify({ output, backup: backup || null, files: [...files.keys()] }),
    { flag: 'wx', flush: true });
  let complete = false;
  let createdOutput = false;
  let createdServices = false;
  try {
    if (fresh) { mkdirSync(output); createdOutput = true; }
    if (createServices) { mkdirSync(join(output, 'services')); createdServices = true; }
    for (const [name, entry] of files) {
      const target = join(output, name);
      const original = old.get(name);
      if (original ? !readJson(target).bytes.equals(original.bytes) : stat(target)) {
        throw Error('接收期间文件已变化：' + name);
      }
      if (original?.bytes.equals(entry.bytes)) continue;
      rename(join(stage, name), target);
      changed.push(name);
    }
    complete = true;
  } catch (cause) {
    const failures = [];
    function undo(name, action) {
      try { action(); }
      catch (error) { failures.push(name + '：' + error.message); }
    }
    for (const name of changed.reverse()) {
      undo(name, () => {
        const target = join(output, name);
        if (!readJson(target).bytes.equals(files.get(name).bytes)) throw Error('待还原文件已变动：' + name);
        if (old.has(name)) {
          const temp = join(stage, name);
          writeFileSync(temp, old.get(name).bytes, { flag: 'wx', flush: true });
          rename(temp, target);
        } else unlinkSync(target);
      });
    }
    if (createdServices) undo('services', () => {
      if (stat(join(output, 'services'))) rmdirSync(join(output, 'services'));
    });
    if (createdOutput) undo('research', () => { if (stat(output)) rmdirSync(output); });
    if (failures.length) {
      throw Error('自动还原失败，请核对 ' + (backup || output) + ' 和 ' + recovery + '\n' + failures.join('\n'), { cause });
    }
    complete = true;
    throw cause;
  } finally {
    if (complete) unlinkSync(recovery);
  }
}

function install(drafts, output, files, old, rename, recovery, warn) {
  // Windows 上刚写入的文件可能被短暂占用。仅在原目录仍在、目标仍空时重试。
  function move(from, to) {
    for (let attempt = 1; ; attempt++) {
      try {
        return rename(from, to);
      } catch (error) {
        if (!busy(error) || attempt >= 5 || !stat(from)?.isDirectory() || stat(to)) {
          throw error;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(1000, 100 * attempt));
      }
    }
  }
  const backup = stat(output) && join(directory(join(drafts, 'previous'), true), randomUUID());
  const stage = mkdtempSync(join(drafts, '.incoming-'));
  try {
    if (files.has('services.json')) mkdirSync(join(stage, 'services'));
    for (const [name, entry] of files) {
      writeFileSync(join(stage, name), entry.bytes, { flag: 'wx', flush: true });
    }
    // 已有正式版时不搬走 Windows 正式目录。长期占用时目录移回也可能失败。
    if (backup && process.platform === 'win32') {
      return replaceFiles(stage, output, files, old, backup, rename, recovery);
    }
    try {
      if (backup) move(output, backup);
      else return move(stage, output);
    } catch (error) {
      if (!busy(error) || backup || stat(output)) throw error;
      return replaceFiles(stage, output, files, old, backup, rename, recovery);
    }
    try {
      move(stage, output);
    } catch (error) {
      if (backup) {
        try {
          move(backup, output);
        } catch {
          writeFileSync(recovery, JSON.stringify({ output, backup }), { flag: 'wx', flush: true });
          throw Error('替换及自动还原均失败，原版完整保留在 ' + backup + '\n' + error.message);
        }
      }
      throw error;
    }
  } finally {
    try {
      if (stat(stage)) {
        for (const name of files.keys()) {
          const file = join(stage, name);
          if (stat(file)) unlinkSync(file);
        }
        if (stat(join(stage, 'services'))) rmdirSync(join(stage, 'services'));
        rmdirSync(stage);
      }
    } catch (error) {
      warn('临时目录尚未清理：' + stage + ' · ' + error.message);
    }
  }
}

export function importResearch(root, args, log = console, rename = renameSync) {
  const { selected, check, dryRun } = options(args);
  const output = join(directory(join(directory(root), 'data')), 'research');
  const drafts = check ? null : directory(join(directory(join(root, '.state')), 'research'));
  const lock = join(root, '.state', 'research', '.import.lock');
  const recovery = join(root, '.state', 'research', '.recovery-required.json');
  if (stat(lock)) throw Error('已有研究接收锁：' + lock);
  const fd = !check && !dryRun ? openSync(lock, 'wx') : undefined;
  try {
    if (stat(recovery)) {
      throw Error('存在未完成的研究资料还原，请核对 ' + recovery +
        '。按 backup 恢复 output，首次入库无备份时核对 files 中的残留文件，确认还原后再移除标记。');
    }
    const previous = installed(output);
    const files = readFiles(check ? output : drafts, selected);
    const missing = validate(root, files, selected);
    if (missing.length) {
      // 论文可以独立增量发布。下一轮分类交付必须补全，构建间隙暂时显示为待分类。
      const examples = missing.slice(0, 5).join('、');
      if (!check) throw Error('缺少已发布论文的分类：' + examples);
      const warning = '警告：' + missing.length + ' 篇已发布论文待分类：' + examples;
      if (log.warn) log.warn(warning);
      else log.log(warning);
    }
    const label = selected.map(part => part + ' ' + files.get(part + '.json').value.date).join('、');
    if (check) {
      log.log(label + ' · 已校验');
      return 0;
    }
    const old = previous.length ? readFiles(output, previous) : new Map();
    // 完整换入的服务包按现行规则验收，旧版只读取日期作防回退检查，
    // 使旧格式的错误记录可以被修订。原样保留的模块及旧导读 id 仍须有效。
    validate(root, old, previous.filter(part => part !== 'services' || !selected.includes(part)), false);
    for (const [name, entry] of files) {
      if (old.has(name) && !/^\d{4}-\d{2}-\d{2}$/.test(old.get(name).value?.date)) throw Error('原版缺少日期：' + name);
      if (old.has(name) && entry.value.date < old.get(name).value.date) throw Error('拒绝核验日期回退：' + name);
    }
    if (files.has('papers.json') && old.has('papers.json')) {
      const ids = new Set(files.get('papers.json').value.papers.map(paper => paper.id));
      for (const paper of old.get('papers.json').value.papers) {
        if (!ids.has(paper.id)) throw Error('更新必须保留已发布导读的 id：' + paper.id);
      }
    }
    if ([...files].every(([name, entry]) => old.get(name)?.bytes.equals(entry.bytes))) {
      log.log(label + ' · 未变');
      return 0;
    }
    if (!dryRun) install(drafts, output, new Map([...old, ...files]), old, rename, recovery,
      warning => log.warn ? log.warn(warning) : log.log(warning));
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
    process.exitCode = importResearch(fileURLToPath(new URL('../', import.meta.url)), process.argv.slice(2));
  } catch (error) {
    console.error(error.issues?.map(issue => issue.path.join('.') + ' · ' + issue.message).join('\n') ?? error.message);
    process.exitCode = 1;
  }
}
