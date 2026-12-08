import { getPublished, hrefOf, TYPE_COLOR, withBase } from './content';
import { normalizeEntity } from './entities';

export const CATEGORIES = [
  { name: '论文', color: TYPE_COLOR.paper },
  { name: '资讯', color: TYPE_COLOR.news },
  { name: '仓库', color: TYPE_COLOR.repo },
  { name: '实体', color: '#64748b' },
  { name: '标签', color: '#334155' },
];

export interface GraphNode {
  id: string;
  name: string;
  category: number;
  symbolSize: number;
  value: number;
  href?: string;
}

export interface GraphLink {
  source: string;
  target: string;
}

export interface GraphData {
  categories: { name: string; itemStyle: { color: string } }[];
  nodes: GraphNode[];
  links: GraphLink[];
}

const TYPE_TO_CATEGORY: Record<string, number> = { paper: 0, news: 1, repo: 2 };

/** 图谱里标签过长会互相压字，统一截断，完整标题看 tooltip 与详情页。 */
const shorten = (s: string) => (s.length > 16 ? `${s.slice(0, 16)}…` : s);

/** 节点 = 条目 / 实体 / 标签，边 = 条目-实体、条目-标签。 */
export async function buildGraph(): Promise<GraphData> {
  const items = await getPublished();

  const entityCount = new Map<string, number>();
  const tagCount = new Map<string, number>();
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];

  for (const item of items) {
    const cat = TYPE_TO_CATEGORY[item.data.type] ?? 0;
    const id = `item:${item.collection}:${item.id}`;
    nodes.push({
      id,
      name: shorten(item.data.title),
      category: cat,
      symbolSize: 20,
      value: 1,
      href: hrefOf(item),
    });

    for (const raw of item.data.entities ?? []) {
      const name = normalizeEntity(raw);
      entityCount.set(name, (entityCount.get(name) ?? 0) + 1);
      links.push({ source: id, target: `entity:${name}` });
    }
    for (const tag of item.data.tags ?? []) {
      tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
      links.push({ source: id, target: `tag:${tag}` });
    }
  }

  // 只出现一次的标签会退化成孤立小点，默认不画
  const visibleTags = new Set([...tagCount.entries()].filter(([, c]) => c >= 2).map(([t]) => t));

  for (const [name, count] of entityCount) {
    nodes.push({
      id: `entity:${name}`,
      name,
      category: 3,
      symbolSize: 12 + Math.min(count, 6) * 4,
      value: count,
      href: withBase(`/entities/${encodeURIComponent(name)}`),
    });
  }

  for (const tag of visibleTags) {
    nodes.push({
      id: `tag:${tag}`,
      name: tag,
      category: 4,
      symbolSize: 8,
      value: tagCount.get(tag) ?? 0,
      href: withBase(`/tags/${encodeURIComponent(tag)}`),
    });
  }

  return {
    categories: CATEGORIES.map((c) => ({ name: c.name, itemStyle: { color: c.color } })),
    nodes,
    links: links.filter((l) => !l.target.startsWith('tag:') || visibleTags.has(l.target.slice(4))),
  };
}
