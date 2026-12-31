import test from 'node:test';
import assert from 'node:assert/strict';
import { researchModules, verifyDeployment } from './verify-agent-deployment.mjs';

const sha = 'b'.repeat(64);
const date = '2026-12-31';
const version = '<meta name="yishu-release" content="' + sha + '">';
const page = version + '<div data-issue="' + date + '">';
const directory = version + '<div id="agent-catalog">';
const mock = { sleep: async () => {}, attempts: 2, log: () => {} };

test('相同期次的旧提交还在缓存时等到新提交，且核对固定页和产品目录', async () => {
  const checked = [];
  await verifyDeployment(sha, date, { ...mock, request: async (url, options) => {
    const path = url.pathname;
    checked.push(path);
    assert.equal(url.origin, 'https://yiwang-one.github.io');
    assert.equal(options.redirect, 'error');
    return new Response(checked.length === 1 ? page.replace(sha, 'a'.repeat(64)) :
      path.endsWith('catalog/') ? directory : page);
  }});
  const base = '/agent_memory_info/agents/';
  assert.deepEqual(checked, [base, base, base + 'catalog/', base + 'observe/' + date + '/']);
});
test('不接受错误期次、坏链接和未完成的部署', async () => {
  for (const response of [() => new Response(page.replace(date,'2026-12-29')), () => new Response('',{status:404}),
    url => new Response(url.pathname.endsWith('catalog/') ? directory.replace(sha,'') : page)]) {
    await assert.rejects(verifyDeployment(sha, date, { ...mock, request: response }), /部署尚未确认/);
  }
  await assert.rejects(verifyDeployment(sha, '2026-02-30'), /出刊日/);
  await assert.rejects(verifyDeployment('HEAD', date), /提交号/);
});

test('只回读所选研究首页，同时核对提交和出刊日', async () => {
  const base = '/agent_memory_info/';
  const all = ['services', 'papers', 'business'];
  for (const modules of [['services'], ['papers'], ['business'], ['services', 'papers'],
    ['services', 'business'], ['business', 'papers'], all]) {
    const checked = [];
    await verifyDeployment(sha, date, { ...mock, modules, request: async url => {
      checked.push(url.pathname);
      return new Response(url.pathname.endsWith('catalog/') ? directory : page);
    }});
    assert.deepEqual(checked, ['agents/', 'agents/catalog/', 'agents/observe/' + date + '/',
      ...modules.map(name => name + '/')].map(path => base + path));
  }
  for (const name of all) {
    for (const stale of [page.replace(sha, 'a'.repeat(64)), page.replace(date, '2026-12-30')]) {
      await assert.rejects(verifyDeployment(sha, date, { ...mock, modules: all,
        request: async url => new Response(url.pathname === base + name + '/' ? stale :
          url.pathname.endsWith('catalog/') ? directory : page) }), /部署尚未确认/);
    }
  }
});

test('复查参数仅允许指定模块各一次', async () => {
  assert.deepEqual(researchModules(['--papers', '--services']), ['papers', 'services']);
  assert.deepEqual(researchModules(['--business', '--services', '--papers']), ['business', 'services', 'papers']);
  for (const flags of [['--all'], ['papers'], ['--services', '--services'], ['--business', '--business']]) {
    assert.throws(() => researchModules(flags), /模块参数/);
  }
  await assert.rejects(verifyDeployment(sha, date, { ...mock, modules: ['../other'], request: assert.fail }), /模块参数/);
});
