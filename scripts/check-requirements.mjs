// 校验需求雷达数据与静态产物：
// 1) data/requirements/repos/*.json：每个仓库数据自洽、每条 PR 只出现一次、页面与站内链接完整；
// 2) data/requirements/papers.json：每篇论文只出现一次、日期/方向/站内论文映射自洽；
// 3) dist/requirements/**：首页、各仓库栏目页、需求详情页、论文栏目页与详情页齐全且链接不坏。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import config from '../astro.config.mjs';

const base = config.base.replace(/\/$/, '') + '/';
const root = 'dist';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ARXIV_RE = /^\d{4}\.\d{4,5}$/;
const PR_ROLES = new Set(['core', 'support', 'history']);
const PR_STAGES = new Set(['shipped', 'iterating']);
const PAPER_ROLES = new Set(['core', 'support', 'context']);
const PAPER_STAGES = new Set(['emerging', 'iterating']);
const ICONS = new Set([
  'repo', 'branch', 'pr', 'merge', 'pr-draft', 'pr-closed', 'zap', 'cpu', 'gpu', 'memory', 'monitor',
  'terminal', 'calendar', 'clock', 'flask', 'activity', 'file', 'check', 'arrow-right', 'external',
  'layers', 'sparkles', 'tag', 'search', 'target', 'users', 'inbox', 'quote',
]);

function assertTypeLabels(meta, where) {
  assert.ok(meta.type_labels && typeof meta.type_labels === 'object', `${where}: meta.type_labels 缺失`);
}

// ---------- 仓库需求雷达 ----------

const REPO_DIR = 'data/requirements/repos';
assert.ok(existsSync(REPO_DIR), `缺少 ${REPO_DIR} 目录`);
const repoNames = readdirSync(REPO_DIR).filter((f) => f.endsWith('.json')).sort();
assert.ok(repoNames.length > 0, '至少应有 1 个仓库需求雷达数据文件');

const repoSigs = new Set();
let totalPrs = 0;
let totalReqPrs = 0;
const repoPages = [];

