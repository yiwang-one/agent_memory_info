// 用法：node scripts/import-agents.mjs [--dry-run] (--all | <slug> ...)
// 只在本机接收 Trae 的交付物。校验用解析后的数据，写盘使用原始字节。
import {
  closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentSchema, catalogSchema } from '../src/lib/agent-schema.mjs';

const script = fileURLToPath(import.meta.url);
const usage = '用法：node scripts/import-agents.mjs [--dry-run] (--all | <slug> ...)';
const validSlug = value => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  && !/^(?:con|prn|aux|nul|com\d|lpt\d|saved|index)$/.test(value);
const stat = path => lstatSync(path, { throwIfNoEntry: false });

// 每一层均排除符号链接及 Windows 目录联接，文件名只来自合法清单项。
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

function dossier(file, slug) {
  const { bytes, value } = readJson(file);
  const result = agentSchema.safeParse(value);
  if (!result.success) {
    const fields = result.error.issues.map(issue => issue.path.join('.') || '根节点');
    throw Error(file + ' 校验未通过：' + fields.slice(0, 8).join('、'));
  }
  if (result.data.slug !== slug) throw Error('档案 slug 与文件名不符：' + file);
  return { bytes, data: result.data };
}

function guardUpdate(before, after) {
  for (const key of ['updated', 'verifiedThrough']) {
    if (after[key] < before[key]) throw Error(key + ' 早于已有档案');
  }
  // 只比较明确的数字版本。发行渠道名、阶段名等交由 Trae 核实。
  const numeric = /^v?\d{1,9}(?:\.\d{1,9}){1,3}$/;
  if (numeric.test(before.version) && numeric.test(after.version)) {
    const parts = s => s.replace(/^v/, '').split('.').map(Number);
    const a = parts(before.version), b = parts(after.version);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const delta = (b[i] ?? 0) - (a[i] ?? 0);
      if (delta < 0) throw Error('版本号低于已有档案');
      if (delta > 0) break;
    }
  }
  for (const key of ['topics', 'events']) {
    const ids = new Set(after[key].map(item => item.id));
    const missing = before[key].find(item => !ids.has(item.id));
    if (missing) throw Error('缺少历史 ' + key + ' 条目 ' + missing.id);
  }
  // 技术观察以 slug#id 引用来源，即使新档案正文不再引用它，也要保留原链接。
  const urls = new Map(after.sources.map(source => [source.id, source.url]));
  for (const { id, url } of before.sources) {
    if (!urls.has(id)) throw Error('缺少历史来源 ' + id);
    if (urls.get(id) !== url) throw Error('历史来源 ' + id + ' 的链接不可替换，请为新链接新增来源');
  }
}

// 先在目标目录写完并刷盘，再用同卷重命名替换，读者不会读到半份档案。
function replaceFile(file, bytes) {
  if (stat(file) && !stat(file).isFile()) throw Error('目标不是普通文件：' + file);
  const stage = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(stage, bytes, { flag: 'wx', flush: true });
    renameSync(stage, file);
  } finally {
    if (stat(stage)) unlinkSync(stage);
  }
}

function importOne(product, drafts, output, dryRun) {
  const { slug } = product;
  const name = slug + '.json';
  const target = join(output, name);
  const lock = join(drafts, '.' + slug + '.lock');
  const fd = dryRun ? undefined : openSync(lock, 'wx');
  try {
    const next = dossier(join(drafts, name), slug);
    if (next.data.name !== product.name) throw Error('档案产品名称与清单不符');
    const prior = stat(target) ? dossier(target, slug) : null;
    if (prior?.bytes.equals(next.bytes)) return '未变';
    if (prior) guardUpdate(prior.data, next.data);
    if (!dryRun) {
      if (prior) {
        const previous = directory(join(drafts, 'previous'), true);
        replaceFile(join(previous, name), prior.bytes);
      }
      directory(output, true);
      replaceFile(target, next.bytes);
    }
    return dryRun ? '待变更' : '已变更';
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
      unlinkSync(lock);
    }
  }
}

export function importAgents(root, args, log = console) {
  const dryRun = args.includes('--dry-run');
  const requested = [...new Set(args.filter(arg => arg !== '--dry-run'))];
  if (!requested.length || (requested.includes('--all') && requested.length > 1)) throw Error(usage);
  const data = directory(join(root, 'data'));
  const drafts = directory(join(directory(join(root, '.state')), 'agents'));
  const output = join(data, 'agents');
  if (stat(output)) directory(output);
  const { value } = readJson(join(data, 'agent-catalog.json'));
  const items = catalogSchema.safeParse(value);
  if (!items.success || items.data.some(item => !validSlug(item.slug))) throw Error('核心 Agent 清单格式错误或标识重复');
  const catalog = new Map(items.data.map(item => [item.slug, item]));
  const files = new Set(readdirSync(drafts));
  const slugs = requested[0] === '--all'
    ? [...catalog.keys()].filter(slug => files.has(slug + '.json'))
    : requested;
  if (!slugs.length) throw Error('未找到清单中的草稿');
  let failed = 0;
  for (const slug of slugs) {
    try {
      if (!catalog.has(slug)) throw Error('不在核心 Agent 清单中');
      if (!files.has(slug + '.json')) throw Error('缺少同名草稿');
      log.log(slug + ' · ' + importOne(catalog.get(slug), drafts, output, dryRun));
    } catch (error) {
      failed++;
      log.error((validSlug(slug) ? slug : '非法标识') + ' · 错误 · ' + error.message);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  try {
    process.exitCode = importAgents(fileURLToPath(new URL('../', import.meta.url)), process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
