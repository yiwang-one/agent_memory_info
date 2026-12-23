#!/usr/bin/env node
// 兼容入口：等价于 node scripts/repo-requirements.mjs --repo openviking
// 多仓库需求雷达已统一到 scripts/repo-requirements.mjs；保留本文件方便旧命令继续使用。

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'repo-requirements.mjs');
const res = spawnSync(process.execPath, [script, '--repo', 'openviking', ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(res.status ?? 1);