for (const fileName of repoNames) {
  const file = join(REPO_DIR, fileName);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const meta = data.meta ?? {};
  const reqs = data.requirements ?? [];
  const smalls = data.small_prs ?? [];
  const slugFromFile = fileName.replace(/\.json$/, '');
  const where0 = `仓库数据 ${fileName}`;

  const repo = meta.repo;
  assert.ok(typeof repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(repo), `${where0}: meta.repo 不合法`);
  assert.ok(meta.repo_name && meta.repo_url, `${where0}: meta 缺少仓库信息`);
  assert.ok(SLUG_RE.test(meta.repo_slug ?? ''), `${where0}: meta.repo_slug 不合法`);
  assert.equal(meta.repo_slug, slugFromFile, `${where0}: meta.repo_slug 应与文件名一致`);
  assert.ok(!repoSigs.has(meta.repo_slug), `仓库 slug 重复: ${meta.repo_slug}`);
  repoSigs.add(meta.repo_slug);
  assert.ok(typeof meta.description === 'string' && meta.description.trim(), `${where0}: meta.description 为空`);
  assert.ok(Number.isFinite(meta.order), `${where0}: meta.order 应为数字`);
  assert.ok(DATE_RE.test(meta.updated_at), `${where0}: meta.updated_at 应为 YYYY-MM-DD`);
  assert.ok(DATE_RE.test(meta.window?.since) && DATE_RE.test(meta.window?.until), `${where0}: meta.window 日期不合法`);
  assert.ok(Array.isArray(meta.criteria) && meta.criteria.length >= 1, `${where0}: meta.criteria 为空`);
  assert.ok(typeof meta.run_note === 'string' && meta.run_note.trim(), `${where0}: meta.run_note 为空`);
  assert.ok(meta.module_labels && typeof meta.module_labels === 'object', `${where0}: meta.module_labels 缺失`);
  assertTypeLabels(meta, where0);
  assert.ok(Number.isInteger(meta.total_merged) && meta.total_merged > 0, `${where0}: meta.total_merged 不合法`);

  const seen = new Map();
  const modulesUsed = new Set();
  const typesUsed = new Set();
  const allDates = [];
  const ids = new Set();

  function checkPr(p, where) {
    assert.ok(Number.isInteger(p.number) && p.number > 0, `${where}: PR number 不合法`);
    assert.ok(!seen.has(p.number), `${where0}: PR #${p.number} 重复出现：${seen.get(p.number)} 与 ${where}`);
    seen.set(p.number, where);
    assert.ok(typeof p.title === 'string' && p.title.trim(), `${where0} #${p.number}: title 为空`);
    assert.equal(p.url, `https://github.com/${repo}/pull/${p.number}`, `${where0} #${p.number}: url 不匹配`);
    assert.ok(DATE_RE.test(p.merged_at), `${where0} #${p.number}: merged_at 不合法`);
    assert.ok(typeof p.author === 'string' && p.author.trim(), `${where0} #${p.number}: author 为空`);
    for (const k of ['additions', 'deletions', 'changed_files']) {
      assert.ok(Number.isInteger(p[k]) && p[k] >= 0, `${where0} #${p.number}: ${k} 不合法`);
    }
    assert.ok(meta.type_labels[p.type], `${where0} #${p.number}: 未登记的 type ${p.type}`);
    assert.equal(p.type_label, meta.type_labels[p.type], `${where0} #${p.number}: type_label 与 type 不一致`);
    typesUsed.add(p.type);
    allDates.push(p.merged_at);
  }

  for (const r of reqs) {
    assert.ok(SLUG_RE.test(r.id), `${where0}: 需求 id 不合法: ${r.id}`);
    assert.ok(!ids.has(r.id), `${where0}: 需求 id 重复: ${r.id}`);
    ids.add(r.id);
    const where = `${meta.repo_slug} 需求 ${r.id}`;
    assert.ok(meta.module_labels[r.module], `${where}: 未登记的 module ${r.module}`);
    assert.ok(ICONS.has(r.icon), `${where}: icon ${r.icon} 不在 GhIcon 列表`);
    assert.ok(PR_STAGES.has(r.stage), `${where}: stage ${r.stage} 不合法`);
    for (const k of ['title', 'one_liner', 'want', 'problem', 'boundary', 'audience']) {
      assert.ok(typeof r[k] === 'string' && r[k].trim(), `${where}: ${k} 为空`);
    }
    for (const k of ['delivered', 'why', 'tags']) {
      assert.ok(Array.isArray(r[k]) && r[k].length > 0, `${where}: ${k} 为空`);
      for (const item of r[k]) assert.ok(typeof item === 'string' && item.trim(), `${where}: ${k} 含空项`);
    }
    assert.ok(Array.isArray(r.prs) && r.prs.length > 0, `${where}: 没有 PR`);
    assert.ok(r.prs.some((p) => p.role === 'core'), `${where}: 至少需要一个 core PR`);
    for (const p of r.prs) {
      checkPr(p, where);
      assert.ok(PR_ROLES.has(p.role), `${where} #${p.number}: role 不合法`);
      assert.ok(typeof p.note === 'string' && p.note.trim(), `${where} #${p.number}: note 为空`);
    }
    const dates = r.prs.map((p) => p.merged_at).sort();
    assert.equal(r.first_merged, dates[0], `${where}: first_merged 与 PR 不一致`);
    assert.equal(r.last_merged, dates[dates.length - 1], `${where}: last_merged 与 PR 不一致`);
    modulesUsed.add(r.module);
  }

  for (const p of smalls) {
    const where = `${meta.repo_slug} 小改动 #${p.number}`;
    checkPr(p, where);
    assert.ok(meta.module_labels[p.module], `${where}: 未登记的 module ${p.module}`);
    assert.ok(typeof p.plain === 'string' && p.plain.trim(), `${where}: plain 为空`);
    modulesUsed.add(p.module);
  }

  assert.equal(meta.total_merged, seen.size, `${where0}: meta.total_merged=${meta.total_merged} 与实际 PR 数 ${seen.size} 不一致`);
  allDates.sort();
  assert.equal(meta.last_merged_at, allDates[allDates.length - 1], `${where0}: meta.last_merged_at 应为最新合入日期`);
  assert.equal(meta.window.until, allDates[allDates.length - 1], `${where0}: meta.window.until 应为最新合入日期`);
  assert.equal(meta.window.since, allDates[0], `${where0}: meta.window.since 应为最早合入日期`);
  for (const m of modulesUsed) assert.ok(meta.module_labels[m], `${where0}: module_labels 缺少 ${m}`);
  for (const m of Object.keys(meta.module_labels)) assert.ok(modulesUsed.has(m), `${where0}: module_labels 含未使用的 ${m}`);
  for (const t of typesUsed) assert.ok(meta.type_labels[t], `${where0}: type_labels 缺少 ${t}`);

  totalPrs += seen.size;
  totalReqPrs += reqs.reduce((n, r) => n + r.prs.length, 0);

  for (const page of [
    join('requirements', 'repos', meta.repo_slug, 'index.html'),
    ...reqs.map((r) => join('requirements', 'repos', meta.repo_slug, r.id, 'index.html')),
  ]) {
    assert.ok(existsSync(join(root, page)), `缺少页面: dist/${page.replace(/\\/g, '/')}，请先执行 astro build`);
    repoPages.push(page);
  }
}

// ---------- 论文需求雷达 ----------

