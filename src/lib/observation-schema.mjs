// 只校验 Trae 交付的结构、日期和证据索引。不重排选题或改写原稿。
import { z } from 'zod';

export const trackIds = /** @type {const} */ (['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08']);
export const questionIds = /** @type {const} */ (['Q01', 'Q02', 'Q03', 'Q04', 'Q05']);
const date = z.string().date('需要有效的 YYYY-MM-DD 日期');
const text = z.string().regex(/\S/, '缺少正文');
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '标识应为小写英文、数字和中划线');
const track = z.enum(trackIds);
const ref = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*#[a-z0-9]+(?:-[a-z0-9]+)*$/, '引用应为 slug#sourceId');
const evidence = z.strictObject({ text, ref });

/**
 * @param {z.RefinementCtx} ctx
 * @param {string[]} values
 * @param {string} list
 * @param {string} [field]
 */
function unique(ctx, values, list, field) {
  const seen = new Set();
  values.forEach((value, i) => {
    if (seen.has(value)) {
      ctx.addIssue({ code: 'custom', path: field ? [list, i, field] : [list, i], message: '条目重复' });
    }
    seen.add(value);
  });
}

const story = z.strictObject({
  id, date, track, title: text, what: text, why: text, analysis: text, watch: text,
  refs: z.array(ref).min(1, '重点必须有出处'),
}).superRefine((s, ctx) => unique(ctx, s.refs, 'refs'));

const brief = z.strictObject({
  date, checked: z.array(id), note: text,
  yesterday: z.array(story).max(3),
  week: z.array(story).max(5),
}).superRefine((b, ctx) => {
  unique(ctx, b.checked, 'checked');
  const seen = new Set();
  // 只比较自然日，避免构建机时区或夏令时改变窗口边界。
  for (const key of /** @type {const} */ (['yesterday', 'week'])) {
    b[key].forEach((s, i) => {
      if (seen.has(s.id)) {
        ctx.addIssue({ code: 'custom', path: [key, i, 'id'], message: '本期重点不能重复收录' });
      }
      seen.add(s.id);
      const age = (Date.parse(b.date) - Date.parse(s.date)) / 86_400_000;
      if (age < 1 || age > (key === 'yesterday' ? 1 : 7)) {
        ctx.addIssue({ code: 'custom', path: [key, i, 'date'], message: '事件日期不属于本栏目时间范围' });
      }
    });
  }
});

const trend = z.strictObject({
  track, title: text, direction: text, summary: text, why: text,
  cases: z.array(evidence).min(2), counter: text, watch: text,
}).superRefine(({ cases }, ctx) => {
  if (new Set(cases.map(item => item.ref.split('#')[0])).size < 2) {
    ctx.addIssue({ code: 'custom', path: ['cases'], message: '技术趋势至少要有两款不同产品的案例' });
  }
});
const period = z.strictObject({
  date, verdict: text, trends: z.array(trend).min(3).max(5),
}).superRefine((p, ctx) => unique(ctx, p.trends.map(t => t.track), 'trends', 'track'));

const question = z.strictObject({
  id: z.enum(questionIds), title: text, position: text, change: text,
  support: z.array(evidence).min(1), counter: z.array(evidence).min(1),
  unknown: text, revisit: text,
});
const questions = z.strictObject({
  date, items: z.array(question).length(questionIds.length),
}).superRefine((q, ctx) => unique(ctx, q.items.map(item => item.id), 'items', 'id'));

const periods = /** @type {const} */ (['month', 'quarter', 'half']);
export const observationSchema = z.strictObject({
  brief, month: period, quarter: period, half: period, questions,
}).superRefine((data, ctx) => {
  for (const key of /** @type {const} */ ([...periods, 'questions'])) {
    if (data[key].date !== data.brief.date) {
      ctx.addIssue({ code: 'custom', path: [key, 'date'], message: '交付日期与 brief.date 不一致' });
    }
  }
});

/**
 * @param {unknown} data
 * @param {ReadonlyArray<{slug: string, company: string, sources: ReadonlyArray<{id: string}>}>} agents
 * @returns {z.infer<typeof observationSchema>}
 */
export function validateObservation(data, agents) {
  const products = new Set(agents.map(a => a.slug));
  const sources = new Set(agents.flatMap(a => a.sources.map(s => a.slug + '#' + s.id)));
  const result = observationSchema.superRefine((doc, ctx) => {
    /** @param {string} value @param {(string|number)[]} path */
    function checkRef(value, path) {
      if (!sources.has(value)) {
        ctx.addIssue({ code: 'custom', path, message: '未找到该产品对应的来源' });
      }
    }
    doc.brief.checked.forEach((slug, i) => {
      if (!products.has(slug)) {
        ctx.addIssue({ code: 'custom', path: ['brief', 'checked', i], message: '未找到对应产品档案' });
      }
    });
    for (const key of /** @type {const} */ (['yesterday', 'week'])) {
      doc.brief[key].forEach((s, i) => s.refs.forEach((value, j) => {
        checkRef(value, ['brief', key, i, 'refs', j]);
      }));
    }
    for (const key of periods) {
      doc[key].trends.forEach((t, i) => t.cases.forEach((item, j) => {
        checkRef(item.ref, [key, 'trends', i, 'cases', j, 'ref']);
      }));
    }
    doc.questions.items.forEach((q, i) => {
      for (const key of /** @type {const} */ (['support', 'counter'])) {
        q[key].forEach((item, j) => checkRef(item.ref, ['questions', 'items', i, key, j, 'ref']));
      }
    });
  }).safeParse(data);
  if (!result.success) {
    throw new Error(result.error.issues.map(issue =>
      (issue.path.join('.') || '技术观察') + ' · ' + issue.message
    ).join('\n'));
  }
  return result.data;
}
