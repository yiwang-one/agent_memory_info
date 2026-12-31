// 仅回读自己站点的部署版本、期次和目录标识。不获取、生成或修订研究资料。
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tls from 'node:tls';
import { setTimeout as wait } from 'node:timers/promises';

const site = 'https://yiwang-one.github.io/agent_memory_info/agents/';
const validSha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

const sections = ['services', 'papers', 'business'];
export function researchModules(flags) {
  if (new Set(flags).size !== flags.length || flags.some(flag => !sections.some(name => flag === '--' + name))) {
    throw Error('研究模块参数仅支持 --services、--papers 和 --business，各限一次');
  }
  return flags.map(flag => flag.slice(2));
}

export async function verifyDeployment(sha, date, { request = fetch, sleep = wait, log = console.log, attempts = 24, modules = [] } = {}) {
  if (!validSha.test(sha) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) {
    throw Error('需要完整的提交号和有效出刊日 YYYY-MM-DD');
  }
  const selected = researchModules(modules.map(name => '--' + name));
  if (request === fetch && typeof tls.setDefaultCACertificates === 'function') {
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]);
  }
  async function check(path, marker, attempt) {
    const url = new URL(path, site);
    url.searchParams.set('release', sha.slice(0,16) + '-' + attempt);
    const response = await request(url, {
      signal: AbortSignal.timeout(12_000), redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) throw Error('HTTP ' + response.status);
    const html = await response.text();
    if (!html.includes('name="yishu-release" content="' + sha + '"')) throw Error('线上提交尚不匹配');
    if (!html.includes(marker)) throw Error('页面标识不匹配 ' + path);
  }
  for (let i = 1; i <= attempts; i++) {
    try {
      await check('', 'data-issue="' + date + '"', i);
      await Promise.all([
        check('catalog/', 'id="agent-catalog"', i),
        check('observe/' + date + '/', 'data-issue="' + date + '"', i),
        ...selected.map(name => check('../' + name + '/', 'data-issue="' + date + '"', i)),
      ]);
      log(['verified', sha, date, site, ...selected].join(' '));
      return;
    } catch (error) {
      const reason = error.cause?.code ?? error.message;
      if (i === attempts) throw Error('部署尚未确认，' + reason);
      if (i === 1 || i % 4 === 0) log('等待 GitHub Pages ' + i + '/' + attempts + ' · ' + reason);
      await sleep(10000);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await verifyDeployment(process.argv[2], process.argv[3], { modules: researchModules(process.argv.slice(4)) });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
