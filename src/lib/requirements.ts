import paperRaw from '../../data/requirements/papers.json';
import { withBase } from './content';

export type PrRole = 'core' | 'support' | 'history';
export type RequirementStage = 'shipped' | 'iterating';

export interface PrRef {
  number: number;
  title: string;
  url: string;
  merged_at: string;
  author: string;
  additions: number;
  deletions: number;
  changed_files: number;
  type: string;
  type_label: string;
  role?: PrRole;
  note?: string;
}

export interface Requirement {
  id: string;
  module: string;
  icon: string;
  stage: RequirementStage;
  title: string;
  one_liner: string;
  want: string;
  problem: string;
  delivered: string[];
  boundary: string;
  why: string[];
  audience: string;
  tags: string[];
  first_merged: string;
  last_merged: string;
  prs: PrRef[];
}

export interface SmallPr extends PrRef {
  module: string;
  plain: string;
}

export interface RequirementsMeta {
  repo: string;
  repo_name: string;
  repo_url: string;
  repo_slug?: string;
  description?: string;
  order?: number;
  updated_at: string;
  last_merged_at: string;
  last_run_at: string;
  window: { since: string; until: string };
  total_merged: number;
  mode: string;
  run_note: string;
  criteria: { title: string; text: string }[];
  module_labels: Record<string, string>;
  type_labels: Record<string, string>;
  runs?: {
    at: string;
    mode: string;
    since: string;
    fetched: number;
    attached: number;
    created: string[];
    small: number;
    fallback: number;
    failed?: number[];
  }[];
}

export interface RequirementsData {
  meta: RequirementsMeta;
  requirements: Requirement[];
  small_prs: SmallPr[];
}

// ---------- 论文需求雷达 ----------

export type PaperRole = 'core' | 'support' | 'context';
export type PaperStage = 'emerging' | 'iterating';

export interface PaperRef {
  arxiv_id: string;
  title: string;
  url: string;
  published_at: string;
  authors: string[];
  role?: PaperRole;
  note?: string;
  local_slug?: string;
  summary?: string;
}

export interface PaperRequirement {
  id: string;
  direction: string;
  icon: string;
  stage: PaperStage;
  title: string;
  one_liner: string;
  want: string;
  problem: string;
  delivered: string[];
  boundary: string;
  why: string[];
  audience: string;
  tags: string[];
  first_published: string;
  last_published: string;
  papers: PaperRef[];
}

export interface SmallPaper extends PaperRef {
  direction: string;
  plain: string;
}

export interface PapersMeta {
  source: string;
  title: string;
  description: string;
  updated_at: string;
  last_published_at: string;
  last_run_at: string;
  window: { since: string; until: string };
  total_papers: number;
  mode: string;
  run_note: string;
  criteria: { title: string; text: string }[];
  direction_labels: Record<string, string>;
  stage_labels: Record<string, string>;
  role_labels: Record<string, string>;
  runs?: {
    at: string;
    mode: string;
    since: string;
    fetched: number;
    attached: number;
    created: string[];
    small: number;
    fallback: number;
    failed?: string[];
  }[];
}

export interface PapersData {
  meta: PapersMeta;
  requirements: PaperRequirement[];
  small_papers: SmallPaper[];
}

// ---------- 加载数据 ----------

const repoModules = import.meta.glob('../../data/requirements/repos/*.json', {
  eager: true,
  import: 'default',
});

function unwrapModule(mod: unknown): RequirementsData {
  const m = mod as { default?: unknown };
  return (m?.default ?? mod) as RequirementsData;
}

export const radars: RequirementsData[] = Object.values(repoModules)
  .map(unwrapModule)
  .sort((a, b) => (a.meta.order ?? 99) - (b.meta.order ?? 99));

export const papers = paperRaw as unknown as PapersData;

export const ROLE_LABEL: Record<PrRole, string> = {
  core: '核心改动',
  support: '配套改动',
  history: '过程记录',
};

export const STAGE_LABEL: Record<RequirementStage, string> = {
  shipped: '已成形',
  iterating: '持续迭代',
};

export const PAPER_ROLE_LABEL: Record<PaperRole, string> = {
  core: '核心论文',
  support: '支撑论文',
  context: '背景参考',
};

export const PAPER_STAGE_LABEL: Record<PaperStage, string> = {
  emerging: '新近出现',
  iterating: '持续发酵',
};

// ---------- 仓库需求雷达 helpers ----------

export function repoSlugOf(data: RequirementsData): string {
  return data.meta.repo_slug || data.meta.repo?.split('/').pop()?.toLowerCase() || '';
}

export function getRadar(slug: string): RequirementsData | undefined {
  return radars.find((r) => repoSlugOf(r) === slug);
}

export function moduleLabel(slug: string, key: string): string {
  return getRadar(slug)?.meta.module_labels[key] ?? key;
}

