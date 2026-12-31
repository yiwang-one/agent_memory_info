// 支持在替换正式档案前，单独校验一份或多份 Trae 草稿。
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentSchema, catalogSchema } from '../src/lib/agent-schema.mjs';

const directory = fileURLToPath(new URL('../data/agents/', import.meta.url));
const catalog = catalogSchema.parse(JSON.parse(readFileSync(join(directory, '../agent-catalog.json'), 'utf8')));
const complete = process.argv.includes('--complete');
const drafts = process.argv.slice(2).filter(arg => arg !== '--complete');
if (complete && drafts.length) throw Error('--complete 仅检查本地正式档案');
const files = drafts.length
  ? drafts.map((file) => resolve(file))
  : readdirSync(directory).filter((name) => name.endsWith('.json')).map((name) => join(directory, name));

if (!files.length) throw new Error('data/agents/ 下缺少核心 Agent 档案');
for (const file of files) {
  const report = (message) => {
    console.error(`${file}: ${message}`);
    process.exitCode = 1;
  };
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    // 不在校验日志中输出未审查的正文或链接。
    report(error instanceof SyntaxError ? 'JSON 格式错误 ' + (error.message.match(/position \d+/)?.[0] ?? '') : error.message);
    continue;
  }
  const result = agentSchema.safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) {
      report(`${issue.path.join('.') || '根节点'} · ${issue.message}`);
    }
    continue;
  }
  if (!drafts.length && basename(file) !== result.data.slug + '.json') {
    report('正式档案的文件名应为 <slug>.json');
  }
  const product = catalog.find(item => item.slug === result.data.slug);
  if (!product || product.name !== result.data.name) report('产品标识和名称须与核心 Agent 清单一致');
}
if (complete && files.length !== catalog.length) {
  const missing = catalog.filter(item => !files.includes(join(directory, item.slug + '.json')));
  console.error('清单未覆盖完整，缺少 ' + missing.map(item => item.name).join('、'));
  process.exitCode = 1;
}
if (!process.exitCode) console.log(`核心 Agent 档案校验通过，共 ${files.length} 份。`);
