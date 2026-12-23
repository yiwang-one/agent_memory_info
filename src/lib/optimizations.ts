import { getCollection, type CollectionEntry } from 'astro:content';
import { withBase } from './content';
import { normalizeEntity } from './entities';

export type Optimization = CollectionEntry<'optimizations'>;

export interface BranchInfo {
  name: string;
  note?: string;
  url?: string;
}

export interface MetricInfo {
  name: string;
  before: string;
  after: string;
  delta?: string;
  note?: string;
}

/** 优化点类型色：GitHub open 绿，和仓库的紫蓝区分开 */
export const OPT_COLOR = '#1a7f37';

export const PR_STATUS_LABEL: Record<string, string> = {
  open: '进行中',
  merged: '已合并',
  draft: '草稿',
  closed: '已关闭',
  local: '本地分支',
};

/** 只输出 published 的优化点，按日期倒序 */
export async function getOptimizations(): Promise<Optimization[]> {
  const all = await getCollection('optimizations');
  return all
    .filter((o) => o.data.status === 'published')
    .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

export function optHref(opt: Optimization): string {
  return withBase(`/optimizations/${opt.id}`);
}

/** branches 既支持纯字符串也支持 { name, note, url }，统一成对象 */
export function branchesOf(opt: Optimization): BranchInfo[] {
  return opt.data.branches.map((b) => (typeof b === 'string' ? { name: b } : b));
}

/** repo 支持 owner/name 或完整 URL */
export function repoUrl(repo: string): string {
  return /^https?:\/\//i.test(repo) ? repo : `https://github.com/${repo.replace(/^\/+|\/+$/g, '')}`;
}

/** 展示用仓库名：把 https://github.com/ 前缀去掉 */
export function repoLabel(repo: string): string {
  return repo
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
}

/** 拆成 owner / name，用于 GitHub 风格的仓库标题 */
export function repoParts(repo: string): { owner: string; name: string } {
  const label = repoLabel(repo);
  const i = label.indexOf('/');
  if (i < 0) return { owner: '', name: label };
  return { owner: label.slice(0, i), name: label.slice(i + 1) };
}

/** PR 状态对应的图标名（见 GhIcon.astro） */
export function prIcon(status: string): string {
  const map: Record<string, string> = {
    merged: 'merge',
    open: 'pr',
    draft: 'pr-draft',
    closed: 'pr-closed',
    local: 'branch',
  };
  return map[status] ?? 'pr';
}

/** 机器环境标签对应的图标名 */
export function environmentIcon(label: string): string {
  const l = label.toLowerCase();
  if (/cpu|处理器|核心/.test(l)) return 'cpu';
  if (/gpu|显卡|显存/.test(l)) return 'gpu';
  if (/内存|ram|memory/.test(l)) return 'memory';
  if (/系统|os|linux|ubuntu|windows|mac/.test(l)) return 'monitor';
  if (/运行时|runtime|python|node|torch|依赖/.test(l)) return 'terminal';
  return 'layers';
}

/** 从 "128 ms" / "91.2%" / "7.8" 这类字符串里取第一个数字 */
export function parseLeadingNumber(value: string): number | null {
  const m = String(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** 优化前 / 优化后条形对比的相对宽度（百分比） */
export function metricBars(before: string, after: string): { before: number; after: number } | null {
  const b = parseLeadingNumber(before);
  const a = parseLeadingNumber(after);
  if (b === null || a === null) return null;
  const max = Math.max(Math.abs(b), Math.abs(a));
  if (!max) return null;
  return {
    before: Math.max(6, Math.round((Math.abs(b) / max) * 100)),
    after: Math.max(6, Math.round((Math.abs(a) / max) * 100)),
  };
}

/** 变化值的语气：持平用灰色，成本/退化类用琥珀色，其余按收益用绿色 */
export function deltaTone(delta?: string): 'good' | 'flat' | 'warn' {
  if (!delta) return 'flat';
  const t = delta.trim();
  if (/持平|不变|一致|无变化|^0(?:\.0+)?%?$/.test(t)) return 'flat';
  if (/成本|代价|增加|上升|变慢|退化|劣化|额外|多耗/.test(t)) return 'warn';
  return 'good';
}

/** 把仓库条目 URL（或优化点的 repo 字段）归一成 owner/name，用于互相匹配 */
export function repoSlug(urlOrRepo: string): string {
  return repoLabel(urlOrRepo).toLowerCase();
}

/** PR 号去掉可能带的 "#" */
export function prNumberText(n: number | string | undefined): string {
  if (n === undefined) return '';
  return String(n).replace(/^#/, '');
}

export function prStatusLabel(status: string): string {
  return PR_STATUS_LABEL[status] ?? status;
}

export function entitiesOfOpt(opt: Optimization): string[] {
  return (opt.data.entities ?? [])
    .map(normalizeEntity)
    .filter((e) => e && !e.includes('/'));
}

/** 机器环境统一成键值列表（允许在 frontmatter 里直接写一段文字） */
export function environmentOf(opt: Optimization): { label: string; value: string }[] {
  const env = opt.data.environment;
  if (!Array.isArray(env)) return [];
  return env.map((e) => ({ label: e.label, value: String(e.value) }));
}

export interface RepoGroup {
  repo: string;
  label: string;
  url: string;
  /** 该仓库下所有优化点涉及的源码分支（去重、保持出现顺序） */
  branches: string[];
  items: Optimization[];
}

/** 按仓库分组，组内按日期倒序（输入已排序，保持首次出现顺序） */
export function groupByRepo(opts: Optimization[]): RepoGroup[] {
  const map = new Map<string, RepoGroup>();
  for (const opt of opts) {
    const label = repoLabel(opt.data.repo);
    const key = label.toLowerCase();
    let group = map.get(key);
    if (!group) {
      group = { repo: opt.data.repo, label, url: repoUrl(opt.data.repo), branches: [], items: [] };
      map.set(key, group);
    }
    group.items.push(opt);
    for (const b of branchesOf(opt)) {
      if (!group.branches.includes(b.name)) group.branches.push(b.name);
    }
  }
  return [...map.values()];
}

/** 某仓库条目下的优化点：按仓库 URL / owner/name 匹配 */
export function optimizationsForRepo(opts: Optimization[], repoEntryUrl: string): Optimization[] {
  const slug = repoSlug(repoEntryUrl);
  if (!slug) return [];
  return opts.filter((o) => repoSlug(o.data.repo) === slug);
}