const PAPER_FILE = 'data/requirements/papers.json';
assert.ok(existsSync(PAPER_FILE), `缺少 ${PAPER_FILE}`);
const pdata = JSON.parse(readFileSync(PAPER_FILE, 'utf8'));
const pmeta = pdata.meta ?? {};
const preqs = pdata.requirements ?? [];
const smallPapers = pdata.small_papers ?? [];

const pw = '论文需求雷达';
assert.equal(pmeta.source, 'arxiv', `${pw}: meta.source 应为 arxiv`);
assert.ok(typeof pmeta.title === 'string' && pmeta.title.trim(), `${pw}: meta.title 为空`);
assert.ok(typeof pmeta.description === 'string' && pmeta.description.trim(), `${pw}: meta.description 为空`);
assert.ok(DATE_RE.test(pmeta.updated_at), `${pw}: meta.updated_at 应为 YYYY-MM-DD`);
assert.ok(DATE_RE.test(pmeta.window?.since) && DATE_RE.test(pmeta.window?.until), `${pw}: meta.window 日期不合法`);
assert.ok(Array.isArray(pmeta.criteria) && pmeta.criteria.length >= 1, `${pw}: meta.criteria 为空`);
assert.ok(typeof pmeta.run_note === 'string' && pmeta.run_note.trim(), `${pw}: meta.run_note 为空`);
assert.ok(pmeta.direction_labels && typeof pmeta.direction_labels === 'object', `${pw}: direction_labels 缺失`);
assert.ok(pmeta.role_labels && typeof pmeta.role_labels === 'object', `${pw}: role_labels 缺失`);
assert.ok(pmeta.stage_labels && typeof pmeta.stage_labels === 'object', `${pw}: stage_labels 缺失`);
assert.ok(Number.isInteger(pmeta.total_papers) && pmeta.total_papers > 0, `${pw}: meta.total_papers 不合法`);

const pSeen = new Map();
const pDates = [];
const dirsUsed = new Set();
const stagesUsed = new Set();
const rolesUsed = new Set();
const pIds = new Set();

