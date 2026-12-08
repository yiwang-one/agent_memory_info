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

export const TYPE_COLOR: Record<ItemType, string> = {
  paper: '#22d3ee',
  news: '#fbbf24',
  repo: '#a78bfa',
};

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
