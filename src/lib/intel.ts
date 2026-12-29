import { z } from 'astro:content';
import { withBase } from './content';
import feedData from '../../data/intel/feed.json';
import sourceData from '../../data/intel/sources.json';

// 只验证、索引 Trae 交付的快照。时间窗口和优先级由 Trae 决定，站点不做二次排名。
export const kinds = {
  paper: '论文',
  release: '版本发布',
  pr: '合并 PR',
  commit: '代码提交',
  blog: '技术博客',
  news: '资讯',
  product: '产品更新',
  discussion: '社区讨论',
  benchmark: '评测与数据集',
  optimization: '优化实测',
};
const kind = z.enum([
  'paper',
  'release',
  'pr',
  'commit',
  'blog',
  'news',
  'product',
  'discussion',
  'benchmark',
  'optimization',
]);
const text = z.string().trim().min(1);
const date = text.refine(
  (v) => /^\d{4}-\d\d-\d\d(?:T.*)?$/.test(v) && Number.isFinite(Date.parse(v)),
  '无效日期',
);
const optionalDate = z.union([date, z.literal('')]);
const link = text.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}, '仅接受公开 HTTPS 网址');
const evidence = z.object({
  title: text,
  type: kind,
  url: link,
  date: optionalDate,
  local: z
    .string()
    .regex(/^\/(?!\/)(?!.*(?:\\|\.\.))[^?#]+$/)
    .optional(),
});
const entry = z.object({
  id: text.regex(/^[a-z0-9][a-z0-9-]*$/),
  date,
  type: kind,
  project: text,
  title: text,
  summary: text,
  topics: z.array(text),
  stage: text,
  importance: z.number().min(0).max(100),
  reason: z.string(),
  audience: z.string(),
  action: z.string(),
  evidence: z.array(evidence).nonempty(),
});
const selection = z.array(text).max(5);
const snapshot = z.object({
  generatedAt: date,
  windows: z.object({ '24h': selection, '7d': selection, '30d': selection }),
  events: z.array(entry).nonempty(),
});
const registry = z.object({
  checkedAt: date,
  sources: z
    .array(
      z.object({
        id: text,
        name: text,
        url: link,
        category: text,
        status: z.enum(['ok', 'partial', 'error', 'pending']),
        checkedAt: optionalDate,
        lastSuccess: optionalDate,
        count: z.number().int().nonnegative().nullable(),
        window: z.string(),
        note: z.string(),
      }),
    )
    .nonempty(),
});
export const feed = snapshot.parse(feedData);
export const monitor = registry.parse(sourceData);
export type Source = (typeof monitor.sources)[number];
export type IntelEvent = z.infer<typeof entry>;
export const sourceName = (url: string) => new URL(url).hostname.replace(/^www\./, '');
export function eventStage(item: IntelEvent) {
  // 不重复显示“合并 PR · 代码已合并”等同义标签。
  if (item.type === 'pr' && item.stage === '代码已合并') return 'PR 已合并';
  if (item.type === 'release' && item.stage === '版本已发布') return item.stage;
  return [...new Set([kinds[item.type], item.stage])].join(' · ');
}
export const periods = { '24h': '24 小时', '7d': '近 7 天', '30d': '近 30 天' } as const;
export type Period = keyof typeof periods;
export const byId = new Map(feed.events.map((e) => [e.id, e]));
if (
  byId.size !== feed.events.length ||
  new Set(monitor.sources.map((s) => s.id)).size !== monitor.sources.length
) {
  throw new Error('Trae 交付了重复的事件或信源 ID');
}
for (const [period, ids] of Object.entries(feed.windows)) {
  if (new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id)))
    throw new Error('重点列表引用错误 ' + period);
}
export const eventHref = (id: string) => withBase('/events/' + id + '/');
export const feedHref = (field: string, value: string) =>
  withBase('/feed/?' + new URLSearchParams([[field, value]]));
const format = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export const displayDate = (value: string, withTime = false) => {
  if (!value) return '—';
  if (value.length === 10) return value;
  const formatted = format.format(new Date(value));
  return withTime ? formatted : formatted.slice(0, 10);
};
