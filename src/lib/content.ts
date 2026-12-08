import { getCollection, type CollectionEntry } from 'astro:content';
import { normalizeEntity } from './entities';

export type Item =
  | CollectionEntry<'papers'>
  | CollectionEntry<'news'>
  | CollectionEntry<'repos'>;

export type ItemType = 'paper' | 'news' | 'repo';

export const TYPE_LABEL: Record<ItemType, string> = {
  paper: '论文',
  news: '资讯',
  repo: '仓库',
};

/** 浅色 Apple 风下的类型色：蓝 / 浅蓝 / 紫蓝，低调不抢排版 */
export const TYPE_COLOR: Record<ItemType, string> = {
  paper: '#0071e3',
  news: '#64b5f6',
  repo: '#5e5ce6',
};

/** 每页条目数 */
export const PAGE_SIZE = 24;

export const COLLECTION_OF: Record<ItemType, 'papers' | 'news' | 'repos'> = {
  paper: 'papers',
  news: 'news',
  repo: 'repos',
};

/** 站点只输出 published 条目；draft 留在仓库里等人工确认。 */
export async function getPublished(): Promise<Item[]> {
  const [papers, news, repos] = await Promise.all([
    getCollection('papers'),
    getCollection('news'),
    getCollection('repos'),
  ]);

  return ([...papers, ...news, ...repos] as Item[])
    .filter((e) => e.data.status === 'published')
    .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

export async function getByType(type: ItemType): Promise<Item[]> {
  const all = await getPublished();
  return all.filter((e) => e.data.type === type);
}

export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function hrefOf(item: Item): string {
  return withBase(`/${item.collection}/${item.id}`);
}

export function entitiesOf(item: Item): string[] {
  return (item.data.entities ?? []).map(normalizeEntity);
}

export function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

/** 短日期（同年省略年份），用于卡片/时间线 */
export function fmtShort(d: Date): string {
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return sameYear ? md : `${String(d.getFullYear()).slice(2)}-${md}`;
}

/** 来源显示名：arXiv / GitHub / RSS 媒体名 */
export function sourceLabel(item: Item): string {
  if (item.data.source_name) return item.data.source_name;
  if (item.data.source === 'arxiv') return 'arXiv';
  if (item.data.source === 'github') return 'GitHub';
  try {
    return new URL(item.data.url).hostname.replace(/^www\./, '');
  } catch {
    return '原文';
  }
}

/** 原始链接的短文案，详情页蓝色胶囊按钮 */
export function sourceAction(item: Item): string {
  if (item.data.source === 'arxiv') return 'arXiv ↗';
  if (item.data.source === 'github') return 'GitHub ↗';
  return '原文 ↗';
}

export interface TagStat {
  name: string;
  count: number;
}

export async function allTags(): Promise<TagStat[]> {
  const items = await getPublished();
  const map = new Map<string, number>();
  for (const it of items) {
    for (const t of it.data.tags ?? []) map.set(t, (map.get(t) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

/** 实体的条目类型分布，用于实体页统计块 */
export function typeDistribution(items: Item[]): { type: ItemType; count: number }[] {
  const map = new Map<ItemType, number>();
  for (const it of items) map.set(it.data.type, (map.get(it.data.type) ?? 0) + 1);
  return (['paper', 'repo', 'news'] as ItemType[])
    .map((type) => ({ type, count: map.get(type) ?? 0 }))
    .filter((d) => d.count > 0);
}