/** 需求雷达汇总页 */
export function radarHomeHref(): string {
  return withBase('/requirements');
}

/** 某个仓库的需求雷达列表页 / 详情页 */
export function radarHref(slug: string, id?: string): string {
  return withBase(id ? `/requirements/repos/${slug}/${id}` : `/requirements/repos/${slug}`);
}

export function prShort(n: number): string {
  return `#${n}`;
}

/** "2026-12-15" → "12-15" */
export function shortDate(iso: string): string {
  return iso.slice(5);
}

export function radarStats(data: RequirementsData) {
  const reqs = data.requirements;
  const prCount = reqs.reduce((n, r) => n + r.prs.length, 0);
  const modules = new Set<string>([
    ...reqs.map((r) => r.module),
    ...data.small_prs.map((p) => p.module),
  ]);
  return {
    requirements: reqs.length,
    prCount,
    small: data.small_prs.length,
    total: data.meta.total_merged,
    modules: modules.size,
  };
}

/** 列表页筛选器：只列出小改动里实际出现的模块，按条数从多到少 */
export function smallPrModules(data: RequirementsData): { key: string; label: string; count: number }[] {
  const slug = repoSlugOf(data);
  const map = new Map<string, number>();
  for (const p of data.small_prs) map.set(p.module, (map.get(p.module) ?? 0) + 1);
  return [...map.entries()]
    .map(([key, count]) => ({ key, label: moduleLabel(slug, key), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-Hans-CN'));
}

/** 小改动里出现过的 PR 类型（用于下拉筛选） */
export function smallPrTypes(data: RequirementsData): { key: string; label: string; count: number }[] {
  const map = new Map<string, number>();
  for (const p of data.small_prs) map.set(p.type, (map.get(p.type) ?? 0) + 1);
  return [...map.entries()]
    .map(([key, count]) => ({ key, label: data.meta.type_labels[key] ?? key, count }))
    .sort((a, b) => b.count - a.count);
}

/** 详情页底部：按当前顺序取后面 3 个需求（循环） */
export function otherRequirements(slug: string, currentId: string, limit = 3): Requirement[] {
  const list = getRadar(slug)?.requirements ?? [];
  const idx = list.findIndex((r) => r.id === currentId);
  if (idx < 0) return list.slice(0, limit);
  return [...list.slice(idx + 1), ...list.slice(0, idx)].slice(0, limit);
}

// ---------- 论文需求雷达 helpers ----------

export function directionLabel(key: string): string {
  return papers.meta.direction_labels[key] ?? key;
}

export function paperStageLabel(stage: string): string {
  return papers.meta.stage_labels?.[stage] ?? PAPER_STAGE_LABEL[stage as PaperStage] ?? stage;
}

/** 论文需求雷达列表页 / 详情页 */
export function paperRequirementHref(id?: string): string {
  return withBase(id ? `/requirements/papers/${id}` : '/requirements/papers');
}

/** 站内已收录论文详情页 */
export function localPaperHref(localSlug?: string): string {
  return localSlug ? withBase(`/papers/${localSlug}`) : '';
}

export function paperStats() {
  const reqs = papers.requirements;
  const inReq = reqs.reduce((n, r) => n + r.papers.length, 0);
  return {
    requirements: reqs.length,
    inReq,
    small: papers.small_papers.length,
    total: papers.meta.total_papers,
  };
}

/** 小论文里出现过的方向（用于筛选） */
export function smallPaperDirections(): { key: string; label: string; count: number }[] {
  const map = new Map<string, number>();
  for (const p of papers.small_papers) map.set(p.direction, (map.get(p.direction) ?? 0) + 1);
  return [...map.entries()]
    .map(([key, count]) => ({ key, label: directionLabel(key), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-Hans-CN'));
}

/** 论文详情页底部：取后面 3 个研究需求（循环） */
export function otherPaperRequirements(currentId: string, limit = 3): PaperRequirement[] {
  const list = papers.requirements;
  const idx = list.findIndex((r) => r.id === currentId);
  if (idx < 0) return list.slice(0, limit);
  return [...list.slice(idx + 1), ...list.slice(0, idx)].slice(0, limit);
}

// ---------- 汇总统计（需求雷达首页） ----------

export function overviewStats() {
  const repoReqs = radars.reduce((n, r) => n + r.requirements.length, 0);
  const repoPrTotal = radars.reduce((n, r) => n + (r.meta.total_merged ?? 0), 0);
  const repoPrInReq = radars.reduce(
    (n, r) => n + r.requirements.reduce((m, req) => m + req.prs.length, 0),
    0,
  );
  const pStats = paperStats();
  return {
    repos: radars.length,
    repoReqs,
    repoPrTotal,
    repoPrInReq,
    paperReqs: pStats.requirements,
    papers: pStats.total,
    papersInReq: pStats.inReq,
    requirements: repoReqs + pStats.requirements,
  };
}
