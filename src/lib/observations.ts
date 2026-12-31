import { validateObservation } from './observation-schema.mjs';
import { agents, displayDate } from './agents';
import { withBase } from './content';

export type Issue = ReturnType<typeof validateObservation>;
export type Story = Issue['brief']['week'][number];
export type Trend = Issue['month']['trends'][number];
export type Question = Issue['questions']['items'][number];
export const ranges = ['month', 'quarter', 'half'] as const;
export type Range = typeof ranges[number];
export const labels = { month: '近 30 天', quarter: '近 90 天', half: '近半年' };
export const tracks: Record<Trend['track'], string> = {
  T01: '记忆的产品形态', T02: '记忆写入与维护', T03: '记忆表示与存储', T04: '记忆检索与使用',
  T05: '上下文工程', T06: '多 Agent 与经验复用', T07: '部署形态与基础设施', T08: '记忆效果与治理',
};

// 保留 Trae 的选题顺序。整期通过校验后才能作为首页，避免混用不同日期的材料。
const files = import.meta.glob('../../data/agent-observations/*/*.json', { eager: true, import: 'default' });
const editions = new Map<string, Record<string, unknown>>();
for (const [path, data] of Object.entries(files)) {
  const [date, file] = path.split('/').slice(-2);
  const draft = editions.get(date) ?? {};
  draft[file.replace(/\.json$/, '')] = data;
  editions.set(date, draft);
}
export const issues = [...editions.keys()].sort().reverse().map(date => {
  const issue = validateObservation(editions.get(date), agents);
  if (issue.brief.date !== date) throw Error('技术观察与目录日期不符 ' + date);
  return issue;
});
export const latest = issues[0];
if (!latest) throw Error('技术观察尚无完整期次，请先接收 Trae 稿件');

export const issueLink = (date: string, path = '') =>
  withBase('/agents/observe/' + date + '/' + (path ? path + '/' : ''));
export const newsPath = (story: Story) => 'news/' + story.id;
export const trendPath = (range: Range, trend: Trend) => range + '/' + trend.track.toLowerCase();
export const questionPath = (question: Question) => 'questions/' + question.id.toLowerCase();

export type Article =
  | { kind: 'news'; path: string; item: Story }
  | { kind: 'trend'; path: string; item: Trend; range: Range }
  | { kind: 'question'; path: string; item: Question };

export function articles(issue: Issue): Article[] {
  const { brief, questions } = issue;
  return [
    ...[...brief.yesterday, ...brief.week].map(item => ({
      kind: 'news' as const, path: newsPath(item), item,
    })),
    ...ranges.flatMap(range => issue[range].trends.map(item => ({
      kind: 'trend' as const, range, path: trendPath(range, item), item,
    }))),
    ...questions.items.map(item => ({
      kind: 'question' as const, path: questionPath(item), item,
    })),
  ];
}

export function reference(ref: string) {
  const [slug, id] = ref.split('#');
  const agent = agents.find(product => product.slug === slug)!;
  return { agent, source: agent.sources.find(source => source.id === id)! };
}

export const before = (date: string, days: number) =>
  new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10);

export function windowLabel(date: string, key: Range | 'week') {
  const start = new Date(date);
  if (key === 'half') {
    const day = start.getUTCDate();
    start.setUTCMonth(start.getUTCMonth() - 5, 0);
    start.setUTCDate(Math.min(day, start.getUTCDate()));
  } else {
    start.setUTCDate(start.getUTCDate() - { week: 7, month: 30, quarter: 90 }[key]);
  }
  const first = start.toISOString().slice(0, 10);
  const last = before(date, 1);
  return displayDate(first) + ' – ' + displayDate(first.slice(0,4) === last.slice(0,4) ? last.slice(5) : last);
}
