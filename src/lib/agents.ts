import type { z } from 'zod';
import { agentSchema, catalogSchema } from './agent-schema.mjs';
import products from '../../data/agent-catalog.json';
import { withBase } from './content';

export type Agent = z.infer<typeof agentSchema>;
export type Mechanism = Agent['nodes'][number];
export type Period = keyof Agent['trends'];

const files = import.meta.glob('../../data/agents/*.json', { eager: true, import: 'default' });
const documents = Object.entries(files).map(([path, data]) => {
  const agent = agentSchema.parse(data);
  if (!path.endsWith('/' + agent.slug + '.json')) throw Error('档案与文件名不符 ' + path);
  return agent;
});
// 编号和顺序由清单控制，不能因文件加载顺序或某款产品本轮核验失败而变化。
export const catalog = catalogSchema.parse(products).map(item => ({
  ...item, agent: documents.find(doc => doc.slug === item.slug),
}));
export const agents = catalog.flatMap(({ agent }) => agent ? [agent] : []);
export const tabs = {
  overview: '总览', architecture: '技术架构', trends: '动态与趋势',
  topics: '深度专题', insights: '研究洞察', sources: '资料来源',
};
export const periods = { day: '昨日', month: '近 30 天', half: '近半年' };
export const symbols = {
  rules: 'file', memory: 'stack', context: 'context', agents: 'branch',
  retrieval: 'search', session: 'cycle', runtime: 'server',
};
export const displayDate = (date: string) => date.replaceAll('-', '.');
export const timelineDate = (date: string) =>
  date.length === 7 ? Number(date.slice(5)) + ' 月' : displayDate(date.slice(5));

export function pageLink(agent: Agent, path = '') {
  return withBase('/agents/' + agent.slug + '/' + (path ? path + '/' : ''));
}
export const nodePath = (id: string) => id === 'rules' ? 'architecture' : 'architecture/' + id;
export const periodPath = (period: Period) => period === 'month' ? 'trends' : 'trends/' + period;
export const trendEvents = (agent: Agent, period: Period) =>
  agent.trends[period].events.map(id => agent.events.find(item => item.id === id)!);

export type View =
  | { tab: 'overview' | 'sources' | 'insights' }
  | { tab: 'architecture'; node: Mechanism }
  | { tab: 'trends'; period: Period; event?: never }
  | { tab: 'trends'; event: Agent['events'][number]; period?: never }
  | { tab: 'topics'; topic?: Agent['topics'][number] };

export interface AgentPage {
  path: string;
  view: View;
  title: string;
  description: string;
  canSave: boolean;
}

// 路由与收藏索引用同一批稳定路径，不依赖数据数组的下标。
export function agentPages(agent: Agent) {
  const pages: AgentPage[] = [];
  function add(path: string, view: View, title: string, description: string, canSave = true) {
    pages.push({ path, view, title, description, canSave });
  }
  add('', { tab: 'overview' }, agent.name, agent.summary);
  for (const node of agent.nodes) {
    add(nodePath(node.id), { tab: 'architecture', node }, node.name, node.brief);
  }
  for (const period of Object.keys(periods) as Period[]) {
    add(periodPath(period), { tab: 'trends', period }, '动态与趋势 · ' + periods[period], agent.trends[period].summary, false);
  }
  for (const event of agent.events) {
    add('events/' + event.id, { tab: 'trends', event }, event.title, event.summary);
  }
  add('topics', { tab: 'topics' }, tabs.topics, agent.topics.map(t => t.title).join(' · '), false);
  for (const topic of agent.topics) {
    add('topics/' + topic.id, { tab: 'topics', topic }, topic.title, topic.lead);
  }
  add('insights', { tab: 'insights' }, agent.insight.title, agent.insight.lead);
  add('sources', { tab: 'sources' }, tabs.sources, agent.coverage, false);
  return pages;
}
