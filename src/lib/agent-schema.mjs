// Astro 和 Trae 的草稿校验共用结构。趋势、选材和顺序均由 Trae 提供。
import { z } from 'zod';

export const nodeIds = /** @type {const} */ ([
  'rules', 'memory', 'context', 'agents', 'retrieval', 'session', 'runtime',
]);
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '标识应为小写英文、数字和中划线');
const text = z.string().trim().min(1, '缺少正文');
export const catalogSchema = z.array(z.strictObject({
  id: z.string().regex(/^AG-\d{2,}$/),
  slug: id.refine(value => !['saved', 'index', 'catalog', 'observe'].includes(value)),
  name: text,
  category: text,
})).min(1).superRefine((items, ctx) => {
  for (const key of /** @type {const} */ (['id', 'slug', 'name'])) {
    const seen = new Set();
    items.forEach((item, index) => {
      if (seen.has(item[key])) ctx.addIssue({ code: 'custom', path: [index, key], message: '清单条目重复' });
      seen.add(item[key]);
    });
  }
});
const day = z.string().date('需要有效的 YYYY-MM-DD 日期');
const eventDate = z.union([day, z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]);
// 核验日为北京时间的自然日。用 UTC 做纯日期运算，避免构建机时区影响结果。
/** @param {string} date */
function windows(date) {
  const end = new Date(date + 'T00:00:00Z');
  /** @param {Date} value */
  const iso = value => value.toISOString().slice(0, 10);
  const month = new Date(end);
  month.setUTCDate(month.getUTCDate() - 29);
  // 例如 8 月 31 日回退半年，起点取当年 2 月的最后一天。
  const half = new Date(end);
  half.setUTCMonth(half.getUTCMonth() - 5, 0);
  half.setUTCDate(Math.min(half.getUTCDate(), end.getUTCDate()));
  end.setUTCDate(end.getUTCDate() - 1);
  return { day: iso(end), month: iso(month), half: iso(half) };
}
const refs = z.array(id).min(1, '需要至少一条证据');
const publicLink = text.refine((value) => {
  if (!/^https:\/\/[^\s\\]+$/i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  const host = url.hostname.replace(/\.$/, '');
  if (url.username || url.password || !host.includes('.') ||
      /(^|\.)(localhost|local|internal)$|^[\d.]+$/.test(host)) return false;
  const secret = /^(api[_-]?key|(?:access[_-]?|private[_-]?)?token|authorization|password|client_secret|x-amz-signature)$/i;
  return !Array.from(url.searchParams.keys()).some((key) => secret.test(key));
}, '证据必须使用不含凭据的公开 HTTPS 域名');

const source = z.strictObject({ id, title: text, label: text, url: publicLink });
const node = z.strictObject({
  id: z.enum(nodeIds), name: text, term: text, brief: text, question: text,
  how: text, tradeoff: text, refs, topic: id,
});
const event = z.strictObject({
  id, date: eventDate, version: text, title: text, summary: text, body: text, refs,
});
const trend = z.strictObject({ summary: text, events: z.array(id), refs });
const topic = z.strictObject({
  id, label: text, title: text, lead: text, refs,
  sections: z.array(z.strictObject({ title: text, text })).min(3),
});
const insight = z.strictObject({
  title: text, lead: text, scenario: text, criteria: text, server: text, refs,
  groups: z.array(z.strictObject({ name: text, text })).min(1),
});

export const agentSchema = z.strictObject({
  slug: id.refine((value) => !['saved', 'index'].includes(value), '与栏目路径冲突'),
  name: text, company: text, category: text, version: text,
  updated: day, verifiedThrough: day, coverage: text,
  summary: text, architecture: text, overviewTrend: text,
  sources: z.array(source).min(1),
  nodes: z.array(node).length(nodeIds.length),
  events: z.array(event),
  trends: z.strictObject({ day: trend, month: trend, half: trend }),
  topics: z.array(topic).min(3),
  insight,
}).superRefine((doc, ctx) => {
  /** @param {(string|number)[]} path @param {string} message */
  const issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
  if (doc.verifiedThrough > doc.updated) {
    issue(['verifiedThrough'], '发布日期不能晚于档案核验日');
  }
  doc.events.forEach((item, i) => {
    if (item.date > doc.updated) issue(['events', i, 'date'], '动态日期不能晚于档案核验日');
    // 月粒度记录在同月内不与精确到日的记录比较先后。
    if (i > 0) {
      const previous = doc.events[i - 1].date;
      const precision = Math.min(previous.length, item.date.length);
      if (item.date.slice(0, precision) > previous.slice(0, precision)) {
        issue(['events', i, 'date'], '动态应按从新到旧排列');
      }
    }
  });

  /** @param {'sources'|'events'|'topics'|'nodes'} key */
  function idsOf(key) {
    /** @type {Set<string>} */
    const seen = new Set();
    doc[key].forEach((item, i) => {
      if (seen.has(item.id)) issue([key, i, 'id'], '同一列表中 id 重复');
      seen.add(item.id);
    });
    return seen;
  }
  const sources = idsOf('sources');
  const events = idsOf('events');
  const topics = idsOf('topics');
  idsOf('nodes');
  doc.nodes.forEach((item, i) => {
    if (i < 4 && !nodeIds.slice(0, 4).includes(item.id)) {
      issue(['nodes', i, 'id'], '总览应包含 rules、memory、context 和 agents');
    }
    if (!topics.has(item.topic)) issue(['nodes', i, 'topic'], '关联专题不存在');
  });
  /** @param {string[]} values @param {Set<string>} allowed @param {(string|number)[]} path */
  function checkRefs(values, allowed, path) {
    const seen = new Set();
    values.forEach((value, i) => {
      if (!allowed.has(value)) issue([...path, i], '引用的 id 不存在');
      if (seen.has(value)) issue([...path, i], '同一列表中引用重复');
      seen.add(value);
    });
  }
  for (const key of /** @type {const} */ (['nodes', 'events', 'topics'])) {
    doc[key].forEach((item, i) => checkRefs(item.refs, sources, [key, i, 'refs']));
  }
  const start = day.safeParse(doc.updated).success ? windows(doc.updated) : null;
  const dates = new Map(doc.events.map(item => [item.id, item.date]));
  for (const key of /** @type {const} */ (['day', 'month', 'half'])) {
    const range = doc.trends[key];
    checkRefs(range.refs, sources, ['trends', key, 'refs']);
    checkRefs(range.events, events, ['trends', key, 'events']);
    if (start) range.events.forEach((value, i) => {
      const date = dates.get(value);
      if (!date) return;
      // 仅精确到月的记录允许与月、半年窗口相交，不能算作昨日的事件。
      if (key === 'day' ? date !== start.day : date < start[key].slice(0, date.length)) {
        issue(['trends', key, 'events', i], '动态不属于本时间范围，起点为 ' + start[key]);
      }
    });
  }
  checkRefs(doc.insight.refs, sources, ['insight', 'refs']);
});