function checkPaperRef(p, where) {
  assert.ok(typeof p.arxiv_id === 'string' && ARXIV_RE.test(p.arxiv_id), `${where}: arxiv_id 不合法: ${p.arxiv_id}`);
  assert.ok(!pSeen.has(p.arxiv_id), `${pw}: 论文 ${p.arxiv_id} 重复出现：${pSeen.get(p.arxiv_id)} 与 ${where}`);
  pSeen.set(p.arxiv_id, where);
  assert.ok(typeof p.title === 'string' && p.title.trim(), `${where}: title 为空`);
  assert.equal(p.url, `https://arxiv.org/abs/${p.arxiv_id}`, `${where}: url 不匹配`);
  assert.ok(DATE_RE.test(p.published_at), `${where}: published_at 不合法`);
  assert.ok(Array.isArray(p.authors) && p.authors.length > 0, `${where}: authors 为空`);
  for (const a of p.authors) assert.ok(typeof a === 'string' && a.trim(), `${where}: authors 含空项`);
  if (p.local_slug) {
    assert.ok(typeof p.local_slug === 'string' && SLUG_RE.test(p.local_slug.replace(/\//g, '-')), `${where}: local_slug 不合法`);
    assert.ok(p.local_slug.endsWith(p.arxiv_id.replace('.', '-')), `${where}: local_slug 与 arxiv_id 不一致`);
    const localFile = join('src', 'content', 'papers', `${p.local_slug}.md`);
    assert.ok(existsSync(localFile), `${where}: local_slug 指向不存在的论文文件 ${localFile}`);
    const md = readFileSync(localFile, 'utf8');
    assert.ok(/^status:\s*published\s*$/m.test(md), `${where}: 站内论文 ${p.local_slug} 不是 published`);
  }
  pDates.push(p.published_at);
}

for (const r of preqs) {
  assert.ok(SLUG_RE.test(r.id), `${pw}: 需求 id 不合法: ${r.id}`);
  assert.ok(!pIds.has(r.id), `${pw}: 需求 id 重复: ${r.id}`);
  pIds.add(r.id);
  const where = `论文需求 ${r.id}`;
  assert.ok(pmeta.direction_labels[r.direction], `${where}: 未登记的 direction ${r.direction}`);
  assert.ok(ICONS.has(r.icon), `${where}: icon ${r.icon} 不在 GhIcon 列表`);
  assert.ok(PAPER_STAGES.has(r.stage), `${where}: stage ${r.stage} 不合法`);
  assert.ok(pmeta.stage_labels[r.stage], `${where}: stage_labels 缺少 ${r.stage}`);
  for (const k of ['title', 'one_liner', 'want', 'problem', 'boundary', 'audience']) {
    assert.ok(typeof r[k] === 'string' && r[k].trim(), `${where}: ${k} 为空`);
  }
  for (const k of ['delivered', 'why', 'tags']) {
    assert.ok(Array.isArray(r[k]) && r[k].length > 0, `${where}: ${k} 为空`);
    for (const item of r[k]) assert.ok(typeof item === 'string' && item.trim(), `${where}: ${k} 含空项`);
  }
  assert.ok(Array.isArray(r.papers) && r.papers.length > 0, `${where}: 没有论文`);
  assert.ok(r.papers.some((p) => p.role === 'core'), `${where}: 至少需要一篇 core 论文`);
  for (const p of r.papers) {
    checkPaperRef(p, `${where} ${p.arxiv_id}`);
    assert.ok(PAPER_ROLES.has(p.role), `${where} ${p.arxiv_id}: role 不合法`);
    assert.ok(typeof p.note === 'string' && p.note.trim(), `${where} ${p.arxiv_id}: note 为空`);
    rolesUsed.add(p.role);
  }
  const dates = r.papers.map((p) => p.published_at).sort();
  assert.equal(r.first_published, dates[0], `${where}: first_published 与论文不一致`);
  assert.equal(r.last_published, dates[dates.length - 1], `${where}: last_published 与论文不一致`);
  dirsUsed.add(r.direction);
  stagesUsed.add(r.stage);
}

for (const p of smallPapers) {
  const where = `论文小条目 ${p.arxiv_id}`;
  checkPaperRef(p, where);
  assert.ok(pmeta.direction_labels[p.direction], `${where}: 未登记的 direction ${p.direction}`);
  assert.ok(typeof p.plain === 'string' && p.plain.trim(), `${where}: plain 为空`);
  dirsUsed.add(p.direction);
}

assert.equal(pmeta.total_papers, pSeen.size, `${pw}: meta.total_papers=${pmeta.total_papers} 与实际论文数 ${pSeen.size} 不一致`);
pDates.sort();
assert.equal(pmeta.last_published_at, pDates[pDates.length - 1], `${pw}: meta.last_published_at 应为最新发表日期`);
assert.equal(pmeta.window.until, pDates[pDates.length - 1], `${pw}: meta.window.until 应为最新发表日期`);
assert.equal(pmeta.window.since, pDates[0], `${pw}: meta.window.since 应为最早发表日期`);
for (const d of dirsUsed) assert.ok(pmeta.direction_labels[d], `${pw}: direction_labels 缺少 ${d}`);
for (const d of Object.keys(pmeta.direction_labels)) assert.ok(dirsUsed.has(d), `${pw}: direction_labels 含未使用的 ${d}`);
for (const r of rolesUsed) assert.ok(pmeta.role_labels[r], `${pw}: role_labels 缺少 ${r}`);
for (const s of stagesUsed) assert.ok(pmeta.stage_labels[s], `${pw}: stage_labels 缺少 ${s}`);

// ---------- 静态产物检查 ----------

const radarDir = join(root, 'requirements');
assert.ok(existsSync(join(radarDir, 'index.html')), '缺少 dist/requirements/index.html，请先执行 astro build');
assert.ok(existsSync(join(radarDir, 'papers', 'index.html')), '缺少 dist/requirements/papers/index.html');
for (const r of preqs) {
  assert.ok(existsSync(join(radarDir, 'papers', r.id, 'index.html')), `缺少论文需求详情页: ${r.id}`);
}
const pages = readdirSync(radarDir, { recursive: true }).filter((f) => f.endsWith('index.html'));
for (const page of pages) {
  const html = readFileSync(join(radarDir, page), 'utf8');
  assert.equal(html.match(/<h1(?:\s|>)/g)?.length, 1, page + ' should have a single heading');
  assert.ok(html.includes('需求雷达'), page + ' 应包含需求雷达标识');
  for (const [, href] of html.matchAll(/<a\s[^>]*?href="([^"]+)"/g)) {
    if (href.startsWith('https://') || href.startsWith('#') || href.startsWith('mailto:')) continue;
    assert.ok(href.startsWith(base), page + ': invalid path ' + href);
    let target = join(root, decodeURIComponent(href.slice(base.length).split(/[?#]/)[0]));
    if (statSync(target, { throwIfNoEntry: false })?.isDirectory()) target = join(target, 'index.html');
    assert.ok(existsSync(target), page + ': broken link ' + href);
  }
}

const pReqPaperCount = preqs.reduce((n, r) => n + r.papers.length, 0);
console.log(
  `Verified ${repoSigs.size} repo radars (${totalReqPrs} PRs in requirements, ${totalPrs} merged PRs total), ` +
    `paper radar (${preqs.length} requirements, ${pReqPaperCount} papers in requirements, ${smallPapers.length} small papers, ${pSeen.size} total), ` +
    `${pages.length} radar pages.`,
);
